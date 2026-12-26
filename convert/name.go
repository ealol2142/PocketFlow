package convert

import (
	"path"
	"regexp"
	"strings"
)

// The older preparation and EPUB copy commands appended these suffixes.
var copySuffix = regexp.MustCompile(`(?i)(?:\s+[—–-]\s+(?:InkPad|PocketBook)(?:\s+\([0-9]+\))?)+$`)

// SplitName keeps the spelling of the stem and normalizes the complete
// extension for dispatch. A zipped FB2 is one format, unlike a generic ZIP.
func SplitName(name string) (stem, extension string) {
	const zippedFB2 = ".fb2.zip"
	if strings.HasSuffix(strings.ToLower(name), zippedFB2) {
		return name[:len(name)-len(zippedFB2)], zippedFB2
	}
	ext := path.Ext(name)
	return strings.TrimSuffix(name, ext), strings.ToLower(ext)
}

// FilenameTitle returns a readable fallback title and reports whether the input
// carried a legacy copy suffix. It preserves the original alphabet and spelling.
func FilenameTitle(sourceName string) (string, bool) {
	name := path.Base(sourceName)
	stem, _ := SplitName(name)
	stem = strings.Join(strings.Fields(strings.ReplaceAll(stem, "_", " ")), " ")
	clean := strings.TrimSpace(copySuffix.ReplaceAllString(stem, ""))
	return clean, clean != stem
}
