package pocketflow

import (
	"encoding/json"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"
)

type testLibraryIndex struct{ requests atomic.Int32 }

func (idx *testLibraryIndex) request() { idx.requests.Add(1) }
func (idx *testLibraryIndex) status() string {
	if idx.requests.Load() == 0 {
		return "idle"
	}
	return "queued"
}

func TestPublishedBooksRequestLibraryRefresh(t *testing.T) {
	c := fixture(t)
	c.req("GET", "/api/library", nil, nil, 200)
	c.post("/api/library", struct{}{}, 503)
	index := new(testLibraryIndex)
	c.session.server.Handler.(*shelf).scanner = index
	send := func(count int32, route, name string, data []byte, status int) {
		t.Helper()
		b, h := formFile(name, data)
		c.req("POST", route, b, h, status)
		if got := index.requests.Load(); got != count {
			t.Fatalf("%s: requests %d, want %d", name, got, count)
		}
	}
	send(0, "/api/upload?path=/", "logo.png", []byte("unchanged"), 201)
	send(1, "/api/upload?path=/", "Новая.epub", []byte("book"), 201)
	send(1, "/api/upload?path=/", "Новая.epub", []byte("duplicate"), 409)
	send(1, "/api/prepare?path=/", "broken.fb2", []byte("invalid"), 400)
	send(2, "/api/prepare?path=/&layout=0&cover=skip", "Проза.txt", []byte("Глава 1\nТекст главы."), 201)
	c.req("PUT", "/dav/"+url.PathEscape("Ещё.epub"), strings.NewReader("book"), nil, 201)
	if got := index.requests.Load(); got != 3 {
		t.Fatal(got)
	}
	response := c.post("/api/library", struct{}{}, 200)
	var result struct{ Status string }
	if err := json.Unmarshal(response, &result); err != nil || result.Status != "queued" || index.requests.Load() != 4 {
		t.Fatal(string(response), err)
	}
}
