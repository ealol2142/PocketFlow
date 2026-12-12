package pocketflow

import (
	"encoding/json"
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
	sendJSON(w, 200, struct {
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
	r.Body = http.MaxBytesReader(w, r.Body, maxCoverBytes+(512<<10))
	mr, err := r.MultipartReader()
	if err != nil {
		return bad("Ожидалась форма EPUB")
	}
	fields, err := choiceFields(mr, "path", "name", "title", "author", "language", "reflow", "cover", "coverId", "coverKey", "rotations")
	if err != nil {
		return err
	}
	choices, err := choicesFrom(fields)
	if err != nil {
		return err
	}
	choices.edits.CoverKey = string(fields["coverKey"])
	if choices.edits.CoverKey != "" && (choices.coverID != "" || len(choices.edits.Cover) > 0) {
		return bad("Выберите одну обложку для книги")
	}
	if data, ok := fields["rotations"]; ok && json.Unmarshal(data, &choices.edits.Rotations) != nil {
		return bad("Некорректные параметры книги")
	}
	src, err := s.bookFile(string(fields["path"]))
	if err != nil {
		return err
	}
	meta, err := epub.Inspect(s.diskPath(src))
	if err != nil {
		return displayEPUBError(err)
	}
	meta = choices.applyMetadata(meta)
	switch string(fields["reflow"]) {
	case "1", "true", "on":
		choices.edits.Reflow = true
	case "", "0", "false":
	default:
		return bad("Недопустимый параметр вёрстки")
	}
	if choices.edits.Reflow && meta.Fixed {
		return bad("У книги фиксированная вёрстка. Снимите флажок адаптации и сохраните копию")
	}

	dir := path.Dir(src)
	var dest string
	if choices.name != "" {
		dest, err = s.child(dir, choices.name)
		if err == nil {
			err = s.absent(dest)
		}
	} else {
		dest, err = s.availableBookName(dir, suggestedBookName(path.Base(src), meta))
	}
	if err != nil {
		return err
	}
	if choices.coverID != "" {
		choices.edits.Cover, err = s.catalog.selected(r.Context(), choices.coverID)
		if err != nil {
			return err
		}
	}
	tmp, f, err := s.temporary(dir)
	if err != nil {
		return err
	}
	defer s.root.Remove(tmp)
	if choices.changesContent() {
		if err = f.Close(); err != nil {
			return err
		}
		if err = epub.Adapt(s.diskPath(src), s.diskPath(tmp), choices.edits); err != nil {
			return displayEPUBError(err)
		}
	} else {
		source, e := s.root.Open(src)
		if e != nil {
			f.Close()
			return e
		}
		_, e = io.Copy(f, source)
		source.Close()
		closeErr := f.Close()
		if e != nil {
			return e
		}
		if closeErr != nil {
			return closeErr
		}
	}
	if err = r.Context().Err(); err != nil {
		return err
	}
	if err = s.moveSet([]pair{{tmp, dest}}); err != nil {
		return err
	}
	sendJSON(w, 201, map[string]string{"path": absolute(dest)})
	return nil
}

// Translate actionable validation failures and keep diagnostics for unusual books.
func displayEPUBError(err error) error {
	m := err.Error()
	switch {
	case m == "invalid EPUB image selection":
		return bad("Изображение не найдено. Откройте книгу заново.")
	case m == "unsupported EPUB image rotation":
		return bad("Для поворота выберите JPEG, PNG или GIF до 8 МиБ и 8 мегапикселей.")
	case strings.Contains(m, "rights-managed") || strings.Contains(m, "DRM-encrypted"):
		return bad("У книги есть защита DRM. Редактирование недоступно")
	case strings.Contains(m, "signed EPUB"):
		return bad("У книги есть цифровая подпись. Редактирование изменило бы подписанные данные")
	case strings.Contains(m, "fixed-layout"):
		return bad("У книги фиксированная вёрстка. Снимите флажок адаптации и сохраните копию")
	case strings.Contains(m, "language tag"):
		return bad("Введите код языка, например ru или en-US")
	case strings.Contains(m, "cover exceeds 8 megapixels"):
		return bad("Изображение обложки должно быть до 8 мегапикселей и до 8192 пикселей по каждой стороне")
	case strings.Contains(m, "cover exceeds 8 MiB"):
		return bad("Обложка должна быть не больше 8 МиБ")
	case strings.Contains(m, "cover must be"):
		return bad("Выберите изображение JPEG или PNG")
	case strings.Contains(m, "512 MiB"):
		return bad("Для редактирования выберите EPUB не больше 512 МиБ")
	case strings.Contains(m, "768 MiB"):
		return bad("После распаковки книга превышает 768 МиБ")
	}
	return bad("Не удалось обработать EPUB (" + m + ")")
}
