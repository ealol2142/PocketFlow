"""Exercise the packed launcher's recovery behavior without InkView or a real library."""

import os
import runpy
import shutil
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

build = Path(__file__).resolve().parents[2] / "build"
with TemporaryDirectory() as temporary:
    root = Path(temporary)
    storage = root / "library"
    apps = storage / "applications"
    apps.mkdir(parents=True)
    unrelated = apps / "connection.epub"
    unrelated.write_bytes(b"untouched")
    scratch = root / "scratch"
    scratch.mkdir()
    launcher = (build / "launcher.sh").read_text()
    launcher = launcher.replace("/mnt/ext1", str(storage)).replace(
        "/tmp/pocketflow.", str(scratch / "pocketflow.")
    )
    launcher = launcher.replace("/ebrmain/bin/openbook", str(root / "openbook"))
    # The mock payload contains shell scripts in place of ARM binaries.
    launcher = launcher.replace('\n"$run/PocketFlowUI.app" >', '\nsh "$run/PocketFlowUI.app" >')
    launcher = launcher.replace('\n"$run/server" -recovery', '\nsh "$run/server" -recovery')
    launcher = launcher.replace('"$run/server" -desktop-icon', 'sh "$run/server" -desktop-icon')
    (root / "launcher.sh").write_text(launcher)
    (root / "pack.py").write_bytes((build / "pack.py").read_bytes())
    shutil.copytree(build / "templates", root / "templates")
    (root / "ui").write_text(
        '#!/bin/sh\necho "$POCKETFLOW_SETUP_MENU" > "$TEST_DIR/setup"\n[ "$CASE" = native ]\n'
    )
    (root / "server").write_text("""#!/bin/sh
if [ "$1" = -desktop-icon ]; then echo "icon $2" | tee "$TEST_DIR/icon-request"; exit 0; fi
if [ "$CASE" = retry ]; then echo 'RETRY address pending'; exit 1; fi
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
# A successful handoff to openbook does not guarantee the asynchronous
# book reader can open a path outside its mounted storage.
case "$1" in
    "$TEST_DIR"/library/*) ;;
    *) echo "$1" > "$TEST_DIR/unreadable"; exit 0 ;;
esac
case "$1" in
    *.epub) [ "$CASE" != rejected ] || exit 1 ;;
esac
if [ "$CASE" = card ]; then
    [ ! -e "${1%.epub}.txt" ] || exit 1
fi
cp "$1" "$TEST_DIR/seen"
echo "$1" > "$TEST_DIR/path"
""")
    viewer.chmod(0o700)
    # Broken launcher templates must fail even when Python runs with -O.
    standalone = root / "templates" / "standalone.sh"
    loader = standalone.read_text()
    standalone.write_text(loader.replace("@PAYLOAD@", "0"))
    invalid = subprocess.run(
        [sys.executable, "-O", "pack.py", "ui", "server", "invalid.app"],
        cwd=root,
        capture_output=True,
    )
    assert invalid.returncode != 0 and not (root / "invalid.app").exists()
    standalone.write_text(loader)
    subprocess.run([sys.executable, "pack.py", "ui", "server", "app"], cwd=root, check=True)
    # Only the canonical app requests registration when starting the worker.
    subprocess.run(
        [sys.executable, "pack.py", "ui", "server", "PocketFlow.app"],
        cwd=root,
        env=dict(os.environ, POCKETFLOW_INSTALL_ICON="1"),
        check=True,
    )
    for name in ("PocketFlow.app", "PFStart.app"):
        target = root / name
        if not target.exists():
            target.write_bytes((root / "PocketFlow.app").read_bytes())
            target.chmod(0o755)
        subprocess.run(
            ["sh", target],
            cwd=root,
            check=True,
            timeout=12,
            env=dict(os.environ, TEST_DIR=str(root), CASE="native"),
        )
        assert (root / "setup").read_text().strip() == ("1" if name == "PocketFlow.app" else "0")
        assert not (root / "icon-request").exists(), (
            "Do not open a separate menu report during startup"
        )
    installer = runpy.run_path(str(build.parent / "PocketFlow-WiFi.command"))
    assert b"/PFStart.app" in installer["PAGE"], "Missing alternate launch path"
    for scenario, expected in (
        ("native", ""),
        ("card", "card"),
        ("missing", "http://reader.test"),
        ("rejected", "http://reader.test"),
        ("failure", "unavailable"),
        ("retry", "address pending"),
        ("Icon", "icon install"),
        ("RestoreIcon", "icon restore"),
    ):
        for name in ("path", "seen", "unreadable"):
            (root / name).unlink(missing_ok=True)
        program = root / "app"
        if scenario in ("Icon", "RestoreIcon"):
            route = "/PocketFlow-" + scenario + ".app"
            assert route.encode() in installer["PAGE"], "Missing Wi-Fi download " + route
            payload = installer["TOOLS"][route]
            program = root / "shortcut"
            program.write_bytes(
                payload.replace(b"/mnt/ext1/applications/PocketFlow.app", bytes(root / "app"))
            )
            program.chmod(0o700)
        subprocess.run(
            [program],
            cwd=root,
            check=True,
            timeout=12,
            env=dict(os.environ, TEST_DIR=str(root), CASE=scenario),
        )
        assert not (root / "unreadable").exists(), (
            "unreadable recovery path " + (root / "unreadable").read_text()
        )
        assert list(storage.iterdir()) == [apps], scenario
        assert list(apps.iterdir()) == [unrelated] and unrelated.read_bytes() == b"untouched", (
            scenario
        )
        assert not list(scratch.iterdir()), scenario
        if expected:
            assert expected in (root / "seen").read_text(), scenario
            path = Path((root / "path").read_text().strip())
            assert path.parent.parent == apps and path.parent.name.startswith(".pocketflow-"), (
                scenario
            )
        else:
            assert not (root / "seen").exists()

    # Market installs one launcher and two private files. It manages its own menu.
    market = root / "market reader" / "applications"
    binaries = market / ".pocketflow"
    binaries.mkdir(parents=True)
    program = market / "PocketFlow.app"
    render = runpy.run_path(str(root / "pack.py"))["launcher"]
    program.write_bytes(render(market=True))
    (binaries / "ui").write_text(
        '#!/bin/sh\nset -eu\ntest "$POCKETFLOW_SETUP_MENU" = 0\n'
        'test -x "$POCKETFLOW_WORKER"\nsh "$POCKETFLOW_WORKER" --market\n'
    )
    (binaries / "server").write_text('test "$1" = --market && echo ready > "$TEST_DIR/ok"\n')
    env = dict(os.environ, TEST_DIR=str(root), POCKETFLOW_SETUP_MENU="1")
    for path in (program, program.relative_to(root)):
        subprocess.run(["sh", path], cwd=root, check=True, timeout=12, env=env)
        assert (root / "ok").read_text() == "ready\n"
        (root / "ok").unlink()
        assert not list(scratch.iterdir())
    (binaries / "server").unlink()
    viewer.unlink()
    failed = subprocess.run(["sh", program], cwd=root, env=env, capture_output=True, timeout=12)
    assert failed.returncode == 1 and not list(scratch.iterdir())
    assert not (root / "ok").exists()
