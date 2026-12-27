"""Test the same manifest that GitHub returns after a release upload."""
import json
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

script = Path(__file__).resolve().parents[2] / "build" / "verify_upload.py"
with TemporaryDirectory() as folder:
    artifact = Path(folder) / "PocketFlow.pbi"
    artifact.write_bytes(b"abc")
    uploaded = {
        "name": artifact.name, "state": "uploaded", "size": 3,
        "digest": "sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    }
    def verify(assets):
        return subprocess.run(
            [sys.executable, script, artifact.name], input=json.dumps(assets),
            capture_output=True, text=True, cwd=folder, check=False
        )

    good = verify([uploaded])
    assert good.returncode == 0, good.stderr
    for bad in ([], [dict(uploaded, name="other")], [dict(uploaded, size=1)],
                [dict(uploaded, state="starter")], [dict(uploaded, digest=None)]):
        assert verify(bad).returncode != 0, bad
    artifact.write_bytes(b"def")
    assert verify([uploaded]).returncode != 0, "Different bytes with identical length passed"
