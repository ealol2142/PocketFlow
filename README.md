<p align="center">
  <img src="web/logo.svg" width="92" height="92" alt="">
</p>
<h1 align="center">PocketFlow</h1>
<p align="center"><strong>Manage your PocketBook library over Wi-Fi.</strong><br>
Browse folders, transfer books in both directions and prepare EPUBs in your browser.</p>

<p align="center">
  <a href="https://github.com/ealol2142/PocketFlow/raw/refs/heads/downloads/PocketFlow.app"><img src="docs/download.svg" width="260" height="46" alt="Download PocketFlow.app for PocketBook"></a>
</p>

<p align="center">
  <a href="#install">Install</a> ·
  <a href="https://github.com/ealol2142/PocketFlow/releases/latest">Release notes</a> ·
  <a href="#prepare-a-book">Prepare a book</a> ·
  <a href="#build-from-source">Build from source</a> ·
  <a href="CONTRIBUTING.md">Contribute</a>
</p>

PocketFlow runs on the reader. Open the address shown on its screen or scan the QR code from a phone on the same Wi-Fi network. The QR screen follows the PocketBook system language. It displays Russian for a Russian locale and English otherwise. The web interface follows the browser language and remembers a manual choice separately.

**Target device** · PocketBook InkPad 3 Pro (PB740-2), firmware 6.8.4521, B288. Other devices and firmware versions are unverified. PocketFlow is an independent project.

> [!IMPORTANT]
> Use a trusted Wi-Fi network. The reader serves files over HTTP and WebDAV without a password. Anyone who can reach it can read, change and delete accessible files. Stop sharing when you finish.

## Install

### Download directly on your PocketBook

1. Connect the reader to Wi-Fi. Open **Applications → Browser**.
2. In the browser, open the menu next to the address bar and choose **Settings**. Find the download folder setting and tap the current folder (usually `Downloads`).
3. Go up to **Internal storage**, select the existing **`applications`** folder and confirm. The destination should be `/applications`, outside `Downloads`.
4. On the reader, tap [Download PocketFlow.app](https://github.com/ealol2142/PocketFlow/raw/refs/heads/downloads/PocketFlow.app) and save the file. Wait for the download to finish. An “unsupported format” message can appear when the browser tries to open the app. Dismiss it.
5. Restore your previous download folder in the browser settings. Close the browser and open **Applications → User applications → PocketFlow**. If the app is missing, restart the reader once.

### Install over Wi-Fi from a Mac

Private releases require a GitHub account with access. If the reader cannot sign in or load GitHub, use a Mac with Python 3 on the same trusted Wi-Fi network.

1. On the Mac, download [PocketFlow-WiFi.zip](https://github.com/ealol2142/PocketFlow/releases/latest/download/PocketFlow-WiFi.zip) and unzip it. Keep `PocketFlow.app` and `PocketFlow-WiFi.command` together.
2. Open Terminal in the extracted folder and run `python3 PocketFlow-WiFi.command`. Leave Terminal open.
3. Follow steps 1–3 above on the reader. Type the local address printed in Terminal, including `/PocketFlow.app`, in the browser address bar. Save the file.
4. Press **Ctrl+C** on the Mac to stop sharing. Follow step 5 above to launch PocketFlow. The helper stops automatically after one hour.

You can also copy `PocketFlow.app` into `applications/` over USB. Run only one version at a time.

## Connect

- Open the URL on the reader in a browser or scan its QR code. Select **EN** or **RU** in the header.
- **Device** shows the model reported by InkView. If the code is missing, PocketFlow checks the firmware version and the reader’s system configuration for a model code. Local previews show that no reader is connected. Model detection does not use the serial number.
- Select the PocketFlow logo to open the root of **Files** and clear the current search. The footer shows free and total space on the reader’s internal storage. The blue bar shows the percentage used.
- The path shows the current folder in plain text. Click an underlined folder name to return to it, or use the up arrow to go up one level.
- In **Files**, open a folder and use **Upload** or drop books onto the page. Use the download arrow to copy a book back. Select multiple items to download a ZIP, move or delete them. Only empty folders can be deleted.
- Click an EPUB filename or choose **… → Edit EPUB** to edit a copy.
- To use WebDAV, open **Device**. Check the selected operating system, then copy the address and follow the steps for Finder, File Explorer or GNOME Files. Switching to Linux changes the address to the format used by GNOME Files. If Windows WebClient is unavailable, use the **Files** tab in PocketFlow.
- If the library lists a filename instead of the title and author, choose **Device → Refresh library** and reopen the library on the reader.
- Tap **Stop** on the reader or **Device → Stop server** in the browser. The reader’s Next key toggles sharing and Back exits the app.

If the native screen fails, PocketFlow tries to open a temporary EPUB with a QR code and instructions in the last detected language (English if the screen failed before identifying the language). If the QR page cannot open, PocketFlow tries a text view. Both stay in the private temporary directory, outside the book library. Recovery sharing ends after 15 minutes or when stopped in the browser.

## Prepare a book

By default, uploads keep the original file and filename. Enable **Adapt book** separately for each title. Review the proposed filename, choose a format, and change only the options you need.

| Input | What you can do |
| --- | --- |
| EPUB | Edit title, author, language and cover. Optionally adjust the text layout. The editor saves a separate copy. |
| FB2, FB2.ZIP, TXT | Convert to EPUB. Use book metadata for the filename or enter a custom name. |
| DOCX | Convert paragraphs, headings, basic formatting, images and simple tables. Upload complex documents unchanged to preserve their layout. |
| PDF | Choose reflowable text with local English and Russian OCR, text with snapshots of complex pages, or page images. |

**Layout** uses a serif font, 3% side margins and 1.35 line spacing. The InkPad profile also wraps long code lines and fits tables and images to the page. Fixed-layout pages keep their original positioning.

**Images and covers** · In **Files**, open an EPUB and scroll to **Cover**. Compare the existing cover with your selection. Browse embedded image files six at a time, enlarge an image, rotate it in 90° steps or select **Set as cover**. Select **Save copy** to keep the original book untouched.

Rotation inside the book supports JPEG, PNG and static GIF up to 8 MiB and 8 megapixels per image. For other browser-readable images, rotation applies to the new cover only. Inline drawings inside chapter markup do not appear as separate files in the gallery.

You can also upload a JPEG or PNG or search Apple Books or Open Library. Searches send the query to the selected catalog. Select a result before saving.

**PDF conversion** runs on the computer or phone. Text recognition can take several minutes and may introduce errors. Tables and diagrams may include page snapshots. If the EPUB grows by more than 50% and 512 KiB, you can send either file or skip it. Password-protected PDFs can be transferred unchanged.

| Preparation limits | Maximum |
| --- | --- |
| TXT · FB2 or Word document XML | 6 MiB · 12 MiB |
| FB2.ZIP or DOCX | 32 MiB |
| PDF | 192 MiB and 1,500 pages |
| EPUB for editing | 512 MiB compressed, 768 MiB expanded |
| Cover | 8 MiB, 8 megapixels, 8,192 pixels per side |

## Build from source

Install Go 1.25 or newer, Zig 0.13.0, Python 3 and curl. Run from the repository root.

```sh
build/device ./PocketFlow.app
```

The build checks the SHA-256 digest of the InkView 6.8 B288 link library. To use a local copy, set `INKVIEW_LIB_DIR` to the folder containing `libinkview.so`. Use `ZIG` to specify a Zig executable. The resulting app contains an InkView front end and a Go server for ARMv7. The reader supplies the InkView runtime.

For a desktop preview, use a folder of disposable test files. Operations affect the files in that folder.

```sh
go run ./cmd/preview -root "$(mktemp -d)"
```

See [Contributing](CONTRIBUTING.md) for tests and project structure and [Security](SECURITY.md) for the network model.

## License

The original PocketFlow code and mark are covered by the [MIT License](LICENSE). Bundled components retain their [own licenses and notices](THIRD_PARTY.md).
