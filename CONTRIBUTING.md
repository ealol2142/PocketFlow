# Contributing to PocketFlow

Use a short-lived branch based on `master`. Open a pull request against `master` with the problem, the change and how you tested it. Include the model and firmware for hardware-specific behavior. Keep personal libraries, local network addresses and serial numbers out of issues and test fixtures.

## Where to work

| Path | Responsibility |
| --- | --- |
| `cmd/device/` | InkView screen, physical keys and worker supervision |
| `cmd/worker/` | Network session, QR generation and recovery EPUB |
| `cmd/preview/` | Desktop server for local testing |
| Root Go files | HTTP API, WebDAV, file operations, library refresh and cover catalogs |
| `epub/` and `convert/` | EPUB editing and document import |
| `web/` | Browser UI, translations, PDF conversion and OCR |
| `build/` | ARM build, packaging and host-side tests |

## Run checks

Go tests use temporary folders and local TCP connections. The device tests need a C11 compiler. The browser tests need Node.js 22 or newer and jsdom. Install the test dependency outside the working tree.

```sh
go vet ./...
go test -race -count=1 ./...
build/test-host
test_deps="$(mktemp -d)"
npm install --prefix "$test_deps" --ignore-scripts --no-audit --no-fund jsdom@26.1.0
NODE_PATH="$test_deps/node_modules" node build/test-web.cjs
```

For changes to the reader UI, build the app and check both orientations, touch controls, hardware keys and QR scanning on the target reader when available. State which checks used a simulator or a physical device.

For web changes, check both languages, one narrow screen, multi-book uploads and filenames that contain non-Latin characters. Add UI translations to `web/i18n.js`. Keep user metadata separate from interface translations.

Run `gofmt` on changed Go files. Keep third-party code and notices together. Use small synthetic books for regression tests.
