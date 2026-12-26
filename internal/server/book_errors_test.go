package server

import (
	"errors"
	"fmt"
	"strings"
	"testing"

	"github.com/ealol2142/PocketFlow/epub"
)

func TestEPUBErrorWithContext(t *testing.T) {
	err := fmt.Errorf("p3.xhtml: %w", epub.ErrImageSelection)
	if got := displayEPUBError(err).Error(); !strings.Contains(got, "Изображение не найдено") {
		t.Fatalf("wrapped error lost its user-facing explanation: %s", got)
	}
}

func TestEPUBErrorsDoNotClassifyFilenames(t *testing.T) {
	// Diagnostics may contain arbitrary member names from an EPUB.
	err := errors.New("missing EPUB member \"fixed-layout.xhtml\"")
	if got := displayEPUBError(err).Error(); !strings.Contains(got, "fixed-layout.xhtml") {
		t.Fatalf("lost original diagnostic: %s", got)
	}
}
