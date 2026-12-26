package server

import (
	"context"
	"crypto/rand"
	"fmt"
	"io"
	"net/http"
	"os"
	"path"

	"github.com/ealol2142/PocketFlow/epub"
)

var bookTooLarge = fmt.Sprintf("Книга превышает %d МиБ", epub.MaxArchiveBytes>>20)

const tempPrefix = ".pocketflow-"

func temporaryName(dir string) string {
	return path.Join(dir, tempPrefix+rand.Text())
}

func (s *shelf) temporary(dir string) (string, *os.File, error) {
	name := temporaryName(dir)
	file, err := s.root.OpenFile(name, os.O_CREATE|os.O_EXCL|os.O_RDWR, 0600)
	return name, file, err
}

// A stagingArea belongs to a single request. Every intermediate file lives on
// the destination volume so publication only needs a rename, even on FAT.
type stagingArea struct {
	shelf *shelf
	dir   string
	paths []string
}

func (s *shelf) stage(dir string) *stagingArea {
	return &stagingArea{shelf: s, dir: dir}
}

func (a *stagingArea) cleanup() {
	for _, p := range a.paths {
		_ = a.shelf.root.Remove(p)
	}
}

func (a *stagingArea) create() (string, *os.File, error) {
	p, f, err := a.shelf.temporary(a.dir)
	if err == nil {
		a.paths = append(a.paths, p)
	}
	return p, f, err
}

func (a *stagingArea) save(src io.Reader, limit int64, tooLarge string) (string, error) {
	p, f, err := a.create()
	if err != nil {
		return "", err
	}
	n, writeErr := io.Copy(f, io.LimitReader(src, limit+1))
	closeErr := f.Close()
	if writeErr != nil {
		return "", writeErr
	}
	if closeErr != nil {
		return "", closeErr
	}
	if n > limit {
		return "", problem{http.StatusRequestEntityTooLarge, tooLarge}
	}
	return p, nil
}

// convert and epub take file paths, so close the reserved file first.
func (a *stagingArea) allocate() (string, error) {
	p, f, err := a.create()
	if err != nil {
		return "", err
	}
	return p, f.Close()
}

func (a *stagingArea) adapt(src string, options epub.Options) (string, error) {
	out, err := a.allocate()
	if err != nil {
		return "", err
	}
	if err := epub.Adapt(a.shelf.diskPath(src), a.shelf.diskPath(out), options); err != nil {
		return "", displayEPUBError(err)
	}
	return out, nil
}

func (a *stagingArea) copyBook(src string) (string, error) {
	f, err := a.shelf.root.Open(src)
	if err != nil {
		return "", err
	}
	defer f.Close()
	return a.save(f, epub.MaxArchiveBytes, bookTooLarge)
}

func (a *stagingArea) publish(ctx context.Context, moves ...pair) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	return a.shelf.moveSet(moves)
}
