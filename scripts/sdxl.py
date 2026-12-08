"""Local SDXL image worker for imagegen.mjs: NVIDIA GPU only, never the CPU.

Loads Stable Diffusion XL once, then reads one JSON job per line on stdin and answers one JSON line on stdout:
    {"prompt": "...", "negative": "...", "seed": 123, "width": 1024, "height": 1024, "steps": 25, "guidance": 6.5, "out": "x.png"}
    -> {"ok": true, "file": "x.png", "seconds": 11.2}   or   {"ok": false, "error": "..."}
The first line it prints is {"ready": true, "gpu": "...", "vram_gb": 8.0} (or {"ready": false, "error": ...}).

    python sdxl.py --model <folder with model_index.json>          (worker mode, used by imagegen.mjs)
    python sdxl.py --model <folder> --test "a glass of water" --out test.png

Run it with a Python that has a CUDA build of PyTorch and diffusers. If CUDA isn't available it refuses to run:
SDXL on a CPU takes many minutes per image, so imagegen.mjs moves on to the next provider instead.
Everything stays on the GPU in fp16. On an 8 GB card the VAE decodes in tiles; if a picture still doesn't fit,
the worker keeps the computation on the GPU and only parks idle weights in system memory (model offload).
"""
import argparse
import glob
import json
import os
import sys
import time

# the shared GPU venv keeps cuBLAS/cuDNN DLLs in site-packages/nvidia/*/bin (Windows)
for d in glob.glob(os.path.join(sys.prefix, "Lib", "site-packages", "nvidia", "*", "bin")):
    try:
        os.add_dll_directory(d)
        os.environ["PATH"] = d + os.pathsep + os.environ["PATH"]
    except (OSError, AttributeError):
        pass

os.environ.setdefault("HF_HUB_OFFLINE", "1")          # the model is local; never download anything
os.environ.setdefault("TRANSFORMERS_OFFLINE", "1")
os.environ.setdefault("PYTORCH_CUDA_ALLOC_CONF", "expandable_segments:True")
STATE = {}


def say(obj):
    sys.stdout.write(json.dumps(obj) + "\n")
    sys.stdout.flush()


def load(model_dir):
    import torch
    why = None
    try:
        if not torch.cuda.is_available() or torch.cuda.device_count() < 1:
            why = "no CUDA GPU visible to PyTorch"
        else:
            torch.zeros(1, device="cuda")   # a GPU that can't take one number can't run SDXL
    except Exception as e:  # noqa: BLE001
        why = "the CUDA GPU can't be used (%s)" % e
    if why:
        raise RuntimeError("%s (torch %s, CUDA build %s): SDXL runs on the NVIDIA GPU only, never the CPU"
                           % (why, torch.__version__, torch.version.cuda))
    from diffusers import StableDiffusionXLPipeline, DPMSolverMultistepScheduler
    variant = "fp16" if glob.glob(os.path.join(model_dir, "unet", "*.fp16.safetensors")) else None
    pipe = StableDiffusionXLPipeline.from_pretrained(model_dir, torch_dtype=torch.float16, variant=variant,
                                                     use_safetensors=True, local_files_only=True)
    pipe.scheduler = DPMSolverMultistepScheduler.from_config(pipe.scheduler.config, use_karras_sigmas=True)
    pipe.set_progress_bar_config(disable=True)
    pipe.vae.enable_tiling()           # decoding 1024 px in tiles keeps the peak inside 8 GB
    pipe.vae.enable_slicing()
    vram = torch.cuda.get_device_properties(0).total_memory / 2 ** 30
    mode = os.environ.get("SDXL_MEMORY", "auto")   # gpu | offload | auto (offload under 10 GB, where the full model spills)
    if mode == "offload" or (mode == "auto" and vram < 10):
        pipe.enable_model_cpu_offload()  # compute stays on the GPU; idle parts wait in system memory
        STATE["offload"] = True
    else:
        pipe.to("cuda")
    props = torch.cuda.get_device_properties(0)
    return pipe, {"gpu": torch.cuda.get_device_name(0), "vram_gb": round(props.total_memory / 2 ** 30, 1)}


def run(pipe, job, state):
    import torch
    t0 = time.time()
    w, h = int(job.get("width", 1024)), int(job.get("height", 1024))
    w, h = max(512, w // 8 * 8), max(512, h // 8 * 8)
    gen = torch.Generator(device="cuda").manual_seed(int(job.get("seed", 0)))
    kw = dict(prompt=job["prompt"], negative_prompt=job.get("negative") or None, width=w, height=h,
              num_inference_steps=int(job.get("steps", 25)), guidance_scale=float(job.get("guidance", 6.5)), generator=gen)
    try:
        img = pipe(**kw).images[0]
    except torch.cuda.OutOfMemoryError:
        if state.get("offload"):
            raise
        # still GPU compute: only idle weights wait in system memory between steps
        torch.cuda.empty_cache()
        pipe.to("cpu")
        pipe.enable_model_cpu_offload()
        state["offload"] = True
        gen = torch.Generator(device="cuda").manual_seed(int(job.get("seed", 0)))
        kw["generator"] = gen
        img = pipe(**kw).images[0]
    os.makedirs(os.path.dirname(os.path.abspath(job["out"])), exist_ok=True)
    img.save(job["out"])
    return {"ok": True, "file": job["out"], "seconds": round(time.time() - t0, 1), "size": [w, h],
            **({"offload": True} if state.get("offload") else {})}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", required=True)
    ap.add_argument("--test")
    ap.add_argument("--out", default="sdxl-test.png")
    ap.add_argument("--steps", type=int, default=25)
    ap.add_argument("--negative", default="")
    a = ap.parse_args()
    if not os.path.exists(os.path.join(a.model, "model_index.json")):
        say({"ready": False, "error": "no SDXL model (model_index.json) in " + a.model})
        sys.exit(2)
    t0 = time.time()
    try:
        pipe, info = load(a.model)
    except Exception as e:  # noqa: BLE001  (reported to the caller as JSON)
        say({"ready": False, "error": str(e)[:400]})
        sys.exit(3)
    say({"ready": True, "load_seconds": round(time.time() - t0, 1), "memory": "offload" if STATE.get("offload") else "gpu", **info})
    state = STATE
    if a.test:
        say(run(pipe, {"prompt": a.test, "negative": a.negative, "seed": 1, "steps": a.steps, "out": a.out}, state))
        return
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            job = json.loads(line)
            if job.get("quit"):
                break
            say(run(pipe, job, state))
        except Exception as e:  # noqa: BLE001
            say({"ok": False, "error": str(e)[:400]})


if __name__ == "__main__":
    main()
