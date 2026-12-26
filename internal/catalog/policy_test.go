package catalog

import (
	"net/http"
	"net/url"
	"strings"
	"testing"
)

const testAppleImage = "https://is1-ssl.mzstatic.com/image/thumb/Publication128/v4/ab/cd/cover.jpg/100x100bb.jpg"

func TestAppleArtworkHosts(t *testing.T) {
	for _, addr := range []string{"http://is1-ssl.mzstatic.com/image/thumb/Publication1/100x100bb.jpg", "https://is1-ssl.mzstatic.com.evil.test/image/thumb/Publication1/100x100bb.jpg", "https://is1-ssl.mzstatic.com/admin/100x100bb.jpg", "https://is1-ssl.mzstatic.com/image/thumb/Publication1/../../private/100x100bb.jpg", "https://evil.test@is1-ssl.mzstatic.com/image/thumb/Publication1/100x100bb.jpg"} {
		art, err := url.Parse(addr)
		if err != nil {
			t.Fatal(err)
		}
		if appleArtworkURL(art) {
			t.Error("accepted URL", addr)
		}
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
