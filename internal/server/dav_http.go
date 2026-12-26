package server

import (
	"net/http"
	"net/url"
	"strings"
)

const davPrefix = "/dav"

func (s *shelf) serveDAV(w http.ResponseWriter, r *http.Request) {
	if r.Method != "GET" && r.Method != "HEAD" && r.Method != "OPTIONS" && r.Method != "PROPFIND" {
		s.mutation.Lock()
		defer s.mutation.Unlock()
	}
	// For writes, stage the full HTTP body before publishing. Honor WebDAV lock
	// semantics through the ordinary handler, including COPY, MOVE, and LOCK.
	s.davHeaders(w, r)
	if r.Method == "PUT" {
		r.Body = http.MaxBytesReader(w, r.Body, maxFileBytes)
		r = trackPUT(r)
	}
	if r.Method == "COPY" || r.Method == "MOVE" {
		d := r.Header.Get("Destination")
		u, e := url.Parse(d)
		if e != nil || u.Host != "" && !strings.EqualFold(u.Host, s.host) {
			fail(w, denied())
			return
		}
		if !strings.HasPrefix(u.Path, davPrefix+"/") {
			fail(w, denied())
			return
		}
		if e = s.transferDAV(w, r, u.Path); e != nil {
			fail(w, e)
		}
		return
	}
	s.dav.ServeHTTP(w, r)
}
