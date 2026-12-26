package catalog

import (
	"bytes"
	"context"
	"errors"
	"image"
	"time"

	"github.com/ealol2142/PocketFlow/epub"
)

const (
	maxThumbnailPixels = 1_000_000
	maxThumbnailBytes  = 2 << 20
	maxCachedBytes     = 256 << 10
)

// Image fetches artwork by provider key, falling back to a medium rendition.
func (c *Client) Image(ctx context.Context, kind, id string) ([]byte, error) {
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
		if last == nil || !errors.Is(err, ErrMissing) {
			last = err
		}
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
	}
	return nil, last
}

// Thumbnail returns a medium preview with a tighter decoding budget.
func (c *Client) Thumbnail(ctx context.Context, kind, id string) ([]byte, error) {
	return c.rendition(ctx, kind, id, "M")
}

func (c *Client) rendition(ctx context.Context, kind, id, size string) ([]byte, error) {
	cacheKey := kind + ":" + id
	limit := int64(epub.MaxCoverBytes)

	if size == "M" {
		limit = maxThumbnailBytes

		c.mu.Lock()
		for _, saved := range c.thumbs {
			if saved.id == cacheKey {
				c.mu.Unlock()
				return saved.data, nil
			}
		}
		c.mu.Unlock()
	}
	addr := coversBase + kind + "/" + id + "-" + size + ".jpg?default=false"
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
	if (typ != "jpeg" && typ != "png") || cfg.Width < 32 || cfg.Height < 32 || !epub.ValidImageSize(cfg.Width, cfg.Height) || (size == "M" && int64(cfg.Width)*int64(cfg.Height) > maxThumbnailPixels) {
		return nil, ErrMissing
	}
	if _, _, err = image.Decode(bytes.NewReader(b)); err != nil {
		return nil, err
	}
	if size == "M" && len(b) <= maxCachedBytes {
		c.mu.Lock()
		if len(c.thumbs) >= maxCoverChoices {
			c.thumbs = c.thumbs[1:]
		}
		c.thumbs = append(c.thumbs, cachedThumbnail{cacheKey, b})
		c.mu.Unlock()
	}
	return b, nil
}
