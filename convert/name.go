package convert

import (
	"path"
	"regexp"
	"strings"
)

// The older preparation and EPUB copy commands appended these suffixes.
var copySuffix = regexp.MustCompile(`(?i)(?:\s+[—–-]\s+(?:InkPad|PocketBook)(?:\s+\([0-9]+\))?)+$`)

// FilenameTitle returns a readable fallback title and reports whether the input
// carried a legacy copy suffix. It preserves the original alphabet and spelling.
func FilenameTitle(sourceName string) (string, bool) {
	name := path.Base(sourceName)
	ext := path.Ext(name)
	if strings.HasSuffix(strings.ToLower(name), ".fb2.zip") {
		ext = name[len(name)-len(".fb2.zip"):]
	}
	stem := strings.TrimSuffix(name, ext)
	stem = strings.Join(strings.Fields(strings.ReplaceAll(stem, "_", " ")), " ")
	clean := strings.TrimSpace(copySuffix.ReplaceAllString(stem, ""))
	return clean, clean != stem
}
