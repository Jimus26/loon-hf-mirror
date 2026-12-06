#!/usr/bin/env python3
import json
import os
import subprocess
import sys
import time
import urllib.request

REPO = sys.argv[1] if len(sys.argv) > 1 else "Youssofal/Qwen4-35B-A3B-MTPLX-Optimized-Quality"
BASE_DIR = os.path.expanduser("~/.mtplx/models")
DEST = sys.argv[2] if len(sys.argv) > 2 else os.path.join(BASE_DIR, REPO.replace("/", "--"))
TOKEN = os.environ.get("HF_TOKEN", "").strip()

headers = {"Authorization": f"Bearer {TOKEN}"} if TOKEN and TOKEN.isascii() else {}
req = urllib.request.Request(f"https://huggingface.co/api/models/{REPO}?blobs=true", headers=headers)
with urllib.request.urlopen(req, timeout=30) as resp:
    data = json.load(resp)

files = [
    (s["rfilename"], (s.get("lfs") or {}).get("size") or s.get("size") or 0)
    for s in data["siblings"]
]
os.makedirs(DEST, exist_ok=True)

for idx, (rel, expected) in enumerate(files, 1):
    out = os.path.join(DEST, rel)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    if os.path.exists(out) and expected > 0 and os.path.getsize(out) == expected:
        print(f"[{idx}/{len(files)}] 跳过已完成: {rel}")
        continue

    url = f"https://huggingface.co/{REPO}/resolve/main/{rel}"
    print(f"\n[{idx}/{len(files)}] 开始下载: {rel} ({expected / 1024 / 1024:.1f} MB)")
    while True:
        cmd = [
            "curl", "-fL", "-C", "-",
            "--http2",
            "--connect-timeout", "15",
            "--speed-limit", "50000", "--speed-time", "30",
            "-o", out, url,
        ]
        if headers:
            cmd[1:1] = ["-H", f"Authorization: Bearer {TOKEN}"]
        rc = subprocess.call(cmd)
        if rc == 0 and (expected == 0 or os.path.getsize(out) == expected):
            break
        print(f"  -> 断流或限速 (exit={rc})，3 秒后断点续传...")
        time.sleep(3)

print(f"\n全部 {len(files)} 个文件下载并校验完成！目录：{DEST}")
