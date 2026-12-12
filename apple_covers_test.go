package pocketflow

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
	s := &shelf{host: "example.com", catalog: &coverCatalog{client: &http.Client{Transport: transport}}}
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
	got, err := s.catalog.selected(context.Background(), ch.ID)
	if err != nil || !bytes.Equal(got, large) {
		t.Fatal(err)
	}
}

func TestAppleCoverResolvesUncachedID(t *testing.T) {
	image := coverPNG(t, 11)
	c := &coverCatalog{client: &http.Client{Transport: catalogTransport(func(r *http.Request) (*http.Response, error) {
		if r.URL.Path == "/lookup" && r.URL.Host == "itunes.apple.com" && r.URL.Query().Get("id") == "61" {
			return catalogReply(200, []byte(testAppleBooks))
		}
		if r.URL.String() == strings.Replace(testAppleImage, "100x100", "600x600", 1) {
			return catalogReply(200, image)
		}
		return nil, fmt.Errorf("unexpected request: %s", r.URL)
	})}}
	got, err := c.selected(context.Background(), "apple:61")
	if err != nil || !bytes.Equal(got, image) {
		t.Fatal(err)
	}
}

func TestAppleDoesNotFollowForeignArtwork(t *testing.T) {
	for _, addr := range []string{"http://is1-ssl.mzstatic.com/image/thumb/Publication1/100x100bb.jpg", "https://is1-ssl.mzstatic.com.evil.test/image/thumb/Publication1/100x100bb.jpg", "https://is1-ssl.mzstatic.com/admin/100x100bb.jpg", "https://is1-ssl.mzstatic.com/image/thumb/Publication1/../../private/100x100bb.jpg", "https://evil.test@is1-ssl.mzstatic.com/image/thumb/Publication1/100x100bb.jpg"} {
		art, err := url.Parse(addr)
		if err != nil {
			t.Fatal(err)
		}
		if appleArtworkURL(art) {
			t.Error("accepted URL", addr)
		}
	}
	c := &coverCatalog{client: &http.Client{Transport: catalogTransport(func(r *http.Request) (*http.Response, error) {
		if r.URL.Host != "itunes.apple.com" || r.URL.Path != "/lookup" {
			t.Fatalf("foreign or mismatched image fetch: %s", r.URL)
		}
		return catalogReply(200, []byte(testAppleBooks))
	})}}
	_, err := c.selected(context.Background(), "apple:62")
	if p, ok := err.(problem); !ok || p.code != 404 || !strings.Contains(p.message, "Apple Books") {
		t.Fatal(err)
	}
}

func TestAppleCoverRedirects(t *testing.T) {
	client := catalogHTTP()
	for _, tc := range []struct {
		from, to string
		allowed  bool
	}{
		{testAppleImage, strings.Replace(testAppleImage, "is1-ssl", "is2-ssl", 1), true},
		{testAppleImage, "https://archive.org/details/book", false},
		{testAppleImage, "https://is1-ssl.mzstatic.com/other/path", false},
		{"https://itunes.apple.com/search?term=x", "https://itunes.apple.com/other?term=x", false},
		{"https://itunes.apple.com/search?term=x", "https://is1-ssl.mzstatic.com/image/thumb/Publication128/v4/ab/cd/cover.jpg/100x100bb.jpg", false},
		{"https://openlibrary.org/search.json", testAppleImage, false},
	} {
		from, err := http.NewRequest("GET", tc.from, nil)
		if err != nil {
			t.Fatal(err)
		}
		to, err := http.NewRequest("GET", tc.to, nil)
		if err != nil {
			t.Fatal(err)
		}
		if allowed := client.CheckRedirect(to, []*http.Request{from}) == nil; allowed != tc.allowed {
			t.Errorf("redirect %s to %s accepted=%t", tc.from, tc.to, allowed)
		}
	}
}

func TestAppleCoverISBNOnly(t *testing.T) {
	s := &shelf{host: "example.com", catalog: &coverCatalog{client: &http.Client{Transport: catalogTransport(func(r *http.Request) (*http.Response, error) {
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
