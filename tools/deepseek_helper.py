#!/usr/bin/env python3
"""
deepseek_helper.py: hand a text job to DeepSeek V4.1 Flash and get the text back (stdlib only).

  python3 tools/deepseek_helper.py "task" [--file PATH ...] [--system TEXT] [--out PATH]
  python3 tools/deepseek_helper.py --check

Needs GDG_BRIDGE_URL and GDG_BRIDGE_TOKEN in the environment; without them it does nothing.
DeepSeek sees only the text you send. Check its work before use.
"""
from __future__ import annotations

import json
import os
import sys
import urllib.error
import urllib.request


def call(body: dict) -> dict:
    url = os.environ.get("GDG_BRIDGE_URL", "").strip().rstrip("/")
    token = os.environ.get("GDG_BRIDGE_TOKEN", "").strip()
    if not url.startswith("https://") or not token:
        sys.exit("ERROR: GDG_BRIDGE_URL or GDG_BRIDGE_TOKEN is not set in this environment.")
    req = urllib.request.Request(
        f"{url}/deepseek", data=json.dumps(body).encode("utf-8"), method="POST",
        headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json",
                 "User-Agent": "deepseek-helper/1.0"})
    try:
        with urllib.request.urlopen(req, timeout=95) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        sys.exit(f"BRIDGE HTTP {e.code}: {e.read().decode('utf-8', errors='ignore')[:300]}")
    except Exception as e:
        sys.exit(f"BRIDGE ERROR: {type(e).__name__}: {e}")


def run(task: str, system: str = "") -> str:
    data = call({"task": task, "system": system})
    while data.get("phase") == "running":
        print("[DeepSeek is still working]", file=sys.stderr)
        data = call({"job": data["job"]})
    if data.get("stderr"):
        print(data["stderr"].rstrip(), file=sys.stderr)
    if data.get("exit_code"):
        sys.exit(1)
    if data.get("truncated"):
        print("WARNING: the answer was cut off at 512 KB", file=sys.stderr)
    return data.get("stdout", "").rstrip("\n")


def main() -> int:
    a = sys.argv[1:]
    if not a or a[0] in ("-h", "--help"):
        print(__doc__)
        return 2
    if a == ["--check"]:
        ok = "READY" in run("Reply with the single word READY.")
        print("DeepSeek answering:", ok)
        return 0 if ok else 1
    words, files, system, out = [], [], "", ""
    i = 0
    while i < len(a):
        if a[i] in ("--file", "--system", "--out"):
            if i + 1 >= len(a):
                sys.exit(f"{a[i]} needs a value")
            if a[i] == "--file":
                files.append(a[i + 1])
            elif a[i] == "--system":
                system = a[i + 1]
            else:
                out = a[i + 1]
            i += 2
        else:
            words.append(a[i])
            i += 1
    task = " ".join(words)
    for f in files:
        try:
            with open(f, encoding="utf-8") as fh:
                task += f'\n\n<file name="{os.path.basename(f)}">\n{fh.read()}\n</file>'
        except UnicodeDecodeError:
            sys.exit(f"{f} is not a text file: convert it to text first")
        except OSError as e:
            sys.exit(f"cannot read {f}: {e.strerror}")
    answer = run(task, system)
    if out:
        with open(out, "w", encoding="utf-8") as fh:
            fh.write(answer + "\n")
        print(f"written: {out} ({len(answer)} characters)")
    else:
        print(answer)
    return 0


if __name__ == "__main__":
    sys.exit(main())
