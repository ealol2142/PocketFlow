package pocketflow

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"io"
	"net/url"
	"strings"
	"testing"

	"github.com/ealol2142/PocketFlow/epub"
)

func TestPrepareCreatesReadingCopy(t *testing.T) {
	c := fixture(t)
	prepare := func(name string, raw []byte, cover string) string {
		t.Helper()
		body, h := formFile(name, raw)
		res := c.req("POST", "/api/prepare?path=/&cover="+cover, body, h, 201)
		var result struct{ Path, Cover string }
		if e := json.Unmarshal(res, &result); e != nil {
			t.Fatal(e)
		}
		if result.Cover != "skipped" {
			t.Fatal(result)
		}
		return result.Path
	}
	text := []byte("Первая строка.\n\nВторая строка.")
	first := prepare("Исходник.txt", text, "0")
	again := prepare("Исходник.txt", text, "0")
	if first == again {
		t.Fatal("copy replaced earlier book")
	}
	if !strings.HasSuffix(first, ".epub") {
		t.Fatal(first)
	}
	b := c.req("GET", "/download?path="+url.QueryEscape(first), nil, nil, 200)
	z, e := zip.NewReader(bytes.NewReader(b), int64(len(b)))
	if e != nil {
		t.Fatal(e)
	}
	var valid bool
	for _, f := range z.File {
		if !strings.HasSuffix(f.Name, ".xhtml") {
			continue
		}
		r, e := f.Open()
		if e != nil {
			t.Fatal(e)
		}
		d, e := io.ReadAll(r)
		r.Close()
		if e != nil {
			t.Fatal(e)
		}
		if bytes.Contains(d, []byte("Вторая строка.")) && bytes.Contains(d, []byte("PocketFlow InkPad 3 Pro")) {
			valid = true
		}
	}
	if !valid {
		t.Fatal("text or device stylesheet missing")
	}
	c.req("GET", "/download?path="+url.QueryEscape("/Исходник.txt"), nil, nil, 404)
	body, h := formFile("bad.epub", []byte("not an epub"))
	c.req("POST", "/api/prepare?path=/", body, h, 400)
	list := c.req("GET", "/api/files?hidden=1", nil, nil, 200)
	if bytes.Contains(list, []byte("bad.epub")) || bytes.Contains(list, []byte(".pocketflow-")) {
		t.Fatalf("partial file left visible: %s", list)
	}
}
func TestCatalogMatchesEdition(t *testing.T) {
	docs := []catalogBook{{Title: "Текст другой книги", Authors: []string{"Автор"}, Cover: 1}, {Title: "Книга", Authors: []string{"Иван Петров"}, Cover: 7}, {Title: "Книга", Authors: []string{"Другой Автор"}, Cover: 8}}
	if n := chooseCover(epub.Metadata{Title: "Книга", Author: "Петров, Иван"}, docs); n != 7 {
		t.Fatal(n)
	}
	if n := chooseCover(epub.Metadata{Title: "Книга"}, docs); n != 0 {
		t.Fatal("ambiguous cover")
	}
}
