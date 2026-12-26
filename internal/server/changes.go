package server

import (
	"errors"
	"fmt"
	"io"
	"net/http"
	"path"
	"strings"
)

const maxSelection = 1024

type selection struct {
	Path, Name, Dest string
	Paths            []string
}

func (s *shelf) selected(paths []string) ([]string, error) {
	if len(paths) == 0 || len(paths) > maxSelection {
		return nil, bad(fmt.Sprintf("Выберите от 1 до %d файлов или папок", maxSelection))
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
	return problem{http.StatusConflict, "Сначала освободите папку " + path.Base(p)}
}

func changeHandler(change func(*shelf, selection) error) handler {
	return writer(func(s *shelf, w http.ResponseWriter, r *http.Request) error {
		var input selection
		if err := decode(w, r, &input); err != nil {
			return err
		}
		if err := change(s, input); err != nil {
			return err
		}
		sendJSON(w, http.StatusOK, map[string]bool{"ok": true})
		return nil
	})
}

func (s *shelf) mkdir(input selection) error {
	dir, err := s.resolve(input.Path)
	if err != nil {
		return err
	}
	target, err := s.child(dir, input.Name)
	if err != nil {
		return err
	}
	return s.root.Mkdir(target, 0755)
}

func (s *shelf) rename(input selection) error {
	src, err := s.resolve(input.Path)
	if err != nil {
		return err
	}
	if src == "." {
		return denied()
	}
	target, err := s.child(path.Dir(src), input.Name)
	if err != nil {
		return err
	}
	if src == target {
		return nil
	}
	return s.renameFile(src, target)
}

func (s *shelf) move(input selection) error {
	sources, err := s.selected(input.Paths)
	if err != nil {
		return err
	}
	dest, err := s.directory(input.Dest)
	if err != nil {
		return err
	}
	var moves []pair
	for _, src := range sources {
		target, err := s.child(dest, path.Base(src))
		if err != nil {
			return err
		}
		if src != target {
			moves = append(moves, pair{src, target})
		}
	}
	return s.moveSet(moves)
}

func (s *shelf) remove(input selection) error {
	sources, err := s.selected(input.Paths)
	if err != nil {
		return err
	}
	var moves []pair
	for _, src := range sources {
		info, err := s.root.Stat(src)
		if err != nil {
			return err
		}
		if info.IsDir() {
			if err := s.empty(src); err != nil {
				return err
			}
		}
		moves = append(moves, pair{src, temporaryName(path.Dir(src))})
	}
	if err := s.moveSet(moves); err != nil {
		return err
	}
	for i, m := range moves {
		if err := s.root.Remove(m.to); err != nil {
			for _, left := range moves[i:] {
				_ = s.root.Rename(left.to, left.from)
			}
			return err
		}
	}
	return nil
}
