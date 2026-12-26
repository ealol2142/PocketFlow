package server

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"github.com/ealol2142/PocketFlow/internal/catalog"
)

const testAppleImage = "https://is1-ssl.mzstatic.com/image/thumb/Publication128/v4/ab/cd/cover.jpg/100x100bb.jpg"
const testAppleBooks = `{"results":[{"kind":"ebook","trackId":61,"trackName":"Книга","artistName":"Автор","releaseDate":"2014-05-01T07:00:00Z","publisherName":"Издатель","artworkUrl100":"` + testAppleImage + `"},{"kind":"ebook","trackId":61,"artworkUrl100":"` + testAppleImage + `"},{"kind":"song","trackId":62,"artworkUrl100":"` + testAppleImage + `"},{"kind":"ebook","trackId":63,"artworkUrl100":"https://example.com/image/thumb/Publication1/art/100x100bb.jpg"}]}`

func TestAppleCoverChoicesAndSelection(t *testing.T) {
	thumb, large := coverPNG(t, 12), coverPNG(t, 88)
	transport := catalogTransport(func(r *http.Request) (*http.Response, error) {
		switch r.URL.Host + r.URL.Path {
		case "itunes.apple.com/search":
			q := r.URL.Query()
			if q.Get("term") != "Книга Автор" || q.Get("country") != "us" || q.Get("entity") != "ebook" || q.Get("media") != "ebook" {
				t.Error(r.URL)
			}
			return catalogReply(200, []byte(testAppleBooks))
		case "is1-ssl.mzstatic.com/image/thumb/Publication128/v4/ab/cd/cover.jpg/200x200bb.jpg":
			return catalogReply(200, thumb)
		case "is1-ssl.mzstatic.com/image/thumb/Publication128/v4/ab/cd/cover.jpg/600x600bb.jpg":
			return catalogReply(200, large)
		default:
			return nil, fmt.Errorf("unexpected request: %s", r.URL)
		}
	})
	s := &shelf{host: "example.com", catalog: &catalog.Client{HTTPClient: &http.Client{Transport: transport}}}
	w := httptest.NewRecorder()
	params := url.Values{"title": {"Книга"}, "author": {"Автор"}, "provider": {"apple"}}
	s.ServeHTTP(w, httptest.NewRequest("GET", "/api/covers?"+params.Encode(), nil))
	var result struct{ Items []coverChoice }
	if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil || w.Code != 200 || len(result.Items) != 1 {
		t.Fatal(w.Code, w.Body, err)
	}
	ch := result.Items[0]
	if ch.ID != "apple:61" || ch.Author != "Автор" || ch.Title != "Книга" || !strings.Contains(ch.Edition, "Издатель") || !strings.Contains(ch.Edition, "2014") {
		t.Fatal(ch)
	}
	w = httptest.NewRecorder()
	s.ServeHTTP(w, httptest.NewRequest("GET", ch.Thumbnail, nil))
	if w.Code != 200 || !bytes.Equal(w.Body.Bytes(), thumb) {
		t.Fatal(w.Code, w.Body)
	}
	got, err := s.selectedCover(context.Background(), ch.ID)
	if err != nil || !bytes.Equal(got, large) {
		t.Fatal(err)
	}
}

func TestAppleCoverResolvesUncachedID(t *testing.T) {
	image := coverPNG(t, 11)
	c := &catalog.Client{HTTPClient: &http.Client{Transport: catalogTransport(func(r *http.Request) (*http.Response, error) {
		if r.URL.Path == "/lookup" && r.URL.Host == "itunes.apple.com" && r.URL.Query().Get("id") == "61" {
			return catalogReply(200, []byte(testAppleBooks))
		}
		if r.URL.String() == strings.Replace(testAppleImage, "100x100", "600x600", 1) {
			return catalogReply(200, image)
		}
		return nil, fmt.Errorf("unexpected request: %s", r.URL)
	})}}
	got, err := (&shelf{catalog: c}).selectedCover(context.Background(), "apple:61")
	if err != nil || !bytes.Equal(got, image) {
		t.Fatal(err)
	}
}

func TestAppleDoesNotFollowForeignArtwork(t *testing.T) {
	c := &catalog.Client{HTTPClient: &http.Client{Transport: catalogTransport(func(r *http.Request) (*http.Response, error) {
		if r.URL.Host != "itunes.apple.com" || r.URL.Path != "/lookup" {
			t.Fatalf("foreign or mismatched image fetch: %s", r.URL)
		}
		return catalogReply(200, []byte(testAppleBooks))
	})}}
	_, err := (&shelf{catalog: c}).selectedCover(context.Background(), "apple:62")
	if p, ok := err.(problem); !ok || p.code != 404 || !strings.Contains(p.message, "Apple Books") {
		t.Fatal(err)
	}
}

func TestAppleCoverISBNOnly(t *testing.T) {
	s := &shelf{host: "example.com", catalog: &catalog.Client{HTTPClient: &http.Client{Transport: catalogTransport(func(r *http.Request) (*http.Response, error) {
		if r.URL.Host != "itunes.apple.com" || r.URL.Path != "/lookup" || r.URL.Query().Get("isbn") != "9780385472579" {
			t.Error(r.URL)
		}
		return catalogReply(200, []byte(testAppleBooks))
	})}}}
	w := httptest.NewRecorder()
	s.ServeHTTP(w, httptest.NewRequest("GET", "/api/covers?provider=apple&isbn=0385472579", nil))
	if w.Code != 200 || !strings.Contains(w.Body.String(), "apple:61") {
		t.Fatal(w.Code, w.Body)
	}
}
