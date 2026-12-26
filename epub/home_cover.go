package epub

import (
	"archive/zip"
	"bytes"
	"compress/flate"
	"hash/crc32"
	"io"
	"strings"
)

const epubNS = "http://www.idpf.org/2007/ops"

func epubType(n *element, word string) bool {
	for _, attr := range n.attrs {
		if attr.Name.Space == epubNS && attr.Name.Local == "type" && hasWord(attr.Value, word) {
			return true
		}
	}
	return false
}

// Reuse a publisher's landmarks list without replacing its entries. Keep the
// original navigation document if it cannot be edited unambiguously.
func coverNavigation(raw []byte, href, language string) []byte {
	root, err := parseXML(raw, false)
	if err != nil || !root.named(htmlNS, "html") {
		return raw
	}
	body := root.child(htmlNS, "body")
	if body == nil {
		return raw
	}
	var landmarks *element
	var visit func(*element)
	hasCover := false
	visit = func(n *element) {
		if n.named(htmlNS, "nav") && epubType(n, "landmarks") {
			landmarks = n
		}
		if n.named(htmlNS, "a") && epubType(n, "cover") {
			hasCover = true
		}
		for _, child := range n.children {
			visit(child)
		}
	}
	visit(body)
	if hasCover {
		return raw
	}
	prefix := ` xmlns:epub="` + epubNS + `"`
	for _, a := range root.attrs {
		if a.Name.Space == "xmlns" && a.Name.Local == "epub" && a.Value == epubNS {
			prefix = ""
		}
	}
	// Declare the XHTML namespace locally for prefixed documents.
	if body.qname != "body" {
		prefix += ` xmlns="` + htmlNS + `"`
	}
	var changes edits
	heading, label := "Landmarks", "Cover"
	if primary, _, _ := strings.Cut(language, "-"); strings.EqualFold(primary, "ru") {
		heading, label = "Разделы книги", "Обложка"
	}
	link := `<a epub:type="cover" href="` + href + `">` + label + `</a>`
	if landmarks != nil {
		list := landmarks.child(htmlNS, "ol")
		if list == nil {
			return raw
		}
		changes.inside(list, `<li`+prefix+`>`+link+`</li>`, false, true)
	} else {
		changes.inside(body, `<nav`+prefix+` epub:type="landmarks" hidden="hidden"><h2>`+heading+`</h2><ol><li>`+link+`</li></ol></nav>`, false, false)
	}
	result, err := changes.apply(raw)
	if err != nil || len(result) > maxXHTML {
		return raw
	}
	return result
}

// Keep the front page and image together on subsequent edits, too. Only
// recognize pages created by PocketFlow. Leave publishers' own markup alone.
func (p *plan) prepareFrontMatter(language string) error {
	b := p.b
	if p.frontCover == "" {
		guide := b.guideCover()
		if b.cover == nil || guide == nil {
			return nil
		}
		page, err := resolve(b.packagePath, guide.attr("href"))
		if err != nil || !strings.HasSuffix(page, ".xhtml") {
			return nil
		}
		image, err := b.member(b.cover)
		if err != nil || image == page || b.files[image] == nil || b.files[image].UncompressedSize64 > MaxCoverBytes {
			return nil
		}
		raw, err := b.read(page, maxXHTML)
		if err != nil || !bytes.Contains(raw, []byte(coverCSS)) {
			return nil
		}
		if p.files[image] == nil {
			var data []byte
			if degrees := p.rotations[image]; degrees != 0 {
				data, err = b.imageData(image, degrees, false)
			} else {
				data, err = b.read(image, MaxCoverBytes)
			}
			if err != nil {
				return err
			}
			p.files[image] = data
		}
		p.frontCover, p.frontPage = image, page
		p.files[page] = raw
	}
	if !b.version3 {
		return nil
	}
	if language == "" {
		language = b.language.text()
	}
	for _, item := range b.manifest.children {
		if !item.named(opfNS, "item") || !hasWord(item.attr("properties"), "nav") || item.attr("media-type") != "application/xhtml+xml" {
			continue
		}
		name, err := b.member(item)
		if err != nil || p.files[name] != nil || name == "mimetype" || name == b.packagePath || strings.HasPrefix(name, "META-INF/") {
			continue
		}
		raw, err := b.readXML(name, maxXHTML)
		if err != nil {
			continue
		}
		if p.chapters[name] {
			raw, _, err = chapterWithStyle(raw, p.inkpad)
			if err != nil {
				return err
			}
		}
		p.files[name] = coverNavigation(raw, hrefBetween(name, p.frontPage), language)
		p.frontNav = name
		break
	}
	return nil
}

// Write sizes and CRC directly into each local header. In particular, a stored
// JPEG with bit 3 set has no length until a reader reaches the ZIP directory.
func writeKnownMember(w *zip.Writer, name string, data []byte, store bool) error {
	payload := data
	h := zip.FileHeader{Name: name, CreatorVersion: 20, ReaderVersion: 20, Method: zip.Store, UncompressedSize64: uint64(len(data)), CRC32: crc32.ChecksumIEEE(data)}
	for _, r := range name {
		if r > 127 {
			h.Flags |= 0x800
			break
		}
	}
	if !store {
		var buf bytes.Buffer
		z, err := flate.NewWriter(&buf, flate.DefaultCompression)
		if err != nil {
			return err
		}
		if _, err = z.Write(data); err != nil {
			return err
		}
		if err = z.Close(); err != nil {
			return err
		}
		h.Method = zip.Deflate
		payload = buf.Bytes()
	}
	h.CompressedSize64 = uint64(len(payload))
	dest, err := w.CreateRaw(&h)
	if err != nil {
		return err
	}
	_, err = dest.Write(payload)
	return err
}

// Older PocketFlow files used trailing data descriptors for chapters, too.
// Keep the compressed bytes and put the known sizes into their local headers.
func (p *plan) copyMember(w *zip.Writer, f *zip.File) error {
	if p.frontCover == "" || f.Flags&8 == 0 {
		return w.Copy(f)
	}
	src, err := f.OpenRaw()
	if err != nil {
		return err
	}
	header := f.FileHeader
	header.Flags &^= 8
	dst, err := w.CreateRaw(&header)
	if err != nil {
		return err
	}
	_, err = io.Copy(dst, src)
	return err
}
