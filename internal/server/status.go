package server

import (
	"net/http"
	"os"
	"time"

	"github.com/ealol2142/PocketFlow/convert"
	"github.com/ealol2142/PocketFlow/epub"
	"github.com/ealol2142/PocketFlow/internal/reader"
)

// Keep automatic PDF filenames short for the home-screen preview on PB740-2.
// Explicit names use the full file-system limit. The UI only sees the budget
// relative to the volume, without depending on the firmware mount point.
const compactPDFPathBytes = 88 - len(reader.StorageRoot)

func (s *shelf) status(w http.ResponseWriter, _ *http.Request) error {
	sendJSON(w, http.StatusOK, map[string]any{
		"name":              "PocketFlow",
		"version":           s.version,
		"address":           s.address(),
		"iconState":         os.Getenv("POCKETFLOW_ICON_STATE"),
		"model":             s.reader.Name,
		"modelCode":         s.reader.Code,
		"preview":           s.reader.Preview,
		"conversionFormats": convert.Extensions(),
		"limits": map[string]int{
			"nameBytes":    maxNameBytes,
			"coverBytes":   epub.MaxCoverBytes,
			"pdfPathBytes": compactPDFPathBytes,
		},
		"storage": s.storage(),
		"uptime":  int(time.Since(s.started).Seconds()),
	})
	return nil
}

func (s *shelf) stopServer(w http.ResponseWriter, r *http.Request) error {
	var confirm struct{ Confirmed bool }
	if err := decode(w, r, &confirm); err != nil {
		return err
	}
	if !confirm.Confirmed {
		return bad("Подтвердите остановку сервера")
	}
	sendJSON(w, http.StatusOK, map[string]bool{"ok": true})
	if f, ok := w.(http.Flusher); ok {
		f.Flush()
	}
	s.stopOnce.Do(func() { close(s.stop) })
	return nil
}

func (s *shelf) library(w http.ResponseWriter, r *http.Request) error {
	if r.Method == http.MethodPost {
		if err := decode(w, r, &struct{}{}); err != nil {
			return err
		}
		if s.scanner == nil {
			return problem{http.StatusServiceUnavailable, "Сканер библиотеки PocketBook недоступен"}
		}
		s.scanner.Request()
	}
	status := "unavailable"
	if s.scanner != nil {
		status = s.scanner.Status()
	}
	sendJSON(w, http.StatusOK, map[string]string{"status": status})
	return nil
}
