#!/usr/bin/env python3
"""Serve only the PocketFlow installer on the local network for one hour."""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import errno
import shutil
import subprocess
import time
from urllib.parse import urlsplit

APP = Path(__file__).resolve().with_name("PocketFlow.app")
PAGE = """<!doctype html><html lang="ru"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>PocketFlow</title><h1>PocketFlow</h1>
<p>Выберите в настройках браузера папку загрузки <b>applications</b> во внутренней памяти.</p>
<p><a href="/PocketFlow.app">Скачать / Download PocketFlow.app</a></p>
<p>После загрузки откройте «Приложения» → «Пользовательские» → PocketFlow.</p>
<section lang="en"><p>Choose <b>applications</b> in internal storage as the browser download folder.</p>
<p>After downloading, open Applications → User applications → PocketFlow.</p></section></html>""".encode("utf-8")


def network_address():
    config = subprocess.check_output(["/sbin/ifconfig", "-a"], text=True)
    addresses = {}
    for line in config.splitlines():
        if line and not line[0].isspace():
            interface = line.partition(":")[0]
        fields = line.split()
        if interface.startswith("en") and fields[:1] == ["inet"]:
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
        if route not in ("/", "/PocketFlow.app"):
            self.send_error(404)
            return
        binary = route != "/"
        self.send_response(200)
        self.send_header("Content-Type", "application/octet-stream" if binary else "text/html; charset=utf-8")
        self.send_header("Content-Length", str(APP.stat().st_size if binary else len(PAGE)))
        if binary:
            self.send_header("Content-Disposition", 'attachment; filename="PocketFlow.app"')
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if self.command == "GET":
            if binary:
                with APP.open("rb") as source:
                    shutil.copyfileobj(source, self.wfile)
            else:
                self.wfile.write(PAGE)


def main():
    if not APP.is_file():
        raise SystemExit("Положите PocketFlow.app в ту же папку, что и этот файл.")
    address = network_address()
    try:
        server = ThreadingHTTPServer((address, 8101), Installer)
    except OSError as err:
        if err.errno != errno.EADDRINUSE:
            raise
        server = ThreadingHTTPServer((address, 0), Installer)
    with server:
        print(f"На PocketBook откройте http://{address}:{server.server_port}/PocketFlow.app", flush=True)
        print("Ссылка доступна один час, пока Mac включён. Для остановки нажмите Ctrl+C.", flush=True)
        server.timeout = 1
        until = time.monotonic() + 3600
        try:
            while time.monotonic() < until:
                server.handle_request()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
