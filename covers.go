package pocketflow

import (
	"bytes"
	"context"
	"crypto/tls"
	"crypto/x509"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"

	"github.com/ealol2142/PocketFlow/epub"
)

//go:embed certs/isrgrootx1.pem
var isrgRoot []byte

//go:embed certs/digicert-g2.pem
var digiCertG2 []byte

type coverCatalog struct {
	client    *http.Client
	once      sync.Once
	slots     chan struct{}
	mu        sync.Mutex
	next      time.Time
	nextISBN  time.Time
	nextApple time.Time
	appleArt  []appleCoverRef
	thumbs    []cachedThumbnail
	// Cache the last legacy lookup for retries.
	key    string
	data   []byte
	status string
}

type cachedThumbnail struct {
	id   string
	data []byte
}

func catalogHTTP() *http.Client {
	transport := http.DefaultTransport.(*http.Transport).Clone()
	// Older firmware may have a stale CA bundle. Add the public ISRG trust
	// anchor used by Open Library, preserving standard TLS verification.
	roots, err := x509.SystemCertPool()
	if err != nil || roots == nil {
		roots = x509.NewCertPool()
	}
	roots.AppendCertsFromPEM(isrgRoot)
	roots.AppendCertsFromPEM(digiCertG2)
	transport.TLSClientConfig = &tls.Config{RootCAs: roots, MinVersion: tls.VersionTLS12}
	return &http.Client{Transport: transport, CheckRedirect: func(r *http.Request, via []*http.Request) error {
		if len(via) == 0 || len(via) > 5 || r.URL.Scheme != "https" || r.URL.User != nil || r.URL.Port() != "" {
			return errors.New("unexpected cover redirect")
		}
		first := via[0].URL
		h := r.URL.Hostname()
		switch {
		case first.Host == "itunes.apple.com":
			if h != first.Host || r.URL.Path != first.Path || r.URL.RawQuery != first.RawQuery {
				return errors.New("unexpected Apple Books API redirect")
			}
		case appleArtworkURL(first):
			if !appleArtworkURL(r.URL) {
				return errors.New("unexpected Apple Books artwork redirect")
			}
		default:
			if !(h == "archive.org" || strings.HasSuffix(h, ".archive.org") || h == "openlibrary.org" || strings.HasSuffix(h, ".openlibrary.org")) {
				return errors.New("unexpected cover redirect")
			}
		}
		return nil
	}}
}

var errCoverMissing = errors.New("no catalog cover")

// Open Library permits one anonymous metadata request per second and 100
// ISBN-based images per five minutes. Direct Cover ID images use only the slots.
func (c *coverCatalog) waitCatalog(ctx context.Context, addr string) error {
	next, pause := &c.next, time.Second
	switch {
	case strings.HasPrefix(addr, "https://itunes.apple.com/"):
		// The Search API supports approximately twenty calls per minute.
		next, pause = &c.nextApple, 3*time.Second
	case strings.HasPrefix(addr, "https://covers.openlibrary.org/b/isbn/"):
		next, pause = &c.nextISBN, 3*time.Second
	case !strings.HasPrefix(addr, "https://openlibrary.org/"):
		// Direct cover IDs and Apple's static images use only the slots.
		return nil
	}
	for {
		c.mu.Lock()
		d := time.Until(*next)
		if d <= 0 {
			*next = time.Now().Add(pause)
			c.mu.Unlock()
			return nil
		}
		c.mu.Unlock()
		timer := time.NewTimer(d)
		select {
		case <-ctx.Done():
			timer.Stop()
			return ctx.Err()
		case <-timer.C:
		}
	}
}

func (c *coverCatalog) get(ctx context.Context, addr string, limit int64) ([]byte, error) {
	c.once.Do(func() {
		if c.client == nil {
			c.client = catalogHTTP()
		}
		c.slots = make(chan struct{}, 2)
	})
	select {
	case c.slots <- struct{}{}:
		defer func() { <-c.slots }()
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	if err := c.waitCatalog(ctx, addr); err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, addr, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "PocketFlow/"+version+" (personal PocketBook library)")
	res, err := c.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode == 404 {
		return nil, errCoverMissing
	}
	if res.StatusCode != 200 {
		return nil, fmt.Errorf("catalog HTTP %d", res.StatusCode)
	}
	b, err := io.ReadAll(io.LimitReader(res.Body, limit+1))
	if int64(len(b)) > limit {
		return nil, errors.New("catalog response too large")
	}
	return b, err
}
func (c *coverCatalog) image(ctx context.Context, kind, id string) ([]byte, error) {
	// Large images can redirect to an Internet Archive host that is
	// unreachable from some networks. The medium rendition often lives on
	// the cover server itself.
	var last error
	for _, size := range []string{"L", "M"} {
		attempt, cancel := context.WithTimeout(ctx, 6*time.Second)
		b, err := c.rendition(attempt, kind, id, size)
		cancel()
		if err == nil {
			return b, nil
		}
		if last == nil || !errors.Is(err, errCoverMissing) {
			last = err
		}
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
	}
	return nil, last
}
func (c *coverCatalog) rendition(ctx context.Context, kind, id, size string) ([]byte, error) {
	cacheKey := kind + ":" + id
	limit := int64(8 << 20)
	pixelLimit := int64(8_000_000)
	if size == "M" {
		limit = 2 << 20
		pixelLimit = 1_000_000
		c.mu.Lock()
		for _, saved := range c.thumbs {
			if saved.id == cacheKey {
				c.mu.Unlock()
				return saved.data, nil
			}
		}
		c.mu.Unlock()
	}
	addr := "https://covers.openlibrary.org/b/" + kind + "/" + id + "-" + size + ".jpg?default=false"
	if kind == "apple" {
		var err error
		addr, err = c.appleRenditionURL(ctx, id, size)
		if err != nil {
			return nil, err
		}
	}
	b, err := c.get(ctx, addr, limit)
	if err != nil {
		return nil, err
	}
	cfg, typ, err := image.DecodeConfig(bytes.NewReader(b))
	if err != nil {
		return nil, err
	}
	if (typ != "jpeg" && typ != "png") || cfg.Width < 32 || cfg.Height < 32 || cfg.Width > 8192 || cfg.Height > 8192 || int64(cfg.Width)*int64(cfg.Height) > pixelLimit {
		return nil, errCoverMissing
	}
	if _, _, err = image.Decode(bytes.NewReader(b)); err != nil {
		return nil, err
	}
	if size == "M" && len(b) <= 256<<10 {
		c.mu.Lock()
		if len(c.thumbs) >= maxCoverChoices {
			c.thumbs = c.thumbs[1:]
		}
		c.thumbs = append(c.thumbs, cachedThumbnail{cacheKey, b})
		c.mu.Unlock()
	}
	return b, nil
}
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
func (c *coverCatalog) find(ctx context.Context, m epub.Metadata) ([]byte, string) {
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
	if errors.Is(err, errCoverMissing) {
		status = "missing"
	} else if err != nil {
		return nil, "unavailable"
	}
	c.mu.Lock()
	c.key, c.status, c.data = key, status, b
	c.mu.Unlock()
	return b, status
}
func (c *coverCatalog) lookup(ctx context.Context, m epub.Metadata) ([]byte, error) {
	if m.ISBN != "" {
		b, err := c.image(ctx, "isbn", m.ISBN)
		if !errors.Is(err, errCoverMissing) {
			return b, err
		}
	}
	if strings.TrimSpace(m.Title) == "" || len(m.Title) > 1000 || len(m.Author) > 1000 {
		return nil, errCoverMissing
	}
	params := url.Values{"title": {m.Title}, "fields": {"title,author_name,cover_i"}, "limit": {"15"}}
	if m.Author != "" {
		params.Set("author", m.Author)
	}
	raw, err := c.get(ctx, "https://openlibrary.org/search.json?"+params.Encode(), 128<<10)
	if err != nil {
		return nil, err
	}
	var results struct {
		Docs []catalogBook `json:"docs"`
	}
	if err = json.Unmarshal(raw, &results); err != nil {
		return nil, err
	}
	id := chooseCover(m, results.Docs)
	if id == 0 {
		return nil, errCoverMissing
	}
	return c.image(ctx, "id", strconv.FormatInt(id, 10))
}
