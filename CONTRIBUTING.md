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

Go tests use temporary folders and local TCP connections. The device tests need a C11 compiler. The browser tests need Node.js 22 or newer with jsdom and a canvas implementation. Install the test dependencies outside the working tree.

```sh
go vet ./...
go test -race -count=1 ./...
build/test-host
test_deps="$(mktemp -d)"
npm install --prefix "$test_deps" --ignore-scripts --no-audit --no-fund jsdom@26.1.0 @napi-rs/canvas@0.1.100
export NODE_PATH="$test_deps/node_modules"
node build/test-web.cjs
node build/test-pdf-preview.cjs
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

The **Release** workflow exports the tagged source, sets the app version from the tag, runs the tests and builds for B288. It verifies the ARM payload and the installer before publishing.

- `PocketFlow.pbi` installs the app and the menu shortcut.
- `PocketFlow-WiFi.zip` contains the same PBI, the standalone APP, the Mac helper, installation instructions and licenses.
- `SHA256SUMS` covers the installer, the app and the ZIP. Extract the APP from the ZIP before checking all three hashes.

After publication, the workflow downloads the release assets, verifies the hashes and compares the standalone installer with the one in the ZIP. It keeps versioned downloads on the `downloads` branch and updates the direct download links and README badge for the latest release.

For an existing tag, choose **Actions → Release → Run workflow**, select `master` and enter the tag. Retries verify an existing release without replacing its assets. Older tags without a PBI builder retain the APP-only ZIP format.
