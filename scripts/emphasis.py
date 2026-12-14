"""Emphasis pass: a short breath before the key numbers of a script, and those numbers said a little slower.
Works on the voiced clips (ElevenLabs or Edge alike), using their word timings, so it needs no special voice markup.

    python emphasis.py <project> [pause=0.2] [slow=0.87]

Which words: in the hook (the first scene) and in every scene marked "reveal", "climax" or "rehook", the numbers
(digits, or words like "eighteen hundred", with a unit right after: "metres", "years", "percent"), at most two per
scene. A scene's "stress": ["word", ...] picks the words itself (any language); "stress": false leaves the scene alone.
reel.json "voice": {"emphasis": false} (or settings voice.emphasis) turns the pass off; voiceover.py runs it after the
pacing pass.
Idempotent: each clip records what was done in build/timings.json ("emph") and the clip before emphasis is kept in
build/vo_pre_emph/, so changing the words or the numbers redoes it from that copy, never on top of itself."""
import hashlib, json, os, re, shutil, subprocess, sys, unicodedata
for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

NUMW = set(("zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen "
            "eighteen nineteen twenty thirty forty fifty sixty seventy eighty ninety hundred thousand million billion trillion "
            "half dozen").split())
UNITS = set(("metres meters metre meter m km kilometres kilometers miles feet foot ft years year days hours minutes seconds "
             "degrees percent % times kilos kilograms tonnes tons pounds people species").split())
DIGIT = re.compile(r"[0-9٠-٩۰-۹०-९]")


# Hindi and Urdu number words, shared with hooks.mjs. Ambiguous ones (ek "a", do "give", so "sleep") count only
# inside a run of numbers ("ek sau", "do hazaar"), never alone.
try:
    _NW = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "numwords.json"), encoding="utf-8"))
except Exception:
    _NW = {"num": {}, "ambig": {}, "scale": {}, "units": {}}
_set = lambda k: set(unicodedata.normalize("NFC", w) for l in _NW.get(k, {}).values() for w in l.split())
NUMW |= _set("num") | _set("scale")
AMBIG = _set("ambig") | {"one", "half", "zero"}
NUMW |= AMBIG
UNITS |= _set("units")


def norm(w):
    # keep Devanagari and Arabic-script vowel signs (\w alone drops them: "पैंतीस" became "पतस")
    w = unicodedata.normalize("NFC", str(w).lower())
    return re.sub(r"[^\w\u0900-\u097F\u0600-\u06FF\u0750-\u077F%\-]+", "", w).replace("-", " ").strip()


def is_num(w):
    n = norm(w)
    return bool(DIGIT.search(n)) or (n and all(p in NUMW for p in n.split()))


def spans_for(scene, words, first):
    """[(i0, i1)] word index ranges to stress in this scene."""
    st = scene.get("stress")
    if st is False:
        return []
    if isinstance(st, list) and st:
        want = [norm(x) for x in st]
        out = []
        for i, w in enumerate(words):
            if norm(w["w"]) in want:
                out.append((i, i))
        return out[:3]
    if not (first or scene.get("reveal") or scene.get("climax") or scene.get("rehook")):
        return []
    out, i = [], 0
    while i < len(words) and len(out) < 2:
        if is_num(words[i]["w"]):
            j = i
            while j + 1 < len(words) and (is_num(words[j + 1]["w"]) or norm(words[j + 1]["w"]) in ("and",) and j + 2 < len(words) and is_num(words[j + 2]["w"])):
                j += 1
            if j + 1 < len(words) and norm(words[j + 1]["w"]) in UNITS:
                j += 1
            if not (i == j and norm(words[i]["w"]) in AMBIG):   # a lone "one" / "ek" / "so" is not a key number
                out.append((i, j))
            i = j + 1
        else:
            i += 1
    return out


def dur_of(p):
    return float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", p],
                                capture_output=True, text=True).stdout)


def sha(p):
    return hashlib.sha1(open(p, "rb").read()).hexdigest()[:16]


def emphasize(proj, pause=0.2, slow=0.87, quiet=False):
    tp = os.path.join(proj, "build", "timings.json")
    rp = os.path.join(proj, "reel.json")
    if not os.path.exists(tp) or not os.path.exists(rp):
        sys.exit("no build/timings.json or reel.json: run voiceover.py first")
    T = json.load(open(tp, encoding="utf-8"))
    reel = json.load(open(rp, encoding="utf-8-sig"))
    scenes = [s for s in reel.get("scenes", []) if (s.get("vo") or "").strip()]
    pre_dir = os.path.join(proj, "build", "vo_pre_emph")
    os.makedirs(pre_dir, exist_ok=True)
    done = 0
    for k, s in enumerate(scenes):
        sid = s.get("id")
        sc = T["scenes"].get(sid)
        if not sc or not sc.get("file") or not sc.get("words"):
            continue
        mp3 = os.path.join(proj, sc["file"])
        if not os.path.exists(mp3):
            continue
        pre = os.path.join(pre_dir, os.path.basename(mp3))
        prej = pre + ".json"
        cur = sha(mp3)
        mark = sc.get("emph") or {}
        ours = mark.get("out") == cur and os.path.exists(pre) and os.path.exists(prej)
        if not ours:                                   # a fresh clip (new voice or new pacing): this is the input now
            shutil.copy(mp3, pre)
            json.dump({"words": sc["words"], "duration": sc["duration"]}, open(prej, "w", encoding="utf-8"), ensure_ascii=False)
        base = json.load(open(prej, encoding="utf-8"))
        words = base["words"]
        spans = spans_for(s, words, k == 0)
        sig = json.loads(json.dumps([spans, pause, slow, [words[a]["w"] for a, _ in spans]]))   # as it reads back from timings.json
        if ours and mark.get("sig") == sig:
            continue
        if not spans:
            if ours:                                   # emphasis taken away: put the clip back
                shutil.copy(pre, mp3)
                sc["words"], sc["duration"] = base["words"], base["duration"]
            sc.pop("emph", None)
            continue
        D = dur_of(pre)
        # pieces of the source timeline: (a, b, tempo) and pauses (None, length, None)
        pieces, cur_t = [], 0.0
        for a_i, b_i in spans:
            a = max(cur_t, words[a_i]["s"] - 0.02)
            b = min(D, words[b_i]["e"] + 0.03)
            gap = words[a_i]["s"] - (words[a_i - 1]["e"] if a_i > 0 else 0.0)
            if a > cur_t:
                pieces.append((cur_t, a, 1.0))
            if gap < pause + 0.05:                     # already a natural breath there: don't add another
                pieces.append((None, round(pause, 3), None))
            pieces.append((a, b, slow))
            cur_t = b
        if D - cur_t > 0.001:
            pieces.append((cur_t, D, 1.0))
        fc, labels = [], []
        for i, (a, b, tempo) in enumerate(pieces):
            if a is None:
                fc.append(f"anullsrc=r=44100:cl=mono,atrim=0:{b:.3f}[p{i}]")
            else:
                f = f"[0:a]atrim={a:.4f}:{b:.4f},asetpts=PTS-STARTPTS,aresample=44100,aformat=channel_layouts=mono"
                if tempo != 1.0:
                    f += f",atempo={tempo:.4f}"
                fc.append(f + f"[p{i}]")
            labels.append(f"[p{i}]")
        fc.append("".join(labels) + f"concat=n={len(pieces)}:v=0:a=1[out]")
        tmp = mp3 + ".tmp.mp3"
        subprocess.run(["ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-i", pre, "-filter_complex", ";".join(fc),
                        "-map", "[out]", "-c:a", "libmp3lame", "-b:a", "160k", tmp], check=True)
        os.replace(tmp, mp3)

        def remap(t):                                  # a pause counts only once its piece is reached
            out = 0.0
            for a, b, tempo in pieces:
                if a is None:
                    out += b
                    continue
                if t < a:
                    return out
                if t <= b:
                    return out + (t - a) / tempo
                out += (b - a) / tempo
            return out
        sc["words"] = [{"w": w["w"], "s": round(remap(w["s"]), 3), "e": round(remap(w["e"]), 3)} for w in words]
        sc["duration"] = round(dur_of(mp3), 3)
        sc["emph"] = {"sig": sig, "out": sha(mp3)}
        done += 1
        if not quiet:
            said = ", ".join(" ".join(w["w"] for w in words[a:b + 1]) for a, b in spans)
            print(f"  {sid}: stressed {said}  ({base['duration']:.2f}s -> {sc['duration']:.2f}s)")
    json.dump(T, open(tp, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(f"emphasis: {done} clip(s) changed (a {pause}s breath before key numbers, said at {slow}x)")
    return done


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print(__doc__)
        sys.exit(0)
    a = sys.argv[1:]
    emphasize(a[0], float(a[1]) if len(a) > 1 else 0.2, float(a[2]) if len(a) > 2 else 0.87)
