package epub

import (
	"bytes"
	"crypto/rand"
	"fmt"
	"regexp"
)

// NewIdentifier creates a UUID v4 URN for a new reading copy.
func NewIdentifier() string {
	var u [16]byte
	rand.Read(u[:])
	u[6] = u[6]&15 | 64
	u[8] = u[8]&63 | 128
	return fmt.Sprintf("urn:uuid:%x-%x-%x-%x-%x", u[:4], u[4:6], u[6:8], u[8:10], u[10:])
}

var pdfUUID = regexp.MustCompile(`^urn:uuid:[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$`)

// Only PocketFlow's PDF converter owns these identifiers. In particular,
// changing a publisher's ID can make obfuscated fonts unreadable.
func (b *book) pdfIdentifier() *element {
	if !b.version3 || b.packagePath != "OEBPS/book.opf" || b.spine.attr("toc") != "ncx" ||
		b.files["META-INF/encryption.xml"] != nil || b.files["META-INF/signatures.xml"] != nil || b.files["META-INF/rights.xml"] != nil {
		return nil
	}
	ncx := b.manifestIDs["ncx"]
	if ncx == nil || ncx.attr("href") != "toc.ncx" || ncx.attr("media-type") != "application/x-dtbncx+xml" || b.files["OEBPS/toc.ncx"] == nil {
		return nil
	}
	id := b.metadata.child(dcNS, "identifier")
	if id == nil || id.attr("id") != b.root.attr("unique-identifier") || !pdfUUID.MatchString(id.text()) {
		return nil
	}
	switch id.attr("id") {
	case "pocketflow-pdf":
		return id
	case "id":
		// v1.5.0 used a generic ID. Require our generated cover page and
		// the converter's page naming scheme before touching older books.
		guide := b.guideCover()
		if guide == nil || guide.attr("href") != "cover.xhtml" || b.cover == nil {
			return nil
		}
		page, err := b.read("OEBPS/cover.xhtml", 4096)
		if err != nil || !bytes.Contains(page, []byte(coverCSS)) {
			return nil
		}
		for key, item := range b.manifestIDs {
			if len(key) > 1 && key[0] == 'p' && key[1] >= '0' && key[1] <= '9' && item.attr("href") == key+".xhtml" {
				return id
			}
		}
	}
	return nil
}

// Give each published copy its own identity, even when the browser retries
// the same upload or the editor keeps the artwork and text unchanged.
func (p *plan) refreshPDFIdentifier() error {
	id := p.b.pdfIdentifier()
	if id == nil {
		return nil
	}
	const name = "OEBPS/toc.ncx"
	raw, err := p.b.readXML(name, maxXHTML)
	if err != nil {
		return err
	}
	const ns = "http://www.daisy.org/z3986/2005/ncx/"
	root, err := parseXML(raw, false)
	if err != nil || !root.named(ns, "ncx") {
		return nil
	}
	head := root.child(ns, "head")
	if head == nil {
		return nil
	}
	var uid *element
	for _, n := range head.children {
		if n.named(ns, "meta") && n.attr("name") == "dtb:uid" {
			if uid != nil || n.attr("content") != id.text() {
				return nil
			}
			uid = n
		}
	}
	if uid == nil {
		return nil
	}
	fresh := NewIdentifier()
	var changes edits
	if err := changes.attr(uid, raw, "content", fresh); err != nil {
		return err
	}
	p.files[name], err = changes.apply(raw)
	if err != nil {
		return err
	}
	p.changes.inside(id, fresh, true, false)
	return nil
}
