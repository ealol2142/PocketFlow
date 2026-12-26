package catalog

import (
	"context"
	"errors"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/ealol2142/PocketFlow/epub"
)

// Find implements the optional automatic Open Library cover lookup.
func (c *Client) Find(ctx context.Context, m epub.Metadata) ([]byte, string) {
	key := m.ISBN + "\n" + m.Title + "\n" + m.Author
	c.mu.Lock()
	if c.key == key && c.status != "" {
		defer c.mu.Unlock()
		return c.data, c.status
	}
	c.mu.Unlock()
	ctx, cancel := context.WithTimeout(ctx, 22*time.Second)
	defer cancel()
	b, err := c.lookup(ctx, m)
	status := "found"
	if errors.Is(err, ErrMissing) {
		status = "missing"
	} else if err != nil {
		return nil, "unavailable"
	}
	c.mu.Lock()
	c.key, c.status, c.data = key, status, b
	c.mu.Unlock()
	return b, status
}

func (c *Client) lookup(ctx context.Context, m epub.Metadata) ([]byte, error) {
	if m.ISBN != "" {
		b, err := c.Image(ctx, "isbn", m.ISBN)
		if !errors.Is(err, ErrMissing) {
			return b, err
		}
	}
	if strings.TrimSpace(m.Title) == "" || len(m.Title) > MaxSearchBytes || len(m.Author) > MaxSearchBytes {
		return nil, ErrMissing
	}
	params := url.Values{"title": {m.Title}, "fields": {"title,author_name,cover_i"}, "limit": {"15"}}
	if m.Author != "" {
		params.Set("author", m.Author)
	}
	var results struct {
		Docs []catalogBook `json:"docs"`
	}
	if err := c.getJSON(ctx, searchEndpoint+params.Encode(), 128<<10, &results); err != nil {
		return nil, err
	}
	id := chooseCover(m, results.Docs)
	if id == 0 {
		return nil, ErrMissing
	}
	return c.Image(ctx, "id", strconv.FormatInt(id, 10))
}
