package pocketflow

import (
	"context"
	"crypto/rand"
	"errors"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path"
	"strings"

	"golang.org/x/net/webdav"
)

type davVolume struct{ s *shelf }
type davBodyKey struct{}
type trackedBody struct {
	io.ReadCloser
	failed   bool
	expected int64
	consumed int64
}

func (b *trackedBody) Read(p []byte) (int, error) {
	n, e := b.ReadCloser.Read(p)
	b.consumed += int64(n)
	if e != nil && e != io.EOF {
		b.failed = true
	}
	return n, e
}
func trackPUT(r *http.Request) *http.Request {
	b := &trackedBody{ReadCloser: r.Body, expected: r.ContentLength}
	r.Body = b
	return r.WithContext(context.WithValue(r.Context(), davBodyKey{}, b))
}
func (v davVolume) resolve(name string) (string, error) {
	p, e := v.s.resolve(name)
	var pr problem
	if errors.As(e, &pr) {
		return "", fs.ErrPermission
	}
	return p, e
}
func (v davVolume) Mkdir(_ context.Context, name string, perm os.FileMode) error {
	p, e := v.resolve(name)
	if e != nil {
		return e
	}
	if p == "." {
		return fs.ErrPermission
	}
	return v.s.root.Mkdir(p, perm)
}
func (v davVolume) Stat(_ context.Context, name string) (os.FileInfo, error) {
	p, e := v.resolve(name)
	if e != nil {
		return nil, e
	}
	return v.s.root.Stat(p)
}
func (v davVolume) Rename(_ context.Context, oldname, newname string) error {
	oldp, e := v.resolve(oldname)
	if e != nil {
		return e
	}
	newp, e := v.resolve(newname)
	if e != nil {
		return e
	}
	if oldp == "." || newp == "." {
		return fs.ErrPermission
	}
	return v.s.root.Rename(oldp, newp)
}
func (v davVolume) RemoveAll(ctx context.Context, name string) error {
	p, e := v.resolve(name)
	if e != nil {
		return e
	}
	if p == "." {
		return fs.ErrPermission
	}
	// x/net/webdav removes the old destination before attempting COPY/MOVE.
	// Keep it beside the new file until the entire transfer succeeds.
	if tx, _ := ctx.Value(davTransferKey{}).(*davTransfer); tx != nil && tx.dest == p {
		st, err := v.s.root.Stat(p)
		if err != nil {
			return err
		}
		if st.IsDir() {
			if err = v.s.empty(p); err != nil {
				return fs.ErrPermission
			}
		}
		backup := path.Join(path.Dir(p), ".pocketflow-"+rand.Text())
		if err = v.s.root.Rename(p, backup); err != nil {
			return err
		}
		tx.backup = backup
		return nil
	}
	// Like the browser UI, Finder may remove files and empty directories.
	return v.s.root.Remove(p)
}
func (v davVolume) OpenFile(ctx context.Context, name string, flag int, perm os.FileMode) (webdav.File, error) {
	p, e := v.resolve(name)
	if e != nil {
		return nil, e
	}
	if flag&os.O_TRUNC != 0 {
		if p == "." {
			return nil, fs.ErrPermission
		}
		if st, e := v.s.root.Stat(p); e == nil && st.IsDir() {
			return nil, fs.ErrPermission
		}
		tmp, f, e := v.s.temporary(path.Dir(p))
		if e != nil {
			return nil, e
		}
		body, _ := ctx.Value(davBodyKey{}).(*trackedBody)
		out := &davFile{File: f, root: v.s.root, rel: p, tmp: tmp, body: body}
		if _, nested := ctx.Value(davTransferKey{}).(*davTransfer); !nested {
			out.published = v.s.bookPublished
		}
		return out, nil
	}
	f, e := v.s.root.OpenFile(p, flag, perm)
	if e != nil {
		return nil, e
	}
	return &davFile{File: f, root: v.s.root, rel: p}, nil
}

type davFile struct {
	*os.File
	root      *os.Root
	rel, tmp  string
	body      *trackedBody
	failed    bool
	published func(string)
}

func (f *davFile) Write(data []byte) (int, error) {
	n, e := f.File.Write(data)
	if e != nil {
		f.failed = true
	}
	return n, e
}

// io.Copy prefers ReaderFrom, including the method promoted by os.File.
func (f *davFile) ReadFrom(src io.Reader) (int64, error) {
	n, e := f.File.ReadFrom(src)
	if e != nil {
		f.failed = true
	}
	return n, e
}

func (f *davFile) Close() error {
	e := f.File.Close()
	if f.tmp == "" {
		return e
	}
	tmp := f.tmp
	f.tmp = ""
	defer f.root.Remove(tmp)
	if e != nil {
		return e
	}
	if f.failed || (f.body != nil && (f.body.failed || f.body.expected >= 0 && f.body.consumed != f.body.expected)) {
		return io.ErrUnexpectedEOF
	}
	if err := f.root.Rename(tmp, f.rel); err != nil {
		return err
	}
	if f.published != nil {
		f.published(f.rel)
	}
	return nil
}
func (f *davFile) Readdir(count int) ([]os.FileInfo, error) {
	out := []os.FileInfo{}
	for {
		n := count
		if n > 0 {
			n -= len(out)
		}
		items, e := f.File.Readdir(n)
		for _, st := range items {
			if st.Mode()&os.ModeSymlink == 0 && (st.IsDir() || st.Mode().IsRegular()) && validName(st.Name()) && !protected(path.Join(f.rel, st.Name())) {
				out = append(out, st)
			}
		}
		if count <= 0 || len(out) == count || e != nil {
			if len(out) > 0 && e == io.EOF {
				e = nil
			}
			return out, e
		}
	}
}
func (s *shelf) davHeaders(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Security-Policy", "sandbox; default-src 'none'")
	if r.Method == "GET" || r.Method == "HEAD" {
		w.Header().Set("Content-Disposition", "attachment")
	}
}

type davTransferKey struct{}
type davTransfer struct{ dest, backup string }

// COPY/MOVE return a short status message. Delay publishing that status until
// the replacement has been committed or the previous target has been restored.
type davReply struct {
	head   http.Header
	status int
}

func (d *davReply) Header() http.Header         { return d.head }
func (d *davReply) WriteHeader(code int)        { d.status = code }
func (d *davReply) Write(b []byte) (int, error) { return len(b), nil }

func (s *shelf) transferDAV(w http.ResponseWriter, r *http.Request, destination string) error {
	src, e := s.resolve(strings.TrimPrefix(r.URL.Path, "/dav"))
	if e != nil {
		return e
	}
	dst, e := s.resolve(strings.TrimPrefix(destination, "/dav"))
	if e != nil {
		return e
	}
	a, b := strings.ToLower(src), strings.ToLower(dst)
	if a == "." || b == "." || a == b || strings.HasPrefix(b, a+"/") || strings.HasPrefix(a, b+"/") {
		return bad("Выберите другую папку назначения")
	}
	_, e = s.root.Stat(src)
	if e != nil {
		return e
	}
	_, e = s.root.Lstat(dst)
	newDest := errors.Is(e, fs.ErrNotExist)
	if e != nil && !newDest {
		return e
	}
	tx := &davTransfer{dest: dst}
	// The DAV handler returns only a short status message for COPY/MOVE.
	response := &davReply{head: make(http.Header), status: 200}
	s.dav.ServeHTTP(response, r.WithContext(context.WithValue(r.Context(), davTransferKey{}, tx)))
	if response.status >= 300 {
		if newDest || tx.backup != "" {
			if e = s.root.RemoveAll(dst); e != nil {
				return e
			}
		}
		if tx.backup != "" {
			if e = s.root.Rename(tx.backup, dst); e != nil {
				return e
			}
		}
	} else if tx.backup != "" {
		if e = s.root.Remove(tx.backup); e != nil {
			return e
		}
	}
	if response.status < 300 {
		s.bookPublished(dst)
	}
	for k, values := range response.Header() {
		for _, v := range values {
			w.Header().Add(k, v)
		}
	}
	w.WriteHeader(response.status)
	if response.status != http.StatusNoContent {
		_, _ = io.WriteString(w, http.StatusText(response.status))
	}
	return nil
}
