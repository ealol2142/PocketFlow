package convert

import (
	"archive/zip"
	"bytes"
	"encoding/base64"
	"encoding/xml"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/ealol2142/PocketFlow/epub"
)

func archive(t *testing.T, items map[string]string) []byte {
	t.Helper()
	var data bytes.Buffer
	w := zip.NewWriter(&data)
	for n, s := range items {
		f, err := w.Create(n)
		if err != nil {
			t.Fatal(err)
		}
		if _, err = io.WriteString(f, s); err != nil {
			t.Fatal(err)
		}
	}
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}
	return data.Bytes()
}

func run(t *testing.T, name string, data []byte) (string, error) {
	t.Helper()
	dir := t.TempDir()
	input, out := filepath.Join(dir, "upload"), filepath.Join(dir, "copy")
	if err := os.WriteFile(input, data, 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(out, nil, 0600); err != nil {
		t.Fatal(err)
	}
	return out, ToEPUB(input, name, out)
}
func readBook(t *testing.T, output string) (string, epub.Metadata) {
	t.Helper()
	meta, err := epub.Inspect(output)
	if err != nil {
		t.Fatal(err)
	}
	if err = epub.Adapt(output, filepath.Join(t.TempDir(), "adapted"), epub.Options{Reflow: true}); err != nil {
		t.Fatal(err)
	}
	z, err := zip.OpenReader(output)
	if err != nil {
		t.Fatal(err)
	}
	defer z.Close()
	if z.File[0].Name != "mimetype" || z.File[0].Method != zip.Store || z.File[0].Flags&8 != 0 {
		t.Fatal("invalid first local header")
	}
	var b strings.Builder
	for _, m := range z.File {
		if strings.HasSuffix(m.Name, ".xhtml") || strings.HasSuffix(m.Name, ".opf") {
			f, e := m.Open()
			if e != nil {
				t.Fatal(e)
			}
			raw, e := io.ReadAll(f)
			f.Close()
			if e != nil {
				t.Fatal(e)
			}
			d := xml.NewDecoder(bytes.NewReader(raw))
			for {
				_, e = d.Token()
				if e == io.EOF {
					break
				}
				if e != nil {
					t.Fatalf("%s: %v", m.Name, e)
				}
			}
			b.Write(raw)
		}
	}
	return b.String(), meta
}
func containsAll(t *testing.T, s string, want ...string) {
	t.Helper()
	for _, v := range want {
		if !strings.Contains(s, v) {
			t.Errorf("missing %q", v)
		}
	}
}

const pixel = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jN1sAAAAASUVORK5CYII="
const fiction = `<?xml version="1.0" encoding="UTF-8"?><FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink"><description><title-info><author><first-name>Лев</first-name><last-name>Толстой</last-name></author><book-title>Рассказ</book-title><coverpage><image l:href="#p"/></coverpage><lang>ru</lang></title-info><publish-info><isbn>978-5-389-07435-4</isbn></publish-info></description><body><section id="a"><title><p>Глава первая</p></title><p>Слово <strong>жирным</strong> и <emphasis>курсивом</emphasis><a type="note" l:href="#n">1</a></p><image l:href="#p"/></section></body><body name="notes"><section id="n"><title><p>Примечание</p></title><p>Сноска.</p></section></body><binary id="p" content-type="image/png">` + pixel + `</binary></FictionBook>`

func TestFB2AndZippedFB2(t *testing.T) {
	for _, name := range []string{"novel.FB2", "novel.fb2.ZIP"} {
		t.Run(name, func(t *testing.T) {
			data := []byte(fiction)
			if strings.HasSuffix(name, "ZIP") {
				data = archive(t, map[string]string{"text/novel.fb2": fiction})
			}
			out, err := run(t, name, data)
			if err != nil {
				t.Fatal(err)
			}
			s, m := readBook(t, out)
			if m.Title != "Рассказ" || m.Author != "Лев Толстой" || m.Language != "ru" || !m.Cover {
				t.Fatalf("%+v", m)
			}
			containsAll(t, s, "Глава первая", "Примечание", "Сноска.", "<strong>жирным</strong>", "<em>курсивом</em>", "978", "<img ", "epub:type=\"toc\"")
		})
	}
}
func TestFB2PublisherWrappers(t *testing.T) {
	const input = `<FictionBook><body><myheader id="top"><p>Предисловие <strong>издателя</strong></p></myheader><section><title><p>Глава 1</p></title><p>Основной текст</p></section><myfooter><p><a href="#top">К началу</a></p></myfooter></body></FictionBook>`
	out, err := run(t, "Книга.fb2", []byte(input))
	if err != nil {
		t.Fatal(err)
	}
	document, _ := readBook(t, out)
	containsAll(t, document, "Предисловие <strong>издателя</strong>", "Глава 1", "Основной текст", "К началу</a>")
}

func TestTXTEncodings(t *testing.T) {
	for _, tc := range []struct {
		label string
		data  []byte
	}{{"utf8", []byte("Привет\n\nМир")}, {"utf16", []byte{0xff, 0xfe, 0x1f, 4, 0x40, 4, 0x38, 4, 0x32, 4, 0x35, 4, 0x42, 4, 10, 0, 10, 0, 0x1c, 4, 0x38, 4, 0x40, 4}}, {"1251", []byte{0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2, 10, 10, 0xcc, 0xe8, 0xf0}}} {
		t.Run(tc.label, func(t *testing.T) {
			out, e := run(t, "Письмо.txt", tc.data)
			if e != nil {
				t.Fatal(e)
			}
			s, m := readBook(t, out)
			if m.Title != "Письмо" {
				t.Fatal(m)
			}
			containsAll(t, s, ">Привет</p>", ">Мир</p>")
		})
	}
}

const docStart = `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>`
const docEnd = `</w:body></w:document>`

func TestDOCX(t *testing.T) {
	img, e := base64.StdEncoding.DecodeString(pixel)
	if e != nil {
		t.Fatal(e)
	}
	data := archive(t, map[string]string{
		"word/document.xml":            docStart + `<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Начало</w:t></w:r></w:p><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Привет</w:t></w:r><w:r><w:drawing><a:blip r:embed="rId2"/></w:drawing></w:r></w:p>` + docEnd,
		"word/_rels/document.xml.rels": `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/pic.png"/></Relationships>`,
		"word/media/pic.png":           string(img), "docProps/core.xml": `<c:coreProperties xmlns:c="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Записки</dc:title><dc:creator>Автор</dc:creator></c:coreProperties>`})
	out, e := run(t, "book.docx", data)
	if e != nil {
		t.Fatal(e)
	}
	s, m := readBook(t, out)
	if m.Title != "Записки" || m.Author != "Автор" {
		t.Fatal(m)
	}
	containsAll(t, s, "<h1", "Начало", "<strong>Привет</strong>", "<img ")
}
func TestRejectUnreliableInput(t *testing.T) {
	for _, tc := range []struct {
		name string
		data []byte
	}{
		{"book.fb2.zip", archive(t, map[string]string{"1.fb2": fiction, "2.fb2": fiction})}, {"bad.txt", []byte{'a', 0, 'b'}}, {"bad.fb2", []byte(strings.Replace(fiction, "#p", "#absent", 1))},
		{"bad.docx", archive(t, map[string]string{"word/document.xml": docStart + `<w:altChunk r:id="x"/>` + docEnd})}, {"bad.pdf", []byte("%PDF")}} {
		_, err := run(t, tc.name, tc.data)
		if err == nil {
			t.Errorf("accepted %s", tc.name)
		}
	}
}

func TestRecognizesExplicitTXTChapterTitles(t *testing.T) {
	out, err := run(t, "Роман.txt", []byte("Глава первая\nРассказ.\n\nГлава 2. Встреча\nКонец."))
	if err != nil {
		t.Fatal(err)
	}
	s, _ := readBook(t, out)
	containsAll(t, s, "<h1", "Глава первая</a>", "Глава 2. Встреча</a>")
}
func TestRejectsOversizedBookTitleAndBrokenImage(t *testing.T) {
	for _, book := range []string{
		strings.Replace(fiction, "Рассказ", strings.Repeat("Я", 9000), 1),
		strings.Replace(fiction, pixel, base64.StdEncoding.EncodeToString([]byte("\x89PNG\r\n\x1a\ninvalid")), 1),
	} {
		if _, err := run(t, "book.fb2", []byte(book)); err == nil {
			t.Error("accepted invalid FB2 metadata or image")
		}
	}
}
func TestKeepsOccupiedDestination(t *testing.T) {
	dir := t.TempDir()
	in := filepath.Join(dir, "upload")
	out := filepath.Join(dir, "copy")
	if e := os.WriteFile(in, []byte("Hello"), 0600); e != nil {
		t.Fatal(e)
	}
	if e := os.WriteFile(out, []byte("Existing draft"), 0600); e != nil {
		t.Fatal(e)
	}
	if e := ToEPUB(in, "a.txt", out); e == nil {
		t.Fatal("overwrote occupied destination")
	}
	if raw, e := os.ReadFile(out); e != nil || string(raw) != "Existing draft" {
		t.Fatalf("changed destination: %q, %v", raw, e)
	}
}

func TestLatinAndUTF16FB2Declarations(t *testing.T) {
	xmlSource := `<?xml version="1.0" encoding="windows-1251"?><FictionBook><body><section><p>` + string([]byte{0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2}) + `</p></section></body></FictionBook>`
	out, e := run(t, "a.fb2", []byte(xmlSource))
	if e != nil {
		t.Fatal(e)
	}
	s, _ := readBook(t, out)
	containsAll(t, s, "Привет")
	doc := `<?xml version="1.0" encoding="UTF-16"?><FictionBook><body><section><p>Привет</p></section></body></FictionBook>`
	raw := []byte{0xfe, 0xff}
	for _, r := range doc {
		raw = append(raw, byte(r>>8), byte(r))
	}
	out, e = run(t, "b.fb2", raw)
	if e != nil {
		t.Fatal(e)
	}
	s, _ = readBook(t, out)
	containsAll(t, s, "Привет")
}

func TestFB2CoauthorsAndReadableFallbackTitle(t *testing.T) {
	src := strings.Replace(fiction, "</author>", "</author><author><nickname>Соавтор</nickname></author>", 1)
	out, err := run(t, "unrelated.fb2", []byte(src))
	if err != nil {
		t.Fatal(err)
	}
	_, m := readBook(t, out)
	if m.Author != "Лев Толстой; Соавтор" {
		t.Fatal(m)
	}
	out, err = run(t, "Имя_с_пробелами.txt", []byte("Текст."))
	if err != nil {
		t.Fatal(err)
	}
	_, m = readBook(t, out)
	if m.Title != "Имя с пробелами" {
		t.Fatal(m)
	}
}
