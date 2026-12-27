"""Verify published release assets via GitHub metadata without creating downloads."""

import json
import sys
from hashlib import sha256
from pathlib import Path


def verify_upload(assets, files):
    uploaded = {item["name"]: item for item in assets if item["state"] == "uploaded"}
    for file in files:
        remote = uploaded.get(file.name)
        if remote is None or remote.get("size") != file.stat().st_size:
            raise ValueError(f"Missing or incomplete upload: {file.name}")
        if remote.get("digest") != "sha256:" + sha256(file.read_bytes()).hexdigest():
            raise ValueError(f"Unexpected GitHub digest for {file.name}")


if __name__ == "__main__":
    verify_upload(json.load(sys.stdin), map(Path, sys.argv[1:]))
