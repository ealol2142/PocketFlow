package epub

import (
	"archive/zip"
	"bytes"
	"image/png"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestIllustrations(t *testing.T) {
	art := coverPNG(t)
	opf := packageXML("3.0", "", `<o:item id="art" href="a%20b.png" media-type="image/png"/>`)
	src := fixture(t, opf, map[string]string{"Книга/a b.png": string(art), "Книга/unlisted.jpg": "extra", "META-INF/banner.png": "private"})
	orig, _ := os.ReadFile(src)
	_, items, err := InspectEditor(src)
	if err != nil || len(items) != 2 || items[0].Name != "Книга/a b.png" || items[0].Cover || items[1].Name != "Книга/unlisted.jpg" {
		t.Fatal(err, items)
	}
	key := items[0].Key
	err = PreviewImage(src, key, func(mime string, r io.Reader) error {
		preview, err := io.ReadAll(r)
		if mime != "image/png" || !bytes.Equal(preview, art) {
			t.Fatal(mime)
		}
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	if err = PreviewImage(src, "../book.opf", nil); err == nil {
		t.Fatal("arbitrary member accepted")
	}
	for angle, corner := range map[int][2]int{90: {3, 0}, 180: {2, 3}, 270: {0, 2}} {
		dest := filepath.Join(t.TempDir(), "edited.epub")
		if err = Adapt(src, dest, Options{Rotations: map[string]int{key: angle}, CoverKey: key}); err != nil {
			t.Fatal(err)
		}
		files := outputFiles(t, dest)
		m, list, err := InspectEditor(dest)
		if err != nil || !m.Cover || len(list) != 3 {
			t.Fatal(m, list, err)
		}
		if !list[0].Cover || files[list[0].Name] != files[items[0].Name] || files["Книга/unlisted.jpg"] != "extra" {
			t.Fatal("cover and image must match", list)
		}
		img, err := png.Decode(strings.NewReader(files[items[0].Name]))
		if err != nil {
			t.Fatal(err)
		}
		if (angle == 180 && img.Bounds().Dx() != 3) || (angle != 180 && img.Bounds().Dx() != 4) {
			t.Fatal(img.Bounds())
		}
		if _, _, _, a := img.At(corner[0], corner[1]).RGBA(); a != 65535 {
			t.Fatal("wrong rotation", angle)
		}
		z, err := zip.OpenReader(dest)
		if err != nil {
			t.Fatal(err)
		}
		if z.File[1].Name != "META-INF/container.xml" || z.File[2].Name != "Книга/book.opf" || z.File[3].Name != list[0].Name || !strings.Contains(files[z.File[2].Name], `type="cover"`) {
			t.Fatal("missing front cover information")
		}
		z.Close()
		actual, _ := os.ReadFile(src)
		if !bytes.Equal(actual, orig) {
			t.Fatal("modified source")
		}
	}
	for _, bad := range []Options{{CoverKey: "unknown"}, {CoverKey: key, Cover: art}, {Rotations: map[string]int{key: 60}}, {Rotations: map[string]int{"META-INF/banner.png": 90}}, {Rotations: map[string]int{items[1].Key: 180}}} {
		dest := filepath.Join(t.TempDir(), "refused.epub")
		if err := Adapt(src, dest, bad); err == nil {
			t.Fatal("accepted invalid image request")
		}
		if _, err := os.Stat(dest); !os.IsNotExist(err) {
			t.Fatal("partial output left behind")
		}
	}
}
