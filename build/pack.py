"""Package a PocketBook shell launcher and its two ELF executables in one .app."""

import gzip
import sys
import tarfile
from pathlib import Path

MARKER = b"@PAYLOAD@"


def launcher():
    header = Path(__file__).with_name("launcher.sh").read_bytes()
    if not header.endswith(b"exit 0\n") or header.count(MARKER) != 1:
        raise ValueError("Expected a complete launcher with one payload offset")
    first_line = header.count(b"\n") + 1
    return header.replace(MARKER, str(first_line).encode("ascii"))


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
