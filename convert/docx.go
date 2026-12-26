package convert

import (
	"errors"
	"fmt"
	"net/url"
	"path"
	"regexp"
	"strconv"
	"strings"
)

const wordNS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"

type relationship struct{ kind, target, mode string }
type wordDocument struct {
	b        *book
	files    sourceArchive
	rels     map[string]relationship
	images   map[string]int
	headings map[string]int
}

var namedHeading = regexp.MustCompile(`(?i)^(?:heading|заголовок)\s*([1-9])$`)

func headingName(s string) int {
	m := namedHeading.FindStringSubmatch(s)
	if m == nil {
		return 0
	}
	n, _ := strconv.Atoi(m[1])
	return n
}

func outline(n *node) int {
	if x := n.child("outlineLvl"); x != nil {
		i, e := strconv.Atoi(x.attr("val"))
		if e == nil && i >= 0 && i < 9 {
			return i + 1
		}
	}
	return 0
}

func (a sourceArchive) xmlPart(key string, limit int64) (*node, error) {
	b, e := a.read(key, limit)
	if e != nil {
		return nil, e
	}
	return parse(b)
}

func (b *book) docx(a sourceArchive) error {
	d := wordDocument{b, a, map[string]relationship{}, map[string]int{}, map[string]int{}}
	if a["docProps/core.xml"] != nil {
		x, e := a.xmlPart("docProps/core.xml", 256<<10)
		if e != nil {
			return e
		}
		if s := x.child("title").value(); s != "" {
			b.title = s
		}
		if s := x.child("creator").value(); s != "" {
			b.authors = []string{s}
		}
		if s := x.child("language").value(); s != "" {
			b.lang = s
		}
	}
	if a["word/_rels/document.xml.rels"] != nil {
		x, e := a.xmlPart("word/_rels/document.xml.rels", 512<<10)
		if e != nil {
			return e
		}
		for c := x.first; c != nil; c = c.next {
			if c.tag == "Relationship" {
				id := c.attr("Id")
				if _, ok := d.rels[id]; ok || id == "" {
					return errors.New("duplicate or missing DOCX relationship")
				}
				d.rels[id] = relationship{c.attr("Type"), c.attr("Target"), c.attr("TargetMode")}
			}
		}
	}
	if a["word/styles.xml"] != nil {
		x, e := a.xmlPart("word/styles.xml", 2<<20)
		if e != nil {
			return e
		}
		for c := x.first; c != nil; c = c.next {
			if c.tag != "style" {
				continue
			}
			lvl := outline(c.child("pPr"))
			if lvl == 0 {
				lvl = headingName(c.child("name").attr("val"))
			}
			if lvl != 0 {
				d.headings[c.attr("styleId")] = lvl
			}
		}
	}
	x, e := a.xmlPart("word/document.xml", maxXML)
	if e != nil {
		return e
	}
	if x.tag != "document" || x.space != wordNS || x.child("body") == nil {
		return errors.New("unsupported Word document structure")
	}
	for n := x.child("body").first; n != nil; n = n.next {
		if e = d.block(n); e != nil {
			return e
		}
	}
	return nil
}

func walk(n *node, visit func(*node) error) error {
	if e := visit(n); e != nil {
		return e
	}
	for c := n.first; c != nil; c = c.next {
		if e := walk(c, visit); e != nil {
			return e
		}
	}
	return nil
}

func (d *wordDocument) drawing(n *node) (string, error) {
	id, alt := "", ""
	e := walk(n, func(c *node) error {
		switch c.tag {
		case "blip", "imagedata":
			if id != "" {
				return errors.New("drawing has multiple images")
			}
			id = c.attr("embed")
			if id == "" {
				id = c.attr("id")
			}
			if id == "" {
				return errors.New("linked images are unsupported")
			}
		case "docPr":
			alt = c.attr("descr")
		case "txbxContent", "textbox", "chart", "relIds", "oleObject":
			return fmt.Errorf("unsupported Word drawing <%s>", c.tag)
		}
		return nil
	})
	if e != nil {
		return "", e
	}
	r, ok := d.rels[id]
	if !ok || r.mode == "External" || !strings.HasSuffix(r.kind, "/image") {
		return "", errors.New("expected an embedded picture in the Word drawing")
	}
	key, e := url.PathUnescape(r.target)
	if e != nil {
		return "", e
	}
	if strings.ContainsAny(key, "\\\x00?#") {
		return "", errors.New("invalid drawing target")
	}
	if strings.HasPrefix(key, "/") {
		key = strings.TrimPrefix(key, "/")
	} else {
		key = path.Join("word", key)
	}
	i := d.images[key]
	if i == 0 {
		raw, e := d.files.read(key, maxImage)
		if e != nil {
			return "", e
		}
		i, e = d.b.addImage(raw)
		if e != nil {
			return "", e
		}
		d.images[key] = i
	}
	return d.b.image(i, alt), nil
}

func on(n *node) bool {
	if n == nil {
		return false
	}
	switch strings.ToLower(n.attr("val")) {
	case "0", "off", "false", "none":
		return false
	}
	return true
}

func (d *wordDocument) inline(n *node, buf *strings.Builder) error {
	switch n.tag {
	case "":
		if strings.TrimSpace(n.text) != "" {
			return errors.New("unexpected text outside a Word run")
		}
		return nil
	case "rPr", "pPr", "proofErr", "bookmarkEnd", "commentRangeStart", "commentRangeEnd", "commentReference", "lastRenderedPageBreak", "permStart", "permEnd":
		return nil
	case "bookmarkStart":
		id, e := d.b.anchor(n.attr("name"))
		if e != nil {
			return e
		}
		if id != "" {
			buf.WriteString("<span" + id + "></span>")
		}
		return nil
	case "t":
		for c := n.first; c != nil; c = c.next {
			buf.WriteString(esc(c.text))
		}
		return nil
	case "br", "cr":
		buf.WriteString("<br/>")
		return nil
	case "tab":
		buf.WriteString("&#160;&#160;&#160;&#160;")
		return nil
	case "noBreakHyphen":
		buf.WriteString("‑")
		return nil
	case "softHyphen":
		buf.WriteString("&#173;")
		return nil
	case "drawing", "pict":
		s, e := d.drawing(n)
		if e == nil {
			buf.WriteString(s)
		}
		return e
	case "r":
		rp := n.child("rPr")
		var tags []string
		for _, format := range [][2]string{{"b", "strong"}, {"i", "em"}, {"u", "u"}, {"strike", "s"}} {
			if on(rp.child(format[0])) {
				tags = append(tags, format[1])
			}
		}
		switch rp.child("vertAlign").attr("val") {
		case "superscript":
			tags = append(tags, "sup")
		case "subscript":
			tags = append(tags, "sub")
		}
		for _, tag := range tags {
			buf.WriteString("<" + tag + ">")
		}
		for c := n.first; c != nil; c = c.next {
			if e := d.inline(c, buf); e != nil {
				return e
			}
		}
		for i := len(tags) - 1; i >= 0; i-- {
			buf.WriteString("</" + tags[i] + ">")
		}
		return nil
	case "hyperlink":
		var href string
		if id := n.attr("id"); id != "" {
			r, ok := d.rels[id]
			if !ok || r.mode != "External" || !strings.HasSuffix(r.kind, "/hyperlink") {
				return errors.New("unsupported Word hyperlink relationship")
			}
			var e error
			href, e = safeLink(r.target)
			if e != nil {
				return e
			}
		} else if mark := n.attr("anchor"); mark != "" {
			href = d.b.link(mark)
		} else {
			return errors.New("missing target for Word hyperlink")
		}
		buf.WriteString(`<a href="` + href + `">`)
		for c := n.first; c != nil; c = c.next {
			if e := d.inline(c, buf); e != nil {
				return e
			}
		}
		buf.WriteString("</a>")
		return nil
	default:
		return fmt.Errorf("unsupported Word content <%s>", n.tag)
	}
}

func (d *wordDocument) paragraph(n *node) (string, error) {
	if n.child("pPr").child("numPr") != nil {
		return "", errors.New("automatic lists in Word documents are unsupported")
	}
	var buf strings.Builder
	for c := n.first; c != nil; c = c.next {
		if e := d.inline(c, &buf); e != nil {
			return "", e
		}
	}
	if buf.Len() == 0 {
		return "<br/>", nil
	}
	return buf.String(), nil
}

func (d *wordDocument) block(n *node) error {
	b := d.b
	switch n.tag {
	case "":
		if strings.TrimSpace(n.text) != "" {
			return errors.New("unexpected text outside a Word paragraph")
		}
		return nil
	case "sectPr":
		return nil
	case "bookmarkStart", "bookmarkEnd":
		b.block()
		var buf strings.Builder
		if e := d.inline(n, &buf); e != nil {
			return e
		}
		return b.write(buf.String())
	case "p":
		b.block()
		s, e := d.paragraph(n)
		if e != nil {
			return e
		}
		p := n.child("pPr")
		style := p.child("pStyle").attr("val")
		level := outline(p)
		if level == 0 {
			level = d.headings[style]
		}
		if level == 0 {
			level = headingName(style)
		}
		if level > 0 {
			var label strings.Builder
			_ = walk(n, func(c *node) error {
				if c.tag == "t" {
					for v := c.first; v != nil; v = v.next {
						label.WriteString(v.text)
					}
				}
				return nil
			})
			if title := strings.TrimSpace(label.String()); title != "" {
				return b.heading(level, title, s)
			}
		}
		return b.write("<p>" + s + "</p>")
	case "tbl":
		b.block()
		var t strings.Builder
		t.WriteString("<table><tbody>")
		for row := n.first; row != nil; row = row.next {
			switch row.tag {
			case "", "tblPr", "tblGrid":
				continue
			case "tr":
			default:
				return fmt.Errorf("unsupported Word table structure <%s>", row.tag)
			}
			t.WriteString("<tr>")
			for cell := row.first; cell != nil; cell = cell.next {
				switch cell.tag {
				case "", "trPr":
					continue
				case "tc":
				default:
					return fmt.Errorf("unsupported Word table row <%s>", cell.tag)
				}
				pr := cell.child("tcPr")
				if pr.child("vMerge") != nil || pr.child("hMerge") != nil {
					return errors.New("merged cells in Word tables are unsupported")
				}
				t.WriteString("<td")
				if span := pr.child("gridSpan"); span != nil {
					i, e := strconv.Atoi(span.attr("val"))
					if e != nil || i < 1 || i > 1000 {
						return errors.New("unsupported table span")
					}
					fmt.Fprintf(&t, ` colspan="%d"`, i)
				}
				t.WriteString(">")
				for p := cell.first; p != nil; p = p.next {
					switch p.tag {
					case "", "tcPr":
						continue
					case "p":
						s, e := d.paragraph(p)
						if e != nil {
							return e
						}
						t.WriteString("<p>" + s + "</p>")
					default:
						return fmt.Errorf("unsupported Word table cell <%s>", p.tag)
					}
				}
				t.WriteString("</td>")
			}
			t.WriteString("</tr>")
		}
		t.WriteString("</tbody></table>")
		return b.write(t.String())
	default:
		return fmt.Errorf("unsupported Word document element <%s>", n.tag)
	}
}
