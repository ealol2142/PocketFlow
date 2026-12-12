"""Package a PocketBook shell launcher and its two ELF executables in one .app."""
import gzip
import io
from pathlib import Path
import sys
import tarfile

ui, server, output = map(Path, sys.argv[1:])
header = Path(__file__).with_name("launcher.sh").read_bytes()
assert header.endswith(b"exit 0\n") and header.count(b"@PAYLOAD@") == 1
header = header.replace(b"@PAYLOAD@", str(header.count(b"\n") + 1).encode())
with output.open("wb") as destination:
    destination.write(header)
    with gzip.GzipFile(filename="", mode="wb", fileobj=destination, mtime=0) as compressed:
        with tarfile.open(fileobj=compressed, mode="w|", format=tarfile.USTAR_FORMAT) as archive:
            for source, name in ((ui, "PocketFlowUI.app"), (server, "server")):
                body = source.read_bytes()
                entry = tarfile.TarInfo(name)
                entry.mode = 0o700
                entry.size = len(body)
                archive.addfile(entry, io.BytesIO(body))
output.chmod(0o755)
