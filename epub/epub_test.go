package epub

import (
	"archive/zip"
	"bytes"
	"encoding/binary"
	"fmt"
	"hash/crc32"
	"image"
	"image/color"
	"image/png"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"unicode/utf16"
)

const containerXML = `<c:container xmlns:c="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><c:rootfiles><c:rootfile full-path="Книга/book.opf" media-type="application/oebps-package+xml"/></c:rootfiles></c:container>`
const chapter = `<?xml version="1.0"?><x:html xmlns:x="http://www.w3.org/1999/xhtml"><x:head><x:title>Тест</x:title></x:head><x:body><x:p id="p1">Всё &amp; ещё.</x:p></x:body></x:html>`

func packageXML(v, meta, extra string) string {
	spine := `<o:spine>`
	if v == "2.0" {
		extra += `<o:item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>`
		spine = `<o:spine toc="ncx">`
	} else {
		extra += `<o:item id="nav" href="nav.xhtml" properties="nav" media-type="application/xhtml+xml"/>`
		meta += `<o:meta property="dcterms:modified">2020-01-01T00:00:00Z</o:meta>`
	}
	return `<?xml version="1.0"?><o:package xmlns:o="http://www.idpf.org/2007/opf" xmlns:d="http://purl.org/dc/elements/1.1/" version="` + v + `" unique-identifier="uid"><o:metadata><d:identifier id="uid">urn:uuid:2e723494-abe3-494a-8baa-6462c5bd73ea</d:identifier><d:title id="name">Книга</d:title><d:creator>作者</d:creator><d:language>ru</d:language><!--not metadata text-->` + meta + `</o:metadata><o:manifest><o:item id="c" href="text/%D0%B3.xhtml" media-type="application/xhtml+xml"/>` + extra + `</o:manifest>` + spine + `<o:itemref idref="c"/></o:spine></o:package>`
}

func fixture(t *testing.T, opf string, extra map[string]string) string {
	t.Helper()
	filename := filepath.Join(t.TempDir(), "source.epub")
	f, err := os.Create(filename)
	if err != nil {
		t.Fatal(err)
	}
	z := zip.NewWriter(f)
	files := map[string]string{"META-INF/container.xml": containerXML, "Книга/book.opf": opf, "Книга/text/г.xhtml": chapter, "META-INF/unrelated": "untouched"}
	mime := []byte("application/epub+zip")
	w, err := z.CreateRaw(&zip.FileHeader{Name: "mimetype", Method: zip.Store, CRC32: crc32.ChecksumIEEE(mime), CompressedSize64: uint64(len(mime)), UncompressedSize64: uint64(len(mime))})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = w.Write(mime); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(opf, `version="2.0"`) {
		files["Книга/toc.ncx"] = `<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head><meta name="dtb:uid" content="urn:uuid:2e723494-abe3-494a-8baa-6462c5bd73ea"/></head><docTitle><text>Книга</text></docTitle><navMap><navPoint id="chapter" playOrder="1"><navLabel><text>Глава</text></navLabel><content src="text/%D0%B3.xhtml"/></navPoint></navMap></ncx>`
	} else {
		files["Книга/nav.xhtml"] = `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Содержание</title></head><body><nav epub:type="toc"><h1>Содержание</h1><ol><li><a href="text/%D0%B3.xhtml">Глава</a></li></ol></nav></body></html>`
	}
	for k, v := range extra {
		files[k] = v
	}
	for k, v := range files {
		w, err := z.Create(k)
		if err != nil {
			t.Fatal(err)
		}
		if _, err = io.WriteString(w, v); err != nil {
			t.Fatal(err)
		}
	}
	if err := z.Close(); err != nil {
		t.Fatal(err)
	}
	if err := f.Close(); err != nil {
		t.Fatal(err)
	}
	return filename
}

func outputFiles(t *testing.T, filename string) map[string]string {
	t.Helper()
	z, err := zip.OpenReader(filename)
	if err != nil {
		t.Fatal(err)
	}
	defer z.Close()
	if z.File[0].Name != "mimetype" || z.File[0].Method != zip.Store || z.File[0].Flags&8 != 0 || len(z.File[0].Extra) > 0 {
		t.Fatal("invalid OCF mimetype entry", z.File[0].FileHeader)
	}
	m := map[string]string{}
	for _, f := range z.File {
		r, err := f.Open()
		if err != nil {
			t.Fatal(err)
		}
		b, err := io.ReadAll(r)
		r.Close()
		if err != nil {
			t.Fatal(err)
		}
		m[f.Name] = string(b)
	}
	return m
}

func coverPNG(t *testing.T) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 3, 4))
	img.Set(0, 0, color.White)
	var b bytes.Buffer
	if err := png.Encode(&b, img); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

func TestAdaptEditAndAddCover(t *testing.T) {
	for _, v := range []string{"2.0", "3.0"} {
		t.Run(v, func(t *testing.T) {
			in := fixture(t, packageXML(v, "", ""), nil)
			old, _ := os.ReadFile(in)
			out := filepath.Join(t.TempDir(), "out.epub")
			cover := coverPNG(t)
			err := Adapt(in, out, Options{Title: "Я < & 世界", Author: "Анна", Language: "de", Cover: cover, Reflow: true})
			if err != nil {
				t.Fatal(err)
			}
			m, err := Inspect(out)
			if err != nil || m.Title != "Я < & 世界" || m.Author != "Анна" || m.Language != "de" || !m.Cover || m.Fixed {
				t.Fatalf("%+v %v", m, err)
			}
			files := outputFiles(t, out)
			p := files["Книга/book.opf"]
			if !strings.Contains(p, "<o:manifest>") || !strings.Contains(p, "<!--not metadata text-->") || !strings.Contains(p, `<d:title id="name">`) || !strings.Contains(p, `name="cover"`) {
				t.Fatal(p)
			}
			if v == "3.0" && !strings.Contains(p, `properties="cover-image"`) {
				t.Fatal(p)
			}
			contents := files["Книга/text/г.xhtml"]
			if !strings.Contains(contents, "<x:style") || !strings.Contains(contents, "max-width") || !strings.Contains(contents, `<x:p id="p1">Всё &amp; ещё.</x:p>`) {
				t.Fatal(contents)
			}
			if files["META-INF/unrelated"] != "untouched" || files["META-INF/container.xml"] != containerXML {
				t.Fatal("unrelated content changed")
			}
			found := false
			for _, data := range files {
				if bytes.Equal([]byte(data), cover) {
					found = true
				}
			}
			if !found {
				t.Fatal("missing cover image")
			}
			now, _ := os.ReadFile(in)
			if !bytes.Equal(old, now) {
				t.Fatal("source modified")
			}
			second := out + ".epub"
			if err := Adapt(out, second, Options{Title: m.Title, Reflow: true}); err != nil {
				t.Fatal(err)
			}
			again := outputFiles(t, second)
			if again["Книга/text/г.xhtml"] != contents {
				t.Fatal("repeated adaptation changed chapter")
			}
		})
	}
}

func TestReplaceExistingCoverKeepPath(t *testing.T) {
	in := fixture(t, packageXML("3.0", `<o:meta name="cover" content="ci"/>`, `<o:item id="ci" href="art.jpg" media-type="image/jpeg" properties="cover-image"/>`), map[string]string{"Книга/art.jpg": "old"})
	out := filepath.Join(t.TempDir(), "edit.epub")
	if err := Adapt(in, out, Options{Cover: coverPNG(t)}); err != nil {
		t.Fatal(err)
	}
	files := outputFiles(t, out)
	img, typ, err := image.Decode(strings.NewReader(files["Книга/art.jpg"]))
	if err != nil || typ != "jpeg" || img.Bounds().Dx() != 3 {
		t.Fatal(typ, err)
	}
	if files["Книга/text/г.xhtml"] != chapter {
		t.Fatal("untargeted chapter changed")
	}
}
func TestRefuseUnsafeCopies(t *testing.T) {
	in := fixture(t, packageXML("3.0", `<o:meta property="rendition:layout">pre-paginated</o:meta>`, ""), nil)
	if m, err := Inspect(in); err != nil || !m.Fixed {
		t.Fatal(m, err)
	}
	out := filepath.Join(t.TempDir(), "out.epub")
	if err := Adapt(in, out, Options{Reflow: true}); err == nil {
		t.Fatal("accepted fixed layout")
	}
	if _, err := os.Stat(out); !os.IsNotExist(err) {
		t.Fatal(err)
	}
	if err := Adapt(in, in, Options{}); err == nil {
		t.Fatal("accepted same path")
	}
	os.WriteFile(out, []byte("existing output"), 0600)
	if err := Adapt(in, out, Options{Title: "x"}); err == nil {
		t.Fatal("overwrote nonempty output")
	}
	in = fixture(t, packageXML("2.0", "", ""), map[string]string{"META-INF/encryption.xml": `<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:e="http://www.w3.org/2001/04/xmlenc#"><e:EncryptedData><e:EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/></e:EncryptedData></encryption>`})
	if err := Adapt(in, out+"2", Options{Title: "x"}); err == nil {
		t.Fatal("accepted encrypted content")
	}
}

func TestNoOpKeepsPackageAndOrder(t *testing.T) {
	p := packageXML("3.0", "", "")
	in := fixture(t, p, nil)
	out := filepath.Join(t.TempDir(), "tmp.epub")
	f, err := os.Create(out)
	if err != nil {
		t.Fatal(err)
	}
	f.Close()
	if err = Adapt(in, out, Options{Title: "Книга", Author: "作者", Language: "ru"}); err != nil {
		t.Fatal(err)
	}
	if got := outputFiles(t, out); got["Книга/book.opf"] != p || got["Книга/text/г.xhtml"] != chapter {
		t.Fatal("unrequested changes")
	}
}

func TestGuideArtworkAndFallbackCSS(t *testing.T) {
	// A guide-only EPUB 2 cover commonly points at XHTML containing an SVG image.
	p := packageXML("2.0", "", `<o:item id="cu" href="title.xhtml" media-type="application/xhtml+xml"/><o:item id="pic" href="front.png" media-type="image/png"/>`)
	p = strings.Replace(p, "</o:package>", `<o:guide><o:reference type="cover" title="Cover" href="title.xhtml"/></o:guide></o:package>`, 1)
	page := `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>C</title></head><body><svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><image xlink:href="front.png"/></svg></body></html>`
	withCSS := strings.Replace(chapter, "</x:head>", `<x:style type="text/css">body { font-family: fantasy }</x:style></x:head>`, 1)
	in := fixture(t, p, map[string]string{"Книга/title.xhtml": page, "Книга/front.png": "old", "Книга/text/г.xhtml": withCSS})
	out := filepath.Join(t.TempDir(), "book.epub")
	if m, err := Inspect(in); err != nil || !m.Cover {
		t.Fatal(m, err)
	}
	data := coverPNG(t)
	if err := Adapt(in, out, Options{Cover: data, Reflow: true}); err != nil {
		t.Fatal(err)
	}
	files := outputFiles(t, out)
	ch := files["Книга/text/г.xhtml"]
	if files["Книга/title.xhtml"] != page || files["Книга/front.png"] != string(data) || !strings.Contains(files["Книга/book.opf"], `name="cover" content="pic"`) {
		t.Fatal("guide artwork not updated in place")
	}
	if strings.Index(ch, reflowCSS) > strings.Index(ch, "fantasy") {
		t.Fatal("author's own styles must take precedence")
	}
}
func TestSVGArtworkCanBeReedited(t *testing.T) {
	p := packageXML("3.0", "", `<o:item id="vec" href="art/cover.svg" media-type="image/svg+xml" properties='cover-image'/>`)
	in := fixture(t, p, map[string]string{"Книга/art/cover.svg": "<svg/>"})
	data := coverPNG(t)
	out := filepath.Join(t.TempDir(), "book.epub")
	if err := Adapt(in, out, Options{Cover: data}); err != nil {
		t.Fatal(err)
	}
	files := outputFiles(t, out)
	pkg := files["Книга/book.opf"]
	if !strings.Contains(files["Книга/art/cover.svg"], "../pocketflow-art.png") || strings.Count(pkg, "cover-image") != 1 || files["Книга/pocketflow-art.png"] != string(data) {
		t.Fatal(pkg)
	}
	out2 := out + ".epub"
	if err := Adapt(out, out2, Options{Cover: data}); err != nil {
		t.Fatal(err)
	}
	if got := outputFiles(t, out2); len(got) != len(files) {
		t.Fatal("repeated SVG edits added unused artwork")
	}
}

func TestLimitsAndFailureCleanup(t *testing.T) {
	for _, x := range []struct {
		name  string
		files map[string]string
		opts  Options
	}{
		{"oversize XHTML", map[string]string{"Книга/text/г.xhtml": strings.Repeat("x", maxXHTML+1)}, Options{Reflow: true}},
		{"missing head", map[string]string{"Книга/text/г.xhtml": `<html xmlns="http://www.w3.org/1999/xhtml"><body/></html>`}, Options{Reflow: true}},
		{"invalid cover", nil, Options{Cover: []byte("bad")}},
		{"invalid ZIP path", map[string]string{"../outside": "value"}, Options{}},
		{"invalid language", nil, Options{Language: "ru Русский"}},
		{"XML control", nil, Options{Title: "bad\x00"}},
	} {
		t.Run(x.name, func(t *testing.T) {
			in := fixture(t, packageXML("3.0", "", ""), x.files)
			out := filepath.Join(t.TempDir(), "out.epub")
			if err := Adapt(in, out, x.opts); err == nil {
				t.Fatal("accepted invalid input")
			}
			if _, err := os.Stat(out); !os.IsNotExist(err) {
				t.Fatal("partial output left behind", err)
			}
		})
	}
}
func TestUTF16AndMainTitle(t *testing.T) {
	p := packageXML("3.0", `<d:title id="main">Main 📖</d:title><o:meta refines="#main" property="title-type">main</o:meta>`, "")
	encode := func(s string, order binary.ByteOrder) string {
		var b bytes.Buffer
		s = strings.Replace(s, `version="1.0"?`, `version="1.0" encoding="UTF-16"?`, 1)
		for _, u := range append([]uint16{0xfeff}, utf16.Encode([]rune(s))...) {
			if e := binary.Write(&b, order, u); e != nil {
				t.Fatal(e)
			}
		}
		return b.String()
	}
	for _, order := range []binary.ByteOrder{binary.BigEndian, binary.LittleEndian} {
		t.Run(fmt.Sprint(order), func(t *testing.T) {
			in := fixture(t, p, map[string]string{"Книга/book.opf": encode(p, order), "Книга/text/г.xhtml": encode(chapter, order)})
			m, err := Inspect(in)
			if err != nil || m.Title != "Main 📖" {
				t.Fatal(m, err)
			}
			out := filepath.Join(t.TempDir(), "out.epub")
			if err = Adapt(in, out, Options{Title: "正版", Reflow: true}); err != nil {
				t.Fatal(err)
			}
			m, err = Inspect(out)
			if err != nil || m.Title != "正版" {
				t.Fatal(m, err)
			}
			got := outputFiles(t, out)
			if !strings.Contains(got["Книга/book.opf"], `<d:title id="name">Книга</d:title>`) || !strings.Contains(got["Книга/text/г.xhtml"], "Всё &amp; ещё.") {
				t.Fatal("original language content lost")
			}
		})
	}
}

func TestEPUB2FixedDisplayOptions(t *testing.T) {
	in := fixture(t, packageXML("2.0", "", ""), map[string]string{"META-INF/com.apple.ibooks.display-options.xml": `<display_options><platform name="*"><option name="fixed-layout">true</option></platform></display_options>`})
	m, err := Inspect(in)
	if err != nil || !m.Fixed {
		t.Fatal(m, err)
	}
	out := filepath.Join(t.TempDir(), "fixed.epub")
	if err := Adapt(in, out, Options{Reflow: true}); err == nil {
		t.Fatal("reflowed fixed layout")
	}
	if err := Adapt(in, out, Options{Title: "Updated", Cover: coverPNG(t)}); err != nil {
		t.Fatal(err)
	}
	f := outputFiles(t, out)
	if !strings.Contains(f["Книга/pocketflow-cover.xhtml"], `name="viewport" content="width=3, height=4"`) {
		t.Fatal("missing fixed cover viewport")
	}
}

func TestMultipleCreatorsRoundTripWithoutLosingRefinements(t *testing.T) {
	const creators = `<d:creator id="a">Аркадий Стругацкий</d:creator><d:creator id="b">Борис Стругацкий</d:creator><o:meta refines="#b" id="b-sort" property="file-as">Стругацкий, Борис</o:meta><o:meta refines="#b-sort" property="alternate-script">B. Strugatsky</o:meta><d:contributor id="ed">Редактор</d:contributor>`
	const want = "Аркадий Стругацкий; Борис Стругацкий"
	opf := strings.Replace(packageXML("3.0", "", ""), "<d:creator>作者</d:creator>", creators, 1)
	src := fixture(t, opf, nil)
	m, err := Inspect(src)
	if err != nil || m.Author != want {
		t.Fatalf("metadata %#v, %v", m, err)
	}
	for _, input := range []string{"", want} {
		out := filepath.Join(t.TempDir(), "retained.epub")
		if err := Adapt(src, out, Options{Author: input, Title: "Пикник"}); err != nil {
			t.Fatal(err)
		}
		if !strings.Contains(outputFiles(t, out)["Книга/book.opf"], creators) {
			t.Fatal("original creator fields changed")
		}
	}
	out := filepath.Join(t.TempDir(), "edited.epub")
	if err := Adapt(src, out, Options{Author: "Иванов, Иван; Елена Новая"}); err != nil {
		t.Fatal(err)
	}
	m, err = Inspect(out)
	if err != nil || m.Author != "Иванов, Иван; Елена Новая" {
		t.Fatal(m, err)
	}
	pkg := outputFiles(t, out)["Книга/book.opf"]
	for _, old := range []string{"Борис", "Аркадий", `refines="#b"`, `refines="#b-sort"`, "B. Strugatsky"} {
		if strings.Contains(pkg, old) {
			t.Errorf("stale %q in %s", old, pkg)
		}
	}
	if !strings.Contains(pkg, "Редактор") || strings.Contains(pkg, "Иванов, Иван; Елена Новая</") {
		t.Fatal(pkg)
	}
}

func TestExistingLayoutProfilesAreNotDuplicated(t *testing.T) {
	for _, tc := range []struct {
		css, old string
		inkpad   bool
	}{
		{inkPadCSS, "PocketShelf", true},
		{reflowCSS, "PocketBook Shelf", false},
		{coverCSS, "PocketBook Shelf", true},
	} {
		profile := strings.Replace(tc.css, "PocketFlow", tc.old, 1)
		raw := []byte(`<html xmlns="http://www.w3.org/1999/xhtml"><head><style>` + profile + `</style></head><body/></html>`)
		result, changed, err := chapterWithStyle(raw, tc.inkpad)
		if err != nil || changed || string(result) != string(raw) {
			t.Errorf("duplicated profile from %s, changed=%v, error=%v", tc.old, changed, err)
		}
	}
}
