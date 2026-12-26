"""Render the shared PocketBook launcher and pack the standalone .app."""

import gzip
import sys
import tarfile
from pathlib import Path

BUILD = Path(__file__).resolve().parent
PROGRAMS = b"# @PROGRAMS@"
OFFSET = b"@PAYLOAD@"


def launcher(build=BUILD, *, market=False):
    header = (build / "launcher.sh").read_bytes()
    if not header.endswith(b"exit 0\n") or header.count(PROGRAMS) != 1:
        raise ValueError("Expected a complete launcher with one program loader")
    loader = build / "templates" / ("market.sh" if market else "standalone.sh")
    header = header.replace(PROGRAMS, loader.read_bytes().rstrip())
    if header.count(OFFSET) != (0 if market else 1):
        raise ValueError("Only the standalone launcher needs one payload offset")
    first_line = header.count(b"\n") + 1
    return header.replace(OFFSET, str(first_line).encode("ascii"))


def pack(ui, server, output):
    header = launcher()
    with output.open("wb") as destination:
        destination.write(header)
        with gzip.GzipFile(filename="", mode="wb", fileobj=destination, mtime=0) as compressed:
            with tarfile.open(
                fileobj=compressed, mode="w|", format=tarfile.USTAR_FORMAT
            ) as archive:
                for source, name in ((ui, "PocketFlowUI.app"), (server, "server")):
                    entry = tarfile.TarInfo(name)
                    entry.mode = 0o700
                    entry.size = source.stat().st_size
                    with source.open("rb") as payload:
                        archive.addfile(entry, payload)
    output.chmod(0o755)


if __name__ == "__main__":
    pack(*map(Path, sys.argv[1:]))
