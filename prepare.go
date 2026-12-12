package pocketflow

import (
	"io"
	"mime/multipart"
	"net/http"
	"os"
	"path"
	"strings"

	"github.com/ealol2142/PocketFlow/convert"
	"github.com/ealol2142/PocketFlow/epub"
)

const maxPreparedInput = 512 << 20
const maxCoverBytes = 8 << 20

func prepareExtension(name string) string {
	if strings.HasSuffix(strings.ToLower(name), ".fb2.zip") {
		return ".fb2.zip"
	}
	return strings.ToLower(path.Ext(name))
}

type bookChoices struct {
	edits         epub.Options
	name, coverID string
}

func choiceFields(parts *multipart.Reader, allowed ...string) (map[string][]byte, error) {
	values := make(map[string][]byte)
	limits := make(map[string]int64)
	for _, key := range allowed {
		limits[key] = 8192
	}
	if _, ok := limits["rotations"]; ok {
		limits["rotations"] = 320 << 10
	}
	if _, ok := limits["cover"]; ok {
		limits["cover"] = maxCoverBytes
	}
	for {
		part, err := parts.NextPart()
		if err == io.EOF {
			return values, nil
		}
		if err != nil {
			return nil, err
		}
		key := part.FormName()
		limit, allowed := limits[key]
		_, seen := values[key]
		if !allowed || seen {
			return nil, bad("Некорректные параметры книги")
		}
		data, err := io.ReadAll(io.LimitReader(part, limit+1))
		if err != nil {
			return nil, err
		}
		if int64(len(data)) > limit {
			return nil, problem{413, "Слишком большой размер поля или обложки"}
		}
		if key == "cover" && len(data) == 0 {
			return nil, bad("Файл обложки пуст")
		}
		values[key] = data
	}
}

func choicesFrom(values map[string][]byte) (bookChoices, error) {
	c := bookChoices{
		edits: epub.Options{
			Title: strings.TrimSpace(string(values["title"])), Author: strings.TrimSpace(string(values["author"])),
			Language: strings.TrimSpace(string(values["language"])), Cover: values["cover"],
		},
		name: strings.TrimSpace(string(values["name"])), coverID: string(values["coverId"]),
	}
	if c.name != "" && !validBookName(c.name) {
		return c, bad("Введите допустимое имя файла с расширением .epub")
	}
	if c.coverID != "" && len(c.edits.Cover) > 0 {
		return c, bad("Выберите одну обложку для книги")
	}
	return c, nil
}

func (c *bookChoices) applyMetadata(m epub.Metadata) epub.Metadata {
	// Unchanged form values should not trigger a rewrite of the source archive.
	for _, field := range []struct{ current, wanted *string }{
		{&m.Title, &c.edits.Title}, {&m.Author, &c.edits.Author}, {&m.Language, &c.edits.Language},
	} {
		if *field.wanted == *field.current {
			*field.wanted = ""
		}
		if *field.wanted != "" {
			*field.current = *field.wanted
		}
	}
	return m
}

func (c *bookChoices) changesContent() bool {
	o := c.edits
	return o.Title != "" || o.Author != "" || o.Language != "" || o.Reflow || len(o.Cover) > 0 || o.CoverKey != "" || len(o.Rotations) > 0
}

func (s *shelf) prepare(w http.ResponseWriter, r *http.Request) error {
	q := r.URL.Query()
	layout, naming := q.Get("layout"), q.Get("naming")
	if (layout != "" && layout != "1" && layout != "0") || (naming != "" && naming != "original" && naming != "book") {
		return bad("Проверьте параметры подготовки книги")
	}
	dir, err := s.resolve(q.Get("path"))
	if err != nil {
		return err
	}
	if err = s.dir(dir); err != nil {
		return err
	}

	r.Body = http.MaxBytesReader(w, r.Body, maxPreparedInput+maxCoverBytes+(1<<20))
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
	ext := prepareExtension(name)
	switch ext {
	case ".epub", ".fb2", ".fb2.zip", ".txt", ".docx":
	default:
		return problem{415, "Формат можно загрузить без изменений. PDF подготавливается в браузере."}
	}

	// Publish only the final book, staging on the target volume for an atomic rename.
	var temps []string
	defer func() {
		for _, p := range temps {
			_ = s.root.Remove(p)
		}
	}()
	stage := func() (string, *os.File, error) {
		p, f, e := s.temporary(dir)
		if e == nil {
			temps = append(temps, p)
		}
		return p, f, e
	}
	nextStage := func() (string, error) {
		p, f, e := stage()
		if e != nil {
			return "", e
		}
		return p, f.Close()
	}
	staged, f, err := stage()
	if err != nil {
		return err
	}
	n, writeErr := io.Copy(f, io.LimitReader(part, maxPreparedInput+1))
	closeErr := f.Close()
	if writeErr != nil {
		return writeErr
	}
	if closeErr != nil {
		return closeErr
	}
	if n > maxPreparedInput {
		return problem{413, "Книга превышает 512 МиБ"}
	}

	fields, err := choiceFields(parts, "name", "title", "author", "language", "coverId", "cover")
	if err != nil {
		return err
	}
	choices, err := choicesFrom(fields)
	if err != nil {
		return err
	}
	if err = r.Context().Err(); err != nil {
		return err
	}

	if ext != ".epub" {
		out, e := nextStage()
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
	cover := "skipped"
	switch {
	case choices.coverID != "":
		opts.Cover, err = s.catalog.selected(r.Context(), choices.coverID)
		if err != nil {
			return err
		}
		cover = "selected"
	case len(opts.Cover) > 0:
		cover = "selected"
	case meta.Cover:
		cover = "kept"
	case q.Get("cover") == "1":
		// The previous web interface asked explicitly for automatic lookup.
		opts.Cover, cover = s.catalog.find(r.Context(), meta)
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
		out, e := nextStage()
		if e != nil {
			return e
		}
		if e = epub.Adapt(s.diskPath(staged), s.diskPath(out), *opts); e != nil {
			return displayEPUBError(e)
		}
		staged = out
	}
	preferred := choices.name
	if preferred == "" {
		if naming == "original" {
			preferred = fitBookPart(name[:len(name)-len(ext)], 255-len(".epub")) + ".epub"
			if reservedBookName(preferred) {
				preferred = "_" + fitBookPart(name[:len(name)-len(ext)], 254-len(".epub")) + ".epub"
			}
		} else {
			preferred = suggestedBookName(name, meta)
		}
	}
	dest, err := s.availableBookName(dir, preferred)
	if err != nil {
		return err
	}
	if err = r.Context().Err(); err != nil {
		return err
	}
	if err = s.moveSet([]pair{{staged, dest}}); err != nil {
		return err
	}
	sendJSON(w, 201, map[string]string{"path": absolute(dest), "cover": cover, "notice": strings.Join(messages, " ")})
	return nil
}
