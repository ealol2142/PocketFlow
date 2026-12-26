package server

import (
	"archive/zip"
	"io"
	"net/http"
	"strings"
)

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
