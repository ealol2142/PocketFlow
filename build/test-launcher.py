"""Exercise the packed launcher's recovery behavior without InkView or a real library."""
from pathlib import Path
from tempfile import TemporaryDirectory
import os
import subprocess
import sys

build = Path(__file__).resolve().parent
with TemporaryDirectory() as temporary:
    root = Path(temporary)
    storage = root / "library"
    storage.mkdir()
    scratch = root / "scratch"
    scratch.mkdir()
    launcher = (build / "launcher.sh").read_text()
    launcher = launcher.replace("/mnt/ext1", str(storage)).replace("/tmp/pocketflow.", str(scratch / "pocketflow."))
    launcher = launcher.replace("/ebrmain/bin/openbook", str(root / "openbook"))
    # The mock payload contains shell scripts in place of ARM binaries.
    launcher = launcher.replace('\n"$run/PocketFlowUI.app" >', '\nsh "$run/PocketFlowUI.app" >')
    launcher = launcher.replace('\n"$run/server" -recovery', '\nsh "$run/server" -recovery')
    (root / "launcher.sh").write_text(launcher)
    (root / "pack.py").write_bytes((build / "pack.py").read_bytes())
    (root / "ui").write_text('#!/bin/sh\n[ "$CASE" = native ]\n')
    (root / "server").write_text("""#!/bin/sh
if [ "$CASE" = failure ]; then echo 'ERR unavailable'; exit 1; fi
if [ "$CASE" != missing ]; then echo card > "$3"; fi
echo 'READY http://reader.test'
for i in 1 2 3 4 5; do
    [ -f "$TEST_DIR/seen" ] && exit 0
    sleep 1
done
exit 1
""")
    viewer = root / "openbook"
    viewer.write_text("""#!/bin/sh
[ -s "$1" ] || exit 1
case "$1" in
    *.epub) [ "$CASE" != rejected ] || exit 1 ;;
esac
cp "$1" "$TEST_DIR/seen"
echo "$1" > "$TEST_DIR/path"
""")
    viewer.chmod(0o700)
    subprocess.run([sys.executable, "pack.py", "ui", "server", "app"], cwd=root, check=True)
    for scenario, expected in (("native", ""), ("card", "card"), ("missing", "http://reader.test"),
                               ("rejected", "http://reader.test"), ("failure", "unavailable")):
        for name in ("path", "seen"):
            (root / name).unlink(missing_ok=True)
        subprocess.run([root / "app"], cwd=root, check=True, timeout=12,
                       env=dict(os.environ, TEST_DIR=str(root), CASE=scenario))
        assert not list(storage.iterdir()), scenario
        assert not list(scratch.iterdir()), scenario
        if expected:
            assert expected in (root / "seen").read_text(), scenario
            assert (root / "path").read_text().startswith(str(scratch) + "/"), scenario
        else:
            assert not (root / "seen").exists()
