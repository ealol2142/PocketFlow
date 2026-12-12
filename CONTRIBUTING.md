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

## Publish a release

Push a stable version tag on a commit that is already on `master`. For example, to publish version 1.2.3, run the following commands from an up-to-date `master` checkout.

```sh
git tag -a v1.2.3 -m "PocketFlow 1.2.3"
git push origin refs/tags/v1.2.3
```

The **Release** workflow sets the app version from the tag in a temporary source copy, runs the tests and builds for B288. GitHub Releases rejects standalone `.app` attachments. Each release contains `PocketFlow-WiFi.zip` and `SHA256SUMS`. The separate `downloads` branch holds the app for direct installation from the reader. The README button follows the latest published release.

For a tag that predates the workflow, choose **Actions → Release → Run workflow**, select `master` and enter the existing tag. The application and Wi-Fi helper come from the tag. The packaging script and instructions come from the workflow revision. Retries reuse the published ZIP and verify both checksums.
