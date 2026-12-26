// PocketFlow uses github.com/skip2/go-qrcode (Tom Harwood, MIT) to generate
// both forms of the connection code locally. The license accompanies vendor/.
package main

import (
	"archive/zip"
	"bytes"
	_ "embed"
	"fmt"
	"html"
	"io"
	"os"
	"path/filepath"
	"strings"

	"github.com/ealol2142/PocketFlow/internal/bookzip"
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

//go:embed templates/card.xhtml
var recoveryPage string

//go:embed templates/content.opf
var recoveryPackage string

//go:embed templates/toc.ncx
var recoveryContents string

func writeCard(w io.Writer, address string, code *qrcode.QRCode) error {
	image, err := code.PNG(-16) // integer pixels per module, with a four-module quiet zone
	if err != nil {
		return err
	}
	z := zip.NewWriter(w)
	if err := bookzip.WriteMimetype(z); err != nil {
		return err
	}
	const packageName = "content.opf"
	if err := bookzip.WriteContainer(z, packageName); err != nil {
		return err
	}

	lang := "en"
	hint := "Connect both devices to the same Wi-Fi network. Scan the QR code or open the address in your browser."
	note := fmt.Sprintf("No password required. Sharing stops in %d minutes. To stop sooner, choose Device → Stop server.", recoveryMinutes)
	if os.Getenv("POCKETFLOW_LANG") == "ru" {
		lang = "ru"
		hint = "В той же сети Wi-Fi отсканируйте QR-код или откройте адрес в браузере."
		note = fmt.Sprintf("Доступ без пароля на %d минут. Для отключения выберите «Устройство» → «Остановить сервер».", recoveryMinutes)
	}
	render := strings.NewReplacer(
		"{{lang}}", lang,
		"{{url}}", html.EscapeString(address),
		"{{hint}}", html.EscapeString(hint),
		"{{note}}", html.EscapeString(note),
	)
	for _, file := range []struct{ name, markup string }{
		{packageName, recoveryPackage},
		{"toc.ncx", recoveryContents},
		{"card.xhtml", recoveryPage},
	} {
		if err := bookzip.WriteText(z, file.name, render.Replace(file.markup)); err != nil {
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
