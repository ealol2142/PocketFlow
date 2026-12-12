package epub

import (
	"archive/zip"
	"bytes"
	"errors"
	"fmt"
	"hash/crc32"
	"io"
	"os"
	"regexp"
	"sort"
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
	if local == "language" && (len(value) > 127 || !languageTag.MatchString(value)) {
		return errors.New("use a language tag such as ru or en-US")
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

const reflowCSS = `/* PocketFlow: reflow v1 */
html { font-size: 100%; }
body { font-family: serif; line-height: 1.35; margin-left: 3%; margin-right: 3%; }
img { max-width: 100%; height: auto; }`

const inkPadCSS = `/* PocketFlow InkPad 3 Pro */
html, body { width: auto !important; min-width: 0 !important; max-width: 100% !important; }
body { font-size: 1em !important; font-family: serif; line-height: 1.35; margin-left: 3% !important; margin-right: 3% !important; }
body p { font-size: 1em; line-height: 1.35 !important; orphans: 2; widows: 2; }
img, svg, table { max-width: 100% !important; }
img { height: auto !important; }
pre { white-space: pre-wrap; overflow-wrap: anywhere; }
h1, h2, h3 { page-break-after: avoid; }`

func chapterWithStyle(raw []byte, inkpad bool) ([]byte, bool, error) {
	root, err := parseXML(raw, true)
	if err != nil {
		return nil, false, err
	}
	if !root.named(htmlNS, "html") {
		return nil, false, errors.New("spine document is not XHTML")
	}
	head := root.child(htmlNS, "head")
	if head == nil {
		return nil, false, errors.New("XHTML spine document has no head")
	}
	profile := reflowCSS
	if inkpad {
		profile = inkPadCSS
	}
	// Also recognize styles embedded by the previous app when editing a copy.
	legacy := strings.Replace(profile, "PocketFlow", "PocketBook Shelf", 1)
	if inkpad {
		legacy = strings.Replace(profile, "PocketFlow", "PocketShelf", 1)
	}
	legacyCover := strings.Replace(coverCSS, "PocketFlow", "PocketBook Shelf", 1)
	for _, s := range head.children {
		if !s.named(htmlNS, "style") {
			continue
		}
		switch s.text() {
		case profile, legacy, coverCSS, legacyCover:
			return raw, false, nil
		}
	}
	tag := head.childTag("style")
	style := "<" + tag + ` type="text/css">` + profile + "</" + tag + ">"
	var changes edits
	changes.inside(head, style, false, !inkpad)
	out, err := changes.apply(raw)
	return out, true, err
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
			return errors.New("fixed-layout EPUB cannot be reflowed")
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
	return p.prepareFrontMatter(strings.TrimSpace(opts.Language))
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

// Adapt writes to a new path or an existing empty temporary file. It never
// replaces a nonempty file. A failed write removes the incomplete output.
func Adapt(input, output string, opts Options) (err error) {
	b, err := openBook(input)
	if err != nil {
		return err
	}
	defer b.archive.Close()
	p := &plan{b: b, inkpad: opts.InkPad, additions: map[*element]string{}, files: map[string][]byte{}, chapters: map[string]bool{}}
	if err = p.setup(opts); err != nil {
		return err
	}
	inInfo, err := os.Stat(input)
	if err != nil {
		return err
	}
	f, err := os.OpenFile(output, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if errors.Is(err, os.ErrExist) {
		dest, statErr := os.Lstat(output)
		if statErr != nil {
			return statErr
		}
		if !dest.Mode().IsRegular() || dest.Size() != 0 || os.SameFile(inInfo, dest) {
			return errors.New("output must be a separate, empty regular file")
		}
		f, err = os.OpenFile(output, os.O_WRONLY, 0)
		if err == nil {
			opened, e := f.Stat()
			if e != nil || !os.SameFile(dest, opened) || opened.Size() != 0 {
				f.Close()
				return errors.New("output path changed")
			}
		}
	}
	if err != nil {
		return err
	}
	defer func() {
		closeErr := f.Close()
		if err == nil {
			err = closeErr
		}
		if err != nil {
			os.Remove(output)
		}
	}()
	w := zip.NewWriter(f)
	if err = p.write(w); err != nil {
		return err
	}
	if err = w.Close(); err != nil {
		return err
	}
	// Reopen the written copy to check the actual ZIP, resulting package, and
	// aggregate limits after adding or converting resources.
	check, err := openBook(output)
	if err != nil {
		return fmt.Errorf("invalid output EPUB: %w", err)
	}
	return check.archive.Close()
}

func (p *plan) writeMember(w *zip.Writer, name string, data []byte) error {
	if p.frontCover != "" {
		return writeKnownMember(w, name, data, name == p.frontCover)
	}
	member, err := w.Create(name)
	if err != nil {
		return err
	}
	_, err = member.Write(data)
	return err
}

func (p *plan) write(w *zip.Writer) error {
	b := p.b
	mime := []byte("application/epub+zip")
	h := &zip.FileHeader{Name: "mimetype", Method: zip.Store, CRC32: crc32.ChecksumIEEE(mime), CompressedSize64: uint64(len(mime)), UncompressedSize64: uint64(len(mime))}
	first, err := w.CreateRaw(h)
	if err != nil {
		return err
	}
	if _, err = first.Write(mime); err != nil {
		return err
	}
	// Match the sequential ZIP layout used by the reader's home preview.
	front := map[string]bool{}
	if p.frontCover != "" {
		container, err := b.read("META-INF/container.xml", 256<<10)
		if err != nil {
			return err
		}
		opf, err := p.packageBytes(false)
		if err != nil {
			return err
		}
		p.files["META-INF/container.xml"] = container
		p.files[b.packagePath] = opf
		for _, name := range []string{"META-INF/container.xml", b.packagePath, p.frontCover, p.frontPage, p.frontNav} {
			if name == "" {
				continue
			}
			if front[name] || name == "mimetype" || p.files[name] == nil {
				return errors.New("invalid front matter in EPUB")
			}
			if err = p.writeMember(w, name, p.files[name]); err != nil {
				return err
			}
			front[name] = true
			delete(p.files, name)
		}
	}
	changed := false
	for _, f := range b.archive.File {
		name := f.Name
		if name == "mimetype" || name == b.packagePath || front[name] {
			continue
		}
		if data, ok := p.files[name]; ok {
			if err = p.writeMember(w, name, data); err != nil {
				return err
			}
			continue
		}
		if degrees := p.rotations[name]; degrees != 0 {
			data, err := b.imageData(name, degrees, false)
			if err != nil {
				return err
			}
			if err = p.writeMember(w, name, data); err != nil {
				return err
			}
			continue
		}
		if p.chapters[name] {
			raw, readErr := b.readXML(name, maxXHTML)
			if readErr != nil {
				return readErr
			}
			data, edited, editErr := chapterWithStyle(raw, p.inkpad)
			if editErr != nil {
				return fmt.Errorf("%s: %w", name, editErr)
			}
			if edited {
				if len(data) > maxXHTML {
					return fmt.Errorf("edited chapter %q exceeds 8 MiB", name)
				}
				changed = true
				if err = p.writeMember(w, name, data); err != nil {
					return err
				}
				continue
			}
		} else if !strings.HasSuffix(name, "/") {
			// Verify integrity and declared sizes even though the actual copy uses
			// compressed bytes. At most one resource is inflated at a time.
			r, readErr := f.Open()
			if readErr != nil {
				return readErr
			}
			n, readErr := io.Copy(io.Discard, io.LimitReader(r, int64(f.UncompressedSize64)+1))
			r.Close()
			if readErr != nil {
				return fmt.Errorf("%s: %w", name, readErr)
			}
			if uint64(n) != f.UncompressedSize64 {
				return errors.New("invalid ZIP member size")
			}
		}
		if err = p.copyMember(w, f); err != nil {
			return err
		}
	}
	names := make([]string, 0, len(p.files))
	for name := range p.files {
		if b.files[name] == nil {
			names = append(names, name)
		}
	}
	sort.Strings(names)
	for _, name := range names {
		if err = p.writeMember(w, name, p.files[name]); err != nil {
			return err
		}
	}
	if p.frontCover != "" {
		return nil
	}
	opf, err := p.packageBytes(changed)
	if err != nil {
		return err
	}
	if bytes.Equal(opf, b.data) {
		return w.Copy(b.files[b.packagePath])
	}
	return p.writeMember(w, b.packagePath, opf)
}
