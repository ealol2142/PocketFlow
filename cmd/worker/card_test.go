package main

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"image/png"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestConnectionCardMatchesNativeMatrix(t *testing.T) {
	for _, lang := range []string{"ru", "en"} {
		t.Run(lang, func(t *testing.T) {
			t.Setenv("POCKETFLOW_LANG", lang)
			checkCard(t, lang)
		})
	}
}

func checkCard(t *testing.T, lang string) {
	t.Helper()
	dir := t.TempDir()
	matrix, card := filepath.Join(dir, "qr.txt"), filepath.Join(dir, "card.epub")
	const address = "http://192.168.123.254:8787"
	if err := connectionCard(address, matrix, ""); err != nil {
		t.Fatal(err)
	}
	raw, err := os.ReadFile(matrix)
	if err != nil {
		t.Fatal(err)
	}
	lines := strings.Split(strings.TrimSuffix(string(raw), "\n"), "\n")
	if len(lines) < 30 || lines[0] != address {
		t.Fatal("missing URL or QR rows")
	}
	rows := lines[1:]

	if err := connectionCard(address, "", card); err != nil {
		t.Fatal(err)
	}
	archive, err := zip.OpenReader(card)
	if err != nil {
		t.Fatal(err)
	}
	defer archive.Close()
	if len(archive.File) < 1 || archive.File[0].Name != "mimetype" || archive.File[0].Method != zip.Store {
		t.Fatal("invalid EPUB mimetype entry")
	}
	part := func(name string) []byte {
		t.Helper()
		f, err := archive.Open(name)
		if err != nil {
			t.Fatal(err)
		}
		defer f.Close()
		b, err := io.ReadAll(f)
		if err != nil {
			t.Fatal(err)
		}
		return b
	}
	page := part("card.xhtml")
	var layout struct {
		Style string `xml:"head>style"`
		Card  struct {
			Class string `xml:"class,attr"`
			Image struct {
				Src string `xml:"src,attr"`
			} `xml:"p>img"`
		} `xml:"body>div"`
	}
	if err := xml.Unmarshal(page, &layout); err != nil {
		t.Fatal(err)
	}
	if layout.Card.Class != "card" || !strings.Contains(layout.Style, "vertical-align: middle") {
		t.Fatal("recovery page must center the connection card")
	}
	if !bytes.Contains(page, []byte(address)) || layout.Card.Image.Src != "qr.png" {
		t.Fatal("missing human-readable URL or QR image")
	}
	want, avoid := "Остановить сервер", "Stop server"
	if lang == "en" {
		want, avoid = avoid, want
	}
	if bytes.Contains(part("card.xhtml"), []byte(avoid)) ||
		!bytes.Contains(part("content.opf"), []byte("<dc:language>"+lang+"</dc:language>")) {
		t.Fatal("incorrect language in recovery EPUB")
	}
	for _, label := range []string{"PocketFlow", want, `xml:lang="` + lang + `"`} {
		if !bytes.Contains(part("card.xhtml"), []byte(label)) {
			t.Fatalf("missing caption %q", label)
		}
	}
	im, err := png.Decode(bytes.NewReader(part("qr.png")))
	if err != nil {
		t.Fatal(err)
	}
	side := len(rows)
	if im.Bounds().Dx() != 16*side || im.Bounds().Dy() != 16*side {
		t.Fatal(im.Bounds())
	}
	for y, row := range rows {
		if len(row) != side {
			t.Fatalf("short row %d", y)
		}
		for x, value := range row {
			r, _, _, _ := im.At(x*16+8, y*16+8).RGBA()
			if value != '0' && value != '1' || (value == '1') != (r == 0) {
				t.Fatalf("PNG/matrix mismatch at (%d,%d)", x, y)
			}
			if (x < 4 || y < 4 || x >= side-4 || y >= side-4) && value != '0' {
				t.Fatalf("quiet zone at (%d,%d)", x, y)
			}
		}
	}
}
