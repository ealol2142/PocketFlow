// Package catalog looks up cover candidates and retrieves validated artwork.
package catalog

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"time"
)

const (
	maxConcurrentRequests = 2
	maxRedirects          = 5
	maxCoverChoices       = 8
	MaxSearchBytes        = 1000
	appleHost             = "itunes.apple.com"
	appleBase             = "https://" + appleHost + "/"
	libraryBase           = "https://openlibrary.org/"
	searchEndpoint        = libraryBase + "search.json?"
	coversBase            = "https://covers.openlibrary.org/b/"
)

//go:embed certs/isrgrootx1.pem
var isrgRoot []byte

//go:embed certs/digicert-g2.pem
var digiCertG2 []byte

// Choice describes an image without disclosing a third-party URL to the browser.
type Choice struct {
	ID      string `json:"id"`
	Title   string `json:"title"`
	Author  string `json:"author"`
	Edition string `json:"edition,omitempty"`
}

// Client shares throttling and a bounded thumbnail cache within one reader session.
// Set HTTPClient before the first request to supply a custom transport.
type Client struct {
	HTTPClient *http.Client
	Version    string
	once       sync.Once
	slots      chan struct{}
	mu         sync.Mutex
	next       time.Time
	nextISBN   time.Time
	nextApple  time.Time
	appleArt   []appleCoverRef
	thumbs     []cachedThumbnail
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
		if len(via) == 0 || len(via) > maxRedirects || r.URL.Scheme != "https" || r.URL.User != nil || r.URL.Port() != "" {
			return errors.New("unexpected cover redirect")
		}
		first := via[0].URL
		h := r.URL.Hostname()
		switch {
		case first.Host == appleHost:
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

// ErrMissing distinguishes missing artwork from a network failure.
var ErrMissing = errors.New("no catalog cover")

// Open Library permits one anonymous metadata request per second and 100
// ISBN-based images per five minutes. Direct Cover ID images use only the slots.
func (c *Client) waitCatalog(ctx context.Context, addr string) error {
	next, pause := &c.next, time.Second
	switch {
	case strings.HasPrefix(addr, appleBase):
		// The Search API supports approximately twenty calls per minute.
		next, pause = &c.nextApple, 3*time.Second
	case strings.HasPrefix(addr, coversBase+"isbn/"):
		next, pause = &c.nextISBN, 3*time.Second
	case !strings.HasPrefix(addr, libraryBase):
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

func (c *Client) get(ctx context.Context, addr string, limit int64) ([]byte, error) {
	c.once.Do(func() {
		if c.HTTPClient == nil {
			c.HTTPClient = catalogHTTP()
		}
		c.slots = make(chan struct{}, maxConcurrentRequests)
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
	req.Header.Set("User-Agent", "PocketFlow/"+c.Version+" (personal PocketBook library)")
	res, err := c.HTTPClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode == 404 {
		return nil, ErrMissing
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

// getJSON enforces the response budget before parsing a catalog response.
func (c *Client) getJSON(ctx context.Context, addr string, limit int64, result any) error {
	raw, err := c.get(ctx, addr, limit)
	if err != nil {
		return err
	}
	return json.Unmarshal(raw, result)
}
