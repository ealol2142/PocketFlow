package convert

import (
	"archive/zip"
	_ "embed"
	"errors"
	"fmt"
	"io"
	"strings"
	"time"

	"github.com/ealol2142/PocketFlow/epub"
	"github.com/ealol2142/PocketFlow/internal/bookzip"
)

const packagePath = "EPUB/package.opf"

//go:embed templates/package.opf
var packageTemplate string

//go:embed templates/chapter.xhtml
var chapterTemplate string

// Only the fragments built by this package contain markup. Replacements are
// simultaneous, so a title containing a placeholder stays literal.
func (b *book) document(body string) string {
	return strings.NewReplacer(
		"{{title}}", esc(b.title),
		"{{language}}", esc(b.lang),
		"{{body}}", body,
	).Replace(chapterTemplate)
}

func (b *book) emit(out io.Writer) error {
	if strings.TrimSpace(b.title) == "" {
		b.title = "Untitled"
	}
	if !epub.ValidLanguageTag(b.lang) {
		return errors.New("invalid book language tag")
	}
	id := epub.NewIdentifier()
	z := zip.NewWriter(out)
	if err := bookzip.WriteMimetype(z); err != nil {
		return err
	}
	if err := bookzip.WriteContainer(z, packagePath); err != nil {
		return err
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
		if _, e = w.Write(p.data); e != nil {
			return e
		}
	}
	if b.cover != 0 {
		manifest.WriteString(`<item id="coverpage" href="cover.xhtml" media-type="application/xhtml+xml"/>`)
		spine.WriteString(`<itemref idref="coverpage"/>`)
		if e := bookzip.WriteText(z, "EPUB/cover.xhtml", b.document("<div>"+b.image(b.cover, b.title)+"</div>")); e != nil {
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
		if e := bookzip.WriteText(z, "EPUB/"+file, b.document(body)); e != nil {
			return e
		}
	}
	if len(b.toc) == 0 {
		b.toc = []entry{{b.title, pageFile(1)}}
	}
	for _, h := range b.toc {
		nav.WriteString(`<li><a href="` + h.target + `">` + esc(h.label) + `</a></li>`)
	}
	if e := bookzip.WriteText(z, "EPUB/nav.xhtml", b.document(`<nav epub:type="toc"><h1>`+esc(b.title)+`</h1><ol>`+nav.String()+`</ol></nav>`)); e != nil {
		return e
	}
	opf := strings.NewReplacer(
		"{{id}}", id,
		"{{title}}", esc(b.title),
		"{{language}}", esc(b.lang),
		"{{metadata}}", meta.String(),
		"{{modified}}", time.Now().UTC().Format(time.RFC3339),
		"{{manifest}}", manifest.String(),
		"{{spine}}", spine.String(),
	).Replace(packageTemplate)
	if err := bookzip.WriteText(z, packagePath, opf); err != nil {
		return err
	}
	return z.Close()
}
