package server

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// Browsers and WebDAV clients must see the same read-only asset contract.
func TestPublicAssetMethods(t *testing.T) {
	s := &shelf{host: "reader.test"}
	for _, asset := range []string{"/", "/style.css", "/styles/files.css", "/ui/books/cover.js", "/pdf/preview.mjs"} {
		t.Run(asset, func(t *testing.T) {
			request := func(method string) *httptest.ResponseRecorder {
				w := httptest.NewRecorder()
				s.ServeHTTP(w, httptest.NewRequest(method, "http://reader.test"+asset, nil))
				return w
			}
			get, head, put := request("GET"), request("HEAD"), request("PUT")
			if get.Code != 200 || head.Code != get.Code || head.Body.Len() != 0 || get.Body.Len() == 0 || get.Header().Get("Content-Type") != head.Header().Get("Content-Type") {
				t.Fatal("GET and HEAD disagree")
			}
			if put.Code != http.StatusMethodNotAllowed || put.Header().Get("Allow") != "GET, HEAD" {
				t.Fatalf("PUT returned %d, Allow %q", put.Code, put.Header().Get("Allow"))
			}
			if strings.Contains(get.Header().Get("Cache-Control"), "public") {
				t.Fatal("served private content as public")
			}
		})
	}
}
