package reader

import (
	"os"
	"path/filepath"
	"testing"
	"testing/fstest"
)

func TestReaderIdentity(t *testing.T) {
	file := filepath.Join(t.TempDir(), "reader-info")
	if got := readModel(file); got.Name != "" || got.Code != "" {
		t.Fatal(got)
	}
	for _, tc := range []struct{ raw, version, Name, Code string }{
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
		reader := readModel(file)
		if reader.Name != tc.Name || reader.Code != tc.Code || reader.Preview {
			t.Errorf("%q %q got %+v", tc.raw, tc.version, reader)
		}
	}
}

func TestReaderModelFallback(t *testing.T) {
	pro := Model{Name: "PocketBook 740 Pro", Code: "PB740-2"}
	era := Model{Name: "PocketBook 700", Code: "PB700"}
	for _, tc := range []struct {
		launcher, config, version string
		want                      Model
	}{
		{"", "brand=default\nmodel=Pocket740-2\n", "", pro},
		{"ru\n", "\ufeffModel = \"PocketBook740-2\"\r\n", "", pro},
		{"ru\nPocketBook\n\n", "serial=PB700\n", "ver=U740-2.6.8.4521", pro},
		{"en\n\n\n", "model=unknown\n", "U740-2.6.8.4521\n", pro},
		{"en\n\n\n", "", "ver=6.8.4521\nvariant=U740-2", pro},
		{"ru\nPB700\n\n", "model=Pocket740-2", "ver=U740-2.6.8.4521", era},
		{"en\nPocketBook Era\n\n", "model=Pocket700", "", Model{Name: "PocketBook Era", Code: "PB700"}},
		{"en\n\n\n", "model=PocketBook user name\nserial=PB740-2", "ver=6.8.4521\ncomment=U740-2.6.8.4521", Model{}},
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
		if got := DetectModel(file, system); got != tc.want {
			t.Errorf("launcher=%q config=%q version=%q got %+v, want %+v", tc.launcher, tc.config, tc.version, got, tc.want)
		}
	}
}
