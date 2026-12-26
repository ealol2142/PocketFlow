package catalog

import (
	"context"
	"errors"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode"

	"github.com/ealol2142/PocketFlow/epub"
)

var workID = regexp.MustCompile(`^OL[1-9][0-9]{0,17}W$`)

func titleKey(s string) string {
	return strings.Join(strings.FieldsFunc(strings.Map(func(r rune) rune {
		r = unicode.ToLower(r)
		if r == 'ё' {
			return 'е'
		}
		return r
	}, s), func(r rune) bool { return !unicode.IsLetter(r) && !unicode.IsNumber(r) }), " ")
}

type catalogBook struct {
	Key      string   `json:"key"`
	Title    string   `json:"title"`
	Authors  []string `json:"author_name"`
	Cover    int64    `json:"cover_i"`
	Editions struct {
		Docs []struct {
			Title string `json:"title"`
			Cover int64  `json:"cover_i"`
		} `json:"docs"`
	} `json:"editions"`
}

func chooseCover(m epub.Metadata, books []catalogBook) int64 {
	title, author := titleKey(m.Title), titleKey(m.Author)
	var found int64
	var by string
	for _, book := range books {
		if book.Cover <= 0 || titleKey(book.Title) != title {
			continue
		}
		if len(book.Authors) == 0 {
			continue
		}
		match := author == ""
		for _, a := range book.Authors {
			tokens := strings.Fields(titleKey(a))
			matches := 0
			for _, t := range tokens {
				if strings.Contains(" "+author+" ", " "+t+" ") {
					matches++
				}
			}
			if len(tokens) > 0 && matches == len(tokens) {
				match = true
			}
		}
		if !match {
			continue
		}
		if found == 0 {
			found = book.Cover
			by = titleKey(book.Authors[0])
		} else if author == "" && by != titleKey(book.Authors[0]) {
			return 0
		}
	}
	return found
}

func (c *Client) searchWorks(ctx context.Context, title, author, isbn string) ([]catalogBook, error) {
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
	var result struct{ Docs []catalogBook }
	if err := c.getJSON(ctx, searchEndpoint+params.Encode(), 256<<10, &result); err != nil {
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

func (c *Client) editions(ctx context.Context, key string) ([]editionCovers, error) {
	key = strings.TrimPrefix(key, "/works/")
	if !workID.MatchString(key) {
		return nil, nil
	}
	var result struct{ Entries []editionCovers }
	if err := c.getJSON(ctx, libraryBase+"works/"+key+"/editions.json?limit=40", 1<<20, &result); err != nil {
		return nil, err
	}
	return result.Entries, nil
}

func (c *Client) OpenLibrary(ctx context.Context, title, author, isbn string) ([]Choice, error) {
	items := make([]Choice, 0, maxCoverChoices)
	seen := make(map[string]bool, maxCoverChoices)
	add := func(id, name, by, edition string) {
		if seen[id] || len(items) >= maxCoverChoices {
			return
		}
		items = append(items, Choice{id, name, by, edition})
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
			if err != nil && !errors.Is(err, ErrMissing) {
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
		_, err := c.Thumbnail(ctx, "isbn", isbn)
		if err == nil {
			if title == "" {
				title = "ISBN " + isbn
			}
			add("isbn:"+isbn, title, author, "")
		} else if !errors.Is(err, ErrMissing) {
			lookupErr = err
		}
	}
	if len(items) == 0 && lookupErr != nil {
		return nil, lookupErr
	}
	return items, nil
}
