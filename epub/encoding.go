package epub

import (
	"bytes"
	"encoding/binary"
	"errors"
	"regexp"
	"unicode/utf16"
	"unicode/utf8"
)

var utf16Decl = regexp.MustCompile(`(?i)\bencoding[ \t\r\n]*=[ \t\r\n]*("UTF-16(LE|BE)?"|'UTF-16(LE|BE)?')`)

// Normalize valid UTF-16 XML so the standard XML decoder's source offsets map
// to editable UTF-8 bytes. Unchanged ZIP members retain their original encoding.
func (b *book) readXML(name string, limit int64) ([]byte, error) {
	raw, err := b.read(name, limit)
	if err != nil {
		return nil, err
	}
	if len(raw) < 2 {
		return raw, nil
	}
	var order binary.ByteOrder
	switch {
	case bytes.HasPrefix(raw, []byte{0xff, 0xfe}):
		order = binary.LittleEndian
		raw = raw[2:]
	case bytes.HasPrefix(raw, []byte{0xfe, 0xff}):
		order = binary.BigEndian
		raw = raw[2:]
	case raw[0] == '<' && raw[1] == 0:
		order = binary.LittleEndian
	case raw[0] == 0 && raw[1] == '<':
		order = binary.BigEndian
	default:
		return raw, nil
	}
	if len(raw)%2 != 0 {
		return nil, errors.New("odd-length UTF-16 XML")
	}
	buf := make([]byte, 0, len(raw))
	for pos := 0; pos < len(raw); pos += 2 {
		r := rune(order.Uint16(raw[pos:]))
		if utf16.IsSurrogate(r) {
			if r > 0xdbff || pos+3 >= len(raw) {
				return nil, errors.New("invalid UTF-16 surrogate pair")
			}
			pos += 2
			r = utf16.DecodeRune(r, rune(order.Uint16(raw[pos:])))
			if r == utf8.RuneError {
				return nil, errors.New("invalid UTF-16 surrogate pair")
			}
		}
		buf = utf8.AppendRune(buf, r)
	}
	if bytes.HasPrefix(buf, []byte("<?xml")) {
		if end := bytes.Index(buf, []byte("?>")); end >= 0 {
			if m := utf16Decl.FindIndex(buf[:end]); m != nil {
				replacement := []byte(`encoding="UTF-8"`)
				buf = append(buf[:m[0]], append(replacement, buf[m[1]:]...)...)
			}
		}
	}
	return buf, nil
}
