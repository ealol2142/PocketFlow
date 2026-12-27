"""Verify one ARM build and assemble the installers supported by the tag."""

import io
import re
import subprocess
import sys
import tarfile
import zipfile
from hashlib import sha256
from pathlib import Path
from string import Template

from pack import launcher as render_launcher

TEMPLATES = Path(__file__).with_name("templates")
ARM_SOFT_FLOAT = 0x200
ARM_HARD_FLOAT = 0x400


def read_programs(path):
    app = path.read_bytes()
    start = app.index(b"\x1f\x8b\x08")
    launcher = app[:start]
    subprocess.run(["sh", "-n"], input=launcher, check=True)
    first_line = len(launcher.splitlines()) + 1
    if f"tail -n +{first_line} ".encode() not in launcher:
        raise ValueError("Incorrect payload offset")
    with tarfile.open(fileobj=io.BytesIO(app[start:]), mode="r:gz") as archive:
        if archive.getnames() != ["PocketFlowUI.app", "server"]:
            raise ValueError("Unexpected device payload")
        programs = {}
        for member in archive:
            if not member.isfile() or member.mode != 0o700:
                raise ValueError(f"Invalid device file: {member.name}")
            data = archive.extractfile(member).read()
            if (
                len(data) < 52  # ELF32 header
                or data[:7] != b"\x7fELF\x01\x01\x01"
                or data[18:20] != b"\x28\x00"
            ):
                raise ValueError(f"Invalid ARM executable: {member.name}")
            programs[member.name] = data
    return programs


def release_notes(source, tag, with_installer, with_market):
    if with_installer:
        readme = (source / "README.md").read_text()
        install = readme.split("## Install\n", 1)[1].split("## Connect\n", 1)[0].strip()
    else:
        install = (TEMPLATES / "legacy-install.md").read_text().strip()
    install = install.replace("/releases/latest/download/", f"/releases/download/{tag}/")
    install = install.replace("/downloads/PocketFlow.", f"/downloads/{tag}/PocketFlow.")
    checks = "the installer, standalone app" if with_installer else "the app"
    checks += ", Wi-Fi ZIP and PB Community Market ZIP" if with_market else " and Wi-Fi ZIP"
    changelog = source / "docs" / "releases" / f"{tag}.md"
    changes = (
        changelog.read_text().strip()
        if changelog.is_file()
        else (
            "Browse and transfer books over Wi-Fi, edit EPUB metadata and covers, "
            "and convert documents to EPUB with optional English and Russian OCR."
        )
    )
    template = Template((TEMPLATES / "release.md").read_text())
    return template.substitute(tag=tag, changes=changes, install=install, checks=checks)


def write_entry(archive, name, data, *, executable=False):
    entry = zipfile.ZipInfo(name)
    entry.create_system = 3  # Unix file modes even when packaging on another platform.
    entry.external_attr = (0o100755 if executable else 0o100644) << 16
    archive.writestr(entry, data, compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)


def add_licenses(archive, source):
    write_entry(archive, "THIRD_PARTY.md", (source / "THIRD_PARTY.md").read_bytes())
    for path in sorted(source.rglob("*")):
        if path.is_file() and ("LICENSE" in path.name or "THIRD-PARTY-NOTICES" in path.name):
            write_entry(archive, path.relative_to(source).as_posix(), path.read_bytes())


def market_bundle(source, output, programs):
    # The catalog detects the Allwinner platform from the unpacked ARM soft-float UI.
    # The Go server may leave both ABI bits unset in ELF32 e_flags.
    flags = {name: int.from_bytes(data[36:40], "little") for name, data in programs.items()}
    if not flags["PocketFlowUI.app"] & ARM_SOFT_FLOAT or any(
        value & ARM_HARD_FLOAT for value in flags.values()
    ):
        raise ValueError("Expected Allwinner soft-float programs for PB Community Market")
    script = render_launcher(source / "build", market=True)
    subprocess.run(["sh", "-n"], input=script, check=True)
    files = {
        "applications/PocketFlow.app": script,
        "applications/.pocketflow/ui": programs["PocketFlowUI.app"],
        "applications/.pocketflow/server": programs["server"],
    }
    bundle = output / "PocketFlow-PocketBook-Market.zip"
    with zipfile.ZipFile(bundle, "w") as z:
        for name, data in files.items():
            write_entry(z, name, data, executable=True)
        add_licenses(z, source)
    with zipfile.ZipFile(bundle) as z:
        if z.testzip() or any(
            z.read(name) != data or z.getinfo(name).external_attr >> 16 != 0o100755
            for name, data in files.items()
        ):
            raise ValueError("Damaged PB Community Market package")
    return bundle


def wifi_bundle(source, output, app, pbi, notes):
    bundle = output / "PocketFlow-WiFi.zip"
    helper = "PocketFlow-WiFi.command"
    with zipfile.ZipFile(bundle, "w", zipfile.ZIP_DEFLATED) as z:
        z.write(app, app.name)
        if pbi is not None:
            z.write(pbi, pbi.name, compress_type=zipfile.ZIP_STORED)
        z.write(source / helper, helper)
        z.writestr("INSTALL.md", notes)
        add_licenses(z, source)
    with zipfile.ZipFile(bundle) as z:
        if pbi is not None and z.read(pbi.name) != pbi.read_bytes():
            raise ValueError("Damaged PBI installer")
        if (
            z.testzip()
            or z.read(app.name) != app.read_bytes()
            or not (z.getinfo(helper).external_attr >> 16 & 0o111)
        ):
            raise ValueError("Damaged Wi-Fi package")
    return bundle


def package(source, tag, output):
    version = re.fullmatch(r"v(\d+\.\d+\.\d+)", tag)
    if not version or f'const version = "{version[1]}"' not in (source / "server.go").read_text():
        raise ValueError("Tag must match the version in server.go")

    app = output / "PocketFlow.app"
    programs = read_programs(app)

    # Rebuilding an older tag must use only the installers supported by that tag.
    builder = source / "build" / "pbi.py"
    with_installer = builder.is_file()
    with_market = (source / "build" / "templates" / "market.sh").is_file()
    notes = release_notes(source, tag, with_installer, with_market)
    assets = [app]
    pbi = None
    if with_installer:
        # Older tags link to the downloads branch. Both forms must pin the tag.
        if not any(link in notes for link in (
            f"/releases/download/{tag}/PocketFlow.pbi",
            f"/downloads/{tag}/PocketFlow.pbi",
        )):
            raise ValueError("Missing versioned installer link")
        subprocess.run([sys.executable, str(builder), str(app), version[1]], check=True)
        pbi = app.with_suffix(".pbi")
        assets.append(pbi)
    assets.append(wifi_bundle(source, output, app, pbi, notes))
    if with_market:
        assets.append(market_bundle(source, output, programs))
    (output / "notes.md").write_text(notes)
    (output / "SHA256SUMS").write_text(
        "".join(f"{sha256(item.read_bytes()).hexdigest()}  {item.name}\n" for item in assets)
    )


if __name__ == "__main__":
    package(Path(sys.argv[1]), sys.argv[2], Path(sys.argv[3]))
