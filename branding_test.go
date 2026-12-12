package pocketflow

import (
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
	"time"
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

func TestReaderIdentity(t *testing.T) {
	file := filepath.Join(t.TempDir(), "reader-info")
	if got := readReaderModel(file); got.name != "" || got.code != "" {
		t.Fatal(got)
	}
	for _, tc := range []struct{ raw, version, name, code string }{
		{"pb740-2", "U740-2.6.8.4521", "PocketBook 740 Pro", "PB740-2"},
		{"Pocket740-2", "", "PocketBook 740 Pro", "PB740-2"},
		{"PocketBook740-2", "", "PocketBook 740 Pro", "PB740-2"},
		{"PocketBook InkPad 3 Pro(PB740-2)", "", "PocketBook 740 Pro", "PB740-2"},
		{"PocketBook", "U740-2.6.8.4521 (2026-01-01)", "PocketBook 740 Pro", "PB740-2"},
		{"PocketBook", "U740-2.6.8.4521oops", "", ""},
		{"PocketBook InkPad 3 Pro (PB740-2)", "", "PocketBook 740 Pro", "PB740-2"},
		{"740-2", "", "PocketBook 740 Pro", "PB740-2"},
		{"PocketBook 740", "", "PocketBook 740", "PB740"},
		{"PB740-3", "", "PocketBook 740-3", "PB740-3"},
		{"PocketBook 615 (PB615)", "", "PocketBook 615", "PB615"},
		{"PB700K3", "U740-2.6.8.4521", "PocketBook 700K3", "PB700K3"},
		{"PocketBook Era", "", "PocketBook Era", ""},
		{"", "U740-2.6.8.4521", "PocketBook 740 Pro", "PB740-2"},
		{"unknown", "U700.6.8.1234", "PocketBook 700", "PB700"},
		{"unknown", "6.8.4521", "", ""},
		{"", "invalid U740-2.6.8.4521", "", ""},
		{"<bad>", "", "", ""},
		{"", "", "", ""},
	} {
		if err := os.WriteFile(file, []byte("en\n"+tc.raw+"\n"+tc.version+"\n"), 0600); err != nil {
			t.Fatal(err)
		}
		reader := readReaderModel(file)
		if reader.name != tc.name || reader.code != tc.code || reader.preview {
			t.Errorf("%q %q got %+v", tc.raw, tc.version, reader)
		}
	}
}

func TestReaderModelFallback(t *testing.T) {
	pro := readerModel{name: "PocketBook 740 Pro", code: "PB740-2"}
	era := readerModel{name: "PocketBook 700", code: "PB700"}
	for _, tc := range []struct {
		launcher, config, version string
		want                      readerModel
	}{
		{"", "brand=default\nmodel=Pocket740-2\n", "", pro},
		{"ru\n", "\ufeffModel = \"PocketBook740-2\"\r\n", "", pro},
		{"ru\nPocketBook\n\n", "serial=PB700\n", "ver=U740-2.6.8.4521", pro},
		{"en\n\n\n", "model=unknown\n", "U740-2.6.8.4521\n", pro},
		{"en\n\n\n", "", "ver=6.8.4521\nvariant=U740-2", pro},
		{"ru\nPB700\n\n", "model=Pocket740-2", "ver=U740-2.6.8.4521", era},
		{"en\nPocketBook Era\n\n", "model=Pocket700", "", readerModel{name: "PocketBook Era", code: "PB700"}},
		{"en\n\n\n", "model=PocketBook user name\nserial=PB740-2", "ver=6.8.4521\ncomment=U740-2.6.8.4521", readerModel{}},
	} {
		file := filepath.Join(t.TempDir(), "reader-info")
		if tc.launcher != "" {
			if err := os.WriteFile(file, []byte(tc.launcher), 0600); err != nil {
				t.Fatal(err)
			}
		}
		system := fstest.MapFS{
			"ebrmain/config/device.cfg": {Data: []byte(tc.config)},
			"ebrmain/.version":          {Data: []byte(tc.version)},
		}
		if got := detectReaderModel(file, system); got != tc.want {
			t.Errorf("launcher=%q config=%q version=%q got %+v, want %+v", tc.launcher, tc.config, tc.version, got, tc.want)
		}
	}
}

func TestDeviceStatus(t *testing.T) {
	for _, reader := range []readerModel{{name: "PocketBook 740 Pro", code: "PB740-2"}, {}, {preview: true}} {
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
		if got.Model != reader.name || got.ModelCode != reader.code || got.Preview != reader.preview {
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
		s.reader.preview = true
		w = httptest.NewRecorder()
		s.ServeHTTP(w, req)
		if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil || got.Storage != nil {
			t.Fatal("preview should not expose host storage")
		}
		s.reader.preview = false
	}
}
