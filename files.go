package pocketflow

import (
	"archive/zip"
	"crypto/rand"
	"errors"
	"io"
	"io/fs"
	"mime"
	"net/http"
	"os"
	"path"
	"sort"
	"strings"
	"syscall"
	"unicode"
	"unicode/utf8"
)

const maxFileBytes int64 = (4 << 30) - 1 // The reader's FAT volume.
const maxSelection = 1024

func validName(n string) bool {
	if n == "" || n == "." || n == ".." || len(n) > 255 || !utf8.ValidString(n) || strings.HasSuffix(n, ".") || strings.HasSuffix(n, " ") {
		return false
	}
	if strings.ContainsAny(n, `/\:*?"<>|`) {
		return false
	}
	return strings.IndexFunc(n, unicode.IsControl) == -1
}
func protected(rel string) bool {
	parts := strings.Split(strings.ToLower(rel), "/")
	for _, p := range parts {
		if strings.HasPrefix(p, ".pocketflow-") || strings.HasPrefix(p, ".pocketshelf-") {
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
	if len(raw) > 4096 {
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
	return problem{409, "Имя уже занято: " + path.Base(rel)}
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

type entry struct {
	Name     string `json:"name"`
	Path     string `json:"path"`
	Dir      bool   `json:"dir"`
	Size     int64  `json:"size"`
	Modified int64  `json:"modified"`
}

func (s *shelf) entries(dir string, hidden bool) ([]entry, error) {
	d, e := s.root.Open(dir)
	if e != nil {
		return nil, e
	}
	defer d.Close()
	items, e := d.ReadDir(-1)
	if e != nil {
		return nil, e
	}
	out := make([]entry, 0, len(items))
	for _, de := range items {
		name := de.Name()
		p := path.Join(dir, name)
		if !validName(name) || protected(p) || !hidden && strings.HasPrefix(name, ".") || de.Type()&os.ModeSymlink != 0 {
			continue
		}
		info, e := de.Info()
		if e != nil {
			continue
		}
		if !info.IsDir() && !info.Mode().IsRegular() {
			continue
		}
		out = append(out, entry{name, absolute(p), info.IsDir(), info.Size(), info.ModTime().Unix()})
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Dir != out[j].Dir {
			return out[i].Dir
		}
		return strings.ToLower(out[i].Name) < strings.ToLower(out[j].Name)
	})
	return out, nil
}

type storageInfo struct {
	Total uint64 `json:"total"`
	Free  uint64 `json:"free"`
}

// Measure the user volume, independent of the folder or search results. Never
// report the host machine's disk capacity as a reader's in local preview mode.
func (s *shelf) storage() *storageInfo {
	if s.reader.preview || s.root == nil {
		return nil
	}
	dir, err := s.root.Open(".")
	if err != nil {
		return nil
	}
	defer dir.Close()
	var stat syscall.Statfs_t
	if syscall.Fstatfs(int(dir.Fd()), &stat) != nil || stat.Bsize <= 0 ||
		stat.Blocks == 0 || stat.Bavail > stat.Blocks {
		return nil
	}
	// Bavail excludes reserved blocks that PocketFlow cannot write.
	blockSize := uint64(stat.Bsize)
	return &storageInfo{Total: stat.Blocks * blockSize, Free: stat.Bavail * blockSize}
}

func (s *shelf) list(w http.ResponseWriter, r *http.Request) error {
	p, e := s.resolve(r.URL.Query().Get("path"))
	if e != nil {
		return e
	}
	items, e := s.entries(p, r.URL.Query().Get("hidden") == "1")
	if e != nil {
		return e
	}
	sendJSON(w, 200, map[string]any{"path": absolute(p), "entries": items, "storage": s.storage()})
	return nil
}
func (s *shelf) download(w http.ResponseWriter, r *http.Request) error {
	p, e := s.resolve(r.URL.Query().Get("path"))
	if e != nil {
		return e
	}
	f, e := s.root.Open(p)
	if e != nil {
		return e
	}
	defer f.Close()
	info, e := f.Stat()
	if e != nil {
		return e
	}
	if !info.Mode().IsRegular() {
		return bad("Выберите файл")
	}
	w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": path.Base(p)}))
	w.Header().Set("Content-Type", "application/octet-stream")
	http.ServeContent(w, r, path.Base(p), info.ModTime(), f)
	return nil
}

type selection struct {
	Path, Name, Dest string
	Paths            []string
}

func (s *shelf) selected(paths []string) ([]string, error) {
	if len(paths) == 0 || len(paths) > maxSelection {
		return nil, bad("Выберите от 1 до 1024 файлов или папок")
	}
	out := make([]string, 0, len(paths))
	seen := map[string]bool{}
	for _, raw := range paths {
		p, e := s.resolve(raw)
		if e != nil {
			return nil, e
		}
		if p == "." {
			return nil, denied()
		}
		if _, e = s.root.Stat(p); e != nil {
			return nil, e
		}
		key := strings.ToLower(p)
		if seen[key] {
			return nil, bad("Повторяющийся элемент")
		}
		seen[key] = true
		out = append(out, p)
	}
	for k := range seen {
		for d := path.Dir(k); d != "."; d = path.Dir(d) {
			if seen[d] {
				return nil, bad("Выберите папку или её содержимое")
			}
		}
	}
	return out, nil
}

func (s *shelf) temporary(parent string) (string, *os.File, error) {
	p := path.Join(parent, ".pocketflow-"+rand.Text())
	f, e := s.root.OpenFile(p, os.O_CREATE|os.O_EXCL|os.O_RDWR, 0600)
	return p, f, e
}
func (s *shelf) empty(p string) error {
	d, e := s.root.Open(p)
	if e != nil {
		return e
	}
	defer d.Close()
	_, e = d.ReadDir(1)
	if errors.Is(e, io.EOF) {
		return nil
	}
	if e != nil {
		return e
	}
	return problem{409, "Сначала освободите папку " + path.Base(p)}
}

type pair struct{ from, to string }

// Request a firmware library scan only after a book has its final name.
func (s *shelf) bookPublished(name string) {
	if s.scanner == nil {
		return
	}
	switch prepareExtension(name) {
	case ".epub", ".fb2", ".fb2.zip", ".pdf", ".djvu", ".mobi", ".azw", ".azw3", ".txt", ".docx", ".doc", ".rtf", ".cbz", ".cbr", ".acsm", ".chm", ".htm", ".html", ".tcr", ".prc":
		s.scanner.request()
	}
}

func (s *shelf) moveSet(moves []pair) error {
	targets := map[string]bool{}
	for _, m := range moves {
		k := strings.ToLower(m.to)
		if targets[k] {
			return problem{409, "Совпадают имена в папке назначения"}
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
			t := path.Join(path.Dir(old), ".pocketflow-"+rand.Text())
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
func (s *shelf) change(w http.ResponseWriter, r *http.Request) error {
	var v selection
	if e := decode(w, r, &v); e != nil {
		return e
	}
	switch r.URL.Path {
	case "/api/mkdir":
		p, e := s.resolve(v.Path)
		if e != nil {
			return e
		}
		n, e := s.child(p, v.Name)
		if e != nil {
			return e
		}
		if e = s.root.Mkdir(n, 0755); e != nil {
			return e
		}
	case "/api/rename":
		p, e := s.resolve(v.Path)
		if e != nil {
			return e
		}
		if p == "." {
			return denied()
		}
		n, e := s.child(path.Dir(p), v.Name)
		if e != nil {
			return e
		}
		if p != n {
			if e = s.renameFile(p, n); e != nil {
				return e
			}
		}
	case "/api/move":
		src, e := s.selected(v.Paths)
		if e != nil {
			return e
		}
		dest, e := s.resolve(v.Dest)
		if e != nil {
			return e
		}
		if e = s.dir(dest); e != nil {
			return e
		}
		var moves []pair
		for _, p := range src {
			n, e := s.child(dest, path.Base(p))
			if e != nil {
				return e
			}
			if p != n {
				moves = append(moves, pair{p, n})
			}
		}
		if e = s.moveSet(moves); e != nil {
			return e
		}
	case "/api/delete":
		src, e := s.selected(v.Paths)
		if e != nil {
			return e
		}
		var moves []pair
		for _, p := range src {
			st, e := s.root.Stat(p)
			if e != nil {
				return e
			}
			if st.IsDir() {
				if e = s.empty(p); e != nil {
					return e
				}
			}
			moves = append(moves, pair{p, path.Join(path.Dir(p), ".pocketflow-"+rand.Text())})
		}
		if e = s.moveSet(moves); e != nil {
			return e
		}
		for i, m := range moves {
			if e = s.root.Remove(m.to); e != nil {
				for _, left := range moves[i:] {
					_ = s.root.Rename(left.to, left.from)
				}
				return e
			}
		}
	}
	sendJSON(w, 200, map[string]bool{"ok": true})
	return nil
}

func (s *shelf) upload(w http.ResponseWriter, r *http.Request) error {
	dir, e := s.resolve(r.URL.Query().Get("path"))
	if e != nil {
		return e
	}
	if e = s.dir(dir); e != nil {
		return e
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxFileBytes+(16<<20))
	mr, e := r.MultipartReader()
	if e != nil {
		return bad("Ожидалась загрузка файла")
	}
	var moves []pair
	defer func() {
		for _, m := range moves {
			_ = s.root.Remove(m.from)
		}
	}()
	for {
		part, e := mr.NextPart()
		if e == io.EOF {
			break
		}
		if e != nil {
			return e
		}
		if part.FormName() != "file" || part.FileName() == "" {
			part.Close()
			continue
		}
		if len(moves) >= maxSelection {
			return bad("Слишком много файлов")
		}
		dest, e := s.child(dir, part.FileName())
		if e != nil {
			return e
		}
		if e = s.absent(dest); e != nil {
			return e
		}
		tmp, f, e := s.temporary(dir)
		if e != nil {
			return e
		}
		moves = append(moves, pair{tmp, dest})
		n, e := io.Copy(f, io.LimitReader(part, maxFileBytes+1))
		ce := f.Close()
		if e != nil {
			return e
		}
		if ce != nil {
			return ce
		}
		if n > maxFileBytes {
			return problem{413, "Слишком большой файл"}
		}
		if e = part.Close(); e != nil {
			return e
		}
	}
	if len(moves) == 0 {
		return bad("Выберите файл")
	}
	if e = s.moveSet(moves); e != nil {
		return e
	}
	sendJSON(w, 201, map[string]any{"count": len(moves)})
	return nil
}

func (s *shelf) archive(w http.ResponseWriter, r *http.Request) error {
	var v selection
	if e := decode(w, r, &v); e != nil {
		return e
	}
	paths, e := s.selected(v.Paths)
	if e != nil {
		return e
	}
	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("Content-Disposition", `attachment; filename="PocketFlow.zip"`)
	zw := zip.NewWriter(w)
	for _, p := range paths {
		if e := s.addZip(r, zw, p); e != nil {
			panic(http.ErrAbortHandler)
		}
	}
	if e := zw.Close(); e != nil {
		panic(http.ErrAbortHandler)
	}
	return nil
}
func (s *shelf) addZip(r *http.Request, zw *zip.Writer, p string) error {
	if e := r.Context().Err(); e != nil {
		return e
	}
	if _, e := s.resolve(p); e != nil {
		return e
	}
	f, e := s.root.Open(p)
	if e != nil {
		return e
	}
	st, e := f.Stat()
	if e != nil {
		f.Close()
		return e
	}
	h, e := zip.FileInfoHeader(st)
	if e != nil {
		f.Close()
		return e
	}
	h.Name = p
	if st.IsDir() {
		f.Close()
		h.Name += "/"
		if _, e = zw.CreateHeader(h); e != nil {
			return e
		}
		children, e := s.entries(p, true)
		if e != nil {
			return e
		}
		for _, c := range children {
			if e = s.addZip(r, zw, strings.TrimPrefix(c.Path, "/")); e != nil {
				return e
			}
		}
		return nil
	}
	defer f.Close()
	h.Method = zip.Store
	out, e := zw.CreateHeader(h)
	if e != nil {
		return e
	}
	_, e = io.Copy(out, f)
	return e
}
