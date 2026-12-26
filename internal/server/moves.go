package server

import (
	"net/http"
	"os"
	"path"
	"strings"

	"github.com/ealol2142/PocketFlow/convert"
)

type pair struct{ from, to string }

// Request a firmware library scan only after a book has its final name.
func (s *shelf) bookPublished(name string) {
	if s.scanner == nil {
		return
	}
	if isLibraryBook(name) {
		s.scanner.Request()
	}
}

func isLibraryBook(name string) bool {
	_, ext := convert.SplitName(name)
	switch ext {
	case ".epub", ".pdf", ".djvu", ".mobi", ".azw", ".azw3", ".doc", ".rtf", ".cbz", ".cbr", ".acsm", ".chm", ".htm", ".html", ".tcr", ".prc":
		return true
	default:
		return convert.Supports(ext)
	}
}

// moveSet validates the whole batch before the first rename. On failure,
// undo completed moves in reverse order before any library scan is queued.
func (s *shelf) moveSet(moves []pair) error {
	targets := map[string]bool{}
	for _, m := range moves {
		k := strings.ToLower(m.to)
		if targets[k] {
			return problem{http.StatusConflict, "Совпадают имена в папке назначения"}
		}
		targets[k] = true
		if strings.HasPrefix(k, strings.ToLower(m.from)+"/") {
			return bad("Папку нельзя переместить внутрь себя")
		}
		if e := s.absent(m.to); e != nil {
			return e
		}
	}
	for i, m := range moves {
		if e := s.root.Rename(m.from, m.to); e != nil {
			for j := i - 1; j >= 0; j-- {
				_ = s.root.Rename(moves[j].to, moves[j].from)
			}
			return e
		}
	}
	for _, m := range moves {
		s.bookPublished(m.to)
	}
	return nil
}

func (s *shelf) renameFile(old, new string) error {
	// FAT may resolve a case-only destination to the same file.
	if strings.EqualFold(old, new) {
		a, e := s.root.Stat(old)
		if e != nil {
			return e
		}
		b, e := s.root.Stat(new)
		if e == nil && os.SameFile(a, b) {
			t := temporaryName(path.Dir(old))
			if e = s.root.Rename(old, t); e != nil {
				return e
			}
			if e = s.root.Rename(t, new); e != nil {
				_ = s.root.Rename(t, old)
			}
			return e
		}
	}
	return s.moveSet([]pair{{old, new}})
}
