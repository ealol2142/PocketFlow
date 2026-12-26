package server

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

	"github.com/ealol2142/PocketFlow/internal/reader"
)

type checkServer struct {
	t       *testing.T
	session *Session
	client  *http.Client
	dir     string
}

func fixture(t *testing.T) *checkServer {
	t.Helper()
	dir := t.TempDir()
	s, e := Listen(dir, "127.0.0.1:0", Config{Version: "test", Model: reader.Model{Preview: true}})
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(s.Close)
	return &checkServer{t: t, dir: dir, session: s, client: &http.Client{}}
}
func (c *checkServer) req(method, route string, body io.Reader, headers map[string]string, status int) []byte {
	c.t.Helper()
	r, e := http.NewRequest(method, c.session.URL+route, body)
	if e != nil {
		c.t.Fatal(e)
	}
	for k, v := range headers {
		r.Header.Set(k, v)
	}
	res, e := c.client.Do(r)
	if e != nil {
		c.t.Fatal(e)
	}
	defer res.Body.Close()
	b, e := io.ReadAll(res.Body)
	if e != nil {
		c.t.Fatal(e)
	}
	if res.StatusCode != status {
		c.t.Fatalf("%s %s: got %d want %d: %s", method, route, res.StatusCode, status, b)
	}
	return b
}
func (c *checkServer) post(route string, data any, status int) []byte {
	c.t.Helper()
	b, e := json.Marshal(data)
	if e != nil {
		c.t.Fatal(e)
	}
	return c.req("POST", route, bytes.NewReader(b), map[string]string{"Content-Type": "application/json"}, status)
}
func formFile(name string, content []byte) (*bytes.Buffer, map[string]string) {
	b := new(bytes.Buffer)
	w := multipart.NewWriter(b)
	p, _ := w.CreateFormFile("file", name)
	_, _ = p.Write(content)
	_ = w.Close()
	return b, map[string]string{"Content-Type": w.FormDataContentType()}
}
func TestBrowserFileLifecycle(t *testing.T) {
	c := fixture(t)
	c.req("GET", "/api/files", nil, nil, 200)
	c.post("/api/mkdir", selection{Path: "/", Name: "Книги"}, 200)
	folder := "/Книги"
	name := "Лёд #1.epub"
	raw := []byte("111-ebook-222")
	b, h := formFile(name, raw)
	c.req("POST", "/api/upload?path="+url.QueryEscape(folder), b, h, 201)
	b, h = formFile(name, []byte("replacement"))
	c.req("POST", "/api/upload?path="+url.QueryEscape(folder), b, h, 409)
	file := folder + "/" + name
	route := "/download?path=" + url.QueryEscape(file)
	if got := c.req("GET", route, nil, nil, 200); !bytes.Equal(got, raw) {
		t.Fatal(string(got))
	}
	if got := c.req("GET", route, nil, map[string]string{"Range": "bytes=4-8"}, 206); string(got) != "ebook" {
		t.Fatal(string(got))
	}
	if got := c.req("GET", "/api/files?path="+url.QueryEscape(folder), nil, nil, 200); !bytes.Contains(got, []byte(name)) {
		t.Fatal(string(got))
	}
	c.post("/api/delete", selection{Paths: []string{folder}}, 409)
	arc := c.post("/api/zip", selection{Paths: []string{folder}}, 200)
	z, e := zip.NewReader(bytes.NewReader(arc), int64(len(arc)))
	if e != nil {
		t.Fatal(e)
	}
	f, e := z.Open(strings.TrimPrefix(file, "/"))
	if e != nil {
		t.Fatal(e)
	}
	data, e := io.ReadAll(f)
	_ = f.Close()
	if e != nil || !bytes.Equal(data, raw) {
		t.Fatal(e)
	}
	c.post("/api/rename", selection{Path: file, Name: "book.epub"}, 200)
	c.post("/api/rename", selection{Path: folder + "/book.epub", Name: "BOOK.epub"}, 200)
	c.post("/api/move", selection{Paths: []string{folder + "/BOOK.epub"}, Dest: "/"}, 200)
	c.post("/api/delete", selection{Paths: []string{"/BOOK.epub", folder}}, 200)
	c.req("GET", route, nil, nil, 404)
	c.req("GET", "/api/files", nil, nil, 200)
}
func TestLocalVolumeAndWebDAV(t *testing.T) {
	c := fixture(t)
	if e := os.Mkdir(filepath.Join(c.dir, "system"), 0755); e != nil {
		t.Fatal(e)
	}
	if e := os.Symlink(t.TempDir(), filepath.Join(c.dir, "escape")); e != nil {
		t.Fatal(e)
	}
	for _, p := range []string{"system", "escape"} {
		c.req("GET", "/api/files?path="+p, nil, nil, 403)
	}
	c.req("GET", "/api/files?path=../system", nil, nil, 400)
	if got := string(c.req("PROPFIND", "/dav/", nil, map[string]string{"Depth": "1"}, 207)); strings.Contains(got, "escape") || strings.Contains(got, "system/") {
		t.Fatal(got)
	}
	c.req("MKCOL", "/dav/Books", nil, nil, 201)
	c.req("PUT", "/dav/Books/a", strings.NewReader("orig"), nil, 201)
	c.req("PUT", "/dav/Books/a", strings.NewReader("new"), nil, 201)
	if got := string(c.req("GET", "/dav/Books/a", nil, nil, 200)); got != "new" {
		t.Fatal(got)
	}
	dest := map[string]string{"Destination": c.session.URL + "/dav/Books/b"}
	c.req("COPY", "/dav/Books/a", nil, dest, 201)
	c.req("COPY", "/dav/Books/a", nil, dest, 204)
	c.req("COPY", "/dav/Books", nil, map[string]string{"Destination": c.session.URL + "/dav/Books/child"}, 400)
	c.req("MOVE", "/dav/absent", nil, dest, 404)
	if got := string(c.req("GET", "/dav/Books/b", nil, nil, 200)); got != "new" {
		t.Fatal(got)
	}
	c.req("DELETE", "/dav/Books", nil, nil, 405)
	c.req("DELETE", "/dav/Books/a", nil, nil, 204)
	c.req("DELETE", "/dav/Books/b", nil, nil, 204)
	c.req("DELETE", "/dav/Books", nil, nil, 204)
	c.req("PROPFIND", "/dav/", nil, map[string]string{"Depth": "0"}, 207)
}
func TestInterruptedDAVPut(t *testing.T) {
	c := fixture(t)
	p := filepath.Join(c.dir, "book")
	if e := os.WriteFile(p, []byte("original"), 0600); e != nil {
		t.Fatal(e)
	}
	rt, e := os.OpenRoot(c.dir)
	if e != nil {
		t.Fatal(e)
	}
	defer rt.Close()
	s := &shelf{root: rt}
	r, _ := http.NewRequest("PUT", "http://localhost/dav/book", strings.NewReader("partial"))
	r.ContentLength = 100
	r = trackPUT(r)
	f, e := (davVolume{s}).OpenFile(r.Context(), "/book", os.O_CREATE|os.O_TRUNC|os.O_RDWR, 0600)
	if e != nil {
		t.Fatal(e)
	}
	_, _ = io.Copy(f, r.Body)
	if e = f.Close(); e == nil {
		t.Fatal("published incomplete write")
	}
	b, e := os.ReadFile(p)
	if e != nil || string(b) != "original" {
		t.Fatalf("original lost: %q %v", b, e)
	}
}

func TestGuestStopRequiresConfirmation(t *testing.T) {
	c := fixture(t)
	c.post("/api/stop", map[string]bool{"confirmed": false}, 400)
	select {
	case <-c.session.StopRequested:
		t.Fatal("stopped without confirmation")
	default:
	}
	c.post("/api/stop", map[string]bool{"confirmed": true}, 200)
	<-c.session.StopRequested
	c.post("/api/stop", map[string]bool{"confirmed": true}, 200)
}
