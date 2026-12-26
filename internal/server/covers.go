package server

import (
	"context"
	"errors"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/ealol2142/PocketFlow/epub"
	"github.com/ealol2142/PocketFlow/internal/catalog"
)

const thumbnailPath = "/api/cover-thumbnail"

type coverChoice struct {
	catalog.Choice
	Thumbnail string `json:"thumbnail"`
}

func coverIdentifier(raw string) (kind, id string, err error) {
	kind, id, _ = strings.Cut(raw, ":")
	switch kind {
	case "id", "apple":
		n, e := strconv.ParseInt(id, 10, 64)
		if e == nil && n > 0 && strconv.FormatInt(n, 10) == id {
			return kind, id, nil
		}
	case "isbn":
		if id != "" && len(id) <= 13 && epub.NormalizeISBN(id) == id {
			return kind, id, nil
		}
	}
	return "", "", bad("Некорректный идентификатор обложки")
}

func coverDownloadError(kind string, err error) error {
	provider := "Open Library"
	if kind == "apple" {
		provider = "Apple Books"
	}
	if errors.Is(err, catalog.ErrMissing) {
		return problem{http.StatusNotFound, "Эта обложка отсутствует в " + provider + ". Выберите другую."}
	}
	return problem{http.StatusBadGateway, "Не удалось загрузить обложку из " + provider + ". Попробуйте ещё раз."}
}

func (s *shelf) selectedCover(ctx context.Context, raw string) ([]byte, error) {
	kind, id, err := coverIdentifier(raw)
	if err != nil {
		return nil, err
	}
	data, err := s.catalog.Image(ctx, kind, id)
	if err != nil {
		return nil, coverDownloadError(kind, err)
	}
	return data, nil
}

func (s *shelf) coverThumbnail(w http.ResponseWriter, r *http.Request) error {
	kind, id, err := coverIdentifier(r.URL.Query().Get("id"))
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
	defer cancel()
	data, err := s.catalog.Thumbnail(ctx, kind, id)
	if err != nil {
		return coverDownloadError(kind, err)
	}
	w.Header().Set("Content-Type", http.DetectContentType(data))
	w.Header().Set("Cache-Control", "private, max-age=3600")
	_, err = w.Write(data)
	return err
}

func (s *shelf) coverChoices(w http.ResponseWriter, r *http.Request) error {
	query := r.URL.Query()
	title, author := strings.TrimSpace(query.Get("title")), strings.TrimSpace(query.Get("author"))
	rawISBN := strings.TrimSpace(query.Get("isbn"))
	if len(title) > catalog.MaxSearchBytes || len(author) > catalog.MaxSearchBytes || len(rawISBN) > 64 {
		return bad("Слишком длинные данные для поиска обложки")
	}
	isbn := epub.NormalizeISBN(rawISBN)
	if rawISBN != "" && isbn == "" {
		return bad("Проверьте ISBN книги")
	}
	if title == "" && isbn == "" {
		return bad("Укажите название или ISBN книги")
	}
	ctx, cancel := context.WithTimeout(r.Context(), 18*time.Second)
	defer cancel()
	var matches []catalog.Choice
	var provider string
	var err error
	switch query.Get("provider") {
	case "apple":
		provider = "Apple Books"
		matches, err = s.catalog.AppleBooks(ctx, title, author, isbn)
	case "", "openlibrary":
		provider = "Open Library"
		matches, err = s.catalog.OpenLibrary(ctx, title, author, isbn)
	default:
		return bad("Неизвестный каталог обложек")
	}
	if err != nil {
		return problem{http.StatusBadGateway, "Не удалось получить варианты обложек из " + provider + ". Попробуйте ещё раз."}
	}
	items := make([]coverChoice, 0, len(matches))
	for _, match := range matches {
		items = append(items, coverChoice{match, thumbnailPath + "?id=" + url.QueryEscape(match.ID)})
	}
	sendJSON(w, http.StatusOK, map[string]any{"items": items})
	return nil
}
