"""Split one illustrated frame into layers a 3D camera can film (the "ink" story style; adapted from inkcast, MIT).

    python layers.py <image> <out_dir> [--no-char] [--model isnet|birefnet] [--keep-mask mask.png] [--scale 1.5]

Writes into out_dir:
  full.jpg      the frame (upscaled when it is smaller than the video needs)
  char.webp     the character cut out (RGBA, soft edge)               - not with --no-char
  plate.jpg     the empty set: the character removed, the hole painted back in
  depth8.png    depth of the whole frame (white = near)
  pdepth8.png   depth of the empty set (the character's hole filled from the far side)
  layers.json   sizes, the character's box, depth and face, which models ran

Models (ONNX, run on the NVIDIA GPU through onnxruntime's CUDA provider, the CPU only if CUDA is missing), looked up in
CLIFF_LAYER_MODELS or ~/models:
  cutout/isnet-anime.onnx            cuts a drawn character out            (without it: no cut-out, the set moves alone)
  cutout/birefnet.onnx      optional  a sharper cut-out for small figures
  depth/depth-anything-v2-small.onnx  how far away every pixel is          (without it: a gentle floor-to-sky guess)
  inpaint/lama.onnx                   paints the set back in behind them   (without it: a soft OpenCV fill)
  face/yunet.onnx                     finds faces for close-ups            (without it: aims at the top of the cut-out)
Every missing model is named in layers.json "missing" and printed once, so the render still works, only flatter.
"""
import argparse
import glob
import json
import os
import sys

# the shared GPU venv keeps cuBLAS/cuDNN DLLs in site-packages/nvidia/*/bin (Windows)
for d in glob.glob(os.path.join(sys.prefix, "Lib", "site-packages", "nvidia", "*", "bin")):
    try:
        os.add_dll_directory(d)
        os.environ["PATH"] = d + os.pathsep + os.environ["PATH"]
    except (OSError, AttributeError):
        pass
os.environ.setdefault("OPENCV_LOG_LEVEL", "ERROR")
import numpy as np  # noqa: E402
import cv2  # noqa: E402

M = os.path.expanduser(os.environ.get("CLIFF_LAYER_MODELS", "~/models"))
FILES = {"isnet": "cutout/isnet-anime.onnx", "birefnet": "cutout/birefnet.onnx", "depth": "depth/depth-anything-v2-small.onnx",
         "lama": "inpaint/lama.onnx", "yunet": "face/yunet.onnx"}
_S, USED = {}, {}


def mpath(k):
    return os.path.join(M, FILES[k])


def have(k):
    return os.path.exists(mpath(k))


def sess(k):
    if k not in _S:
        import onnxruntime as ort
        # onnxruntime-gpu finds CUDA/cuDNN only on PATH; preload_dlls() also loads the copies pip installed with
        # nvidia-* packages or PyTorch. Without it the GPU provider quietly fails and everything runs on the CPU.
        if hasattr(ort, "preload_dlls"):
            try:
                ort.preload_dlls()
            except Exception:
                pass
        av = ort.get_available_providers()
        prov = [p for p in ("CUDAExecutionProvider", "CPUExecutionProvider") if p in av]
        _S[k] = ort.InferenceSession(mpath(k), providers=prov)
        USED[k] = _S[k].get_providers()[0].replace("ExecutionProvider", "")
    return _S[k]


def cut_mask(rgb, model):
    """Soft character mask 0..1 at the image size."""
    h, w = rgb.shape[:2]
    x = cv2.resize(rgb, (1024, 1024), interpolation=cv2.INTER_AREA).astype(np.float32) / 255.0
    if model == "birefnet":
        x = (x - [0.485, 0.456, 0.406]) / [0.229, 0.224, 0.225]
    else:
        x = x - [0.485, 0.456, 0.406]
    x = x.transpose(2, 0, 1)[None].astype(np.float32)
    s = sess(model)
    m = s.run(None, {s.get_inputs()[0].name: x})[0][0, 0]
    if model == "birefnet":
        m = 1 / (1 + np.exp(-m))
    m = (m - m.min()) / max(1e-6, m.max() - m.min())
    return np.clip(cv2.resize(m, (w, h), interpolation=cv2.INTER_CUBIC), 0, 1)


def depth(rgb):
    """Relative depth, 0 far .. 1 near. Without the model: a gentle guess (the bottom of a picture is nearer)."""
    h, w = rgb.shape[:2]
    if not have("depth"):
        return np.tile(np.linspace(0.3, 0.62, h, dtype=np.float32)[:, None], (1, w))
    s = 518 / max(h, w)
    W, H = int(round(w * s / 14)) * 14, int(round(h * s / 14)) * 14
    x = cv2.resize(rgb, (W, H), interpolation=cv2.INTER_AREA).astype(np.float32) / 255.0
    x = ((x - [0.485, 0.456, 0.406]) / [0.229, 0.224, 0.225]).transpose(2, 0, 1)[None].astype(np.float32)
    se = sess("depth")
    d = se.run(None, {se.get_inputs()[0].name: x})[0]
    d = d.reshape(d.shape[-2], d.shape[-1])
    d = cv2.resize(d, (w, h), interpolation=cv2.INTER_CUBIC)
    lo, hi = np.percentile(d, 1), np.percentile(d, 99.5)
    return np.clip((d - lo) / max(1e-6, hi - lo), 0, 1).astype(np.float32)


def fill_cv(img, hole, scale=0.25):
    """Fallback fill: inpaint small with OpenCV, then paste the soft fill into the hole only."""
    h, w = img.shape[:2]
    sw, sh = max(8, int(w * scale)), max(8, int(h * scale))
    small = cv2.resize(img, (sw, sh), interpolation=cv2.INTER_AREA)
    hs = (cv2.resize(hole, (sw, sh), interpolation=cv2.INTER_AREA) > 0.05).astype(np.uint8) * 255
    f = cv2.GaussianBlur(cv2.inpaint(small, hs, 9, cv2.INPAINT_TELEA), (0, 0), 3)
    big = cv2.resize(f, (w, h), interpolation=cv2.INTER_CUBIC)
    a = np.clip(cv2.GaussianBlur(hole.astype(np.float32), (0, 0), 6) * 1.6, 0, 1)[..., None]
    return (img * (1 - a) + big * a).astype(np.uint8)


def fill(img, hole):
    """Paint the set back in behind the character with LaMa (512x512 around the hole, pasted back softly)."""
    if not have("lama"):
        return fill_cv(img, hole)
    h, w = img.shape[:2]
    ys, xs = np.where(hole > 0.05)
    py, px = int(h * .08), int(w * .12)
    y0, y1 = max(0, ys.min() - py), min(h, ys.max() + py + 1)
    x0, x1 = max(0, xs.min() - px), min(w, xs.max() + px + 1)
    crop, hc = img[y0:y1, x0:x1], hole[y0:y1, x0:x1]
    S = 512
    im = cv2.resize(cv2.cvtColor(crop, cv2.COLOR_BGR2RGB), (S, S), interpolation=cv2.INTER_AREA).astype(np.float32) / 255
    mk = (cv2.resize(hc.astype(np.float32), (S, S), interpolation=cv2.INTER_AREA) > 0.02).astype(np.float32)
    s = sess("lama")
    ins = s.get_inputs()
    out = s.run(None, {ins[0].name: im.transpose(2, 0, 1)[None], ins[1].name: mk[None, None]})[0][0].transpose(1, 2, 0)
    if out.max() <= 1.5:
        out = out * 255
    out = cv2.cvtColor(np.clip(out, 0, 255).astype(np.uint8), cv2.COLOR_RGB2BGR)
    big = cv2.GaussianBlur(cv2.resize(out, (x1 - x0, y1 - y0), interpolation=cv2.INTER_CUBIC).astype(np.float32), (0, 0), 1.2)
    a = np.clip(cv2.GaussianBlur(hc.astype(np.float32), (0, 0), 4) * 1.6, 0, 1)[..., None]
    res = img.copy().astype(np.float32)
    res[y0:y1, x0:x1] = crop * (1 - a) + big * a
    return res.astype(np.uint8)


def find_faces(bgr):
    """Every face, biggest first, as [x, y, size] fractions of the picture. YuNet is trained on photos: it finds
    many drawn faces, not all, and none in an extreme close-up (an eye, a mouth)."""
    if not have("yunet") or not hasattr(cv2, "FaceDetectorYN"):
        return []
    h, w = bgr.shape[:2]
    s = 640 / max(h, w)
    sm = cv2.resize(bgr, (int(w * s), int(h * s)), interpolation=cv2.INTER_AREA)
    det = cv2.FaceDetectorYN.create(mpath("yunet"), "", (sm.shape[1], sm.shape[0]), 0.5, 0.3, 5000)
    _, r = det.detect(sm)
    if r is None:
        return []
    out = [[float((x + bw / 2) / sm.shape[1]), float((y + bh * .45) / sm.shape[0]), float(bw / sm.shape[1])] for x, y, bw, bh, *_ in r]
    return sorted(out, key=lambda q: -q[2])


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("image")
    ap.add_argument("out")
    ap.add_argument("--model", default="isnet", choices=["isnet", "birefnet"])
    ap.add_argument("--keep-mask", help="use this mask (white = character) instead of the cut-out model")
    ap.add_argument("--no-char", action="store_true", help="a frame with no character to separate (a landscape, a prop)")
    ap.add_argument("--min-height", type=int, default=2200, help="upscale smaller pictures to about this height (close-ups zoom in)")
    ap.add_argument("--for", dest="target", default="1080x1920", help="the video's size, WxH: warns when the picture's shape does not suit it")
    a = ap.parse_args()
    src = cv2.imread(a.image, cv2.IMREAD_COLOR)
    if src is None:
        sys.exit(f"cannot read {a.image}")
    warn, missing = [], [k for k in ("isnet", "depth", "lama", "yunet") if not have(k)]
    ih, iw = src.shape[:2]
    tw, th = (int(v) for v in a.target.lower().split("x"))
    if tw > th and iw < ih * 1.2:
        warn.append(f"{iw}x{ih} is not a wide picture: a {tw}x{th} video crops most of it away (make it 16:9)")
    if tw < th and iw > ih * 0.75:
        warn.append(f"{iw}x{ih} is not a tall picture: a 9:16 video crops most of it away (make it 9:16)")
    if ih < a.min_height:      # Lanczos + a light unsharp keeps ink lines crisp enough for a 1.7x close-up
        k = a.min_height / ih
        src = cv2.resize(src, (int(round(iw * k)), a.min_height), interpolation=cv2.INTER_LANCZOS4)
        src = cv2.addWeighted(src, 1.35, cv2.GaussianBlur(src, (0, 0), 1.4), -0.35, 0)
    os.makedirs(a.out, exist_ok=True)
    bgr = src
    rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
    h, w = rgb.shape[:2]
    d = depth(rgb)
    if a.no_char or (not a.keep_mask and not have(a.model) and not have("isnet")):
        m = np.zeros((h, w), np.float32)
    elif a.keep_mask:
        m = cv2.resize(cv2.imread(a.keep_mask, cv2.IMREAD_GRAYSCALE), (w, h)).astype(np.float32) / 255
    else:
        model = a.model if have(a.model) else "isnet"
        m = cut_mask(rgb, model)
        solid = float((m > 0.65).sum()) / max(1.0, float((m > 0.2).sum()))
        if model == "isnet" and solid < 0.6 and have("birefnet"):
            m2 = cut_mask(rgb, "birefnet")      # a patchy cut-out (small figure, bright sky) leaves a ghost: try BiRefNet
            s2 = float((m2 > 0.65).sum()) / max(1.0, float((m2 > 0.2).sum()))
            if s2 > solid:
                m = m2
        if (m > 0.5).mean() > 0.8:
            warn.append(f"the cut-out covers {(m > 0.5).mean():.0%} of the picture: fine for a big close-up; for a crowd "
                        "or a close prop give the shot \"nochar\": true")
    alpha = cv2.GaussianBlur(np.clip((m - 0.35) / 0.3, 0, 1), (0, 0), 0.8)
    hasChar = float((alpha > 0.5).sum()) > 200
    if hasChar:
        char = np.dstack([bgr, (alpha * 255).astype(np.uint8)])
        cv2.imwrite(os.path.join(a.out, "char.webp"), char, [cv2.IMWRITE_WEBP_QUALITY, 94])
        hole = cv2.dilate((m > 0.2).astype(np.float32), np.ones((25, 25), np.uint8))
        plate = fill(bgr, hole)
        h2 = cv2.dilate(hole, np.ones((41, 41), np.uint8)) > 0     # the set behind: the far depth around the hole, spread in
        far = cv2.erode(d, np.ones((61, 61), np.uint8))
        sm = cv2.resize(far, (w // 8, h // 8), interpolation=cv2.INTER_AREA)
        hs = cv2.resize(h2.astype(np.uint8) * 255, (w // 8, h // 8), interpolation=cv2.INTER_NEAREST)
        sm = cv2.inpaint(sm, hs, 7, cv2.INPAINT_NS)
        sm = cv2.resize(cv2.GaussianBlur(sm, (0, 0), 3), (w, h), interpolation=cv2.INTER_CUBIC)
        k = cv2.GaussianBlur(h2.astype(np.float32), (0, 0), 12)
        pd = d * (1 - k) + sm * k
    else:
        plate, pd = bgr, d
    cv2.imwrite(os.path.join(a.out, "plate.jpg"), plate, [cv2.IMWRITE_JPEG_QUALITY, 93])
    cv2.imwrite(os.path.join(a.out, "full.jpg"), bgr, [cv2.IMWRITE_JPEG_QUALITY, 93])
    for nm, dd in (("depth8.png", d), ("pdepth8.png", pd)):      # small smooth copies for the engine's meshes
        sm = cv2.GaussianBlur(cv2.resize(dd.astype(np.float32), (w // 4, h // 4), interpolation=cv2.INTER_AREA), (0, 0), 1.5)
        cv2.imwrite(os.path.join(a.out, nm), (np.clip(sm, 0, 1) * 255).astype(np.uint8))
    info = {"w": w, "h": h, "char": None, "faces": [], "missing": missing, "providers": USED, "warnings": warn}
    if hasChar:
        ys, xs = np.where(alpha > 0.5)
        info["char"] = {"x0": int(xs.min()), "x1": int(xs.max()), "y0": int(ys.min()), "y1": int(ys.max()),
                        "depth": float(np.median(d[alpha > 0.5])), "cx": float(xs.mean() / w), "cy": float(ys.mean() / h), "face": None}
        faces = find_faces(bgr)
        info["faces"] = faces
        if faces:
            info["char"]["face"] = faces[0][:2]
        elif (ys.max() - ys.min()) > 0.75 * h:
            info["char"]["face"] = [float(xs.mean() / w), 0.4]
    else:
        faces = find_faces(bgr)        # a landscape still has a face to aim at sometimes (a portrait with no cut-out)
        info["faces"] = faces
    json.dump(info, open(os.path.join(a.out, "layers.json"), "w"), indent=1)
    print(json.dumps({k: info[k] for k in ("w", "h", "missing", "providers", "warnings")} | {"char": bool(info["char"]), "faces": len(info["faces"])}))


if __name__ == "__main__":
    main()
