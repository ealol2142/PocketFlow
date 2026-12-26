package convert

import (
	"bytes"
	"errors"
	"fmt"
	"html"
	"image"
	_ "image/gif"
	_ "image/jpeg"
	_ "image/png"
	"strconv"
	"strings"
	"unicode/utf8"
)

type page struct{ body strings.Builder }
type entry struct{ label, target string }
type picture struct {
	data        []byte
	media, file string
}

type target struct {
	id, file string
	used     bool
}

type book struct {
	title, lang, isbn string
	authors           []string
	pages             []*page
	toc               []entry
	images            []picture
	targets           map[string]*target
	refs              []*target
	cover             int // 1-based image number
	size              int
	imageBytes        int
}

func esc(s string) string { return html.EscapeString(s) }

func pageFile(i int) string { return fmt.Sprintf("text%d.xhtml", i) }

func (b *book) block() {
	if len(b.pages) == 0 || b.pages[len(b.pages)-1].body.Len() >= 180<<10 {
		b.pages = append(b.pages, &page{})
	}
}

func (b *book) write(s string) error {
	b.size += len(s)
	if b.size > 16<<20 || len(s) > 4<<20 {
		return errors.New("book text exceeds the conversion limit")
	}
	_, e := b.pages[len(b.pages)-1].body.WriteString(s)
	return e
}

func (b *book) target(key string) *target {
	t := b.targets[key]
	if t == nil {
		t = &target{id: "a" + strconv.Itoa(len(b.refs))}
		b.targets[key] = t
		b.refs = append(b.refs, t)
	}
	return t
}

func (b *book) anchor(key string) (string, error) {
	if key == "" {
		return "", nil
	}
	t := b.target(key)
	if t.file != "" {
		return "", errors.New("duplicate source bookmark")
	}
	t.file = pageFile(len(b.pages))
	return ` id="` + t.id + `"`, nil
}

func (b *book) link(key string) string {
	t := b.target(key)
	t.used = true
	return "\x01" + t.id[1:] + "\x02"
}

func (b *book) resolve(raw string) (string, error) {
	var out strings.Builder
	for {
		i := strings.IndexByte(raw, 1)
		if i < 0 {
			out.WriteString(raw)
			return out.String(), nil
		}
		out.WriteString(raw[:i])
		raw = raw[i+1:]
		j := strings.IndexByte(raw, 2)
		if j < 0 {
			return "", errors.New("invalid bookmark")
		}
		n, e := strconv.Atoi(raw[:j])
		if e != nil || n < 0 || n >= len(b.refs) || b.refs[n].file == "" {
			return "", errors.New("unresolved internal bookmark")
		}
		t := b.refs[n]
		out.WriteString(t.file + "#" + t.id)
		raw = raw[j+1:]
	}
}

func (b *book) heading(level int, label, markup string) error {
	if len(label) > 4096 {
		return errors.New("navigation heading exceeds 4096 bytes")
	}
	if len(b.toc) >= 4000 {
		return errors.New("too many navigation headings")
	}
	id := fmt.Sprintf("head%d", len(b.toc)+1)
	b.toc = append(b.toc, entry{label, pageFile(len(b.pages)) + "#" + id})
	tag := "h" + strconv.Itoa(max(1, min(level, 6)))
	return b.write("<" + tag + ` id="` + id + `">` + markup + "</" + tag + ">")
}

func (b *book) addImage(raw []byte) (int, error) {
	if len(raw) == 0 || len(raw) > maxImage || len(b.images) >= maxImageCount {
		return 0, errors.New("unsupported image size or too many images")
	}
	cfg, format, err := image.DecodeConfig(bytes.NewReader(raw))
	if err != nil || cfg.Width < 1 || cfg.Height < 1 || int64(cfg.Width)*int64(cfg.Height) > maxImagePixels {
		return 0, errors.New("invalid embedded image or more than 12 million pixels")
	}
	mt := "image/" + format
	suffix := map[string]string{"image/jpeg": "jpg", "image/png": "png", "image/gif": "gif"}[mt]
	if suffix == "" {
		return 0, errors.New("embedded images must be JPEG, PNG, or GIF")
	}
	if b.imageBytes+len(raw) > maxImageTotal {
		return 0, errors.New("embedded images exceed 20 MiB")
	}
	b.imageBytes += len(raw)
	index := len(b.images) + 1
	file := fmt.Sprintf("image%d.%s", index, suffix)
	b.images = append(b.images, picture{raw, mt, file})
	return index, nil
}

func (b *book) image(i int, alt string) string {
	return `<img src="` + b.images[i-1].file + `" alt="` + esc(alt) + `"/>`
}

func validField(s string, limit int) bool {
	if len(s) > limit || !utf8.ValidString(s) {
		return false
	}
	for _, r := range s {
		if r < 32 && r != '\t' && r != '\n' && r != '\r' || r == 0xfffe || r == 0xffff {
			return false
		}
	}
	return true
}

func (b *book) checkMetadata() error {
	if !validField(b.title, 4096) || !validField(b.isbn, 256) || len(b.authors) > 256 {
		return errors.New("invalid or oversized book metadata")
	}
	for _, a := range b.authors {
		if !validField(a, 4096) {
			return errors.New("invalid or oversized author name")
		}
	}
	return nil
}

func (b *book) validate() error {
	if err := b.checkMetadata(); err != nil {
		return err
	}
	if len(b.pages) == 0 || b.size == 0 {
		return errors.New("no readable book content")
	}
	for _, t := range b.refs {
		if t.used && t.file == "" {
			return errors.New("unresolved source bookmark")
		}
	}
	return nil
}
