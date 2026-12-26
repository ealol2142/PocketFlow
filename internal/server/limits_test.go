package server

import (
	"encoding/json"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/ealol2142/PocketFlow/internal/reader"
)

func TestStatusDescribesUploadLimits(t *testing.T) {
	s := &shelf{host: "reader.test", started: time.Now()}
	w := httptest.NewRecorder()
	s.ServeHTTP(w, httptest.NewRequest("GET", "http://reader.test/api/status", nil))
	var info struct {
		ConversionFormats []string
		Limits            struct{ NameBytes, CoverBytes, PDFPathBytes int }
	}
	if err := json.Unmarshal(w.Body.Bytes(), &info); err != nil {
		t.Fatal(err)
	}
	if expected := []string{".docx", ".fb2", ".fb2.zip", ".txt"}; !slices.Equal(info.ConversionFormats, expected) {
		t.Fatalf("server conversion formats = %v, want %v", info.ConversionFormats, expected)
	}
	limits := info.Limits
	// The browser budgets UTF-8 bytes, including the extension.
	if limits.NameBytes < 10 || limits.NameBytes > 1024 {
		t.Fatalf("no usable name limit: %d", limits.NameBytes)
	}
	name := "Ж" + strings.Repeat("a", limits.NameBytes-7) + ".epub"
	if !validBookName(name) || validBookName("b"+name) {
		t.Fatal("filename limit out of sync with upload validation")
	}
	if limits.PDFPathBytes+len(reader.StorageRoot) != 88 {
		t.Fatalf("expected compact PDF path relative to the user volume, got %d", limits.PDFPathBytes)
	}
	if limits.CoverBytes != 8<<20 {
		t.Fatalf("cover upload should allow 8 MiB, got %d", limits.CoverBytes)
	}
}
