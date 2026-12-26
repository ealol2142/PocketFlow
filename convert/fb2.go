package convert

import (
	"encoding/base64"
	"errors"
	"fmt"
	"net/url"
	"strconv"
	"strings"
)

type fbDocument struct {
	book     *book
	binaries map[string]*node
	images   map[string]int
}

func (b *book) zippedFB2(files sourceArchive) error {
	member := ""
	for n := range files {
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
	raw, e := files.read(member, maxXML)
	if e != nil {
		return e
	}
	return b.fb2(raw)
}

func (b *book) fb2(raw []byte) error {
	root, e := parse(raw)
	if e != nil {
		return e
	}
	if root.tag != "FictionBook" || root.space != "" && root.space != "http://www.gribuser.ru/xml/fictionbook/2.0" {
		return errors.New("not a FictionBook 2 document")
	}
	fb := fbDocument{b, map[string]*node{}, map[string]int{}}
	for n := root.first; n != nil; n = n.next {
		if n.tag == "binary" {
			key := n.attr("id")
			if key == "" || fb.binaries[key] != nil {
				return errors.New("missing or duplicate FB2 binary ID")
			}
			fb.binaries[key] = n
		}
	}
	desc := root.child("description")
	ti := desc.child("title-info")
	if ti != nil {
		if s := ti.child("book-title").value(); s != "" {
			b.title = s
		}
		if s := ti.child("lang").value(); s != "" {
			b.lang = s
		}
		for n := ti.first; n != nil; n = n.next {
			if n.tag == "author" {
				var parts []string
				for _, field := range []string{"first-name", "middle-name", "last-name"} {
					if s := n.child(field).value(); s != "" {
						parts = append(parts, s)
					}
				}
				if len(parts) == 0 {
					if s := n.child("nickname").value(); s != "" {
						parts = append(parts, s)
					}
				}
				if len(parts) > 0 {
					b.authors = append(b.authors, strings.Join(parts, " "))
				}
			}
		}
		if img := ti.child("coverpage").child("image"); img != nil {
			i, e := fb.picture(img)
			if e != nil {
				return e
			}
			b.cover = i
		}
	}
	b.isbn = desc.child("publish-info").child("isbn").value()
	for n := root.first; n != nil; n = n.next {
		if n.tag == "body" {
			if e := fb.block(n, 0); e != nil {
				return e
			}
		}
	}
	return nil
}

func (f *fbDocument) picture(n *node) (int, error) {
	href := n.attr("href")
	if !strings.HasPrefix(href, "#") {
		return 0, errors.New("FB2 image must reference an embedded binary")
	}
	key := href[1:]
	if i := f.images[key]; i != 0 {
		return i, nil
	}
	bin := f.binaries[key]
	if bin == nil {
		return 0, fmt.Errorf("missing FB2 image %q", key)
	}
	data := bin.value()
	// FictionBook permits line breaks and indentation in base64 binary elements.
	compact := strings.Map(func(r rune) rune {
		if r == ' ' || r == '\t' || r == '\n' || r == '\r' {
			return -1
		}
		return r
	}, data)
	if base64.StdEncoding.DecodedLen(len(compact)) > maxImage+2 {
		return 0, errors.New("FB2 image exceeds 6 MiB")
	}
	raw, e := base64.StdEncoding.DecodeString(compact)
	if e != nil {
		return 0, e
	}
	i, e := f.book.addImage(raw)
	if e == nil {
		f.images[key] = i
	}
	return i, e
}

func safeLink(href string) (string, error) {
	u, e := url.Parse(href)
	if e != nil {
		return "", e
	}
	switch strings.ToLower(u.Scheme) {
	case "http", "https":
		if u.Host != "" {
			return esc(href), nil
		}
	case "mailto":
		return esc(href), nil
	}
	return "", errors.New("unsupported external hyperlink")
}

func (f *fbDocument) inline(n *node, dest *strings.Builder) error {
	if n.tag == "" {
		dest.WriteString(esc(n.text))
		return nil
	}
	tag, attr := "", ""
	switch n.tag {
	case "image":
		i, e := f.picture(n)
		if e != nil {
			return e
		}
		dest.WriteString(f.book.image(i, n.attr("alt")))
		return nil
	case "strong", "sup", "sub", "code":
		tag = n.tag
	case "emphasis":
		tag = "em"
	case "strikethrough":
		tag = "s"
	case "style", "p":
		tag = "span"
	case "a":
		href := n.attr("href")
		if strings.HasPrefix(href, "#") {
			href = f.book.link(href[1:])
		} else {
			var e error
			href, e = safeLink(href)
			if e != nil {
				return e
			}
		}
		tag = "a"
		attr = ` href="` + href + `"`
	default:
		return fmt.Errorf("unsupported FB2 inline element <%s>", n.tag)
	}
	id, e := f.book.anchor(n.attr("id"))
	if e != nil {
		return e
	}
	dest.WriteString("<" + tag + attr + id + ">")
	for c := n.first; c != nil; c = c.next {
		if e := f.inline(c, dest); e != nil {
			return e
		}
	}
	dest.WriteString("</" + tag + ">")
	return nil
}

func (f *fbDocument) content(n *node) (string, error) {
	var s strings.Builder
	for c := n.first; c != nil; c = c.next {
		if e := f.inline(c, &s); e != nil {
			return "", e
		}
	}
	return s.String(), nil
}

func (f *fbDocument) block(n *node, depth int) error {
	b := f.book
	if n.tag == "" {
		if strings.TrimSpace(n.text) != "" {
			return errors.New("unexpected text outside an FB2 paragraph")
		}
		return nil
	}
	b.block()
	id, e := b.anchor(n.attr("id"))
	if e != nil {
		return e
	}
	switch n.tag {
	// Some FB2 editions enclose publisher paragraphs in myheader/myfooter.
	case "body", "section", "poem", "stanza", "epigraph", "annotation", "cite", "myheader", "myfooter":
		if id != "" {
			if e = b.write("<div" + id + "></div>"); e != nil {
				return e
			}
		}
		if n.tag == "section" {
			depth++
		}
		for c := n.first; c != nil; c = c.next {
			if e = f.block(c, depth); e != nil {
				return e
			}
		}
	case "title", "subtitle":
		var h strings.Builder
		var labels []string
		for c := n.first; c != nil; c = c.next {
			if c.tag == "empty-line" {
				h.WriteString("<br/>")
				continue
			}
			if c.tag == "" && strings.TrimSpace(c.text) == "" {
				continue
			}
			if c.tag == "p" && h.Len() > 0 {
				h.WriteString(" ")
			}
			if e = f.inline(c, &h); e != nil {
				return e
			}
			if s := c.value(); s != "" {
				labels = append(labels, s)
			}
		}
		if id != "" {
			if e = b.write("<div" + id + "></div>"); e != nil {
				return e
			}
		}
		if h.Len() > 0 {
			label := strings.Join(labels, " ")
			if label == "" {
				label = b.title
			}
			return b.heading(depth, label, h.String())
		}
	case "p", "v", "text-author", "date":
		s, e := f.content(n)
		if e != nil {
			return e
		}
		attr := ""
		if n.tag == "v" {
			attr = ` class="verse"`
		}
		return b.write("<p" + id + attr + ">" + s + "</p>")
	case "empty-line":
		return b.write("<p" + id + "><br/></p>")
	case "image":
		i, e := f.picture(n)
		if e != nil {
			return e
		}
		return b.write("<div" + id + ">" + b.image(i, n.attr("alt")) + "</div>")
	case "table":
		var buf strings.Builder
		buf.WriteString("<table" + id + "><tbody>")
		for r := n.first; r != nil; r = r.next {
			if r.tag == "" && strings.TrimSpace(r.text) == "" {
				continue
			}
			if r.tag != "tr" {
				return errors.New("unsupported FB2 table row")
			}
			buf.WriteString("<tr>")
			for cell := r.first; cell != nil; cell = cell.next {
				if cell.tag == "" && strings.TrimSpace(cell.text) == "" {
					continue
				}
				if cell.tag != "th" && cell.tag != "td" {
					return errors.New("unsupported FB2 table cell")
				}
				s, e := f.content(cell)
				if e != nil {
					return e
				}
				buf.WriteString("<" + cell.tag)
				for _, key := range []string{"rowspan", "colspan"} {
					if v := cell.attr(key); v != "" {
						i, e := strconv.Atoi(v)
						if e != nil || i < 1 || i > 1000 {
							return errors.New("unsupported table span")
						}
						buf.WriteString(" " + key + `="` + strconv.Itoa(i) + `"`)
					}
				}
				buf.WriteString(">" + s + "</" + cell.tag + ">")
			}
			buf.WriteString("</tr>")
		}
		buf.WriteString("</tbody></table>")
		return b.write(buf.String())
	default:
		return fmt.Errorf("unsupported FB2 content <%s>", n.tag)
	}
	return nil
}
