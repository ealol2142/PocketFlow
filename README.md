<p align="center">
  <img src="web/logo.svg" width="68" height="68" alt="">
</p>
<h1 align="center">PocketFlow for PocketBook</h1>
<p align="center">
  Send EPUBs and PDFs from your phone or computer to your e-reader over Wi-Fi, without a USB cable or cloud account.<br>
  Browse folders over WebDAV, edit EPUB covers and convert PDF to EPUB with local OCR.
</p>

<p align="center">
  <a href="https://github.com/ealol2142/PocketFlow/releases/latest/download/PocketFlow.pbi"><img src="docs/download.svg" width="260" height="46" alt="Download PocketFlow.pbi for PocketBook"></a>
</p>

<p align="center">
  <a href="https://ealol2142.github.io/PocketFlow/">PocketFlow website</a> ·
  <a href="README.ru.md" lang="ru">Как скачать книги на PocketBook по Wi-Fi</a> ·
  <a href="https://ealol2142.github.io/PocketFlow/de/" lang="de">Deutsch</a> ·
  <a href="https://ealol2142.github.io/PocketFlow/pl/" lang="pl">Polski</a> ·
  <a href="#install">Install or update</a> ·
  <a href="#pb-community-market">PB Community Market</a> ·
  <a href="https://github.com/ealol2142/PocketFlow/releases/latest">Release notes</a> ·
  <a href="#build-from-source">Build from source</a> ·
  <a href="CONTRIBUTING.md">Contribute</a>
</p>

## Transfer books to PocketBook over Wi-Fi

1. [Install PocketFlow](#install) on the reader. Open **Applications → Services → PocketFlow**.
2. Connect your phone or computer to the same trusted Wi-Fi network. Scan the QR code or enter the address shown on the reader in a browser.
3. Open a folder and select **Upload**, or drag your books onto the page. Keep the original files or [prepare an EPUB](#prepare-a-book). Select **Upload to reader**.

- **On your phone**, [try a sample transfer from iPhone or Android](https://ealol2142.github.io/PocketFlow/from-phone/#demo) before installing.
- **On your computer**, [send books from Windows, macOS or Linux](https://ealol2142.github.io/PocketFlow/from-computer/), including PDFs too large for email.
- **On your reader**, [learn how to download a book in the PocketBook browser](https://ealol2142.github.io/PocketFlow/browser/) or [download The Last Ferry as a sample EPUB](https://ealol2142.github.io/PocketFlow/samples/last-ferry-en.epub).

You can also [connect the reader as a WebDAV drive](https://ealol2142.github.io/PocketFlow/webdav/) from macOS, Windows or Linux. PocketFlow runs on the reader and needs no desktop client.

**Tested on** · PocketBook InkPad 3 Pro (PB740-2), firmware 6.8.4521, B288. Other models and firmware versions are unverified. PocketFlow is an independent [open-source project](LICENSE).

> [!IMPORTANT]
> Use a trusted Wi-Fi network. The reader serves files over HTTP and WebDAV without a password. Anyone who can reach it can read, change and delete accessible files. Select **Device → Stop server** when you finish.

<p align="center">
  <img src="docs/assets/transfer.svg" width="400" alt="Illustration of an EPUB sent from the PocketFlow browser window to a PocketBook e-reader">
</p>

## Install

### PB Community Market

If you don’t have PB Community Market on your reader yet, [install the catalogue](https://github.com/misko903/pocketbook-market#install) first. Market downloads PocketFlow and adds its shortcut. No manual PBI or ZIP download is needed.

1. Connect your reader to Wi-Fi and open **PB Community Market**.
2. Go to **Tools → PocketFlow**, tap **Install** and wait for the installation to finish.
3. Open **Applications → Services → PocketFlow**. If the shortcut is missing, turn the reader off completely and back on.

**Missing from Tools?** Choose **More → Settings → Refresh the catalogue**. Market filters apps by model and firmware. The [PocketFlow listing](https://github.com/misko903/pocketbook-market/blob/main/catalog/apps/pocketflow.json) currently covers Allwinner readers running firmware 6.x through 6.10.x.

**Updates.** Close PocketFlow. When a new version is available in Market, select **Updates → PocketFlow → Update**.

### Reader browser (.pbi)

**Download only [PocketFlow.pbi](https://github.com/ealol2142/PocketFlow/releases/latest/download/PocketFlow.pbi).** It includes the app and the menu icon. On the PB740-2 with firmware 6.8.4521, one restart completes setup.

1. Close PocketFlow if it is running. Connect to Wi-Fi and open **Applications → Browser**.
2. Open the menu beside the address bar, choose **Settings** and tap the current download folder. Select **Internal storage → Downloads** and confirm.
3. Tap the **PocketFlow.pbi** link at the start of this section. Wait for the download to finish.
4. Close the browser. Open **Library → Folders → Downloads → PocketFlow.pbi** and confirm installation. Wait for **Menu updated**.
5. Restart the reader once. Open **Applications → Services → PocketFlow** to display the QR code. On firmware without a Services group, check **General**.

The installer replaces `applications/PocketFlow.app` and registers its shortcut. Copying a PBI to `applications` skips installation. If a blank shortcut in **General** returns you to the Home screen, open the installer from **Downloads** as in step 4.

### Standalone app for readers that cannot open PBI files

1. In **Browser → Settings**, change the download folder to **Internal storage → applications**.
2. Save [PocketFlow.app](https://github.com/ealol2142/PocketFlow/raw/refs/heads/downloads/PocketFlow.app) there. Keep the filename unchanged. Dismiss an “unsupported format” message if the browser tries to open the downloaded app.
3. Restore your previous download folder. Close the browser and open **Applications → User applications → PocketFlow**. An older shortcut may be in **General** or **Services**. If the app is missing, restart the reader and look again.
4. Launch PocketFlow once to register the icon, then restart the reader. Check **Services**.

### Install over Wi-Fi from a Mac

If the reader cannot load GitHub, use a Mac with Python 3 on the same trusted Wi-Fi network.

1. On the Mac, download and extract [PocketFlow-WiFi.zip](https://github.com/ealol2142/PocketFlow/releases/latest/download/PocketFlow-WiFi.zip). Keep `PocketFlow.pbi`, `PocketFlow.app` and `PocketFlow-WiFi.command` together.
2. Open Terminal in the extracted folder and run `python3 PocketFlow-WiFi.command`. Leave Terminal open.
3. On the reader, set the browser download folder to **Downloads**. Open the local address printed in Terminal and download **PocketFlow.pbi**. Follow steps 4 and 5 of the browser instructions above.
4. Press **Ctrl+C** on the Mac to stop sharing. The helper stops automatically after one hour.

For USB installation, copy `PocketFlow.app` to `applications/` and follow the standalone launch steps.

## Connect

Open the address shown on the reader or scan its QR code. If the site does not open, keep the QR screen visible, check that both devices can reach each other on the same Wi-Fi network and enter the full HTTP address including the port. If necessary, turn Wi-Fi off and back on on the reader, then restart PocketFlow.

The QR screen uses Russian for a Russian system locale and English otherwise. The browser interface follows the browser language and remembers the **EN** or **RU** selection.

### Files and WebDAV

- **Device** shows the model reported by InkView. If the code is missing, PocketFlow checks the firmware version and the reader’s system configuration for a model code. Local previews show that no reader is connected. Model detection does not use the serial number.
- Select the PocketFlow logo to open the root of **Files** and clear the current search. The footer shows free and total space on the reader’s internal storage. The blue bar shows the percentage used.
- The path shows the current folder in plain text. Click an underlined folder name to return to it, or use the up arrow to go up one level.
- In **Files**, open a folder and use **Upload** or drop books onto the page. Use the download arrow to copy a book back. Select multiple items to download a ZIP, move or delete them. Only empty folders can be deleted.
- Click an EPUB filename or choose **… → Edit EPUB** to edit a copy.
- To use WebDAV, open **Device**. Check the selected operating system, then copy the address and follow the steps for Finder, File Explorer or GNOME Files. Switching to Linux changes the address to the format used by GNOME Files. If Windows WebClient is unavailable, use the **Files** tab in PocketFlow.
- If the library lists a filename instead of the title and author, choose **Device → Refresh library** and reopen the library on the reader.
- Tap **Stop** on the reader or **Device → Stop server** in the browser. The reader’s Next key toggles sharing and Back exits the app.

If the native screen fails, PocketFlow hands the built-in reader a temporary QR page on internal storage. It uses the last detected language, defaulting to English. If the page cannot be created or the reader rejects the request, PocketFlow tries a text view. These files live in a hidden session directory under `applications`, excluded from PocketFlow and WebDAV. Normal shutdown removes them. Recovery sharing ends after 15 minutes or when stopped in the browser.

### Which download do I need?

With [PB Community Market](#pb-community-market), the catalogue downloads **PocketFlow-PocketBook-Market.zip** for you. For the reader’s browser, use **PocketFlow.pbi**. **PocketFlow-WiFi.zip** is the Mac helper bundle. If your reader cannot open PBI files, use the [standalone app](#standalone-app-for-readers-that-cannot-open-pbi-files).

### Applications menu and recovery

PocketFlow supplies two 120 × 120 grayscale outline icons. The [menu format](https://github.com/mikedigriz/Syncthing-for-PocketBook/blob/main/view.json) varies by firmware. The installer preserves the original `system/config/desktop/view.json` as `.pocketflow-view.json.bak` in the same folder. It can move a previous PocketFlow entry from General to Services. It refuses to overwrite other edits. No menu file is distributed in the installer.

To undo the registration, save **Restore menu** from the Mac installer in `applications`, open **PocketFlow-RestoreIcon** and restart after confirmation. This disables automatic reinstallation on launch. **Install shortcut** explicitly enables the entry again. Both tools require `applications/PocketFlow.app`. The alternate download **PFStart.app** runs PocketFlow without changing the menu.

### Book covers on the Home screen

If the largest Home tile shows text even though **Edit EPUB** shows the right cover, open the book in **Files → Edit EPUB** and choose **Save a copy**. In the development version, saving a supported PocketFlow PDF conversion this way gives the copy a fresh book ID and keeps the existing cover. You can keep the Russian filename. If the name is already taken, PocketFlow adds a number such as `(2)`.

Open the new file through **Library → Folders**, then return to Home. Reading progress may start over in the copy. The original file stays in place. To hide an old tile on the PB740-2, long-press it and choose **Remove from Home Screen**. **Delete** removes the book itself.

## Prepare a book

By default, uploads keep the original file and filename. Enable **Adapt book** separately for each title. Review the proposed filename, choose a format, and change only the options you need.

| Input | What you can do |
| --- | --- |
| EPUB | Edit title, author, language and cover. Optionally adjust the text layout. The editor saves a separate copy. |
| FB2, FB2.ZIP, TXT | Convert to EPUB. Use book metadata for the filename or enter a custom name. |
| DOCX | Convert paragraphs, headings, basic formatting, images and simple tables. Upload complex documents unchanged to preserve their layout. |
| PDF | Choose reflowable text with local English and Russian OCR, text with snapshots of complex pages, or page images. |

**Layout** uses a serif font, 3% side margins and 1.35 line spacing. The InkPad profile also wraps long code lines and fits tables and images to the page. Fixed-layout pages keep their original positioning.

For PDF conversions, **Author — Title** takes the destination folder into account. For long paths, PocketFlow drops a series label or subtitle from the filename and may use the title alone. The full title and author stay in the EPUB. You can always enter a custom filename.

### Images and covers

**[Change an EPUB cover](https://ealol2142.github.io/PocketFlow/epub-cover/)** · Open a book in **Files**. The editor shows its current cover or **No cover selected**. Open **Images in this book** to browse six images at a time, enlarge a preview or rotate it in 90° steps. Choose **Set as cover** if you want to replace the cover. Select **Apply** to return to the editor, then **Save a copy**. The original stays intact.

EPUB rotation supports JPEG, PNG and static GIF up to 8 MiB and 8 megapixels per image. For other browser-readable formats, rotation applies to the new cover only. Inline drawings inside chapter markup do not appear as separate files in the gallery.

**PDF upload** · Enable **Adapt book** and choose **EPUB**. Open **Images and cover → PDF pages and images**. Enter a page number or select **Images** to browse raster images on a page. Vector graphics appear in the page preview.

- **Rotate in book** appears after you rotate a preview. It applies the angle to that page or all uses of that image on the page. **Reset in book** removes the correction. A corrected page is saved as a snapshot so its orientation survives conversion. You can still change the text size on other reflowable pages.
- **Set as cover** uses the preview and its current rotation for the cover. You can choose a cover independently of corrections in the book. Check its thumbnail and source in the upload form. **Clear selection** removes the cover choice.
- A PDF starts with **No cover selected**. PocketFlow renders the chosen cover at up to 1872 pixels on its long edge and reduces large JPEGs for the Home preview. Uploading the original PDF preserves its contents.
- If the first page shows the back cover, spine and front cover together, PocketFlow checks the title on the spine to identify the front panel. Check the preview before selecting it.

You can also upload a JPEG or PNG or search Apple Books or Open Library. Searches send the query to the selected catalog. Select a result before saving.

**[PDF to EPUB conversion](https://ealol2142.github.io/PocketFlow/pdf-to-epub/)** runs on the computer or phone. In **Reflowable text with OCR for scans**, PocketFlow extracts digital text directly. A link, diagram or formula can share a page with searchable paragraphs. Complex regions are saved as image fragments in reading order. Pages that cannot be separated safely stay as full images. OCR runs on scans that lack usable text and can take several minutes or introduce errors. The transfer summary counts all pages with text and reports OCR separately. If the EPUB grows by more than 50% and 512 KiB, you can send either file or skip it. Password-protected PDFs can be transferred unchanged.

**Reading a converted PDF**

[Compare the original PDF and converted EPUB of *The Last Ferry*](https://ealol2142.github.io/PocketFlow/pdf-to-epub/#sample) on your reader before installing PocketFlow. Try resizing the text and following the footnote back to the first paragraph.

- Paragraphs can continue across the original page boundaries. PocketFlow joins words split at line endings and removes recognized running headers, page numbers and rules. It divides long chapters into smaller files at section or paragraph boundaries.
- For code examples, PocketFlow measures indentation from the positions of the characters. If a listing continues on a facing page, it can use the new margin to keep the same indentation. Where the alignment is unclear, PocketFlow keeps an image of the example.
- Use the reader’s contents menu or tap a linked entry at the front of the book. PocketFlow matches PDF bookmarks to headings. If there are no bookmarks, it checks the printed contents against the headings in the book. Sections on the same PDF page can have separate destinations.
- PocketFlow moves matched footnotes to a separate notes section. Tap a number such as **[3]** to read a note, then tap **↩** to return to the passage. A caption without a matching reference stays next to the illustration.
- Tap a linked citation number to open the bibliography entry. When several passages cite the same source, the return links are numbered.

Results depend on the PDF’s text and structure. Scans and pages saved as images may have fewer links. To update an existing conversion, upload the original PDF again and save the EPUB under a different name. Keep the old copy if you want to retain its reading position and annotations.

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

To build the installer with the same app and menu setup, install Info-ZIP and run the following command from the repository root.

```sh
python3 build/pbi.py ./PocketFlow.app "$(awk -F'"' '/^const version = / {print $2}' server.go | sed 's/-local$//')"
```

The installer requires a numeric version. The command strips the `-local` suffix for the installer while keeping it in the app. The resulting `PocketFlow.pbi` uses the [community installer format](https://www.mobileread.com/forums/showthread.php?t=358274). Place both files next to `PocketFlow-WiFi.command` to offer them in the reader's browser.

The build checks the SHA-256 digest of the InkView 6.8 B288 link library. To use a local copy, set `INKVIEW_LIB_DIR` to the folder containing `libinkview.so`. Use `ZIG` to specify a Zig executable. The resulting app contains an InkView front end and a Go server for ARMv7. The reader supplies the InkView runtime.

For a desktop preview, use a folder of disposable test files. Operations affect the files in that folder.

```sh
go run ./cmd/preview -root "$(mktemp -d)"
```

Run `build/check` to test the server, reader controls, browser and packaging. See the [test requirements](CONTRIBUTING.md#run-checks), [project map](CONTRIBUTING.md#where-to-work) and [network model](SECURITY.md).

## License

The original PocketFlow code and mark are covered by the [MIT License](LICENSE). Bundled components retain their [own licenses and notices](THIRD_PARTY.md).
