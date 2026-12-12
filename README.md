<p align="center">
  <img src="web/logo.svg" width="92" height="92" alt="">
</p>
<h1 align="center">PocketFlow</h1>
<p align="center"><strong>Manage your PocketBook library over Wi-Fi.</strong><br>
Browse folders, transfer books in both directions and prepare EPUBs in your browser.</p>

<p align="center">
  <a href="#install">Install</a> ·
  <a href="#prepare-a-book">Prepare a book</a> ·
  <a href="#build-from-source">Build from source</a> ·
  <a href="CONTRIBUTING.md">Contribute</a>
</p>

PocketFlow runs on the reader. Open the address shown on its screen or scan the QR code from a phone on the same Wi-Fi network. The QR screen follows the PocketBook system language. It displays Russian for a Russian locale and English otherwise. The web interface follows the browser language and remembers a manual choice separately.

**Target device** · PocketBook InkPad 3 Pro (PB740-2), firmware 6.8.4521, B288. Other devices and firmware versions are unverified. PocketFlow is an independent project.

> [!IMPORTANT]
> Use a trusted Wi-Fi network. The reader serves files over HTTP and WebDAV without a password. Anyone who can reach it can read, change and delete accessible files. Stop sharing when you finish.

## Install

Build `PocketFlow.app` using the steps below. To install over Wi-Fi from a Mac, keep the app next to [PocketFlow-WiFi.command](PocketFlow-WiFi.command). The helper requires Python 3.

1. Connect your Mac and reader to the same network. Run `./PocketFlow-WiFi.command` in Terminal and note the address it prints. The helper serves the installer for up to an hour.
2. On the PocketBook, open the browser settings. Choose the **applications** folder in internal storage as the download destination.
3. Open the address printed on your Mac. Save **PocketFlow.app**. If the browser cannot open the file, check the applications menu. Restart the reader if the app is missing.
4. Stop the Mac helper with **Ctrl+C**. Open **Applications → User applications → PocketFlow** on the reader.

You can also copy the app directly into the reader’s `applications/` folder over USB. Run only one version at a time.

## Connect

- Open the URL on the reader in a browser or scan its QR code. Select **EN** or **RU** in the header.
- **Device** shows the model reported by InkView. When the model code is missing, PocketFlow checks the firmware version for a recognizable model prefix. Local previews show that no reader is connected. Model detection does not use the serial number.
- Select the PocketFlow logo to open the root of **Files** and clear the current search. The footer shows free and total space on the reader’s internal storage, even when the file list is filtered.
- The path shows the current folder in plain text. Click an underlined folder name to return to it, or use the up arrow to go up one level.
- In **Files**, open a folder and use **Upload** or drop books onto the page. Use the download arrow to copy a book back. Select multiple items to download a ZIP, move or delete them. Only empty folders can be deleted.
- To use WebDAV, open **Device**. Check the selected operating system, then copy the address and follow the steps for Finder, File Explorer or GNOME Files. Switching to Linux changes the address to the format used by GNOME Files. If Windows WebClient is unavailable, use the **Files** tab in PocketFlow.
- If the library lists a filename instead of the title and author, choose **Device → Refresh library** and reopen the library on the reader.
- Tap **Stop** on the reader or **Device → Stop server** in the browser. The reader’s Next key toggles sharing and Back exits the app.

If the native screen fails, PocketFlow tries to open a temporary EPUB with a QR code and instructions in the last detected language (English if the screen failed before identifying the language). A text file provides the address if the card cannot open. Recovery sharing ends after 15 minutes or when stopped in the browser.

## Prepare a book

By default, uploads keep the original file and filename. Enable **Adapt book** separately for each title. Review the proposed filename, choose a format, and change only the options you need.

| Input | What you can do |
| --- | --- |
| EPUB | Edit title, author, language and cover. Optionally adjust the text layout. The editor saves a separate copy. |
| FB2, FB2.ZIP, TXT | Convert to EPUB. Use book metadata for the filename or enter a custom name. |
| DOCX | Convert paragraphs, headings, basic formatting, images and simple tables. Upload complex documents unchanged to preserve their layout. |
| PDF | Choose reflowable text with local English and Russian OCR, text with snapshots of complex pages, or page images. |

**Layout** uses a serif font, 3% side margins and 1.35 line spacing. The InkPad profile also wraps long code lines and fits tables and images to the page. Fixed-layout pages keep their original positioning.

**Covers** stay unchanged unless you select a JPEG or PNG or search Apple Books or Open Library. Searches send the query to the selected catalog. Select a result before saving.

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
