package server

import (
	"bytes"
	"context"
	"errors"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
)

// Requests may be canceled even after the entire multipart body arrived.
// A response must never claim success or leave partially visible files.
func TestCanceledUploadLeavesNoFiles(t *testing.T) {
	dir := t.TempDir()
	root, err := os.OpenRoot(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	s := &shelf{root: root}
	ctx, cancel := context.WithCancel(context.Background())
	body, headers := formFile("Тест.txt", []byte("full body"))
	r := httptest.NewRequestWithContext(ctx, http.MethodPost, "/api/upload", body)
	r.Header.Set("Content-Type", headers["Content-Type"])
	cancel()
	if err := s.upload(httptest.NewRecorder(), r); !errors.Is(err, context.Canceled) {
		t.Errorf("canceled upload returned %v", err)
	}
	files, err := os.ReadDir(dir)
	if err != nil || len(files) != 0 {
		t.Fatalf("unexpected files after cancellation: %v (%v)", files, err)
	}
}

func TestUploadRejectsDuplicateNamesAsOneBatch(t *testing.T) {
	dir := t.TempDir()
	root, err := os.OpenRoot(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	s := &shelf{root: root}
	body := new(bytes.Buffer)
	form := multipart.NewWriter(body)
	for _, name := range []string{"One.txt", "one.txt"} {
		if _, err := form.CreateFormFile("file", name); err != nil {
			t.Fatal(err)
		}
	}
	if err := form.Close(); err != nil {
		t.Fatal(err)
	}
	r := httptest.NewRequest(http.MethodPost, "/api/upload", body)
	r.Header.Set("Content-Type", form.FormDataContentType())
	var p problem
	if err := s.upload(httptest.NewRecorder(), r); !errors.As(err, &p) || p.code != http.StatusConflict {
		t.Errorf("duplicate filenames returned %v", err)
	}
	files, err := os.ReadDir(dir)
	if err != nil || len(files) != 0 {
		t.Fatalf("upload left files: %v (%v)", files, err)
	}
}
