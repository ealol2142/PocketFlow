package server

import (
	"mime"
	"net/http"
	"os"
	"path"
	"sort"
	"strings"
	"syscall"
)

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
	if s.reader.Preview || s.root == nil {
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
	sendJSON(w, http.StatusOK, map[string]any{"path": absolute(p), "entries": items, "storage": s.storage()})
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
