// Package convert creates reflowable EPUB 3 copies on the reader.
package convert

import (
	"archive/zip"
	"bytes"
	"encoding/binary"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"regexp"
	"strings"
	"unicode/utf16"
	"unicode/utf8"
)

const (
	maxArchive  = 32 << 20
	maxExpanded = 48 << 20
	maxXML      = 12 << 20
	maxText     = 6 << 20
	maxImage    = 6 << 20
)

func readLimited(r io.Reader, n int64) ([]byte, error) {
	b, e := io.ReadAll(io.LimitReader(r, n+1))
	if int64(len(b)) > n {
		return nil, errors.New("input exceeds the conversion size limit")
	}
	return b, e
}

type sourceArchive map[string]*zip.File

func openArchive(f *os.File, size int64) (sourceArchive, error) {
	if size < 22 || size > maxArchive {
		return nil, errors.New("unsupported ZIP file size")
	}
	n := min(size, 65557)
	tail := make([]byte, n)
	if _, e := f.ReadAt(tail, size-n); e != nil {
		return nil, e
	}
	found := false
	for i := len(tail) - 22; i >= 0; i-- {
		q := tail[i:]
		if !bytes.HasPrefix(q, []byte("PK\x05\x06")) || int(binary.LittleEndian.Uint16(q[20:]))+22 != len(q) {
			continue
		}
		num := binary.LittleEndian.Uint16(q[10:])
		central := binary.LittleEndian.Uint32(q[12:])
		off := binary.LittleEndian.Uint32(q[16:])
		found = binary.LittleEndian.Uint32(q[4:]) == 0 && binary.LittleEndian.Uint16(q[8:]) == num && num > 0 && num <= 2048 && central <= 256<<10 && int64(off)+int64(central) == size-n+int64(i)
		break
	}
	if !found {
		return nil, errors.New("unsupported ZIP directory, size, or entry count")
	}
	z, e := zip.NewReader(f, size)
	if e != nil {
		return nil, e
	}
	a := sourceArchive{}
	var expanded uint64
	if len(z.File) > 2048 {
		return nil, errors.New("too many ZIP entries")
	}
	for _, m := range z.File {
		n := strings.TrimSuffix(m.Name, "/")
		if n == "" || n == "." || n == ".." || strings.HasPrefix(n, "/") || strings.HasPrefix(n, "../") || path.Clean(n) != n || strings.ContainsAny(n, "\\\x00") || a[m.Name] != nil {
			return nil, errors.New("invalid or duplicate ZIP path")
		}
		if !m.Mode().IsRegular() && !m.Mode().IsDir() || m.Flags&1 != 0 || m.Method != zip.Store && m.Method != zip.Deflate {
			return nil, errors.New("unsupported ZIP entry or encryption")
		}
		if m.UncompressedSize64 > maxExpanded || m.CompressedSize64 > maxArchive {
			return nil, errors.New("oversized ZIP member")
		}
		expanded += m.UncompressedSize64
		if expanded > maxExpanded {
			return nil, errors.New("expanded ZIP content exceeds 48 MiB")
		}
		a[m.Name] = m
	}
	return a, nil
}
func (a sourceArchive) read(name string, limit int64) ([]byte, error) {
	m := a[name]
	if m == nil {
		return nil, fmt.Errorf("missing ZIP member %q", name)
	}
	if m.UncompressedSize64 > uint64(limit) {
		return nil, fmt.Errorf("member %q exceeds the conversion limit", name)
	}
	r, e := m.Open()
	if e != nil {
		return nil, e
	}
	defer r.Close()
	return readLimited(r, limit)
}

var declEncoding = regexp.MustCompile(`(?i)\bencoding\s*=\s*["']([A-Za-z0-9._-]+)["']`)

const cyrillicExtras = "ЂЃ‚ѓ„…†‡€‰Љ‹ЊЌЋЏђ‘’“”•–—�™љ›њќћџ ЎўЈ¤Ґ¦§Ё©Є«¬­®Ї°±Ііґµ¶·ё№є»јЅѕї"

func decoded(raw []byte, isXML bool) ([]byte, error) {
	var bo binary.ByteOrder
	switch {
	case bytes.HasPrefix(raw, []byte{0xff, 0xfe}):
		bo = binary.LittleEndian
		raw = raw[2:]
	case bytes.HasPrefix(raw, []byte{0xfe, 0xff}):
		bo = binary.BigEndian
		raw = raw[2:]
	case isXML && bytes.HasPrefix(raw, []byte{'<', 0}):
		bo = binary.LittleEndian
	case isXML && bytes.HasPrefix(raw, []byte{0, '<'}):
		bo = binary.BigEndian
	default:
		raw = bytes.TrimPrefix(raw, []byte{0xef, 0xbb, 0xbf})
	}
	if bo != nil {
		if len(raw)%2 != 0 {
			return nil, errors.New("truncated UTF-16 source")
		}
		out := make([]byte, 0, len(raw))
		for i := 0; i < len(raw); i += 2 {
			r := rune(bo.Uint16(raw[i:]))
			if utf16.IsSurrogate(r) {
				i += 2
				if i >= len(raw) {
					return nil, errors.New("invalid UTF-16 surrogate")
				}
				r = utf16.DecodeRune(r, rune(bo.Uint16(raw[i:])))
				if r == utf8.RuneError {
					return nil, errors.New("invalid UTF-16 surrogate")
				}
			}
			out = utf8.AppendRune(out, r)
		}
		raw = out
	}
	enc := ""
	if isXML && bytes.HasPrefix(raw, []byte("<?xml")) {
		end := bytes.Index(raw, []byte("?>"))
		if end < 0 || end > 512 {
			return nil, errors.New("invalid XML declaration")
		}
		if m := declEncoding.FindSubmatch(raw[:end]); m != nil {
			enc = strings.ToLower(string(m[1]))
		}
	}
	switch enc {
	case "windows-1251", "cp1251":
		if bo != nil {
			return nil, errors.New("conflicting XML encoding")
		}
	case "utf-16", "utf-16le", "utf-16be":
		if bo == nil || enc == "utf-16le" && bo != binary.LittleEndian || enc == "utf-16be" && bo != binary.BigEndian {
			return nil, errors.New("conflicting UTF-16 declaration")
		}
		return raw, nil
	case "", "utf-8", "us-ascii":
		if utf8.Valid(raw) {
			return raw, nil
		}
		if isXML || enc != "" {
			return nil, errors.New("invalid UTF-8 XML")
		}
	default:
		return nil, fmt.Errorf("unsupported character encoding %q", enc)
	}
	table := []rune(cyrillicExtras)
	out := make([]byte, 0, len(raw))
	for _, c := range raw {
		r := rune(c)
		if c >= 0xc0 {
			r = 'А' + rune(c-0xc0)
		} else if c >= 0x80 {
			r = table[c-0x80]
			if r == utf8.RuneError {
				return nil, errors.New("undefined Windows-1251 byte")
			}
		}
		out = utf8.AppendRune(out, r)
	}
	return out, nil
}

// Ordered children include character data so mixed-content formatting stays intact.
// The node budget bounds memory even for very small, densely packed XML tags.
type node struct {
	tag, space, text string
	attrs            []xml.Attr
	first, next      *node
}

func (n *node) attr(key string) string {
	if n != nil {
		for _, a := range n.attrs {
			if a.Name.Local == key {
				return a.Value
			}
		}
	}
	return ""
}
func (n *node) child(tag string) *node {
	if n != nil {
		for c := n.first; c != nil; c = c.next {
			if c.tag == tag {
				return c
			}
		}
	}
	return nil
}
func (n *node) value() string {
	if n == nil {
		return ""
	}
	var b strings.Builder
	var visit func(*node)
	visit = func(x *node) {
		b.WriteString(x.text)
		for c := x.first; c != nil; c = c.next {
			visit(c)
		}
	}
	visit(n)
	return strings.TrimSpace(b.String())
}
func parse(raw []byte) (*node, error) {
	data, e := decoded(raw, true)
	if e != nil {
		return nil, e
	}
	d := xml.NewDecoder(bytes.NewReader(data))
	d.CharsetReader = func(_ string, r io.Reader) (io.Reader, error) { return r, nil } // declaration was checked while transcoding
	var root, parent *node
	stack := []*node{}
	last := []*node{}
	count := 0
	attrs := 0
	for {
		t, e := d.Token()
		if e == io.EOF {
			break
		}
		if e != nil {
			return nil, e
		}
		var n *node
		switch v := t.(type) {
		case xml.Directive:
			return nil, errors.New("XML directives and DTDs are unsupported")
		case xml.StartElement:
			attrs += len(v.Attr)
			if len(stack) >= 72 || len(v.Attr) > 128 || attrs > 180000 {
				return nil, errors.New("XML exceeds reader structural limits")
			}
			n = &node{tag: v.Name.Local, space: v.Name.Space, attrs: v.Attr}
		case xml.CharData:
			if parent == nil {
				if len(bytes.TrimSpace(v)) != 0 {
					return nil, errors.New("text outside the XML root")
				}
				continue
			}
			n = &node{text: string(v)}
		case xml.EndElement:
			stack = stack[:len(stack)-1]
			last = last[:len(last)-1]
			parent = nil
			if len(stack) > 0 {
				parent = stack[len(stack)-1]
			}
			continue
		default:
			continue
		}
		count++
		if count > 180000 {
			return nil, errors.New("XML exceeds the 180,000-node reader limit")
		}
		if parent == nil {
			if root != nil {
				return nil, errors.New("multiple XML roots")
			}
			root = n
		} else {
			i := len(last) - 1
			if last[i] == nil {
				parent.first = n
			} else {
				last[i].next = n
			}
			last[i] = n
		}
		if n.tag != "" {
			parent = n
			stack = append(stack, n)
			last = append(last, nil)
		}
	}
	if root == nil {
		return nil, errors.New("empty XML document")
	}
	return root, nil
}
