"""Exercise tag packaging using synthetic ARM headers and a disposable library."""

import shutil
import sys
import zipfile
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "build"))
from pack import pack
from release import package

MARKET = "PocketFlow-PocketBook-Market.zip"


def check_package(with_installer, with_market=False, release_link=False):
    with TemporaryDirectory() as folder:
        source = Path(folder) / "source"
        dist = Path(folder) / "dist"
        source.mkdir()
        dist.mkdir()
        (source / "server.go").write_text('const version = "1.2.3"')
        (source / "LICENSE").write_text("license")
        (source / "THIRD_PARTY.md").write_text("credits")
        (source / "vendor").mkdir()
        (source / "vendor" / "LICENSE.txt").write_text("dependency")
        helper = source / "PocketFlow-WiFi.command"
        helper.write_text("#!/usr/bin/env python3")
        helper.chmod(0o755)
        if with_installer:
            (source / "build").mkdir()
            (source / "build" / "pbi.py").write_bytes((ROOT / "build" / "pbi.py").read_bytes())
            url = "/releases/latest/download/" if release_link else "/downloads/"
            (source / "README.md").write_text(
                f"## Install\n[Install]({url}PocketFlow.pbi)\n## Connect\nSkip this part"
            )
        if with_market:
            shutil.copytree(ROOT / "build" / "templates", source / "build" / "templates")
            launcher = (ROOT / "build" / "launcher.sh").read_text()
            (source / "build" / "launcher.sh").write_text(
                launcher.replace("umask 077", "# Tagged launcher\numask 077")
            )
        changes = source / "docs" / "releases" / "v1.2.3.md"
        changes.parent.mkdir(parents=True)
        changes.write_text("Keep `$HOME` and `{tag}` literal")
        elf = b"\x7fELF\x01\x01\x01" + bytes(11) + b"\x28\x00" + bytes(17)
        ui, server = Path(folder) / "ui", Path(folder) / "server"
        ui.write_bytes(elf + b"\x02" + bytes(14) + b"UI")
        server.write_bytes(elf + bytes(15) + b"Server")
        app = dist / "PocketFlow.app"
        pack(ui, server, app)
        package(source, "v1.2.3", dist)
        notes = (dist / "notes.md").read_text()
        if release_link:
            assert "/releases/download/v1.2.3/PocketFlow.pbi" in notes
            assert "/releases/latest/" not in notes
        else:
            assert f"/downloads/v1.2.3/PocketFlow.{'pbi' if with_installer else 'app'}" in notes
        assert changes.read_text() in notes and "Skip this part" not in notes
        docs = {"LICENSE", "THIRD_PARTY.md", "vendor/LICENSE.txt"}
        with zipfile.ZipFile(dist / "PocketFlow-WiFi.zip") as bundle:
            assert ("PocketFlow.pbi" in bundle.namelist()) == with_installer
            assert bundle.read("INSTALL.md").decode() == notes
            assert bundle.read(app.name) == app.read_bytes()
            assert all(bundle.read(name) == (source / name).read_bytes() for name in docs)
        expected = {app.name, "PocketFlow-WiFi.zip"}
        if with_installer:
            expected.add("PocketFlow.pbi")
        assert (dist / MARKET).exists() == with_market
        assert ("PB Community Market" in notes) == with_market
        if with_market:
            expected.add(MARKET)
            entry = "applications/PocketFlow.app"
            programs = {"applications/.pocketflow/ui": ui, "applications/.pocketflow/server": server}
            with zipfile.ZipFile(dist / MARKET) as bundle:
                assert sorted(bundle.namelist()) == sorted([entry, *programs, *docs])
                assert all(bundle.read(name) == (source / name).read_bytes() for name in docs)
                assert all(bundle.read(name) == path.read_bytes() for name, path in programs.items())
                script = bundle.read(entry).decode()
                assert script.startswith("#!/bin/sh\n") and "# Tagged launcher" in script
                assert "tail -n +" not in script and "@PAYLOAD@" not in script
                for info in bundle.infolist():
                    mode = 0o100644 if info.filename in docs else 0o100755
                    assert info.create_system == 3 and info.external_attr >> 16 == mode
        hashes = (dist / "SHA256SUMS").read_text().splitlines()
        assert sorted(hashes) == sorted(
            f"{sha256((dist / name).read_bytes()).hexdigest()}  {name}" for name in expected
        )
        if with_market:
            # A hard-float binary would make the catalog offer this ZIP on a different CPU.
            server.write_bytes(elf + b"\x04" + bytes(14))
            pack(ui, server, app)
            try:
                package(source, "v1.2.3", dist)
            except ValueError as error:
                assert "soft-float" in str(error)
            else:
                raise AssertionError("A mixed-ABI catalog ZIP must not be published")


check_package(with_installer=True, with_market=True, release_link=True)
check_package(with_installer=True)
check_package(with_installer=False)
