package server

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"sync/atomic"
	"testing"

	"github.com/ealol2142/PocketFlow/internal/catalog"
)

type catalogTransport func(*http.Request) (*http.Response, error)

func (f catalogTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func catalogReply(status int, data []byte) (*http.Response, error) {
	return &http.Response{StatusCode: status, Body: io.NopCloser(bytes.NewReader(data)), Header: make(http.Header)}, nil
}

func coverPNG(t *testing.T, shade uint8) []byte {
	t.Helper()
	var buf bytes.Buffer
	img := image.NewGray(image.Rect(0, 0, 50, 80))
	img.SetGray(0, 0, color.Gray{Y: shade})
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func TestCoverChoicesFromEditionsAndExplicitSelection(t *testing.T) {
	thumb := coverPNG(t, 40)
	full := coverPNG(t, 80)
	var imageRequests atomic.Int32
	var thumbRequests atomic.Int32
	transport := catalogTransport(func(r *http.Request) (*http.Response, error) {
		switch r.URL.Path {
		case "/search.json":
			if r.URL.Query().Get("title") != "Книга" || r.URL.Query().Get("author") != "Автор" {
				return nil, fmt.Errorf("search metadata lost: %v", r.URL.Query())
			}
			return catalogReply(200, []byte(`{"docs":[{"key":"/works/OL123W","title":"Книга","author_name":["Автор"],"cover_i":11}]}`))
		case "/works/OL123W/editions.json":
			return catalogReply(200, []byte(`{"entries":[{"title":"Книга","covers":[-1,11]},{"title":"Издание второе","publish_date":"2020","publishers":["Издатель"],"covers":[22,22]}]}`))
		case "/b/id/22-M.jpg":
			thumbRequests.Add(1)
			imageRequests.Add(1)
			return catalogReply(200, thumb)
		case "/b/id/22-L.jpg":
			imageRequests.Add(1)
			return catalogReply(200, full)
		default:
			return nil, fmt.Errorf("unexpected request %s", r.URL)
		}
	})
	s := &shelf{host: "example.com", catalog: &catalog.Client{HTTPClient: &http.Client{Transport: transport}}}
	w := httptest.NewRecorder()
	r := httptest.NewRequest("GET", "/api/covers?"+url.Values{"title": {"Книга"}, "author": {"Автор"}}.Encode(), nil)
	s.ServeHTTP(w, r)
	if w.Code != 200 {
		t.Fatal(w.Code, w.Body)
	}
	var choices struct{ Items []coverChoice }
	if err := json.Unmarshal(w.Body.Bytes(), &choices); err != nil || len(choices.Items) != 2 {
		t.Fatalf("choices: %s, %v", w.Body, err)
	}
	ch := choices.Items[1]
	if ch.ID != "id:22" || ch.Title != "Издание второе" || ch.Author != "Автор" || ch.Edition != "Издатель 2020" || imageRequests.Load() != 0 {
		t.Fatalf("unexpected choice or unrequested image download: %+v, %d", ch, imageRequests.Load())
	}
	for range 2 {
		w = httptest.NewRecorder()
		s.ServeHTTP(w, httptest.NewRequest("GET", ch.Thumbnail, nil))
		if w.Code != 200 || w.Header().Get("Content-Type") != "image/png" || !bytes.Equal(thumb, w.Body.Bytes()) {
			t.Fatalf("preview: %d %v", w.Code, w.Header())
		}
	}
	if thumbRequests.Load() != 1 {
		t.Fatal("repeated thumbnail fetched", thumbRequests.Load())
	}
	data, err := s.selectedCover(context.Background(), ch.ID)
	if err != nil || !bytes.Equal(data, full) {
		t.Fatal("incorrect selected image", err)
	}
}

func TestCoverIdentifierRejectedBeforeNetwork(t *testing.T) {
	s := &shelf{catalog: &catalog.Client{HTTPClient: &http.Client{Transport: catalogTransport(func(r *http.Request) (*http.Response, error) {
		t.Fatalf("invalid identifier reached network: %s", r.URL)
		return nil, nil
	})}}}
	for _, id := range []string{"", "id:0", "id:-2", "id:1/else", "isbn:9780385472570", "https://example.com/a.jpg"} {
		_, err := s.selectedCover(context.Background(), id)
		if p, ok := err.(problem); !ok || p.code != 400 {
			t.Errorf("selected %q: %v", id, err)
		}
		err = s.coverThumbnail(httptest.NewRecorder(), httptest.NewRequest("GET", "/api/cover-thumbnail?id="+url.QueryEscape(id), nil))
		if p, ok := err.(problem); !ok || p.code != 400 {
			t.Errorf("thumbnail %q: %v", id, err)
		}
	}
}

func TestCoverThumbnailParallelAndUnavailable(t *testing.T) {
	picture := coverPNG(t, 155)
	s := &shelf{catalog: &catalog.Client{HTTPClient: &http.Client{Transport: catalogTransport(func(r *http.Request) (*http.Response, error) {
		if r.URL.Host != "covers.openlibrary.org" || r.URL.Query().Get("default") != "false" {
			return nil, fmt.Errorf("unexpected address: %s", r.URL)
		}
		if strings.HasPrefix(r.URL.Path, "/b/id/1-") {
			return catalogReply(404, nil)
		}
		return catalogReply(200, picture)
	})}}}
	var wg sync.WaitGroup
	for i := 2; i < 14; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			w := httptest.NewRecorder()
			err := s.coverThumbnail(w, httptest.NewRequest("GET", fmt.Sprintf("/api/cover-thumbnail?id=id:%d", i), nil))
			if err != nil || !bytes.Equal(picture, w.Body.Bytes()) {
				t.Errorf("concurrent thumbnail %d: %v", i, err)
			}
		}()
	}
	wg.Wait()
	_, err := s.selectedCover(context.Background(), "id:1")
	if p, ok := err.(problem); !ok || p.code != 404 {
		t.Fatal(err)
	}
}

func TestCoverChoicesISBNAndMediumFallback(t *testing.T) {
	picture := coverPNG(t, 100)
	var mediumRequests int
	s := &shelf{host: "example.com", catalog: &catalog.Client{HTTPClient: &http.Client{Transport: catalogTransport(func(r *http.Request) (*http.Response, error) {
		switch r.URL.Path {
		case "/search.json":
			if r.URL.Query().Get("q") != "isbn:9780385472579" {
				t.Error(r.URL)
			}
			return catalogReply(200, []byte(`{"docs":[]}`))
		case "/b/isbn/9780385472579-M.jpg":
			mediumRequests++
			return catalogReply(200, picture)
		case "/b/isbn/9780385472579-L.jpg":
			return catalogReply(404, nil)
		default:
			return nil, fmt.Errorf("unexpected request: %s", r.URL)
		}
	})}}}
	w := httptest.NewRecorder()
	s.ServeHTTP(w, httptest.NewRequest("GET", "/api/covers?isbn=978-0-385-47257-9", nil))
	var choices struct{ Items []coverChoice }
	if err := json.Unmarshal(w.Body.Bytes(), &choices); err != nil || w.Code != 200 || len(choices.Items) != 1 || choices.Items[0].ID != "isbn:9780385472579" {
		t.Fatal(w.Code, w.Body, err)
	}
	got, err := s.selectedCover(context.Background(), choices.Items[0].ID)
	if err != nil || !bytes.Equal(got, picture) || mediumRequests != 1 {
		t.Fatalf("fallback: %v, medium requests: %d", err, mediumRequests)
	}
}

func TestCoverChoicesEmptyAndBrokenCatalog(t *testing.T) {
	for _, tc := range []struct {
		name, serverBody string
		upstream, want   int
	}{
		{"empty", `{"docs":[]}`, 200, 200},
		{"offline", "", 503, 502},
		{"bad-response", "<html>gateway</html>", 200, 502},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s := &shelf{host: "example.com", catalog: &catalog.Client{HTTPClient: &http.Client{Transport: catalogTransport(func(*http.Request) (*http.Response, error) {
				return catalogReply(tc.upstream, []byte(tc.serverBody))
			})}}}
			w := httptest.NewRecorder()
			s.ServeHTTP(w, httptest.NewRequest("GET", "/api/covers?title=test", nil))
			if w.Code != tc.want {
				t.Fatal(w.Code, w.Body)
			}
			if tc.want == 200 && strings.TrimSpace(w.Body.String()) != `{"items":[]}` {
				t.Fatal(w.Body)
			}
			if tc.want == 502 && !strings.Contains(w.Body.String(), "Open Library") {
				t.Fatal(w.Body)
			}
		})
	}
}
