"""Build the optional PocketBook installer from the same verified ARM .app."""

import re
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path
from tempfile import TemporaryDirectory

# Public format constant used by PocketBook's community installers, e.g.
# https://github.com/orontee/taranis/blob/main/scripts/generate_installer.sh
PBI_KEY = ">nD4Ar0CNc(#Gl/87A8q"
APPLICATIONS = "/mnt/ext1/applications"
LAUNCHER = "PocketFlow.app"
SETUP = "icons/pocketflow-setup.sh"
SETUP_BODY = f"""#!/bin/sh
exec /bin/sh {APPLICATIONS}/{LAUNCHER} --install-icon
""".encode("ascii")


def install_manifest(version):
    return f"""packageName=PocketFlow
packageVersion={version}
destDir={APPLICATIONS}/
destAction=install
execAfter={APPLICATIONS}/{SETUP}
""".encode("ascii")


def package(app, version):
    if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version):
        raise ValueError("Expected a numeric PocketFlow version")
    app = Path(app).resolve()
    prefix = b"#!/bin/sh\n# PocketFlow desktop icon"
    with app.open("rb") as source:
        header = source.read(len(prefix))
    if header != prefix:
        raise ValueError("A PocketFlow launcher with local icon support is required")
    target = app.with_suffix(".pbi")
    manifest = install_manifest(version)
    with TemporaryDirectory(dir=target.parent) as work:
        folder = Path(work)
        setup = folder / "sinstall" / SETUP
        setup.parent.mkdir(parents=True)
        setup.write_bytes(SETUP_BODY)
        setup.chmod(0o755)
        executable = folder / "sinstall" / LAUNCHER
        shutil.copyfile(app, executable)
        executable.chmod(0o755)
        (folder / "_scriptInstall").write_bytes(manifest)
        names = ["_scriptInstall", "sinstall/" + LAUNCHER, "sinstall/" + SETUP]
        # The stock installer reads classic ZIP encryption, not AES.
        built = folder / target.name
        subprocess.run(["zip", "-qX", "-P", PBI_KEY, built.name, *names], cwd=folder, check=True)
        with zipfile.ZipFile(built) as z:
            z.setpassword(PBI_KEY.encode("ascii"))
            if z.namelist() != names or any(not i.flag_bits & 1 for i in z.infolist()):
                raise ValueError("Invalid PBI layout")
            for name in names:
                if z.read(name) != (folder / name).read_bytes():
                    raise ValueError("PBI payload mismatch: " + name)
                if name.startswith("sinstall/") and not z.getinfo(name).external_attr >> 16 & 0o111:
                    raise ValueError("Missing executable bit: " + name)
        built.replace(target)
    return target


if __name__ == "__main__":
    print(package(sys.argv[1], sys.argv[2]))
