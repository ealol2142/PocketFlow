package epub

import (
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"
)

type plan struct {
	frontCover, frontPage, frontNav string
	inkpad                          bool
	b                               *book
	changes                         edits
	additions                       map[*element]string
	files                           map[string][]byte
	chapters                        map[string]bool
	rotations                       map[string]int
}

var languageTag = regexp.MustCompile(`^[A-Za-z]{1,8}(-[A-Za-z0-9]{1,8})*$`)

// ValidLanguageTag checks the tag syntax accepted by the editor and importer.
func ValidLanguageTag(s string) bool { return languageTag.MatchString(s) }

func (p *plan) field(n *element, local, value string) error {
	value = strings.TrimSpace(value)
	if value == "" || value == n.text() {
		return nil
	}
	if !utf8.ValidString(value) || len(value) > 4096 {
		return errors.New("metadata must be UTF-8 and at most 4096 bytes per field")
	}
	for _, r := range value {
		if (r < 0x20 && r != '\t' && r != '\n' && r != '\r') || r == 0xfffe || r == 0xffff {
			return errors.New("invalid XML character in metadata")
		}
	}
	if local == "language" && (len(value) > 127 || !ValidLanguageTag(value)) {
		return ErrLanguage
	}
	if n != nil {
		p.changes.inside(n, escaped(value), true, false)
		return nil
	}
	p.additions[p.b.metadata] += `<dc:` + local + ` xmlns:dc="` + dcNS + `">` + escaped(value) + `</dc:` + local + `>`
	return nil
}

// An unchanged form field must preserve each original element and its refinements.
// A semicolon separates edits so a name in "surname, given" form stays intact.
func (p *plan) authors(value string) error {
	value = strings.TrimSpace(value)
	if value == "" || value == p.b.creatorNames() {
		return nil
	}
	if len(value) > 4096 {
		return errors.New("author list exceeds 4096 bytes")
	}
	var names []string
	for _, part := range strings.Split(value, ";") {
		if name := strings.TrimSpace(part); name != "" {
			names = append(names, name)
		}
	}
	if len(names) == 0 {
		return errors.New("missing author name")
	}

	// Reuse unchanged creator elements, including their IDs, sort keys and roles,
	// even if other names were added, removed or reordered.
	existing := make(map[string][]*element)
	for _, creator := range p.b.creators {
		existing[creator.text()] = append(existing[creator.text()], creator)
	}
	for _, name := range names {
		list := existing[name]
		if len(list) == 0 {
			if err := p.field(nil, "creator", name); err != nil {
				return err
			}
			continue
		}
		n := list[0]
		p.additions[p.b.metadata] += string(p.b.data[n.start:n.end])
		existing[name] = list[1:]
	}

	references := make(map[string][]*element)
	for _, n := range p.b.metadata.children {
		if ref := n.attr("refines"); strings.HasPrefix(ref, "#") && n.name.Space == opfNS {
			references[ref[1:]] = append(references[ref[1:]], n)
		}
	}
	var removed []*element
	for _, list := range existing {
		removed = append(removed, list...)
	}
	for i := 0; i < len(removed); i++ {
		id := removed[i].attr("id")
		for _, n := range references[id] {
			p.changes = append(p.changes, patch{n.start, n.end, ""})
			removed = append(removed, n)
		}
		delete(references, id)
	}
	for _, n := range p.b.creators {
		p.changes = append(p.changes, patch{n.start, n.end, ""})
	}
	return nil
}

func (p *plan) setup(opts Options) error {
	b := p.b
	if err := b.editable(); err != nil {
		return err
	}
	if err := p.field(b.title, "title", opts.Title); err != nil {
		return err
	}
	if err := p.authors(opts.Author); err != nil {
		return err
	}
	if err := p.field(b.language, "language", opts.Language); err != nil {
		return err
	}
	if err := p.editImages(&opts); err != nil {
		return err
	}
	if len(opts.Cover) > 0 {
		if err := p.cover(opts.Cover); err != nil {
			return err
		}
	}
	if opts.Reflow {
		if b.fixed {
			return ErrFixedLayout
		}
		for _, r := range b.spine.children {
			if !r.named(opfNS, "itemref") {
				continue
			}
			i := b.manifestIDs[r.attr("idref")]
			if i == nil {
				return errors.New("missing spine manifest item")
			}
			if i.attr("media-type") != "application/xhtml+xml" {
				continue
			}
			name, err := b.member(i)
			if err != nil {
				return err
			}
			if b.files[name] == nil {
				return fmt.Errorf("missing spine document %q", name)
			}
			p.chapters[name] = true
		}
		if len(p.chapters) == 0 {
			return errors.New("no reflowable XHTML spine documents")
		}
	}
	if err := p.prepareFrontMatter(strings.TrimSpace(opts.Language)); err != nil {
		return err
	}
	if p.frontCover != "" {
		return p.refreshPDFIdentifier()
	}
	return nil
}

func (p *plan) packageBytes(changedChapter bool) ([]byte, error) {
	b := p.b
	if b.version3 && (len(p.changes) > 0 || len(p.additions) > 0 || len(p.files) > 0 || len(p.rotations) > 0 || changedChapter) {
		now := time.Now().UTC().Format("2006-01-02T15:04:05Z")
		var modified *element
		for _, n := range b.metadata.children {
			if n.named(opfNS, "meta") && n.attr("property") == "dcterms:modified" && n.attr("refines") == "" {
				modified = n
				break
			}
		}
		if modified != nil {
			p.changes.inside(modified, now, true, false)
		} else {
			tag := b.metadata.childTag("meta")
			p.additions[b.metadata] += "<" + tag + ` property="dcterms:modified">` + now + "</" + tag + ">"
		}
	}
	for n, value := range p.additions {
		p.changes.inside(n, value, false, n == b.manifest && p.frontCover != "")
	}
	return p.changes.apply(b.data)
}
