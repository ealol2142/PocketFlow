package server

import (
	"io"
	"net/http"
	"path"
	"path/filepath"
	"strings"

	"github.com/ealol2142/PocketFlow/epub"
)

func (s *shelf) bookFile(raw string) (string, error) {
	p, e := s.resolve(raw)
	if e != nil {
		return "", e
	}
	st, e := s.root.Stat(p)
	if e != nil {
		return "", e
	}
	if !st.Mode().IsRegular() || !strings.EqualFold(path.Ext(p), ".epub") {
		return "", bad("Выберите файл EPUB")
	}
	return p, nil
}

func (s *shelf) diskPath(p string) string { return filepath.Join(s.root.Name(), filepath.FromSlash(p)) }

func (s *shelf) inspect(w http.ResponseWriter, r *http.Request) error {
	p, e := s.bookFile(r.URL.Query().Get("path"))
	if e != nil {
		return e
	}
	m, images, e := epub.InspectEditor(s.diskPath(p))
	if e != nil {
		return displayEPUBError(e)
	}
	sendJSON(w, http.StatusOK, struct {
		epub.Metadata
		Images        []epub.Illustration `json:"images"`
		SuggestedName string              `json:"suggestedName"`
	}{m, images, suggestedBookName(path.Base(p), m)})
	return nil
}

func (s *shelf) previewImage(w http.ResponseWriter, r *http.Request) error {
	q := r.URL.Query()
	p, err := s.bookFile(q.Get("path"))
	if err != nil {
		return err
	}
	err = epub.PreviewImage(s.diskPath(p), q.Get("key"), func(mime string, src io.Reader) error {
		w.Header().Set("Content-Type", mime)
		w.Header().Set("Content-Security-Policy", "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:")
		w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
		if _, err := io.Copy(w, src); err != nil {
			panic(http.ErrAbortHandler)
		}
		return nil
	})
	if err != nil {
		return displayEPUBError(err)
	}
	return nil
}

func (s *shelf) adapt(w http.ResponseWriter, r *http.Request) error {
	r.Body = http.MaxBytesReader(w, r.Body, maxEditorRequestBytes)
	mr, err := r.MultipartReader()
	if err != nil {
		return bad("Ожидалась форма EPUB")
	}
	choices, err := editorForm.read(mr)
	if err != nil {
		return err
	}
	src, err := s.bookFile(choices.source)
	if err != nil {
		return err
	}
	meta, err := epub.Inspect(s.diskPath(src))
	if err != nil {
		return displayEPUBError(err)
	}
	meta = choices.applyMetadata(meta)
	if choices.edits.Reflow && meta.Fixed {
		return displayEPUBError(epub.ErrFixedLayout)
	}

	dir := path.Dir(src)
	coveredPDF := meta.ConvertedPDF && meta.Cover
	var dest string
	if choices.name != "" {
		dest, err = s.child(dir, choices.name)
		if err == nil {
			err = s.absent(dest)
		}
	} else if coveredPDF && validBookName(path.Base(src)) && choices.edits.Title == "" && choices.edits.Author == "" {
		// Keep the compact name already chosen by the PDF importer.
		dest, err = s.availableBookName(dir, path.Base(src))
	} else {
		dest, err = s.availableBookName(dir, suggestedBookName(path.Base(src), meta))
	}
	if err != nil {
		return err
	}
	if err := choices.loadCover(r.Context(), s); err != nil {
		return err
	}

	stages := s.stage(dir)
	defer stages.cleanup()
	// Converted PDFs with covers get a new publication ID on copy, even if
	// the user kept all metadata. Other unchanged EPUBs stay byte-identical.
	var tmp string
	if choices.changesContent() || coveredPDF {
		tmp, err = stages.adapt(src, choices.edits)
	} else {
		tmp, err = stages.copyBook(src)
	}
	if err != nil {
		return err
	}
	if err := stages.publish(r.Context(), pair{tmp, dest}); err != nil {
		return err
	}
	sendJSON(w, http.StatusCreated, map[string]string{"path": absolute(dest)})
	return nil
}
