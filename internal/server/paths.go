package server

import (
	"errors"
	"io/fs"
	"net/http"
	"os"
	"path"
	"strings"
	"unicode"
	"unicode/utf8"
)

const (
	maxFileBytes     int64 = (4 << 30) - 1 // FAT volume
	maxNameBytes           = 255
	maxPathBytes           = 4096
	invalidNameChars       = `/\:*?"<>|`
)

func validName(n string) bool {
	if n == "" || n == "." || n == ".." || len(n) > maxNameBytes || !utf8.ValidString(n) {
		return false
	}
	if strings.HasSuffix(n, ".") || strings.HasSuffix(n, " ") {
		return false
	}
	if strings.ContainsAny(n, invalidNameChars) {
		return false
	}
	return strings.IndexFunc(n, unicode.IsControl) == -1
}

func protected(rel string) bool {
	parts := strings.Split(strings.ToLower(rel), "/")
	for _, p := range parts {
		if strings.HasPrefix(p, tempPrefix) || strings.HasPrefix(p, ".pocketshelf-") {
			return true
		}
	}
	switch parts[0] {
	case "system", "system volume information", ".ssh", ".adobe-digital-editions", ".adobe-hidden-files", "lost.dir", "$recycle.bin":
		return true
	}
	return false
}

// resolve returns a relative name beneath os.Root. Neither file operations nor
// directory listings follow symlinks to other parts of the reader.
func (s *shelf) resolve(raw string) (string, error) {
	if raw == "" || raw == "/" || raw == "." {
		return ".", nil
	}
	raw = strings.TrimSuffix(strings.TrimPrefix(raw, "/"), "/")
	if len(raw) > maxPathBytes {
		return "", bad("Слишком длинный путь")
	}
	if protected(raw) {
		return "", denied()
	}
	components := strings.Split(raw, "/")
	rel := ""
	for i, p := range components {
		if !validName(p) {
			return "", bad("Недопустимое имя или путь")
		}
		rel = path.Join(rel, p)
		info, e := s.root.Lstat(rel)
		if e != nil {
			if i == len(components)-1 && errors.Is(e, fs.ErrNotExist) {
				return rel, nil
			}
			return "", e
		}
		if info.Mode()&os.ModeSymlink != 0 || !info.IsDir() && !info.Mode().IsRegular() {
			return "", denied()
		}
	}
	return rel, nil
}

func absolute(rel string) string {
	if rel == "." {
		return "/"
	}
	return "/" + rel
}

func (s *shelf) child(parent, name string) (string, error) {
	if !validName(name) {
		return "", bad("Выберите допустимое имя файла или папки")
	}
	return s.resolve(path.Join(parent, name))
}

func (s *shelf) absent(rel string) error {
	_, e := s.root.Lstat(rel)
	if errors.Is(e, fs.ErrNotExist) {
		return nil
	}
	if e != nil {
		return e
	}
	return problem{http.StatusConflict, "Имя уже занято: " + path.Base(rel)}
}

func (s *shelf) dir(rel string) error {
	info, e := s.root.Stat(rel)
	if e != nil {
		return e
	}
	if !info.IsDir() {
		return bad("Выберите папку")
	}
	return nil
}

func (s *shelf) directory(raw string) (string, error) {
	dir, err := s.resolve(raw)
	if err != nil {
		return "", err
	}
	return dir, s.dir(dir)
}
