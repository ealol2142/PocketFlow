package pocketflow

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/ealol2142/PocketFlow/epub"
)

func bookForm(t *testing.T, name string, book []byte, fields map[string]string, cover []byte) (*bytes.Buffer, map[string]string) {
	t.Helper()
	var b bytes.Buffer
	w := multipart.NewWriter(&b)
	writeFile := func(key, filename string, data []byte) {
		p, err := w.CreateFormFile(key, filename)
		if err != nil {
			t.Fatal(err)
		}
		if _, err = p.Write(data); err != nil {
			t.Fatal(err)
		}
	}
	writeFile("file", name, book)
	for key, value := range fields {
		if err := w.WriteField(key, value); err != nil {
			t.Fatal(err)
		}
	}
	if cover != nil {
		writeFile("cover", "обложка.png", cover)
	}
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}
	return &b, map[string]string{"Content-Type": w.FormDataContentType()}
}

func TestIndependentBookOptionsAndPublishedNames(t *testing.T) {
	c := fixture(t)
	postBook := func(name string, b []byte, options string, fields map[string]string) string {
		t.Helper()
		body, headers := bookForm(t, name, b, fields, nil)
		data := c.req("POST", "/api/prepare?path=/&"+options, body, headers, 201)
		var result struct{ Path string }
		if err := json.Unmarshal(data, &result); err != nil {
			t.Fatal(err)
		}
		return result.Path
	}
	read := func(p string) []byte { return c.req("GET", "/download?path="+url.QueryEscape(p), nil, nil, 200) }
	book := []byte(`<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0"><description><title-info><author><first-name>Ричард</first-name><last-name>Морган</last-name></author><book-title>Видоизменённый углерод</book-title><lang>ru</lang></title-info></description><body><section><title><p>Начало</p></title><p>Пример текста.</p></section></body></FictionBook>`)
	pretty := postBook("morgan_richard_vidoizmenennyi_uglerod.fb2", book, "layout=0&naming=book", nil)
	if pretty != "/Ричард Морган — Видоизменённый углерод.epub" {
		t.Fatal(pretty)
	}
	contents := read(pretty)
	chapters := func(raw []byte) string {
		t.Helper()
		z, e := zip.NewReader(bytes.NewReader(raw), int64(len(raw)))
		if e != nil {
			t.Fatal(e)
		}
		var out strings.Builder
		for _, entry := range z.File {
			if strings.HasSuffix(entry.Name, ".xhtml") {
				r, e := entry.Open()
				if e != nil {
					t.Fatal(e)
				}
				_, e = io.Copy(&out, r)
				r.Close()
				if e != nil {
					t.Fatal(e)
				}
			}
		}
		return out.String()
	}
	const style = "PocketFlow InkPad 3 Pro"
	if strings.Contains(chapters(contents), style) {
		t.Fatal("unrequested layout change")
	}
	rawName := postBook("original_book.epub", contents, "layout=0&naming=original", nil)
	if rawName != "/original_book.epub" || !bytes.Equal(contents, read(rawName)) {
		t.Fatal("filename-only transfer changed EPUB")
	}
	edited := postBook("original_book.epub", contents, "layout=1&naming=book", map[string]string{"title": "Исправленное название"})
	if edited != "/Ричард Морган — Исправленное название.epub" || !strings.Contains(chapters(read(edited)), style) {
		t.Fatal(edited)
	}
	m, err := epub.Inspect(filepath.Join(c.dir, strings.TrimPrefix(edited, "/")))
	if err != nil || m.Author != "Ричард Морган" || m.Title != "Исправленное название" {
		t.Fatal(m, err)
	}
	md := c.req("GET", "/api/epub?path="+url.QueryEscape(rawName), nil, nil, 200)
	var details struct{ SuggestedName string }
	if err = json.Unmarshal(md, &details); err != nil || details.SuggestedName != strings.TrimPrefix(pretty, "/") {
		t.Fatal(string(md), err)
	}
	manual := postBook("original.epub", contents, "layout=0&naming=book", map[string]string{"name": "Моя книга.epub"})
	if manual != "/Моя книга.epub" || !bytes.Equal(read(manual), contents) {
		t.Fatal(manual)
	}
	body, h := bookForm(t, "bad.epub", contents, map[string]string{"coverId": "https://invalid.example/no"}, nil)
	c.req("POST", "/api/prepare?layout=0", body, h, 400)
	body, h = bookForm(t, "bad.epub", contents, nil, []byte("broken png"))
	c.req("POST", "/api/prepare?layout=0", body, h, 400)
	entries, err := os.ReadDir(c.dir)
	if err != nil || len(entries) != 4 {
		t.Fatal(entries, err)
	}
}

func TestCoverChoiceCarriesOnlyIntoItsBook(t *testing.T) {
	c := fixture(t)
	secondImage := coverPNG(t, 90)
	firstImage := coverPNG(t, 25)
	requested := make(chan string, 4)
	s := c.session.server.Handler.(*shelf)
	s.catalog.client = &http.Client{Transport: catalogTransport(func(r *http.Request) (*http.Response, error) {
		requested <- r.URL.Path
		switch r.URL.Path {
		case "/b/id/22-L.jpg":
			return catalogReply(200, secondImage)
		default:
			return catalogReply(404, nil)
		}
	})}
	post := func(name string, b []byte, fields map[string]string, cover []byte) (string, []byte) {
		t.Helper()
		body, h := bookForm(t, name, b, fields, cover)
		response := c.req("POST", "/api/prepare?layout=0&naming=book", body, h, 201)
		var result struct{ Path string }
		if err := json.Unmarshal(response, &result); err != nil {
			t.Fatal(err)
		}
		return result.Path, c.req("GET", "/download?path="+url.QueryEscape(result.Path), nil, nil, 200)
	}
	assertImage := func(raw, want []byte) {
		t.Helper()
		z, e := zip.NewReader(bytes.NewReader(raw), int64(len(raw)))
		if e != nil {
			t.Fatal(e)
		}
		var hits int
		for _, f := range z.File {
			if !strings.HasSuffix(f.Name, ".png") {
				continue
			}
			r, e := f.Open()
			if e != nil {
				t.Fatal(e)
			}
			data, e := io.ReadAll(r)
			r.Close()
			if e != nil {
				t.Fatal(e)
			}
			if !bytes.Equal(data, want) {
				t.Fatal("wrong cover in EPUB")
			}
			hits++
		}
		if hits != 1 {
			t.Fatal("missing or multiple cover images", hits)
		}
	}
	_, base := post("book.txt", []byte("Абзац."), nil, firstImage)
	assertImage(base, firstImage)
	_, same := post("keep.epub", base, nil, nil)
	if !bytes.Equal(same, base) || len(requested) != 0 {
		t.Fatal("default cover handling must preserve bytes and stay offline")
	}
	selected, b := post("choose.epub", base, map[string]string{"coverId": "id:22"}, nil)
	assertImage(b, secondImage)
	if len(requested) != 1 || <-requested != "/b/id/22-L.jpg" {
		t.Fatal("expected only the selected image")
	}
	var editor struct{ Images []epub.Illustration }
	params := "?path=" + url.QueryEscape(selected)
	info := c.req("GET", "/api/epub"+params, nil, nil, 200)
	if err := json.Unmarshal(info, &editor); err != nil || len(editor.Images) != 1 || !editor.Images[0].Cover {
		t.Fatal(string(info), err)
	}
	key := editor.Images[0].Key
	img := c.req("GET", "/api/epub/image"+params+"&key="+key, nil, nil, 200)
	if !bytes.Equal(img, secondImage) {
		t.Fatal("incorrect preview")
	}
	c.req("GET", "/api/epub/image"+params+"&key=../content.opf", nil, nil, 400)
	for degrees, status := range map[string]int{"90": 201, "75": 400} {
		var form bytes.Buffer
		fields := multipart.NewWriter(&form)
		for k, v := range map[string]string{"path": selected, "rotations": `{"` + key + `":` + degrees + `}`, "name": "turn" + degrees + ".epub"} {
			if err := fields.WriteField(k, v); err != nil {
				t.Fatal(err)
			}
		}
		if err := fields.Close(); err != nil {
			t.Fatal(err)
		}
		c.req("POST", "/api/epub", &form, map[string]string{"Content-Type": fields.FormDataContentType()}, status)
	}
	var raw bytes.Buffer
	mw := multipart.NewWriter(&raw)
	for k, v := range map[string]string{"path": selected, "name": "Новая копия.epub"} {
		if e := mw.WriteField(k, v); e != nil {
			t.Fatal(e)
		}
	}
	if e := mw.Close(); e != nil {
		t.Fatal(e)
	}
	c.req("POST", "/api/epub", &raw, map[string]string{"Content-Type": mw.FormDataContentType()}, 201)
	copy := c.req("GET", "/download?path="+url.QueryEscape("/Новая копия.epub"), nil, nil, 200)
	if !bytes.Equal(copy, b) || len(requested) != 0 {
		t.Fatal("existing-book editor changed unselected content")
	}
}
