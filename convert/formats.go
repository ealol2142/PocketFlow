package convert

import (
	"fmt"
	"maps"
	"os"
	"slices"
	"strings"
)

// A decoder consumes either bounded bytes or a checked ZIP directory.
type sourceFormat struct {
	limit         int64
	decode        func(*book, []byte) error
	decodeArchive func(*book, sourceArchive) error
}

var formats = map[string]sourceFormat{
	".txt":     {limit: maxText, decode: (*book).text},
	".fb2":     {limit: maxXML, decode: (*book).fb2},
	".fb2.zip": {decodeArchive: (*book).zippedFB2},
	".docx":    {decodeArchive: (*book).docx},
}

// Extensions lists formats converted on the reader, including the leading dot.
// EPUB edits and browser-side PDF conversion use separate paths.
func Extensions() []string {
	return slices.Sorted(maps.Keys(formats))
}

// Supports reports whether the normalized extension returned by SplitName can be imported.
func Supports(extension string) bool {
	_, ok := formats[extension]
	return ok
}

func (b *book) importSource(file *os.File, size int64, extension string) error {
	format, ok := formats[extension]
	if !ok {
		return fmt.Errorf("supported conversion formats: %s", strings.Join(Extensions(), ", "))
	}
	if format.decodeArchive != nil {
		files, err := openArchive(file, size)
		if err != nil {
			return err
		}
		return format.decodeArchive(b, files)
	}
	if size > format.limit {
		return fmt.Errorf("%s exceeds the %d MiB input limit", extension, format.limit>>20)
	}
	raw, err := readLimited(file, format.limit)
	if err != nil {
		return err
	}
	return format.decode(b, raw)
}
