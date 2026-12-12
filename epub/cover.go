package epub

import (
	"bytes"
	"encoding/xml"
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/draw"
	"image/gif"
	"image/jpeg"
	"image/png"
	"net/url"
	"path"
	"path/filepath"
	"strconv"
	"strings"
)

func (p *plan) uniqueName(base, ext string) string {
	for n := 0; ; n++ {
		suffix := ""
		if n > 0 {
			suffix = "-" + strconv.Itoa(n)
		}
		name := path.Join(path.Dir(p.b.packagePath), base+suffix+ext)
		if _, ok := p.files[name]; !ok && p.b.files[name] == nil {
			return name
		}
	}
}

func (p *plan) uniqueID(base string) string {
	used := map[string]bool{}
	var visit func(*element)
	visit = func(e *element) {
		if id := e.attr("id"); id != "" {
			used[id] = true
		}
		for _, k := range e.children {
			visit(k)
		}
	}
	visit(p.b.root)
	if !used[base] {
		return base
	}
	for n := 1; ; n++ {
		id := base + "-" + strconv.Itoa(n)
		if !used[id] {
			return id
		}
	}
}

func hrefBetween(from, to string) string {
	rel, _ := filepath.Rel(filepath.FromSlash(path.Dir(from)), filepath.FromSlash(to))
	u := url.URL{Path: filepath.ToSlash(rel)}
	return escaped(u.EscapedPath())
}

func (p *plan) manifestItem(id, filename, mime, property string) {
	tag := p.b.manifest.childTag("item")
	extra := ""
	if property != "" {
		extra = ` properties="` + property + `"`
	}
	p.additions[p.b.manifest] += "<" + tag + ` id="` + id + `" href="` + hrefBetween(p.b.packagePath, filename) + `" media-type="` + mime + `"` + extra + `/>`
}

// coverFromPage resolves a guide or legacy metadata pointer to its raster/SVG
// artwork. Keep the author's existing title page, links, and spine sequence.
func (b *book) coverFromPage(page string) *element {
	raw, err := b.readXML(page, maxPackage)
	if err != nil {
		return nil
	}
	d := xml.NewDecoder(bytes.NewReader(raw))
	d.Entity = xml.HTMLEntity
	const svg = "http://www.w3.org/2000/svg"
	for tokens := 0; tokens < 32000; tokens++ {
		t, err := d.Token()
		if err != nil {
			return nil
		}
		n, ok := t.(xml.StartElement)
		if !ok {
			continue
		}
		if n.Name.Space == htmlNS && n.Name.Local == "base" {
			return nil
		}
		src := ""
		for _, a := range n.Attr {
			if n.Name.Space == htmlNS && n.Name.Local == "img" && a.Name.Space == "" && a.Name.Local == "src" {
				src = a.Value
			}
			if n.Name.Space == svg && n.Name.Local == "image" && (a.Name.Space == "" || a.Name.Space == "http://www.w3.org/1999/xlink") && a.Name.Local == "href" {
				src = a.Value
			}
		}
		if src == "" {
			continue
		}
		name, err := resolve(page, src)
		if err != nil {
			return nil
		}
		return b.imageAt(name)
	}
	return nil
}

func (b *book) imageAt(name string) *element {
	for _, item := range b.manifest.children {
		if item.named(opfNS, "item") && strings.HasPrefix(item.attr("media-type"), "image/") {
			n, err := b.member(item)
			if err == nil && n == name {
				return item
			}
		}
	}
	return nil
}
func (b *book) guideCover() *element {
	if b.guide == nil {
		return nil
	}
	for _, r := range b.guide.children {
		if r.named(opfNS, "reference") && hasWord(r.attr("type"), "cover") {
			return r
		}
	}
	return nil
}
func (b *book) findCover() {
	if b.cover != nil {
		if b.cover.attr("media-type") == "application/xhtml+xml" {
			n, err := b.member(b.cover)
			if err == nil {
				if image := b.coverFromPage(n); image != nil {
					b.cover = image
				}
			}
		}
		return
	}
	if r := b.guideCover(); r != nil {
		n, err := resolve(b.packagePath, r.attr("href"))
		if err == nil {
			b.cover = b.imageAt(n)
			if b.cover == nil {
				b.cover = b.coverFromPage(n)
			}
		}
	}
}

func readCover(data []byte) (image.Image, string, error) {
	if len(data) > maxCover {
		return nil, "", errors.New("cover exceeds 8 MiB")
	}
	cfg, typ, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || (typ != "jpeg" && typ != "png") {
		return nil, "", errors.New("cover must be a JPEG or PNG image")
	}
	if cfg.Width <= 0 || cfg.Height <= 0 || cfg.Width > 8192 || cfg.Height > 8192 || int64(cfg.Width)*int64(cfg.Height) > maxPixels {
		return nil, "", errors.New("cover exceeds 8 megapixels or 8192 pixels per side")
	}
	img, _, err := image.Decode(bytes.NewReader(data))
	return img, typ, err
}

const coverCSS = `/* PocketFlow cover v1 */
html, body, div { height: 100%; margin: 0; }
div { text-align: center; }
img { max-width: 100%; max-height: 100%; }`

func (p *plan) cover(data []byte) error {
	img, typ, err := readCover(data)
	if err != nil {
		return err
	}
	b := p.b
	ext := ".jpg"
	if typ == "png" {
		ext = ".png"
	}
	var id string
	if b.cover != nil {
		id = b.cover.attr("id")
		name, err := b.member(b.cover)
		if err != nil {
			return err
		}
		if b.files[name] == nil {
			return errors.New("original cover image is missing")
		}
		mime := b.cover.attr("media-type")
		var converted bytes.Buffer
		switch mime {
		case "image/jpeg":
			if typ != "jpeg" {
				// Composite transparent artwork onto paper white for an opaque JPEG.
				flat := image.NewRGBA(img.Bounds())
				draw.Draw(flat, flat.Bounds(), image.NewUniform(color.White), image.Point{}, draw.Src)
				draw.Draw(flat, flat.Bounds(), img, img.Bounds().Min, draw.Over)
				err = jpeg.Encode(&converted, flat, &jpeg.Options{Quality: 88})
			}
		case "image/png":
			if typ != "png" {
				err = png.Encode(&converted, img)
			}
		case "image/gif":
			err = gif.Encode(&converted, img, nil)
		case "image/svg+xml":
			// Keep all existing references to the SVG intact, replacing its artwork
			// with a relative image reference to the uploaded raster resource.
			raster := p.uniqueName("pocketflow-art", ext)
			p.files[raster] = data
			id = p.uniqueID("pocketflow-art")
			property := ""
			if b.version3 {
				property = "cover-image"
				var remaining []string
				for _, prop := range strings.Fields(b.cover.attr("properties")) {
					if prop != "cover-image" {
						remaining = append(remaining, prop)
					}
				}
				if hasWord(b.cover.attr("properties"), "cover-image") {
					if e := p.changes.attr(b.cover, b.data, "properties", strings.Join(remaining, " ")); e != nil {
						return e
					}
				}
			}
			p.manifestItem(id, raster, "image/"+typ, property)
			w, h := img.Bounds().Dx(), img.Bounds().Dy()
			_, err = fmt.Fprintf(&converted, `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 %d %d"><image width="%d" height="%d" xlink:href="%s"/></svg>`, w, h, w, h, hrefBetween(name, raster))
		default:
			return errors.New("unsupported existing cover image format")
		}
		if err != nil {
			return err
		}
		if converted.Len() > 0 {
			data = converted.Bytes()
		}
		p.files[name] = data
		if mime != "image/svg+xml" && b.version3 && !hasWord(b.cover.attr("properties"), "cover-image") {
			if err = p.changes.attr(b.cover, b.data, "properties", strings.TrimSpace(b.cover.attr("properties")+" cover-image")); err != nil {
				return err
			}
		}
	} else {
		if b.guideCover() != nil {
			return errors.New("could not identify the artwork in this book's cover page")
		}
		id = p.uniqueID("cover")
		name := p.uniqueName("cover", ext)
		p.frontCover = name
		p.files[name] = data
		prop := ""
		if b.version3 {
			prop = "cover-image"
		}
		p.manifestItem(id, name, "image/"+typ, prop)
		// Install a front page as well as the library thumbnail.
		page := p.uniqueName("cover", ".xhtml")
		p.frontPage = page
		pageID := p.uniqueID("cover-page")
		viewport := ""
		if b.fixed {
			viewport = fmt.Sprintf(`<meta name="viewport" content="width=%d, height=%d"/>`, img.Bounds().Dx(), img.Bounds().Dy())
		}
		body := "<body>"
		if b.version3 {
			body = `<body xmlns:epub="http://www.idpf.org/2007/ops" epub:type="cover">`
		}
		p.files[page] = []byte(`<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>Cover</title>` + viewport + `<style type="text/css">` + coverCSS + `</style></head>` + body + `<div><img src="` + hrefBetween(page, name) + `" alt="Cover"/></div></body></html>`)
		p.manifestItem(pageID, page, "application/xhtml+xml", "")
		p.changes.inside(b.spine, "<"+b.spine.childTag("itemref")+` idref="`+pageID+`"/>`, false, true)
		// Include the legacy guide for readers using the EPUB 2 cover locator.
		if b.guide == nil {
			tag := b.root.childTag("guide")
			ref := b.root.childTag("reference")
			p.additions[b.root] += "<" + tag + "><" + ref + ` type="cover" title="Cover" href="` + hrefBetween(b.packagePath, page) + `"/></` + tag + ">"
		} else {
			p.additions[b.guide] += "<" + b.guide.childTag("reference") + ` type="cover" title="Cover" href="` + hrefBetween(b.packagePath, page) + `"/>`
		}
	}
	if b.coverMeta == nil {
		p.additions[b.metadata] += "<" + b.metadata.childTag("meta") + ` name="cover" content="` + escaped(id) + `"/>`
	} else if b.coverMeta.attr("content") != id {
		return p.changes.attr(b.coverMeta, b.data, "content", id)
	}
	return nil
}
