package epub

import (
	"archive/zip"
	"bytes"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"path"
	"strings"
	"unicode/utf8"
)

type Metadata struct {
	ISBN     string `json:"isbn,omitempty"`
	Title    string `json:"title"`
	Author   string `json:"author"`
	Language string `json:"language"`
	Cover    bool   `json:"cover"`
	Fixed    bool   `json:"fixed"`
}

// Empty text fields keep the corresponding original metadata.
type Options struct {
	Title, Author, Language string
	Reflow                  bool
	InkPad                  bool
	Cover                   []byte
	CoverKey                string
	Rotations               map[string]int
}

const (
	maxArchive  = 512 << 20
	maxExpanded = 768 << 20
	maxMember   = 128 << 20
	maxPackage  = 2 << 20
	maxXHTML    = 8 << 20
	maxCover    = 8 << 20
	maxPixels   = 8_000_000
)

type book struct {
	archive                                *zip.ReadCloser
	files                                  map[string]*zip.File
	packagePath                            string
	data                                   []byte
	root, metadata, manifest, spine, guide *element
	title, language, cover, coverMeta      *element
	creators                               []*element
	manifestIDs                            map[string]*element
	version3, fixed                        bool
}

func Inspect(filename string) (Metadata, error) {
	b, err := openBook(filename)
	if err != nil {
		return Metadata{}, err
	}
	defer b.archive.Close()
	return b.info(), nil
}

func InspectEditor(filename string) (Metadata, []Illustration, error) {
	b, err := openBook(filename)
	if err != nil {
		return Metadata{}, nil, err
	}
	defer b.archive.Close()
	if err = b.editable(); err != nil {
		return Metadata{}, nil, err
	}
	return b.info(), b.illustrations(), nil
}

func (b *book) info() Metadata {
	m := Metadata{Title: b.title.text(), Author: b.creatorNames(), Language: b.language.text(), Cover: b.cover != nil, Fixed: b.fixed}
	for _, n := range b.metadata.children {
		if n.named(dcNS, "identifier") {
			if isbn := NormalizeISBN(n.text()); isbn != "" {
				m.ISBN = isbn
				break
			}
		}
	}
	return m
}

func (b *book) creatorNames() string {
	var names []string
	for _, creator := range b.creators {
		if name := creator.text(); name != "" {
			names = append(names, name)
		}
	}
	return strings.Join(names, "; ")
}

func openBook(filename string) (*book, error) {
	if err := checkDirectory(filename); err != nil {
		return nil, err
	}
	z, err := zip.OpenReader(filename)
	if err != nil {
		return nil, err
	}
	b := &book{archive: z, files: map[string]*zip.File{}, manifestIDs: map[string]*element{}}
	if err = b.load(); err != nil {
		z.Close()
		return nil, err
	}
	return b, nil
}

// Bound the ZIP index before archive/zip allocates records. ZIP64 and multi-disk
// archives are outside this reader's supported size range.
func checkDirectory(filename string) error {
	f, err := os.Open(filename)
	if err != nil {
		return err
	}
	defer f.Close()
	s, err := f.Stat()
	if err != nil {
		return err
	}
	if !s.Mode().IsRegular() || s.Size() < 22 || s.Size() > maxArchive {
		return errors.New("EPUB must be a regular ZIP up to 512 MiB")
	}
	n := s.Size()
	if n > 65535+22 {
		n = 65535 + 22
	}
	tail := make([]byte, int(n))
	if _, err = f.ReadAt(tail, s.Size()-n); err != nil {
		return err
	}
	for i := len(tail) - 22; i >= 0; i-- {
		if !bytes.HasPrefix(tail[i:], []byte("PK\x05\x06")) {
			continue
		}
		q := tail[i:]
		if int(binary.LittleEndian.Uint16(q[20:22]))+22 != len(q) {
			continue
		}
		num := binary.LittleEndian.Uint16(q[10:12])
		size := binary.LittleEndian.Uint32(q[12:16])
		off := binary.LittleEndian.Uint32(q[16:20])
		if binary.LittleEndian.Uint32(q[4:8]) != 0 || binary.LittleEndian.Uint16(q[8:10]) != num || num == 0 || num > 12000 || size > 8<<20 || uint64(off)+uint64(size) != uint64(s.Size()-n+int64(i)) {
			return errors.New("unsupported ZIP directory size or format")
		}
		return nil
	}
	return errors.New("missing ZIP directory")
}

func (b *book) load() error {
	var total, compressed uint64
	if len(b.archive.File) > 12000 {
		return errors.New("too many EPUB files")
	}
	for _, f := range b.archive.File {
		name := strings.TrimSuffix(f.Name, "/")
		if mode := f.Mode(); !mode.IsRegular() && !mode.IsDir() {
			return errors.New("unsupported special file in EPUB")
		}
		if name == "" || name == "." || !utf8.ValidString(name) || path.Clean(name) != name || strings.HasPrefix(name, "/") || strings.HasPrefix(name, "../") || name == ".." || strings.ContainsAny(name, "\\\x00") {
			return errors.New("invalid EPUB member path")
		}
		if _, ok := b.files[f.Name]; ok {
			return errors.New("duplicate EPUB member")
		}
		if f.Flags&1 != 0 || (f.Method != zip.Store && f.Method != zip.Deflate) {
			return errors.New("encrypted or unsupported ZIP member")
		}
		if f.UncompressedSize64 > maxMember || f.CompressedSize64 > maxArchive {
			return errors.New("EPUB member exceeds 128 MiB")
		}
		compressed += f.CompressedSize64
		if compressed > maxArchive {
			return errors.New("EPUB compressed members exceed the archive limit")
		}
		total += f.UncompressedSize64
		if total > maxExpanded {
			return errors.New("EPUB expands beyond 768 MiB")
		}
		b.files[f.Name] = f
	}
	mime, err := b.read("mimetype", 64)
	if err != nil || string(mime) != "application/epub+zip" {
		return errors.New("invalid EPUB mimetype")
	}
	c, err := b.readXML("META-INF/container.xml", 256<<10)
	if err != nil {
		return err
	}
	x, err := parseXML(c, false)
	if err != nil {
		return err
	}
	if !x.named(ocfNS, "container") {
		return errors.New("invalid EPUB container")
	}
	roots := x.child(ocfNS, "rootfiles")
	if roots == nil {
		return errors.New("missing rootfiles")
	}
	for _, n := range roots.children {
		if !n.named(ocfNS, "rootfile") || n.attr("media-type") != "application/oebps-package+xml" {
			continue
		}
		if b.packagePath != "" {
			return errors.New("multiple EPUB renditions are unsupported")
		}
		b.packagePath = n.attr("full-path")
	}
	if b.packagePath == "" {
		return errors.New("missing EPUB package path")
	}
	if b.data, err = b.readXML(b.packagePath, maxPackage); err != nil {
		return err
	}
	if b.root, err = parseXML(b.data, false); err != nil {
		return err
	}
	if !b.root.named(opfNS, "package") {
		return errors.New("invalid OPF package")
	}
	version := b.root.attr("version")
	if version != "2.0" && version != "3.0" {
		return errors.New("only EPUB 2 and EPUB 3 packages are supported")
	}
	b.version3 = version == "3.0"
	b.metadata = b.root.child(opfNS, "metadata")
	b.manifest = b.root.child(opfNS, "manifest")
	b.spine = b.root.child(opfNS, "spine")
	b.guide = b.root.child(opfNS, "guide")
	if b.metadata == nil || b.manifest == nil || b.spine == nil {
		return errors.New("incomplete OPF package")
	}
	b.title = b.metadata.child(dcNS, "title")
	b.language = b.metadata.child(dcNS, "language")
	var mainTitle string
	for _, m := range b.metadata.children {
		if m.named(dcNS, "creator") {
			b.creators = append(b.creators, m)
		}
		if !m.named(opfNS, "meta") {
			continue
		}
		prop := m.attr("property")
		name := m.attr("name")
		if prop == "title-type" && m.text() == "main" {
			mainTitle = m.attr("refines")
		}
		if name == "cover" && b.coverMeta == nil {
			b.coverMeta = m
		}
		if (prop == "rendition:layout" && m.text() == "pre-paginated") || (strings.EqualFold(name, "fixed-layout") && strings.EqualFold(m.attr("content"), "true")) || (strings.EqualFold(name, "book-type") && strings.EqualFold(m.attr("content"), "comic")) {
			b.fixed = true
		}
	}
	for _, m := range b.metadata.children {
		if m.named(dcNS, "title") && m.attr("id") != "" && "#"+m.attr("id") == mainTitle {
			b.title = m
			break
		}
	}
	for _, i := range b.manifest.children {
		if !i.named(opfNS, "item") {
			continue
		}
		id := i.attr("id")
		if id == "" || b.manifestIDs[id] != nil {
			return errors.New("invalid or duplicate manifest ID")
		}
		b.manifestIDs[id] = i
		if hasWord(i.attr("properties"), "cover-image") {
			if b.cover != nil {
				return errors.New("multiple cover-image properties")
			}
			b.cover = i
		}
	}
	if b.cover == nil && b.coverMeta != nil {
		b.cover = b.manifestIDs[b.coverMeta.attr("content")]
	}
	for _, r := range b.spine.children {
		if r.named(opfNS, "itemref") && hasWord(r.attr("properties"), "rendition:layout-pre-paginated") {
			b.fixed = true
		}
	}
	// EPUB 2 fixed-layout exports may carry the display setting only in an
	// optional publisher/reader descriptor.
	for _, name := range []string{"META-INF/com.apple.ibooks.display-options.xml", "META-INF/com.kobobooks.display-options.xml"} {
		if b.files[name] == nil {
			continue
		}
		raw, e := b.readXML(name, 256<<10)
		if e != nil {
			return e
		}
		doc, e := parseXML(raw, false)
		if e != nil {
			return e
		}
		for _, platform := range doc.children {
			for _, option := range platform.children {
				if option.name.Local == "option" && option.attr("name") == "fixed-layout" && strings.EqualFold(option.text(), "true") {
					b.fixed = true
				}
			}
		}
	}
	b.findCover()
	return nil
}

func (b *book) read(name string, limit int64) ([]byte, error) {
	f := b.files[name]
	if f == nil {
		return nil, fmt.Errorf("missing EPUB member %q", name)
	}
	if f.UncompressedSize64 > uint64(limit) {
		return nil, fmt.Errorf("EPUB member %q exceeds its editing limit", name)
	}
	r, err := f.Open()
	if err != nil {
		return nil, err
	}
	defer r.Close()
	data, err := io.ReadAll(io.LimitReader(r, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(data)) > limit {
		return nil, errors.New("EPUB data exceeds size limit")
	}
	return data, nil
}

func resolve(base, href string) (string, error) {
	u, err := url.Parse(href)
	if err != nil || u.Scheme != "" || u.Host != "" || u.Path == "" || strings.HasPrefix(u.Path, "/") || strings.ContainsAny(u.Path, "\\\x00") {
		return "", fmt.Errorf("unsupported EPUB resource URL %q", href)
	}
	dst := path.Join(path.Dir(base), u.Path)
	if dst == "." || dst == ".." || strings.HasPrefix(dst, "../") {
		return "", errors.New("resource escapes EPUB container")
	}
	return dst, nil
}

func (b *book) member(i *element) (string, error) {
	for _, n := range []*element{b.root, b.manifest, i} {
		for _, a := range n.attrs {
			if a.Name.Space == xmlNS && a.Name.Local == "base" {
				return "", errors.New("xml:base resource paths are unsupported")
			}
		}
	}
	return resolve(b.packagePath, i.attr("href"))
}

// Permit standard font obfuscation; copy those resources and their encryption
// descriptor verbatim. Other encrypted resources and signed edits are unsupported.
func (b *book) editable() error {
	if b.files["META-INF/signatures.xml"] != nil {
		return errors.New("signed EPUBs cannot be edited")
	}
	if b.files["META-INF/rights.xml"] != nil {
		return errors.New("rights-managed EPUBs cannot be edited")
	}
	if b.files["META-INF/encryption.xml"] == nil {
		return nil
	}
	data, err := b.readXML("META-INF/encryption.xml", 256<<10)
	if err != nil {
		return err
	}
	root, err := parseXML(data, false)
	if err != nil {
		return err
	}
	if !root.named(ocfNS, "encryption") {
		return errors.New("invalid EPUB encryption descriptor")
	}
	for _, child := range root.children {
		const enc = "http://www.w3.org/2001/04/xmlenc#"
		if !child.named(enc, "EncryptedData") {
			return errors.New("unsupported EPUB encryption descriptor")
		}
		m := child.child(enc, "EncryptionMethod")
		if m == nil {
			return errors.New("missing encryption method")
		}
		switch m.attr("Algorithm") {
		case "http://www.idpf.org/2008/embedding", "http://ns.adobe.com/pdf/enc#RC":
		default:
			return errors.New("DRM-encrypted EPUBs cannot be edited")
		}
	}
	return nil
}
