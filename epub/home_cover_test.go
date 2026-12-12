package epub

import (
	"archive/zip"
	"bytes"
	"encoding/binary"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// A library scan can use the central directory. A sequential preview must
// also find all the cover resources with complete local ZIP headers.
func TestHomeCoverLayout(t *testing.T) {
	src := fixture(t, packageXML("3.0", "", ""), nil)
	for _, mode := range []string{"add", "replace", "metadata"} {
		out := filepath.Join(t.TempDir(), mode+".epub")
		options := Options{Cover: coverPNG(t)}
		if mode == "metadata" {
			options = Options{Title: "Second edition"}
		}
		if err := Adapt(src, out, options); err != nil {
			t.Fatal(err)
		}
		raw, err := os.ReadFile(out)
		if err != nil {
			t.Fatal(err)
		}
		archive, err := zip.NewReader(bytes.NewReader(raw), int64(len(raw)))
		if err != nil {
			t.Fatal(err)
		}
		want := []string{"mimetype", "META-INF/container.xml", "Книга/book.opf", "Книга/cover.png", "Книга/cover.xhtml", "Книга/nav.xhtml"}
		if len(archive.File) < len(want) {
			t.Fatalf("%s: missing front matter", mode)
		}
		off := 0
		for i, f := range archive.File {
			name := f.Name
			if i < len(want) && name != want[i] {
				t.Fatalf("%s index %d: got %s, want %s", mode, i, name, want[i])
			}
			h := raw[off:]
			if string(h[:4]) != "PK\x03\x04" || binary.LittleEndian.Uint16(h[6:])&8 != 0 ||
				binary.LittleEndian.Uint32(h[14:]) != f.CRC32 || binary.LittleEndian.Uint32(h[18:]) != f.CompressedSize || binary.LittleEndian.Uint32(h[22:]) != f.UncompressedSize {
				t.Fatalf("%s: incomplete local header for %s", mode, name)
			}
			off += 30 + int(binary.LittleEndian.Uint16(h[26:])) + int(binary.LittleEndian.Uint16(h[28:])) + int(f.CompressedSize)
		}
		files := outputFiles(t, out)
		nav := files["Книга/nav.xhtml"]
		if strings.Count(nav, `epub:type="landmarks"`) != 1 || strings.Count(nav, `epub:type="cover" href="cover.xhtml"`) != 1 || !strings.Contains(nav, `epub:type="toc"`) {
			t.Fatal(mode, nav)
		}
		if _, err := parseXML([]byte(nav), false); err != nil {
			t.Fatal(err)
		}
		if !bytes.Equal([]byte(files["Книга/cover.png"]), coverPNG(t)) || files["Книга/text/г.xhtml"] != chapter {
			t.Fatal("book or artwork changed")
		}
		src = out
	}
}

func TestHomeCoverExistingLandmarks(t *testing.T) {
	nav := `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:e="http://www.idpf.org/2007/ops"><head><title>Index</title></head><body><nav e:type="landmarks"><ol><li><a e:type="bodymatter" href="text/г.xhtml">Text</a></li></ol></nav></body></html>`
	src := fixture(t, packageXML("3.0", "", ""), map[string]string{"Книга/nav.xhtml": nav})
	out := filepath.Join(t.TempDir(), "out.epub")
	if err := Adapt(src, out, Options{Cover: coverPNG(t)}); err != nil {
		t.Fatal(err)
	}
	got := outputFiles(t, out)["Книга/nav.xhtml"]
	if strings.Count(got, "landmarks") != 1 || !strings.Contains(got, "bodymatter") || !strings.Contains(got, `href="cover.xhtml"`) {
		t.Fatal(got)
	}
	if _, err := parseXML([]byte(got), false); err != nil {
		t.Fatal(err)
	}
}

func TestHomeCoverInReflowableBook(t *testing.T) {
	src := fixture(t, packageXML("3.0", "", ""), nil)
	out := filepath.Join(t.TempDir(), "out.epub")
	if err := Adapt(src, out, Options{Cover: coverPNG(t), Reflow: true, InkPad: true, Language: "en"}); err != nil {
		t.Fatal(err)
	}
	z, err := zip.OpenReader(out)
	if err != nil {
		t.Fatal(err)
	}
	defer z.Close()
	for _, f := range z.File {
		if f.Flags&8 != 0 && strings.HasSuffix(f.Name, ".xhtml") {
			t.Errorf("data descriptor on %s", f.Name)
		}
	}
	files := outputFiles(t, out)
	if !strings.Contains(files["Книга/text/г.xhtml"], inkPadCSS) || !strings.Contains(files["Книга/nav.xhtml"], ">Cover</a>") {
		t.Error("expected the edited chapter and an English cover link")
	}
}
