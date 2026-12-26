package server

import (
	"errors"
	"io/fs"
	"path"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/ealol2142/PocketFlow/convert"
	"github.com/ealol2142/PocketFlow/epub"
)

const (
	epubExtension = ".epub"
	epubStemBytes = maxNameBytes - len(epubExtension)
)

func epubName(stem string) string {
	if reservedBookName(stem + epubExtension) {
		stem = "_" + stem
	}
	return fitBookPart(stem, epubStemBytes) + epubExtension
}

func reservedBookName(name string) bool {
	// A device name remains reserved before any extension, e.g. CON.part.epub.
	base, _, _ := strings.Cut(name, ".")
	base = strings.ToUpper(strings.TrimRight(base, " "))
	switch base {
	case "CON", "PRN", "AUX", "NUL", "CONIN$", "CONOUT$", "CLOCK$":
		return true
	}
	if !strings.HasPrefix(base, "COM") && !strings.HasPrefix(base, "LPT") {
		return false
	}
	digit := base[3:]
	return digit != "" && utf8.RuneCountInString(digit) == 1 && strings.Contains("123456789¹²³", digit)
}

func validBookName(name string) bool {
	return validName(name) && !protected(name) && strings.EqualFold(path.Ext(name), ".epub") &&
		strings.Trim(strings.TrimSuffix(name, path.Ext(name)), ". ") != "" && !reservedBookName(name)
}

func cleanBookPart(text string) string {
	words := strings.FieldsFunc(strings.ToValidUTF8(text, " "), func(r rune) bool {
		return unicode.IsSpace(r) || unicode.IsControl(r) || strings.ContainsRune(invalidNameChars, r)
	})
	return strings.Trim(strings.Join(words, " "), " .")
}

func fitBookPart(text string, limit int) string {
	if len(text) <= limit {
		return text
	}
	for !utf8.RuneStart(text[limit]) {
		limit--
	}
	return strings.TrimRight(text[:limit], " .")
}

func suggestedBookName(sourceName string, m epub.Metadata) string {
	fallback, legacy := convert.FilenameTitle(sourceName)
	title := cleanBookPart(m.Title)
	// Older generated EPUBs sometimes carry the original underscore-separated
	// filename as their embedded title, even after acquiring an InkPad suffix.
	if legacy && !strings.Contains(m.Title, "/") {
		if fromTitle, _ := convert.FilenameTitle(m.Title + ".epub"); fromTitle == fallback {
			title = cleanBookPart(fallback)
		}
	}
	if title == "" {
		title = cleanBookPart(fallback)
	}
	if title == "" {
		title = "Книга"
	}
	const sep = " — "
	const budget = epubStemBytes
	author := cleanBookPart(strings.ReplaceAll(m.Author, "; ", ", "))
	stem := title
	if author != "" {
		if prefix, rest, ok := strings.Cut(title, sep); ok && strings.EqualFold(prefix, author) && title == cleanBookPart(fallback) && rest != "" {
			title = rest
		}
		// Reserve space for the title even when a book has many creators.
		author = fitBookPart(author, budget-len(sep)-min(len(title), budget/2))
		stem = author + sep + fitBookPart(title, budget-len(author)-len(sep))
	}
	return epubName(stem)
}

// availableBookName runs under the same mutation lock as publication.
// Directory entries are compared without regard to case, as on the reader.
func (s *shelf) availableBookName(dir, preferred string) (string, error) {
	if !validBookName(preferred) {
		return "", bad("Укажите допустимое имя файла с расширением .epub")
	}
	f, err := s.root.Open(dir)
	if err != nil {
		return "", err
	}
	defer f.Close()
	entries, err := f.Readdirnames(-1)
	if err != nil {
		return "", err
	}
	taken := make(map[string]bool)
	for _, name := range entries {
		if strings.EqualFold(path.Ext(name), ".epub") {
			taken[strings.ToLower(name)] = true
		}
	}
	ext := path.Ext(preferred)
	stem := strings.TrimSuffix(preferred, ext)
	for i := 1; ; i++ {
		name := preferred
		if i > 1 {
			suffix := " (" + strconv.Itoa(i) + ")" + ext
			name = fitBookPart(stem, maxNameBytes-len(suffix)) + suffix
		}
		if taken[strings.ToLower(name)] {
			continue
		}
		p := path.Join(dir, name)
		if _, err := s.root.Lstat(p); errors.Is(err, fs.ErrNotExist) {
			return s.child(dir, name)
		} else if err != nil {
			return "", err
		}
	}
}
