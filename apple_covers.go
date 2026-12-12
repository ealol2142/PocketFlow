package pocketflow

import (
	"context"
	"encoding/json"
	"net/url"
	"path"
	"regexp"
	"strconv"
	"strings"
	"time"
)

var (
	appleImageHost = regexp.MustCompile(`^is[0-9]{1,3}(-ssl)?\.mzstatic\.com$`)
	appleImagePath = regexp.MustCompile(`^/image/thumb/(Publication|Books?)[0-9]*/.+/[0-9]{1,4}x[0-9]{1,4}bb(-[0-9]{1,3})?\.(jpg|jpeg|png)$`)
)

func appleArtworkURL(u *url.URL) bool {
	return u != nil && u.Scheme == "https" && u.User == nil && appleImageHost.MatchString(u.Host) &&
		u.RawQuery == "" && !u.ForceQuery && u.Fragment == "" &&
		path.Clean(u.Path) == u.Path && !strings.ContainsAny(u.Path, "\\%\x00") &&
		!strings.Contains(strings.ToLower(u.EscapedPath()), "%2f") && appleImagePath.MatchString(u.Path)
}

type appleCoverRef struct {
	id   string
	base string
}

type appleBook struct {
	Kind      string `json:"kind"`
	ID        int64  `json:"trackId"`
	Title     string `json:"trackName"`
	Author    string `json:"artistName"`
	Publisher string `json:"publisherName"`
	Release   string `json:"releaseDate"`
	Artwork   string `json:"artworkUrl100"`
}

func (book appleBook) ref() (appleCoverRef, bool) {
	if book.Kind != "ebook" || book.ID <= 0 || len(book.Artwork) > 2048 {
		return appleCoverRef{}, false
	}
	u, err := url.Parse(book.Artwork)
	if err != nil || !appleArtworkURL(u) {
		return appleCoverRef{}, false
	}
	return appleCoverRef{strconv.FormatInt(book.ID, 10), book.Artwork[:strings.LastIndex(book.Artwork, "/")+1]}, true
}

func (c *coverCatalog) rememberApple(ref appleCoverRef) {
	c.mu.Lock()
	defer c.mu.Unlock()
	for i, old := range c.appleArt {
		if old.id == ref.id {
			c.appleArt[i] = ref
			return
		}
	}
	const maxRefs = 4 * maxCoverChoices
	if len(c.appleArt) == maxRefs {
		copy(c.appleArt, c.appleArt[1:])
		c.appleArt[len(c.appleArt)-1] = ref
		return
	}
	c.appleArt = append(c.appleArt, ref)
}

func (c *coverCatalog) appleBooks(ctx context.Context, endpoint string, params url.Values) ([]appleBook, error) {
	params.Set("country", "us")
	params.Set("entity", "ebook")
	raw, err := c.get(ctx, "https://itunes.apple.com/"+endpoint+"?"+params.Encode(), 512<<10)
	if err != nil {
		return nil, err
	}
	var result struct{ Results []appleBook }
	if err := json.Unmarshal(raw, &result); err != nil {
		return nil, err
	}
	return result.Results, nil
}

func (c *coverCatalog) appleChoices(ctx context.Context, title, author, isbn string) ([]coverChoice, error) {
	var books []appleBook
	var err error
	if title != "" {
		params := url.Values{"term": {strings.TrimSpace(title + " " + author)}, "media": {"ebook"}, "limit": {strconv.Itoa(maxCoverChoices)}}
		books, err = c.appleBooks(ctx, "search", params)
		if err == nil && len(books) == 0 && author != "" {
			params.Set("term", title)
			books, err = c.appleBooks(ctx, "search", params)
		}
	}
	if err == nil && len(books) == 0 && isbn != "" {
		books, err = c.appleBooks(ctx, "lookup", url.Values{"isbn": {appleISBN13(isbn)}})
	}
	if err != nil {
		return nil, problem{502, "Не удалось получить варианты обложек из Apple Books. Попробуйте ещё раз."}
	}
	items := make([]coverChoice, 0, maxCoverChoices)
	seenArt, seenID := map[string]bool{}, map[string]bool{}
	for _, book := range books {
		ref, ok := book.ref()
		if !ok || seenArt[ref.base] || seenID[ref.id] {
			continue
		}
		seenArt[ref.base], seenID[ref.id] = true, true
		c.rememberApple(ref)
		edition := book.Publisher
		if t, err := time.Parse(time.RFC3339, book.Release); err == nil {
			if edition != "" {
				edition += " · "
			}
			edition += t.Format("02.01.2006")
		}
		id := "apple:" + ref.id
		items = append(items, coverChoice{id, book.Title, book.Author, edition, "/api/cover-thumbnail?id=" + url.QueryEscape(id)})
		if len(items) == maxCoverChoices {
			break
		}
	}
	return items, nil
}

// Apple's ISBN lookup expects thirteen digits. The caller already validated
// the incoming ISBN, including the check digit of an ISBN-10.
func appleISBN13(isbn string) string {
	if len(isbn) != 10 {
		return isbn
	}
	prefix := "978" + isbn[:9]
	sum := 0
	for i := range len(prefix) {
		sum += int(prefix[i]-'0') * (1 + 2*(i%2))
	}
	return prefix + strconv.Itoa((10-sum%10)%10)
}

func (c *coverCatalog) appleRenditionURL(ctx context.Context, id, size string) (string, error) {
	file := "600x600bb.jpg"
	if size == "M" {
		file = "200x200bb.jpg"
	}
	c.mu.Lock()
	for _, ref := range c.appleArt {
		if ref.id == id {
			c.mu.Unlock()
			return ref.base + file, nil
		}
	}
	c.mu.Unlock()
	books, err := c.appleBooks(ctx, "lookup", url.Values{"id": {id}})
	if err != nil {
		return "", err
	}
	for _, book := range books {
		if ref, ok := book.ref(); ok && ref.id == id {
			c.rememberApple(ref)
			return ref.base + file, nil
		}
	}
	return "", errCoverMissing
}
