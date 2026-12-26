"""Package an ARM build with the tagged helper, licenses and Wi-Fi instructions."""

import io
import re
import subprocess
import sys
import tarfile
import zipfile
from hashlib import sha256
from pathlib import Path
from string import Template

TEMPLATES = Path(__file__).with_name("templates")


def check_app(path):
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
        for member in archive:
            header = archive.extractfile(member).read(20)
            if (
                member.mode != 0o700
                or header[:7] != b"\x7fELF\x01\x01\x01"
                or header[18:20] != b"\x28\x00"
            ):
                raise ValueError(f"Invalid ARM executable: {member.name}")


def release_notes(source, tag, with_installer):
    if with_installer:
        readme = (source / "README.md").read_text()
        install = readme.split("## Install\n", 1)[1].split("## Connect\n", 1)[0].strip()
    else:
        install = (TEMPLATES / "legacy-install.md").read_text().strip()
    install = install.replace("/releases/latest/download/", f"/releases/download/{tag}/")
    install = install.replace("/downloads/PocketFlow.", f"/downloads/{tag}/PocketFlow.")
    checks = (
        "the installer, standalone app and Wi-Fi ZIP" if with_installer else "the app and Wi-Fi ZIP"
    )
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


def wifi_bundle(source, output, app, pbi, notes):
    bundle = output / "PocketFlow-WiFi.zip"
    helper = "PocketFlow-WiFi.command"
    with zipfile.ZipFile(bundle, "w", zipfile.ZIP_DEFLATED) as z:
        z.write(app, app.name)
        if pbi is not None:
            z.write(pbi, pbi.name, compress_type=zipfile.ZIP_STORED)
        z.write(source / helper, helper)
        z.writestr("INSTALL.md", notes)
        z.write(source / "THIRD_PARTY.md", "THIRD_PARTY.md")
        for path in sorted(source.rglob("*")):
            if path.is_file() and ("LICENSE" in path.name or "THIRD-PARTY-NOTICES" in path.name):
                z.write(path, path.relative_to(source))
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
    check_app(app)

    # Rebuilding an older tag must use only the installers supported by that tag.
    builder = source / "build" / "pbi.py"
    with_installer = builder.is_file()
    notes = release_notes(source, tag, with_installer)
    assets = [app]
    pbi = None
    if with_installer:
        if f"/downloads/{tag}/PocketFlow.pbi" not in notes:
            raise ValueError("Missing versioned installer link")
        subprocess.run([sys.executable, str(builder), str(app), version[1]], check=True)
        pbi = app.with_suffix(".pbi")
        assets.append(pbi)
    assets.append(wifi_bundle(source, output, app, pbi, notes))
    (output / "notes.md").write_text(notes)
    (output / "SHA256SUMS").write_text(
        "".join(f"{sha256(item.read_bytes()).hexdigest()}  {item.name}\n" for item in assets)
    )


if __name__ == "__main__":
    package(Path(sys.argv[1]), sys.argv[2], Path(sys.argv[3]))
