package server

import (
	"encoding/json"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/ealol2142/PocketFlow/internal/reader"
)

func TestInterfaceAssets(t *testing.T) {
	t.Setenv("POCKETFLOW_ICON_STATE", "missing")
	server := &shelf{host: "reader.test", started: time.Now()}
	for _, tc := range []struct{ path, contentType, fragment string }{
		{"/", "text/html", "PocketFlow"},
		{"/index.html", "text/html", "data-lang=\"en\""},
		{"/logo.svg", "image/svg+xml", "<title id=\"title\">PocketFlow"},
		{"/desktop.svg", "image/svg+xml", "<svg"},
		{"/interface.svg", "image/svg+xml", `<symbol id="library"`},
		{"/i18n.js", "text/javascript", "pocketflow.language"},
		{"/app.js", "text/javascript", "i18n.onChange"},
		{"/ui/api.js", "text/javascript", "/api/status"},
		{"/ui/books/cover.js", "text/javascript", "pdfPicker"},
		{"/styles/files.css", "text/css", ".toolbars"},
		{"/pdf/preview.mjs", "text/javascript", "openPdfPreview"},
		{"/api/status", "application/json", `"iconState":"missing"`},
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
	for _, path := range []string{"books/.pocketshelf-secret", ".PocketFlow-stage/temp", "applications/.pocketflow-a123bc/connection.epub", "applications/.pocketflow-a123bc/connection.txt"} {
		if !protected(path) {
			t.Errorf("staging path exposed: %q", path)
		}
	}
}

func TestDeviceStatus(t *testing.T) {
	for _, reader := range []reader.Model{{Name: "PocketBook 740 Pro", Code: "PB740-2"}, {}, {Preview: true}} {
		s := &shelf{host: "reader.test", started: time.Now(), reader: reader}
		req := httptest.NewRequest("GET", "http://reader.test/api/status", nil)
		w := httptest.NewRecorder()
		s.ServeHTTP(w, req)
		var got struct {
			Model, ModelCode string
			Preview          bool
		}
		if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil {
			t.Fatal(err)
		}
		if got.Model != reader.Name || got.ModelCode != reader.Code || got.Preview != reader.Preview {
			t.Errorf("status: %s", w.Body)
		}
	}
}

func TestVolumeStorage(t *testing.T) {
	root, err := os.OpenRoot(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	s := &shelf{host: "reader.test", started: time.Now(), root: root}
	for _, route := range []string{"/api/status", "/api/files?path=/"} {
		req := httptest.NewRequest("GET", "http://reader.test"+route, nil)
		w := httptest.NewRecorder()
		s.ServeHTTP(w, req)
		var got struct{ Storage *struct{ Total, Free uint64 } }
		if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil {
			t.Fatal(err)
		}
		if got.Storage == nil || got.Storage.Total == 0 || got.Storage.Free > got.Storage.Total {
			t.Errorf("%s invalid storage: %s", route, w.Body)
		}
		s.reader.Preview = true
		w = httptest.NewRecorder()
		s.ServeHTTP(w, req)
		if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil || got.Storage != nil {
			t.Fatal("preview should not expose host storage")
		}
		s.reader.Preview = false
	}
}
