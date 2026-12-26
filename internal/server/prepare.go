package server

import (
	"net/http"
	"strings"

	"github.com/ealol2142/PocketFlow/convert"
	"github.com/ealol2142/PocketFlow/epub"
)

func (s *shelf) prepare(w http.ResponseWriter, r *http.Request) error {
	q := r.URL.Query()
	layout, naming := q.Get("layout"), q.Get("naming")
	if (layout != "" && layout != "1" && layout != "0") || (naming != "" && naming != "original" && naming != "book") {
		return bad("Проверьте параметры подготовки книги")
	}
	dir, err := s.directory(q.Get("path"))
	if err != nil {
		return err
	}

	r.Body = http.MaxBytesReader(w, r.Body, maxBookRequestBytes)
	parts, err := r.MultipartReader()
	if err != nil {
		return bad("Ожидался файл книги")
	}
	part, err := parts.NextPart()
	if err != nil {
		return bad("Выберите книгу")
	}
	name := part.FileName()
	if part.FormName() != "file" || !validName(name) {
		return bad("Некорректное имя книги")
	}
	stem, ext := convert.SplitName(name)
	if ext != ".epub" && !convert.Supports(ext) {
		return problem{http.StatusUnsupportedMediaType, "Формат можно загрузить без изменений. PDF подготавливается в браузере."}
	}

	stages := s.stage(dir)
	defer stages.cleanup()
	staged, err := stages.save(part, epub.MaxArchiveBytes, bookTooLarge)
	if err != nil {
		return err
	}
	choices, err := uploadForm.read(parts)
	if err != nil {
		return err
	}
	if err = r.Context().Err(); err != nil {
		return err
	}

	if ext != ".epub" {
		out, e := stages.allocate()
		if e != nil {
			return e
		}
		if e = convert.ToEPUB(s.diskPath(staged), name, s.diskPath(out)); e != nil {
			return bad("Не удалось преобразовать книгу: " + e.Error())
		}
		staged = out
	}
	meta, err := epub.Inspect(s.diskPath(staged))
	if err != nil {
		return displayEPUBError(err)
	}
	meta = choices.applyMetadata(meta)
	opts := &choices.edits
	opts.Reflow = layout != "0" && !meta.Fixed
	opts.InkPad = opts.Reflow

	var messages []string
	if meta.Fixed && layout != "0" {
		messages = append(messages, "Сохранена фиксированная вёрстка.")
	}
	if err := choices.loadCover(r.Context(), s); err != nil {
		return err
	}
	cover := "skipped"
	switch {
	case len(opts.Cover) > 0:
		cover = "selected"
	case meta.Cover:
		cover = "kept"
	case q.Get("cover") == "1":
		// The previous web interface asked explicitly for automatic lookup.
		opts.Cover, cover = s.catalog.Find(r.Context(), meta)
		switch cover {
		case "found":
			messages = append(messages, "Добавлена обложка из Open Library.")
		case "missing":
			messages = append(messages, "В каталоге не нашлось подходящей обложки.")
		default:
			messages = append(messages, "Не удалось загрузить обложку из Open Library.")
		}
	}
	if err = r.Context().Err(); err != nil {
		return err
	}
	if choices.changesContent() {
		staged, err = stages.adapt(staged, *opts)
		if err != nil {
			return err
		}
	}

	preferred := choices.name
	if preferred == "" {
		if naming == "original" {
			preferred = epubName(stem)
		} else {
			preferred = suggestedBookName(name, meta)
		}
	}
	dest, err := s.availableBookName(dir, preferred)
	if err != nil {
		return err
	}
	if err := stages.publish(r.Context(), pair{staged, dest}); err != nil {
		return err
	}
	sendJSON(w, http.StatusCreated, map[string]string{"path": absolute(dest), "cover": cover, "notice": strings.Join(messages, " ")})
	return nil
}
