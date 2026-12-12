// PocketFlow uses github.com/skip2/go-qrcode (Tom Harwood, MIT) to generate
// both forms of the connection code locally. The license accompanies vendor/.
package main

import (
	"archive/zip"
	"bytes"
	"fmt"
	"hash/crc32"
	"html"
	"io"
	"os"
	"path/filepath"

	qrcode "github.com/skip2/go-qrcode"
)

// Publish complete files before READY. In particular, a partial EPUB must never
// be mistaken for a usable recovery card when its volume runs out of space.
func publish(path string, write func(io.Writer) error) error {
	tmp, err := os.CreateTemp(filepath.Dir(path), ".pocketflow-qr-")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	err = write(tmp)
	if closeErr := tmp.Close(); err == nil {
		err = closeErr
	}
	if err == nil {
		err = os.Rename(tmp.Name(), path)
	}
	return err
}

func connectionCard(url, matrixPath, epubPath string) error {
	code, err := qrcode.New(url, qrcode.Medium)
	if err != nil {
		return err
	}
	if epubPath != "" {
		return publish(epubPath, func(w io.Writer) error {
			return writeCard(w, url, code)
		})
	}
	if matrixPath == "" {
		return nil
	}
	var matrix bytes.Buffer
	fmt.Fprintln(&matrix, url)
	for _, row := range code.Bitmap() {
		for _, dark := range row {
			if dark {
				matrix.WriteByte('1')
			} else {
				matrix.WriteByte('0')
			}
		}
		matrix.WriteByte('\n')
	}
	return publish(matrixPath, func(w io.Writer) error {
		_, err := matrix.WriteTo(w)
		return err
	})
}

func writeCard(w io.Writer, address string, code *qrcode.QRCode) error {
	image, err := code.PNG(-16) // integer pixels per module, with a four-module quiet zone
	if err != nil {
		return err
	}
	z := zip.NewWriter(w)
	const mime = "application/epub+zip"
	// EPUB requires mimetype first, stored, with no local header extras.
	m, err := z.CreateRaw(&zip.FileHeader{Name: "mimetype", Method: zip.Store,
		CRC32: crc32.ChecksumIEEE([]byte(mime)), CompressedSize64: uint64(len(mime)), UncompressedSize64: uint64(len(mime))})
	if err != nil {
		return err
	}
	if _, err := io.WriteString(m, mime); err != nil {
		return err
	}
	url := html.EscapeString(address)
	lang := "en"
	hint := "Connect both devices to the same Wi-Fi network. Scan the QR code or open the address in your browser."
	note := "No password required. Sharing stops in 15 minutes. To stop sooner, choose Device → Stop server."
	if os.Getenv("POCKETFLOW_LANG") == "ru" {
		lang = "ru"
		hint = "В той же сети Wi-Fi отсканируйте QR-код или откройте адрес в браузере."
		note = "Доступ без пароля на 15 минут. Для отключения выберите «Устройство» → «Остановить сервер»."
	}
	card := `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="` + lang + `"><head><title>PocketFlow</title>
<style type="text/css">
html, body { height: 100%; margin: 0; }
body { display: table; width: 100%; text-align: center; }
.card { display: table-cell; vertical-align: middle; padding: 5% 0; }
h1, p { margin: 0.25em 0; text-align: center; }
img { width: 34%; height: auto; }
.url { font-weight: bold; }
@media (orientation: landscape) { img { width: 23%; } .card { padding: 1% 0; } }
</style></head><body><div class="card">
<h1>PocketFlow</h1><p class="url">` + url + `</p>
<p><img src="qr.png" alt="PocketFlow QR"/></p>
<p>` + hint + `</p>
<p>` + note + `</p></div></body></html>`
	for _, file := range []struct{ name, data string }{
		{"META-INF/container.xml", `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`},
		{"content.opf", `<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">` + url + `</dc:identifier><dc:title>PocketFlow Wi-Fi</dc:title><dc:language>` + lang + `</dc:language></metadata><manifest><item id="card" href="card.xhtml" media-type="application/xhtml+xml"/><item id="qr" href="qr.png" media-type="image/png"/><item id="toc" href="toc.ncx" media-type="application/x-dtbncx+xml"/></manifest><spine toc="toc"><itemref idref="card"/></spine></package>`},
		{"toc.ncx", `<?xml version="1.0"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head><meta name="dtb:uid" content="` + url + `"/><meta name="dtb:depth" content="1"/><meta name="dtb:totalPageCount" content="0"/><meta name="dtb:maxPageNumber" content="0"/></head><docTitle><text>PocketFlow</text></docTitle><navMap><navPoint id="card" playOrder="1"><navLabel><text>PocketFlow</text></navLabel><content src="card.xhtml"/></navPoint></navMap></ncx>`},
		{"card.xhtml", card},
	} {
		entry, err := z.Create(file.name)
		if err != nil {
			return err
		}
		if _, err := io.WriteString(entry, file.data); err != nil {
			return err
		}
	}
	entry, err := z.Create("qr.png")
	if err != nil {
		return err
	}
	if _, err := entry.Write(image); err != nil {
		return err
	}
	return z.Close()
}
