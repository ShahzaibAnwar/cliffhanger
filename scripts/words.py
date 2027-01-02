#!/usr/bin/env python3
"""The word list: how the voice should say a word, kept once and used in every new voiceover.

  python words.py add <word> <spelling for the voice> [--lang ur] [--workspace DIR]     e.g.  add قبض قَبْض
  python words.py remove <word> [--lang ur]
  python words.py list [--lang ur]
  python words.py learn <folder> [--lang ur] [--save]    collect the marked words your projects already use (vo_tts);
                                                         words with two readings are never saved
  python words.py try "<line>" [--lang ur]               what the voice would read

Lists, the later one wins: scripts/words.json (shipped) → <skill>/pronunciation.json (yours, not published) →
pronunciation.json beside the project or one folder up. The captions keep the written word: only the voice's text changes,
and a word you already marked yourself (zer, zabar, pesh…) in vo_tts is never touched. Names and English too:
  add HIV "H I V" --lang en      (--lang all: every language)
"""
import json
import os
import re
import sys

SKILL_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MARKS = "\u064B-\u0652\u0670"
TOKEN = re.compile(r"[\w" + MARKS + r"'’]+", re.UNICODE)


def strip_marks(w):
    return re.sub("[" + MARKS + "]", "", w)


def _read(p):
    try:
        return json.load(open(p, encoding="utf-8-sig"))
    except FileNotFoundError:
        return {}
    except ValueError as e:
        print(f"! {p} is not valid JSON, so its words are not used ({e})", file=sys.stderr)
        return {}


def mine():
    return os.environ.get("CLIFFHANGER_WORDS") or os.path.join(SKILL_DIR, "pronunciation.json")


def load(lang, proj=None):
    files = [os.path.join(SKILL_DIR, "scripts", "words.json"), mine()]
    if proj:
        p = os.path.abspath(proj)
        files += [os.path.join(os.path.dirname(p), "pronunciation.json"), os.path.join(p, "pronunciation.json")]
    out = {}
    for f in files:
        d = _read(f)
        for k in ("all", (lang or "")[:2].lower()):
            out.update(d.get(k) or {})
    return {k: v for k, v in out.items() if v}            # "" switches a shipped word off


def respell(text, table):
    """→ (text for the voice, [words changed]). Whole words only; words that already carry marks stay as written."""
    done = []

    def one(m):
        w = m.group(0)
        if re.search("[" + MARKS + "]", w):
            return w
        v = table.get(w)
        if v is None and w.isascii():
            v = next((table[k] for k in table if k.lower() == w.lower() and not w.islower()), None)
        if not v or v == w:
            return w
        done.append(w)
        return v

    return TOKEN.sub(one, text), done


def learn(folder, lang):
    seen = {}
    for root, dirs, names in os.walk(folder):
        dirs[:] = [d for d in dirs if d not in ("node_modules", "art", "out", "raw", "images", "build", "draft", "first_takes") and not d.startswith(".")]
        for n in names:
            if n != "reel.json" and not n.endswith(".lines.json"):
                continue
            d = _read(os.path.join(root, n))
            for s in d.get("scenes", []) if isinstance(d, dict) else []:
                for y in TOKEN.findall(str(s.get("vo_tts") or s.get("vo") or "")):
                    x = strip_marks(y)
                    if x != y and len(x) > 1:
                        seen.setdefault(x, {}).setdefault(y, 0)
                        seen[x][y] += 1
    return {w: max(v, key=v.get) for w, v in seen.items() if len(v) == 1}, {w: v for w, v in seen.items() if len(v) > 1}


def main():
    for s in (sys.stdout, sys.stderr):
        try:
            s.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass
    a = sys.argv[1:]
    opt = lambda n, d=None: a[a.index(n) + 1] if n in a and a.index(n) + 1 < len(a) else d
    lang, ws = opt("--lang", "ur"), opt("--workspace")
    skip = {x for n in ("--lang", "--workspace") if n in a for x in (a.index(n), a.index(n) + 1)}
    pos = [x for i, x in enumerate(a) if i not in skip and not x.startswith("--")]
    cmd = pos[0] if pos else ""
    f = os.path.join(ws, "pronunciation.json") if ws else mine()

    def write(change):
        d = _read(f)
        change(d.setdefault(lang, {}))
        json.dump(d, open(f, "w", encoding="utf-8"), ensure_ascii=False, indent=1, sort_keys=True)

    if cmd == "add" and len(pos) == 3:
        write(lambda t: t.__setitem__(pos[1], pos[2]))
        print(f"{pos[1]} → {pos[2]} ({lang}), used from the next voiceover on: {f}")
    elif cmd == "remove" and len(pos) == 2:
        write(lambda t: t.__setitem__(pos[1], ""))
        print(f"{pos[1]} is read as written again ({lang})")
    elif cmd == "list":
        t = load(lang)
        print("\n".join(f"{k} → {v}" for k, v in sorted(t.items())) + f"\n{len(t)} word(s), {lang}")
    elif cmd == "learn" and len(pos) == 2:
        good, unsure = learn(pos[1], lang)
        known = load(lang)
        two = set(_read(os.path.join(SKILL_DIR, "scripts", "words.json")).get("_two_readings", "").split())      # کیا kya / kiya, ہوا hua / hawa
        skipped = sorted(k for k in good if k in two)
        new = {k: v for k, v in good.items() if k not in known and k not in two}
        for k, v in sorted(new.items()):
            print(f"{k} → {v}")
        for k, v in sorted(unsure.items()):
            print(f"? {k}: {' / '.join(v)} (spelled in more than one way: not saved)")
        if skipped:
            print("two readings, mark them in the line itself: " + " ".join(skipped))
        if "--save" in a and new:
            write(lambda t: t.update(new))
        print(f"{len(new)} new word(s){' saved' if '--save' in a and new else ''}, {len(unsure)} with more than one spelling")
    elif cmd == "try" and len(pos) == 2:
        print(respell(pos[1], load(lang))[0])
    else:
        print(__doc__)
        sys.exit(1)


if __name__ == "__main__":
    main()
