# Contributing to PocketFlow for PocketBook

Use a short-lived branch based on `master`. Open a pull request against `master` with the problem, the change and how you tested it. Include the model and firmware for hardware-specific behavior. Keep personal libraries, local network addresses and serial numbers out of issues and test fixtures.

## Where to work

Start with the feature you are changing. [server.go](server.go) exposes the session API used by the reader and the desktop preview.

| Area | Entry points |
| --- | --- |
| Reader | [cmd/device](cmd/device) handles InkView input, rendering and worker supervision. [cmd/worker](cmd/worker) starts the server and creates the QR code, menu entry and recovery card. |
| Firmware | [internal/reader](internal/reader) detects the model and network, then coordinates library scans. [cmd/preview](cmd/preview) runs the same server against a desktop folder. |
| Files and WebDAV | [internal/server/routes.go](internal/server/routes.go) maps URLs to handlers. Use [staging.go](internal/server/staging.go) for temporary files and [moves.go](internal/server/moves.go) for publication. |
| Covers | [internal/catalog](internal/catalog) handles remote lookups, artwork validation and trust roots. [epub](epub) manages the cover, metadata, layout and identity inside an EPUB. |
| Imports | [convert/formats.go](convert/formats.go) registers server-side decoders. [internal/bookzip](internal/bookzip) checks ZIP directories and writes shared EPUB entries. |
| Browser | [web/app.js](web/app.js) starts the interface. [web/ui/files](web/ui/files) handles browsing and transfers. [web/ui/books](web/ui/books) handles editing and galleries. Shared HTML templates live in [web/index.html](web/index.html) and feature styles in [web/styles](web/styles). |
| PDF and OCR | [web/pdf/prepare.mjs](web/pdf/prepare.mjs) coordinates conversion in the browser. Start with `document.mjs` for loading, `page-content.mjs` for page processing, `printed-contents.mjs` for printed rows, `contents.mjs` for heading matches, `navigation.mjs` for links and `publication.mjs` for output. |
| Packaging | [build/device](build/device) builds the ARM launcher. [build/pbi.py](build/pbi.py) creates the installer. [build/release.py](build/release.py) verifies the payload and assembles the download bundle. |

### Keep these contracts intact

- A worker reports `READY`, `RETRY` or `ERR` on the first line. Keep the status independent of the translated message. Update the InkView client and shell launcher together.
- The browser gets upload limits and server-side formats from `/api/status`. Keep PDF memory budgets in [web/pdf/limits.mjs](web/pdf/limits.mjs). PDF conversion runs on the user's computer or phone.
- For new UI text, add the English translation to [web/ui/locales/en.js](web/ui/locales/en.js). Keep filenames and book metadata out of the translation table.
- Keep HTML and XML structure in the relevant templates. Escape user text once, at insertion. Keep third-party code and its notices together as listed in [THIRD_PARTY.md](THIRD_PARTY.md).

## Run checks

Run `build/check` at the repository root. This is the same command used by CI. It needs Go 1.25+, a C11 compiler, Python 3, Info-ZIP (`zip`), Node.js 22+ and npm. Tests use temporary directories and local TCP connections. No reader or InkView SDK is required.

The script installs pinned browser test dependencies in a temporary directory and removes it on exit. For an offline run, set `NODE_PATH` to an existing `node_modules` with the versions listed in [build/check](build/check).

| Focus | Command |
| --- | --- |
| Go packages | `go vet ./...` and `go test -race -count=1 ./...` |
| Reader controls, launcher and packages | `build/test-host` |
| Browser UI with test dependencies on `NODE_PATH` | `node build/test-web.cjs` |
| PDF conversion with test dependencies on `NODE_PATH` | `node build/test-pdf-preview.cjs` |

Keep Go tests beside the packages and small synthetic fixtures in [tests](tests). Run `gofmt` on changed Go files. To check the browser manually, run `go run ./cmd/preview -root "$(mktemp -d)"`. Use both languages, a narrow screen, multi-book uploads and non-Latin filenames.

For reader changes, [build the app](README.md#build-from-source) and check both orientations, touch controls, hardware keys and QR scanning when a device is available. Say which checks ran on physical hardware.

## Publish a release

Push a stable version tag on a commit that is already on `master`. For example, to publish version 1.2.3, run the following commands from an up-to-date `master` checkout.

```sh
git tag -a v1.2.3 -m "PocketFlow 1.2.3"
git push origin refs/tags/v1.2.3
```

The **Release** workflow exports the tagged source, sets the app version from the tag, runs the tests and builds for B288. It verifies the ARM payload and the installer before publishing.

- `PocketFlow.pbi` installs the app and the menu shortcut.
- `PocketFlow-WiFi.zip` contains the same PBI, the standalone APP, the Mac helper, installation instructions and licenses.
- `PocketFlow-PocketBook-Market.zip` exposes the same two ARM programs under `applications/.pocketflow/` for PB Community Market to detect. Keep the ZIP name stable across releases. The catalog manages the shortcut.
- `SHA256SUMS` covers the installer, the app and both ZIPs. Extract `PocketFlow.app` from the Wi-Fi ZIP before checking all four hashes.

After publication, the workflow compares each uploaded file’s size and SHA-256 digest from GitHub with the local build. This keeps the initial verification out of the download counts. It also compares the standalone installer with the one in the ZIP. The site and README link to the latest release installer. The `downloads` branch retains versioned copies and serves the standalone app.

For an existing tag, choose **Actions → Release → Run workflow**, select `master` and enter the tag. Recovery downloads the original release files for verification and can increment their counters. It leaves published assets intact. Older tags keep their original set of checksums. Only tags with the [Market loader](build/templates/market.sh) build the catalog ZIP.
