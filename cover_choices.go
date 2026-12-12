package pocketflow

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/ealol2142/PocketFlow/epub"
)

const maxCoverChoices = 8

var workID = regexp.MustCompile(`^OL[1-9][0-9]{0,17}W$`)

type coverChoice struct {
	ID        string `json:"id"`
	Title     string `json:"title"`
	Author    string `json:"author"`
	Edition   string `json:"edition,omitempty"`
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
	if errors.Is(err, errCoverMissing) {
		return problem{404, "Эта обложка отсутствует в " + provider + ". Выберите другую."}
	}
	return problem{502, "Не удалось загрузить обложку из " + provider + ". Попробуйте ещё раз."}
}

func (c *coverCatalog) selected(ctx context.Context, raw string) ([]byte, error) {
	kind, id, err := coverIdentifier(raw)
	if err != nil {
		return nil, err
	}
	data, err := c.image(ctx, kind, id)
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
	data, err := s.catalog.rendition(ctx, kind, id, "M")
	if err != nil {
		return coverDownloadError(kind, err)
	}
	w.Header().Set("Content-Type", http.DetectContentType(data))
	w.Header().Set("Cache-Control", "private, max-age=3600")
	_, err = w.Write(data)
	return err
}

func (c *coverCatalog) searchWorks(ctx context.Context, title, author, isbn string) ([]catalogBook, error) {
	params := url.Values{
		"fields": {"key,title,author_name,cover_i,editions,editions.title,editions.cover_i"},
		"limit":  {"6"},
	}
	if isbn != "" {
		params.Set("q", "isbn:"+isbn)
	} else {
		params.Set("title", title)
		if author != "" {
			params.Set("author", author)
		}
	}
	raw, err := c.get(ctx, "https://openlibrary.org/search.json?"+params.Encode(), 256<<10)
	if err != nil {
		return nil, err
	}
	var result struct{ Docs []catalogBook }
	if err := json.Unmarshal(raw, &result); err != nil {
		return nil, err
	}
	return result.Docs, nil
}

type editionCovers struct {
	Title      string   `json:"title"`
	Date       string   `json:"publish_date"`
	Publishers []string `json:"publishers"`
	Covers     []int64  `json:"covers"`
}

func (c *coverCatalog) editions(ctx context.Context, key string) ([]editionCovers, error) {
	key = strings.TrimPrefix(key, "/works/")
	if !workID.MatchString(key) {
		return nil, nil
	}
	raw, err := c.get(ctx, "https://openlibrary.org/works/"+key+"/editions.json?limit=40", 1<<20)
	if err != nil {
		return nil, err
	}
	var result struct{ Entries []editionCovers }
	if err := json.Unmarshal(raw, &result); err != nil {
		return nil, err
	}
	return result.Entries, nil
}

func (c *coverCatalog) choices(ctx context.Context, title, author, isbn string) ([]coverChoice, error) {
	items := make([]coverChoice, 0, maxCoverChoices)
	seen := make(map[string]bool, maxCoverChoices)
	add := func(id, name, by, edition string) {
		if seen[id] || len(items) >= maxCoverChoices {
			return
		}
		items = append(items, coverChoice{id, name, by, edition, "/api/cover-thumbnail?id=" + url.QueryEscape(id)})
		seen[id] = true
	}
	addCover := func(id int64, name, by, edition string) {
		if id > 0 {
			add("id:"+strconv.FormatInt(id, 10), name, by, edition)
		}
	}

	books, lookupErr := c.searchWorks(ctx, title, author, isbn)
	if lookupErr == nil && len(books) == 0 && isbn != "" && title != "" {
		books, lookupErr = c.searchWorks(ctx, title, author, "")
	}
	for i, book := range books {
		by := strings.Join(book.Authors, ", ")
		for _, ed := range book.Editions.Docs {
			name := ed.Title
			if name == "" {
				name = book.Title
			}
			addCover(ed.Cover, name, by, "")
		}
		addCover(book.Cover, book.Title, by, "")
		// Search returns a representative edition per work. Expand the best
		// matching work before offering covers from other search hits.
		if i == 0 {
			edCtx, cancel := context.WithTimeout(ctx, 6*time.Second)
			editions, err := c.editions(edCtx, book.Key)
			cancel()
			if err != nil && !errors.Is(err, errCoverMissing) {
				lookupErr = err
			}
			for _, ed := range editions {
				name := ed.Title
				if name == "" {
					name = book.Title
				}
				label := strings.Join(ed.Publishers, ", ")
				if ed.Date != "" {
					label = strings.TrimSpace(label + " " + ed.Date)
				}
				for _, id := range ed.Covers {
					addCover(id, name, by, label)
				}
			}
		}
		if len(items) == maxCoverChoices {
			break
		}
	}

	// Some ISBN covers are present on the cover server but absent from the
	// search index. Confirm the preview exists before showing an ISBN-only hit.
	if len(items) == 0 && isbn != "" {
		_, err := c.rendition(ctx, "isbn", isbn, "M")
		if err == nil {
			if title == "" {
				title = "ISBN " + isbn
			}
			add("isbn:"+isbn, title, author, "")
		} else if !errors.Is(err, errCoverMissing) {
			lookupErr = err
		}
	}
	if len(items) == 0 && lookupErr != nil {
		return nil, problem{502, "Не удалось получить варианты обложек из Open Library. Попробуйте ещё раз."}
	}
	return items, nil
}

func (s *shelf) coverChoices(w http.ResponseWriter, r *http.Request) error {
	query := r.URL.Query()
	title, author := strings.TrimSpace(query.Get("title")), strings.TrimSpace(query.Get("author"))
	rawISBN := strings.TrimSpace(query.Get("isbn"))
	if len(title) > 1000 || len(author) > 1000 || len(rawISBN) > 64 {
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
	var items []coverChoice
	var err error
	switch query.Get("provider") {
	case "apple":
		items, err = s.catalog.appleChoices(ctx, title, author, isbn)
	case "", "openlibrary":
		items, err = s.catalog.choices(ctx, title, author, isbn)
	default:
		return bad("Неизвестный каталог обложек")
	}
	if err != nil {
		return err
	}
	sendJSON(w, 200, map[string]any{"items": items})
	return nil
}
