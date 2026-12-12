package epub

import (
	"bytes"
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/gif"
	"image/jpeg"
	"image/png"
	"io"
	"path"
	"strings"
)

// The client gets opaque keys. Neither reads nor edits accept ZIP paths.
type Illustration struct {
	Key   string `json:"key"`
	Name  string `json:"name"`
	MIME  string `json:"mime"`
	Cover bool   `json:"cover,omitempty"`
}

var imageTypes = map[string]string{
	".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".jpe": "image/jpeg",
	".png": "image/png", ".gif": "image/gif", ".svg": "image/svg+xml",
	".webp": "image/webp", ".avif": "image/avif", ".bmp": "image/bmp",
}

func (b *book) illustrations() []Illustration {
	var images []Illustration
	seen := map[string]bool{}
	var cover string
	if b.cover != nil {
		cover, _ = b.member(b.cover)
	}
	add := func(name, mime string) {
		f := b.files[name]
		if f == nil || seen[name] || strings.HasPrefix(name, "META-INF/") || name == b.packagePath {
			return
		}
		if mime == "" || mime == "application/octet-stream" || mime == "image/jpg" {
			mime = imageTypes[strings.ToLower(path.Ext(name))]
		}
		switch mime {
		case "image/jpeg", "image/png", "image/gif", "image/svg+xml", "image/webp", "image/avif", "image/bmp":
		default:
			return
		}
		seen[name] = true
		key := fmt.Sprintf("%x-%08x", len(images), f.CRC32)
		images = append(images, Illustration{key, name, mime, name == cover})
	}
	for _, m := range b.manifest.children {
		if !m.named(opfNS, "item") {
			continue
		}
		if n, err := b.member(m); err == nil {
			add(n, m.attr("media-type"))
		}
	}
	// Some converters leave illustrations in the archive without an OPF entry.
	for _, f := range b.archive.File {
		add(f.Name, "")
	}
	return images
}

var errImage = errors.New("invalid EPUB image selection")
var errRotate = errors.New("unsupported EPUB image rotation")

// Stream a single member without decoding the full book into the reader's RAM.
func PreviewImage(filename, key string, send func(string, io.Reader) error) error {
	b, err := openBook(filename)
	if err != nil {
		return err
	}
	defer b.archive.Close()
	if err = b.editable(); err != nil {
		return err
	}
	for _, it := range b.illustrations() {
		if it.Key != key {
			continue
		}
		f := b.files[it.Name]
		r, err := f.Open()
		if err != nil {
			return err
		}
		defer r.Close()
		return send(it.MIME, io.LimitReader(r, int64(f.UncompressedSize64)))
	}
	return errImage
}

// Use the source pixels directly when encoding to avoid a second full-size bitmap.
type turnedImage struct {
	image.Image
	degrees int
}

func (i turnedImage) Bounds() image.Rectangle {
	b := i.Image.Bounds()
	if i.degrees == 180 {
		return image.Rect(0, 0, b.Dx(), b.Dy())
	}
	return image.Rect(0, 0, b.Dy(), b.Dx())
}
func (i turnedImage) At(x, y int) color.Color {
	b := i.Image.Bounds()
	switch i.degrees {
	case 90:
		return i.Image.At(b.Min.X+y, b.Max.Y-1-x)
	case 180:
		return i.Image.At(b.Max.X-1-x, b.Max.Y-1-y)
	default:
		return i.Image.At(b.Max.X-1-y, b.Min.Y+x)
	}
}

func (b *book) imageData(name string, degrees int, forCover bool) ([]byte, error) {
	if b.files[name].UncompressedSize64 > maxCover {
		return nil, errRotate
	}
	data, err := b.read(name, maxCover)
	if err != nil {
		return nil, err
	}
	cfg, typ, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || cfg.Width < 1 || cfg.Height < 1 || cfg.Width > 8192 || cfg.Height > 8192 || int64(cfg.Width)*int64(cfg.Height) > maxPixels {
		return nil, errRotate
	}
	if degrees == 0 && typ != "gif" {
		return data, nil
	}
	source := bytes.NewReader(data)
	img, _, err := image.Decode(source)
	if err != nil {
		return nil, errRotate
	}
	if typ == "gif" && !forCover {
		// Decode reads only the first frame. Do not silently flatten animations.
		if marker, err := source.ReadByte(); err != nil || marker != 0x3b {
			return nil, errRotate
		}
	}
	if degrees != 0 {
		img = turnedImage{img, degrees}
	}
	var out bytes.Buffer
	switch {
	case typ == "jpeg":
		err = jpeg.Encode(&out, img, &jpeg.Options{Quality: 94})
	case typ == "png" || (typ == "gif" && forCover):
		err = png.Encode(&out, img)
	case typ == "gif":
		err = gif.Encode(&out, img, nil)
	default:
		return nil, errRotate
	}
	if err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}

func (p *plan) editImages(opts *Options) error {
	if len(opts.Rotations) == 0 && opts.CoverKey == "" {
		return nil
	}
	byKey := map[string]Illustration{}
	for _, it := range p.b.illustrations() {
		byKey[it.Key] = it
	}
	p.rotations = map[string]int{}
	for key, d := range opts.Rotations {
		it, ok := byKey[key]
		if !ok || (d != 90 && d != 180 && d != 270) {
			return errImage
		}
		p.rotations[it.Name] = d
	}
	if opts.CoverKey != "" {
		it, ok := byKey[opts.CoverKey]
		if !ok || len(opts.Cover) != 0 {
			return errImage
		}
		if !it.Cover {
			data, err := p.b.imageData(it.Name, p.rotations[it.Name], true)
			if err != nil {
				return err
			}
			opts.Cover = data
			if it.MIME != "image/gif" && p.rotations[it.Name] != 0 {
				p.files[it.Name] = data
			}
		}
	}
	return nil
}
