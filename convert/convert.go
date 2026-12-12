package convert

import (
	"archive/zip"
	"bytes"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"hash/crc32"
	"html"
	"image"
	_ "image/gif"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"os"
	"path"
	"regexp"
	"strconv"
	"strings"
	"time"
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
}

func esc(s string) string   { return html.EscapeString(s) }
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
	if len(raw) == 0 || len(raw) > maxImage || len(b.images) >= 400 {
		return 0, errors.New("unsupported image size or too many images")
	}
	cfg, format, err := image.DecodeConfig(bytes.NewReader(raw))
	if err != nil || cfg.Width < 1 || cfg.Height < 1 || int64(cfg.Width)*int64(cfg.Height) > 12_000_000 {
		return 0, errors.New("invalid embedded image or more than 12 million pixels")
	}
	mt := "image/" + format
	suffix := map[string]string{"image/jpeg": "jpg", "image/png": "png", "image/gif": "gif"}[mt]
	if suffix == "" {
		return 0, errors.New("embedded images must be JPEG, PNG, or GIF")
	}
	total := len(raw)
	for _, p := range b.images {
		total += len(p.data)
	}
	if total > 20<<20 {
		return 0, errors.New("embedded images exceed 20 MiB")
	}
	index := len(b.images) + 1
	file := fmt.Sprintf("image%d.%s", index, suffix)
	b.images = append(b.images, picture{raw, mt, file})
	return index, nil
}
func (b *book) image(i int, alt string) string {
	return `<img src="` + b.images[i-1].file + `" alt="` + esc(alt) + `"/>`
}

// ToEPUB writes a reading copy to a separate empty staging file owned by the caller.
func ToEPUB(input, originalName, output string) (err error) {
	f, e := os.Open(input)
	if e != nil {
		return e
	}
	defer f.Close()
	fi, e := f.Stat()
	if e != nil {
		return e
	}
	if !fi.Mode().IsRegular() || fi.Size() <= 0 || fi.Size() > maxArchive {
		return errors.New("conversion requires a regular file up to 32 MiB")
	}
	name := path.Base(originalName)
	kind := strings.ToLower(path.Ext(name))
	if strings.HasSuffix(strings.ToLower(name), ".fb2.zip") {
		kind = ".fb2.zip"
	}
	title, _ := FilenameTitle(name)
	b := book{title: title, lang: "und", targets: map[string]*target{}}
	switch kind {
	case ".txt", ".fb2":
		limit := int64(maxXML)
		if kind == ".txt" {
			limit = maxText
		}
		if fi.Size() > limit {
			return fmt.Errorf("%s exceeds the %d MiB input limit", kind, limit>>20)
		}
		raw, e := readLimited(f, limit)
		if e != nil {
			return e
		}
		if kind == ".txt" {
			err = b.text(raw)
		} else {
			err = b.fb2(raw)
		}
	case ".docx", ".fb2.zip":
		a, e := openArchive(f, fi.Size())
		if e != nil {
			return e
		}
		if kind == ".docx" {
			err = b.docx(a)
		} else {
			member := ""
			for n := range a {
				if strings.HasSuffix(strings.ToLower(n), ".fb2") {
					if member != "" {
						return errors.New("FB2.ZIP contains multiple FB2 books")
					}
					member = n
				}
			}
			if member == "" {
				return errors.New("FB2.ZIP contains no FB2 book")
			}
			raw, e := a.read(member, maxXML)
			if e != nil {
				return e
			}
			err = b.fb2(raw)
		}
	default:
		return errors.New("supported conversion formats are FB2, FB2.ZIP, TXT and DOCX")
	}
	if err != nil {
		return err
	}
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
	out, e := os.OpenFile(output, os.O_WRONLY, 0600)
	if e != nil {
		return e
	}
	defer func() {
		if ce := out.Close(); err == nil {
			err = ce
		}
	}()
	si, e := out.Stat()
	if e != nil {
		return e
	}
	if !si.Mode().IsRegular() || si.Size() != 0 || os.SameFile(fi, si) {
		return errors.New("output must be a separate empty regular staging file")
	}
	defer func() {
		if err != nil {
			_ = out.Truncate(0)
		}
	}()
	return b.emit(out)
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

var textHeading = regexp.MustCompile(`(?i)^(?:(?:пролог|эпилог|предисловие|послесловие|prologue|epilogue|preface)|(?:глава|часть|книга|chapter|part|book)\s+(?:[1-9][0-9]*|[ivxlcdm]+|первая|вторая|третья|четв[её]ртая|пятая|шестая|седьмая|восьмая|девятая|десятая)(?:[.:—–-](?:\s.*)?)?)$`)

func (b *book) text(raw []byte) error {
	data, e := decoded(raw, false)
	if e != nil {
		return e
	}
	for _, r := range string(data) {
		if r < 32 && r != '\t' && r != '\r' && r != '\n' || r == 0xfffe || r == 0xffff {
			return errors.New("TXT contains binary or invalid XML characters")
		}
	}
	s := strings.ReplaceAll(strings.ReplaceAll(string(data), "\r\n", "\n"), "\r", "\n")
	for line := range strings.SplitSeq(s, "\n") {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		b.block()
		if len(line) <= 256 && textHeading.MatchString(line) {
			if e := b.heading(1, line, esc(line)); e != nil {
				return e
			}
			continue
		}
		if e := b.write("<p>" + esc(line) + "</p>"); e != nil {
			return e
		}
	}
	return nil
}

const xmlDecl = `<?xml version="1.0" encoding="utf-8"?>`

var langTag = regexp.MustCompile(`^[A-Za-z]{1,8}(-[A-Za-z0-9]{1,8})*$`)

func (b *book) document(body string) string {
	return xmlDecl + `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="` + esc(b.lang) + `"><head><title>` + esc(b.title) + `</title><style>img{max-width:100%;height:auto}td,th{vertical-align:top}.verse{margin:0}</style></head><body>` + body + `</body></html>`
}
func (b *book) emit(out io.Writer) error {
	if strings.TrimSpace(b.title) == "" {
		b.title = "Untitled"
	}
	if !langTag.MatchString(b.lang) {
		return errors.New("invalid book language tag")
	}
	uid := make([]byte, 16)
	if _, e := rand.Read(uid); e != nil {
		return e
	}
	uid[6] = uid[6]&15 | 64
	uid[8] = uid[8]&63 | 128
	hexID := hex.EncodeToString(uid)
	id := "urn:uuid:" + hexID[:8] + "-" + hexID[8:12] + "-" + hexID[12:16] + "-" + hexID[16:20] + "-" + hexID[20:]
	z := zip.NewWriter(out)
	mime := []byte("application/epub+zip")
	w, e := z.CreateRaw(&zip.FileHeader{Name: "mimetype", Method: zip.Store, CRC32: crc32.ChecksumIEEE(mime), CompressedSize64: uint64(len(mime)), UncompressedSize64: uint64(len(mime))})
	if e != nil {
		return e
	}
	if _, e = w.Write(mime); e != nil {
		return e
	}
	put := func(name string, s string) error {
		w, e := z.Create(name)
		if e != nil {
			return e
		}
		_, e = io.WriteString(w, s)
		return e
	}
	if e = put("META-INF/container.xml", xmlDecl+`<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles><rootfile full-path="EPUB/package.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`); e != nil {
		return e
	}
	var meta, manifest, spine, nav strings.Builder
	for _, author := range b.authors {
		meta.WriteString("<dc:creator>" + esc(author) + "</dc:creator>")
	}
	if b.isbn != "" {
		meta.WriteString("<dc:identifier>urn:isbn:" + esc(b.isbn) + "</dc:identifier>")
	}
	for i, p := range b.images {
		prop := ""
		if i+1 == b.cover {
			prop = ` properties="cover-image"`
			fmt.Fprintf(&meta, `<meta name="cover" content="img%d"/>`, i+1)
		}
		fmt.Fprintf(&manifest, `<item id="img%d" href="%s" media-type="%s"%s/>`, i+1, p.file, p.media, prop)
		w, e := z.CreateHeader(&zip.FileHeader{Name: "EPUB/" + p.file, Method: zip.Store})
		if e != nil {
			return e
		}
		if _, e = io.Copy(w, bytes.NewReader(p.data)); e != nil {
			return e
		}
	}
	if b.cover != 0 {
		manifest.WriteString(`<item id="coverpage" href="cover.xhtml" media-type="application/xhtml+xml"/>`)
		spine.WriteString(`<itemref idref="coverpage"/>`)
		if e = put("EPUB/cover.xhtml", b.document("<div>"+b.image(b.cover, b.title)+"</div>")); e != nil {
			return e
		}
	}
	for i, p := range b.pages {
		file := pageFile(i + 1)
		fmt.Fprintf(&manifest, `<item id="p%d" href="%s" media-type="application/xhtml+xml"/>`, i, file)
		fmt.Fprintf(&spine, `<itemref idref="p%d"/>`, i)
		body, e := b.resolve(p.body.String())
		if e != nil {
			return e
		}
		if e = put("EPUB/"+file, b.document(body)); e != nil {
			return e
		}
	}
	if len(b.toc) == 0 {
		b.toc = []entry{{b.title, pageFile(1)}}
	}
	for _, h := range b.toc {
		nav.WriteString(`<li><a href="` + h.target + `">` + esc(h.label) + `</a></li>`)
	}
	if e = put("EPUB/nav.xhtml", b.document(`<nav epub:type="toc"><h1>`+esc(b.title)+`</h1><ol>`+nav.String()+`</ol></nav>`)); e != nil {
		return e
	}
	opf := xmlDecl + `<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="uid">` + id + `</dc:identifier><dc:title>` + esc(b.title) + `</dc:title><dc:language>` + esc(b.lang) + `</dc:language>` + meta.String() + `<meta property="dcterms:modified">` + time.Now().UTC().Format("2006-01-02T15:04:05Z") + `</meta></metadata><manifest><item id="toc" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>` + manifest.String() + `</manifest><spine>` + spine.String() + `</spine></package>`
	if e = put("EPUB/package.opf", opf); e != nil {
		return e
	}
	return z.Close()
}
