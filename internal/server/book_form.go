package server

import (
	"context"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"strings"

	"github.com/ealol2142/PocketFlow/epub"
)

type bookChoices struct {
	edits                 epub.Options
	source, name, coverID string
}

type bookFormKind int

const (
	uploadForm bookFormKind = iota
	editorForm
	maxTextFieldBytes     = 8 << 10
	maxRotationsBytes     = 320 << 10
	maxEditorRequestBytes = epub.MaxCoverBytes + (512 << 10)
	maxBookRequestBytes   = epub.MaxArchiveBytes + epub.MaxCoverBytes + (1 << 20)
)

// Only the editor can refer to a stored book or resources inside it.
func (form bookFormKind) fieldLimit(key string) int64 {
	switch key {
	case "cover":
		return epub.MaxCoverBytes
	case "name", "title", "author", "language", "coverId":
		return maxTextFieldBytes
	}
	if form == editorForm {
		switch key {
		case "rotations":
			return maxRotationsBytes
		case "path", "reflow", "coverKey":
			return maxTextFieldBytes
		}
	}
	return 0
}

func (form bookFormKind) read(parts *multipart.Reader) (bookChoices, error) {
	values := make(map[string][]byte)
	for {
		part, err := parts.NextPart()
		if err == io.EOF {
			return choicesFrom(values)
		}
		if err != nil {
			return bookChoices{}, err
		}
		key := part.FormName()
		limit := form.fieldLimit(key)
		_, seen := values[key]
		if limit == 0 || seen {
			return bookChoices{}, bad("Некорректные параметры книги")
		}
		data, err := io.ReadAll(io.LimitReader(part, limit+1))
		if err != nil {
			return bookChoices{}, err
		}
		if int64(len(data)) > limit {
			return bookChoices{}, problem{http.StatusRequestEntityTooLarge, "Слишком большой размер поля или обложки"}
		}
		if key == "cover" && len(data) == 0 {
			return bookChoices{}, bad("Файл обложки пуст")
		}
		values[key] = data
	}
}

func choicesFrom(values map[string][]byte) (bookChoices, error) {
	text := func(key string) string { return strings.TrimSpace(string(values[key])) }
	c := bookChoices{
		source:  string(values["path"]),
		name:    text("name"),
		coverID: string(values["coverId"]),
		edits: epub.Options{
			Title:    text("title"),
			Author:   text("author"),
			Language: text("language"),
			Cover:    values["cover"],
			CoverKey: string(values["coverKey"]),
		},
	}
	if c.name != "" && !validBookName(c.name) {
		return c, bad("Введите допустимое имя файла с расширением .epub")
	}
	if (c.coverID != "" && len(c.edits.Cover) > 0) ||
		(c.edits.CoverKey != "" && (c.coverID != "" || len(c.edits.Cover) > 0)) {
		return c, bad("Выберите одну обложку для книги")
	}
	if data, ok := values["rotations"]; ok && json.Unmarshal(data, &c.edits.Rotations) != nil {
		return c, bad("Некорректные параметры книги")
	}
	switch string(values["reflow"]) {
	case "1", "true", "on":
		c.edits.Reflow = true
	case "", "0", "false":
	default:
		return c, bad("Недопустимый параметр вёрстки")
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
	return o.Title != "" || o.Author != "" || o.Language != "" || o.Reflow ||
		len(o.Cover) > 0 || o.CoverKey != "" || len(o.Rotations) > 0
}

func (c *bookChoices) loadCover(ctx context.Context, s *shelf) error {
	if c.coverID == "" {
		return nil
	}
	cover, err := s.selectedCover(ctx, c.coverID)
	if err != nil {
		return err
	}
	c.edits.Cover = cover
	return nil
}
