"""Exercise tag packaging using synthetic ARM headers and a disposable library."""

import runpy
import zipfile
from pathlib import Path
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[2]
pack = runpy.run_path(str(ROOT / "build" / "pack.py"))["pack"]
package = runpy.run_path(str(ROOT / "build" / "release.py"))["package"]


def check_package(with_installer):
    with TemporaryDirectory() as folder:
        source = Path(folder) / "source"
        dist = Path(folder) / "dist"
        source.mkdir()
        dist.mkdir()
        (source / "server.go").write_text('const version = "1.2.3"')
        (source / "LICENSE").write_text("license")
        (source / "THIRD_PARTY.md").write_text("credits")
        helper = source / "PocketFlow-WiFi.command"
        helper.write_text("#!/usr/bin/env python3")
        helper.chmod(0o755)
        if with_installer:
            (source / "build").mkdir()
            (source / "build" / "pbi.py").write_bytes((ROOT / "build" / "pbi.py").read_bytes())
            (source / "README.md").write_text(
                "## Install\n[Install](/downloads/PocketFlow.pbi)\n## Connect\nSkip this part"
            )
        changes = source / "docs" / "releases" / "v1.2.3.md"
        changes.parent.mkdir(parents=True)
        changes.write_text("Keep `$HOME` and `{tag}` literal")
        elf = Path(folder) / "mock"
        elf.write_bytes(b"\x7fELF\x01\x01\x01" + bytes(11) + b"\x28\x00")
        app = dist / "PocketFlow.app"
        pack(elf, elf, app)
        package(source, "v1.2.3", dist)
        notes = (dist / "notes.md").read_text()
        assert f"/downloads/v1.2.3/PocketFlow.{'pbi' if with_installer else 'app'}" in notes
        assert changes.read_text() in notes and "Skip this part" not in notes
        with zipfile.ZipFile(dist / "PocketFlow-WiFi.zip") as bundle:
            assert ("PocketFlow.pbi" in bundle.namelist()) == with_installer
            assert bundle.read("INSTALL.md").decode() == notes
            assert bundle.read("LICENSE") == b"license"
        hashes = (dist / "SHA256SUMS").read_text().splitlines()
        assert len(hashes) == (3 if with_installer else 2)


check_package(with_installer=True)
check_package(with_installer=False)
