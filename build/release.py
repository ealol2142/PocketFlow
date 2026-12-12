"""Package an ARM build with the tagged helper, licenses and Wi-Fi instructions."""
from hashlib import sha256
from pathlib import Path
import io
import re
import subprocess
import sys
import tarfile
import zipfile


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
            if (member.mode != 0o700 or header[:7] != b"\x7fELF\x01\x01\x01"
                    or header[18:20] != b"\x28\x00"):
                raise ValueError(f"Invalid ARM executable: {member.name}")
    return app


def package(source, tag, output):
    version = re.fullmatch(r"v(\d+\.\d+\.\d+)", tag)
    if not version or f'const version = "{version[1]}"' not in (source / "server.go").read_text():
        raise ValueError("Tag must match the version in server.go")

    # Older tags may only have a standalone launcher.
    builder = source / "build" / "pbi.py"
    if builder.is_file():
        readme = (source / "README.md").read_text()
        install = readme.split("## Install\n", 1)[1].split("## Connect\n", 1)[0].strip()
    else:
        install = """On your reader, set the browser download folder to **Internal storage → applications**.
Save [PocketFlow.app](https://github.com/ealol2142/PocketFlow/raw/refs/heads/downloads/PocketFlow.app) there.
Open **Applications → User applications → PocketFlow**. Restart the reader if necessary.

For Wi-Fi installation from a Mac, unzip **PocketFlow-WiFi.zip**, run `python3 PocketFlow-WiFi.command` in that folder and open the displayed address in the reader browser. Stop the helper with Ctrl+C."""
    install = install.replace("/releases/latest/download/", f"/releases/download/{tag}/")
    install = install.replace("/downloads/PocketFlow.", f"/downloads/{tag}/PocketFlow.")
    checks = "the installer, standalone app and Wi-Fi ZIP" if builder.is_file() else "the app and Wi-Fi ZIP"
    changelog = source / "docs" / "releases" / f"{tag}.md"
    changes = changelog.read_text().strip() if changelog.is_file() else (
        "Browse and transfer books over Wi-Fi, edit EPUB metadata and covers, "
        "and convert documents to EPUB with optional English and Russian OCR."
    )
    notes = f"""PocketFlow {tag} for **PocketBook InkPad 3 Pro (PB740-2, B288)**. Target firmware 6.8.4521.

{changes}

Use a trusted network. Anyone who can reach the running server can read, change or delete files. Stop sharing when finished.

{install}

**Verification** · `SHA256SUMS` contains the SHA-256 digests of {checks}.
"""
    app = output / "PocketFlow.app"
    data = check_app(app)
    pbi = app.with_suffix(".pbi")
    if builder.is_file():
        subprocess.run([sys.executable, str(builder), str(app), version[1]], check=True)
        if f"/downloads/{tag}/PocketFlow.pbi" not in notes:
            raise ValueError("Missing versioned installer link")
    bundle = output / "PocketFlow-WiFi.zip"
    helper = "PocketFlow-WiFi.command"
    with zipfile.ZipFile(bundle, "w", zipfile.ZIP_DEFLATED) as z:
        z.write(app, app.name)
        if builder.is_file():
            z.write(pbi, pbi.name, compress_type=zipfile.ZIP_STORED)
        z.write(source / helper, helper)
        z.writestr("INSTALL.md", notes)
        z.write(source / "THIRD_PARTY.md", "THIRD_PARTY.md")
        for path in sorted(source.rglob("*")):
            if path.is_file() and ("LICENSE" in path.name or "THIRD-PARTY-NOTICES" in path.name):
                z.write(path, path.relative_to(source))
    with zipfile.ZipFile(bundle) as z:
        if builder.is_file() and z.read(pbi.name) != pbi.read_bytes():
            raise ValueError("Damaged PBI installer")
        if z.testzip() or z.read(app.name) != data or not (z.getinfo(helper).external_attr >> 16 & 0o111):
            raise ValueError("Damaged Wi-Fi package")
    (output / "notes.md").write_text(notes)
    assets = (app, pbi, bundle) if builder.is_file() else (app, bundle)
    (output / "SHA256SUMS").write_text("".join(
        f"{sha256(item.read_bytes()).hexdigest()}  {item.name}\n" for item in assets))


if __name__ == "__main__":
    package(Path(sys.argv[1]), sys.argv[2], Path(sys.argv[3]))
