"""Exercise the standalone Wi-Fi helper without opening sockets or touching a reader."""

import re
import runpy
import shutil
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

source = Path(__file__).resolve().parents[2] / "PocketFlow-WiFi.command"
with TemporaryDirectory() as folder:
    helper = Path(folder).resolve() / source.name
    shutil.copyfile(source, helper)
    app = helper.with_name("PocketFlow.app")
    app.write_bytes(b"launcher")
    pbi = app.with_suffix(".pbi")
    for packaged in (False, True):
        if packaged:
            pbi.write_bytes(b"installer")
        api = runpy.run_path(str(helper))
        links = set(re.findall(r'href="([^"]+)"', api["PAGE"].decode()))
        expected = {
            "/PocketFlow.app",
            "/PFStart.app",
            "/PocketFlow-Icon.app",
            "/PocketFlow-RestoreIcon.app",
        }
        if packaged:
            expected.add("/PocketFlow.pbi")
        assert links == expected
        for link in links:
            content = api["download_content"](link)
            assert content == api["TOOLS"].get(link, pbi if link.endswith(".pbi") else app)
        for link in ("../book.pdf", "/PocketFlow.app/other", "/other", "/PocketFlow-WiFi.command"):
            assert api["download_content"](link) is None

    addresses = (
        "\nen1: flags\n    inet 192.0.2.1 netmask 0xffffff00\nen0: flags\n    inet 192.0.2.2\n"
    )
    interface = subprocess.CompletedProcess([], 0, stdout="  interface: en0\n")
    with (
        patch("subprocess.check_output", return_value=addresses),
        patch("subprocess.run", return_value=interface),
    ):
        assert api["network_address"]() == "192.0.2.2"
        interface.stdout = ""
        assert api["network_address"]() == "192.0.2.1"
