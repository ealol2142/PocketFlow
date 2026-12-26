#!/usr/bin/env python3
"""Serve the regular and alternate PocketFlow downloads over local Wi-Fi."""

import errno
import shutil
import subprocess
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from string import Template
from urllib.parse import urlsplit

APP = Path(__file__).resolve().with_name("PocketFlow.app")
PBI = APP.with_suffix(".pbi")
APP_ROUTES = ("/" + APP.name, "/PFStart.app")
INSTALLER = "/" + PBI.name
ICON = "/PocketFlow-Icon.app"
RESTORE = "/PocketFlow-RestoreIcon.app"
DEFAULT_PORT = 8101
SESSION_SECONDS = 60 * 60


def shortcut(action):
    return (
        "#!/bin/sh\n"
        f"app=/mnt/ext1/applications/{APP.name}\n"
        'head -n 3 "$app" | grep -q "PocketFlow desktop icon" || exit 1\n'
        f'exec /bin/sh "$app" --{action}-icon\n'
    ).encode("ascii")


TOOLS = {ICON: shortcut("install"), RESTORE: shortcut("restore")}

# The command is distributed as a standalone file alongside the downloads.
PACKAGE = Template("""<h2>Установщик PBI → Downloads</h2>
<p>Сначала выберите в браузере папку <b>Downloads</b>. Копирование PBI в applications не устанавливает приложение.</p>
<p><a href="$installer">Скачать установщик PocketFlow.pbi</a></p>
<ol>
<li>Откройте <b>Библиотека → Папки → Downloads → PocketFlow.pbi</b>.</li>
<li>Подтвердите установку. Дождитесь сообщения «Меню обновлено».</li>
<li>Перезагрузите читалку и откройте «Приложения» → «Сервисы» → PocketFlow.</li>
</ol>
<p>Если установщик не открылся, воспользуйтесь вариантом APP ниже.</p>
<p lang="en">Save the installer to <b>Downloads</b>. Copying a PBI into applications does not install it. Open <b>Library → Folders → Downloads → PocketFlow.pbi</b> and confirm installation. After “Menu updated”, restart once and open Applications → Services → PocketFlow. If the package does not open, use APP below.</p><hr>""")
PAGE_TEMPLATE = Template("""<!doctype html>
<html lang="ru">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>PocketFlow</title>
<style>
body{font:20px/1.45 sans-serif;color:black;background:white;max-width:38em;margin:1em auto;padding:0 1em}
h1{font-size:1.5em}
h2{font-size:1.1em}
a{color:black;font-weight:bold;display:inline-block;border:2px solid;padding:.45em .7em}
p[lang=en]{font-size:.85em}
</style>
<h1>PocketFlow</h1>$package
<h2>Установка вручную · APP → applications</h2>
<p>Выберите папку загрузки <b>applications</b>. Сохраните файл под именем PocketFlow.app и запустите его до перезагрузки. При обновлении ищите прежний ярлык в «Общих».</p>
<p><a href="$app">Скачать PocketFlow.app</a></p>
<p lang="en">Save PocketFlow.app to applications. Launch it once before restarting. If upgrading, look under General first.</p>
<hr>
<h2>Дополнительно · Other options</h2>
<p>Следующие файлы сохраняйте в <b>applications</b>. Восстановление вернёт меню из резервной копии, если после установки его не меняли.</p>
<p lang="en">Save tools in applications. Restore uses the original backup only if the menu is unchanged.</p>
<p><a href="$alternate">Запуск без правки меню / PFStart</a></p>
<p><a href="$icon">Установить ярлык / Install shortcut</a></p>
<p><a href="$restore">Восстановить меню / Restore menu</a></p></html>""")
PAGE = PAGE_TEMPLATE.substitute(
    package=PACKAGE.substitute(installer=INSTALLER) if PBI.is_file() else "",
    app=APP_ROUTES[0],
    alternate=APP_ROUTES[1],
    icon=ICON,
    restore=RESTORE,
).encode("utf-8")


def download_content(route):
    """Resolve only exact download routes. Never interpret a URL as a local path."""
    if route == "/":
        return PAGE
    if route in APP_ROUTES:
        return APP if APP.is_file() else None
    if route == INSTALLER:
        return PBI if PBI.is_file() else None
    return TOOLS.get(route)


def network_address():
    config = subprocess.check_output(["/sbin/ifconfig", "-a"], text=True)
    addresses = {}
    interface = ""
    for line in config.splitlines():
        if line and not line[0].isspace():
            interface = line.partition(":")[0]
        fields = line.split()
        if interface.startswith("en") and len(fields) >= 2 and fields[0] == "inet":
            addresses[interface] = fields[1]
    if not addresses:
        raise SystemExit("Подключите Mac к той же сети Wi-Fi, что и PocketBook.")
    route = subprocess.run(["/sbin/route", "-n", "get", "default"], capture_output=True, text=True)
    for line in route.stdout.splitlines():
        if line.strip().startswith("interface:"):
            address = addresses.get(line.split()[-1])
            if address:
                return address
    return next(iter(addresses.values()))


class Installer(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_download()

    def do_HEAD(self):
        self.send_download()

    def send_download(self):
        route = urlsplit(self.path).path
        content = download_content(route)
        if content is None:
            self.send_error(404)
            return
        binary = route != "/"
        size = content.stat().st_size if isinstance(content, Path) else len(content)
        self.send_response(200)
        self.send_header(
            "Content-Type", "application/octet-stream" if binary else "text/html; charset=utf-8"
        )
        self.send_header("Content-Length", str(size))
        if binary:
            self.send_header("Content-Disposition", f'attachment; filename="{route[1:]}"')
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if self.command == "HEAD":
            return
        if isinstance(content, Path):
            with content.open("rb") as source:
                shutil.copyfileobj(source, self.wfile)
        else:
            self.wfile.write(content)


def main():
    if not APP.is_file():
        raise SystemExit("Положите PocketFlow.app в ту же папку, что и этот файл.")
    address = network_address()
    try:
        server = ThreadingHTTPServer((address, DEFAULT_PORT), Installer)
    except OSError as err:
        if err.errno != errno.EADDRINUSE:
            raise
        server = ThreadingHTTPServer((address, 0), Installer)
    with server:
        print(f"На PocketBook откройте http://{address}:{server.server_port}/", flush=True)
        print(
            "Ссылка доступна один час, пока Mac включён. Для остановки нажмите Ctrl+C.", flush=True
        )
        server.timeout = 1
        until = time.monotonic() + SESSION_SECONDS
        try:
            while time.monotonic() < until:
                server.handle_request()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
