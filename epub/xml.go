// Package epub inspects EPUB 2/3 packages and creates edited reading copies.
package epub

import (
	"bytes"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"sort"
	"strings"
)

const (
	opfNS  = "http://www.idpf.org/2007/opf"
	dcNS   = "http://purl.org/dc/elements/1.1/"
	ocfNS  = "urn:oasis:names:tc:opendocument:xmlns:container"
	htmlNS = "http://www.w3.org/1999/xhtml"
	xmlNS  = "http://www.w3.org/XML/1998/namespace"
)

// Source offsets allow narrowly scoped edits without reserializing unknown namespaces,
// author markup, declarations, whitespace, or the XML prolog.
type element struct {
	name                       xml.Name
	qname                      string
	attrs                      []xml.Attr
	children                   []*element
	value                      strings.Builder
	start, content, close, end int
}

func (e *element) named(ns, local string) bool {
	return e != nil && e.name.Space == ns && e.name.Local == local
}

func (e *element) attr(k string) string {
	for _, a := range e.attrs {
		if a.Name.Space == "" && a.Name.Local == k {
			return a.Value
		}
	}
	return ""
}

func (e *element) child(ns, local string) *element {
	for _, c := range e.children {
		if c.named(ns, local) {
			return c
		}
	}
	return nil
}

func (e *element) childTag(local string) string {
	return strings.TrimSuffix(e.qname, e.name.Local) + local
}

func (e *element) text() string {
	if e == nil {
		return ""
	}
	return strings.TrimSpace(e.value.String())
}

func hasWord(s, word string) bool {
	for _, f := range strings.Fields(s) {
		if f == word {
			return true
		}
	}
	return false
}

func parseXML(b []byte, headOnly bool) (*element, error) {
	d := xml.NewDecoder(bytes.NewReader(b))
	if headOnly {
		d.Entity = xml.HTMLEntity
	}
	var root *element
	var stack []*element
	count := 0
	for {
		start := int(d.InputOffset())
		tok, err := d.Token()
		end := int(d.InputOffset())
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, err
		}
		switch t := tok.(type) {
		case xml.StartElement:
			count++
			if count > 16000 || len(stack) >= 128 || len(t.Attr) > 256 {
				return nil, errors.New("XML structure exceeds reader limits")
			}
			q := b[start+1 : end]
			i := bytes.IndexAny(q, " \t\r\n/>")
			if i <= 0 {
				return nil, errors.New("invalid XML start tag")
			}
			n := &element{name: t.Name, qname: string(q[:i]), attrs: t.Attr, start: start, content: end}
			if len(stack) > 0 {
				p := stack[len(stack)-1]
				p.children = append(p.children, n)
			} else if root == nil {
				root = n
			} else {
				return nil, errors.New("multiple XML roots")
			}
			stack = append(stack, n)
		case xml.EndElement:
			n := stack[len(stack)-1]
			n.close = start
			n.end = end
			stack = stack[:len(stack)-1]
			if headOnly && len(stack) == 1 && n.named(htmlNS, "head") {
				return root, nil
			}
		case xml.CharData:
			if len(stack) > 0 {
				n := stack[len(stack)-1]
				n.value.Write(t)
			} else if strings.TrimSpace(strings.TrimPrefix(string(t), "\uFEFF")) != "" {
				return nil, errors.New("text outside XML root")
			}
		}
	}
	if root == nil {
		return nil, errors.New("empty XML document")
	}
	return root, nil
}

func escaped(s string) string { var b bytes.Buffer; xml.EscapeText(&b, []byte(s)); return b.String() }

type patch struct {
	start, end int
	text       string
}

type edits []patch

func (p *edits) inside(n *element, value string, replace, first bool) {
	if n.end == n.content { // Empty-element tag. Preserve its attributes and namespace prefix.
		*p = append(*p, patch{n.content - 2, n.content, ">" + value + "</" + n.qname + ">"})
		return
	}
	start, end := n.close, n.close
	if replace {
		start = n.content
	} else if first {
		start = n.content
		end = start
	}
	*p = append(*p, patch{start, end, value})
}

func (p edits) apply(b []byte) ([]byte, error) {
	if len(p) == 0 {
		return b, nil
	}
	sort.SliceStable(p, func(i, j int) bool { return p[i].start < p[j].start })
	var w bytes.Buffer
	pos := 0
	for _, a := range p {
		if a.start < pos || a.end < a.start || a.end > len(b) {
			return nil, errors.New("overlapping XML edits")
		}
		w.Write(b[pos:a.start])
		w.WriteString(a.text)
		pos = a.end
	}
	w.Write(b[pos:])
	return w.Bytes(), nil
}

// Change an unqualified attribute in situ while preserving the other attributes,
// including author-supplied namespace declarations and quote styles.
func (p *edits) attr(n *element, b []byte, key, value string) error {
	raw := b[n.start:n.content]
	i := len(n.qname) + 1
	for i < len(raw) {
		for i < len(raw) && isXMLSpace(raw[i]) {
			i++
		}
		if i >= len(raw) || raw[i] == '/' || raw[i] == '>' {
			break
		}
		from := i
		attrStart := i
		for i < len(raw) && !isXMLSpace(raw[i]) && raw[i] != '=' {
			i++
		}
		name := string(raw[from:i])
		for i < len(raw) && isXMLSpace(raw[i]) {
			i++
		}
		if i >= len(raw) || raw[i] != '=' {
			return fmt.Errorf("invalid attribute on %s", n.qname)
		}
		i++
		for i < len(raw) && isXMLSpace(raw[i]) {
			i++
		}
		if i >= len(raw) || (raw[i] != '\'' && raw[i] != '"') {
			return errors.New("invalid XML quote")
		}
		quote := raw[i]
		i++
		from = i
		for i < len(raw) && raw[i] != quote {
			i++
		}
		if i >= len(raw) {
			return errors.New("unclosed XML attribute")
		}
		if name == key {
			if value == "" {
				*p = append(*p, patch{n.start + attrStart, n.start + i + 1, ""})
				return nil
			}
			*p = append(*p, patch{n.start + from, n.start + i, escaped(value)})
			return nil
		}
		i++
	}
	*p = append(*p, patch{n.start + i, n.start + i, " " + key + `="` + escaped(value) + `"`})
	return nil
}

func isXMLSpace(c byte) bool { return c == ' ' || c == '\t' || c == '\n' || c == '\r' }
