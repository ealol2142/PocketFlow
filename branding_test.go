package pocketflow

import (
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestInterfaceAssets(t *testing.T) {
	server := &shelf{host: "reader.test", started: time.Now()}
	for _, tc := range []struct{ path, contentType, fragment string }{
		{"/", "text/html", "PocketFlow"},
		{"/index.html", "text/html", "data-lang=\"en\""},
		{"/logo.svg", "image/svg+xml", "<title id=\"title\">PocketFlow"},
		{"/i18n.js", "text/javascript", "pocketflow.language"},
		{"/app.js", "text/javascript", "i18n.onChange"},
		{"/api/status", "application/json", `"name":"PocketFlow"`},
	} {
		req := httptest.NewRequest("GET", "http://reader.test"+tc.path, nil)
		response := httptest.NewRecorder()
		server.ServeHTTP(response, req)
		if response.Code != 200 || !strings.HasPrefix(response.Header().Get("Content-Type"), tc.contentType) ||
			!strings.Contains(response.Body.String(), tc.fragment) {
			t.Errorf("asset %s returned %d %s or missing content", tc.path, response.Code, response.Header().Get("Content-Type"))
		}
	}
}

func TestLegacyStagingNamesRemainPrivate(t *testing.T) {
	for _, path := range []string{"books/.pocketshelf-secret", ".PocketFlow-stage/temp"} {
		if !protected(path) {
			t.Errorf("staging path exposed: %q", path)
		}
	}
}
