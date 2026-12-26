package server

import (
	"net/http"
	"strings"

	"github.com/ealol2142/PocketFlow/web"
)

type handler func(*shelf, http.ResponseWriter, *http.Request) error

// A writer holds the same volume lock as a modifying WebDAV request.
func writer(handle handler) handler {
	return func(s *shelf, w http.ResponseWriter, r *http.Request) error {
		s.mutation.Lock()
		defer s.mutation.Unlock()
		return handle(s, w, r)
	}
}

var routes = map[string]handler{
	"GET /api/status":   (*shelf).status,
	"POST /api/stop":    (*shelf).stopServer,
	"GET /api/library":  (*shelf).library,
	"POST /api/library": (*shelf).library,

	"GET /api/files":   (*shelf).list,
	"GET /download":    (*shelf).download,
	"HEAD /download":   (*shelf).download,
	"POST /api/zip":    (*shelf).archive,
	"POST /api/mkdir":  changeHandler((*shelf).mkdir),
	"POST /api/rename": changeHandler((*shelf).rename),
	"POST /api/move":   changeHandler((*shelf).move),
	"POST /api/delete": changeHandler((*shelf).remove),
	"POST /api/upload": writer((*shelf).upload),

	"GET /api/covers":      (*shelf).coverChoices,
	"GET " + thumbnailPath: (*shelf).coverThumbnail,
	"GET /api/epub/image":  (*shelf).previewImage,
	"GET /api/epub":        (*shelf).inspect,
	"POST /api/epub":       writer((*shelf).adapt),
	"POST /api/prepare":    writer((*shelf).prepare),
}

func (s *shelf) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	s.requests.RLock()
	defer s.requests.RUnlock()
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Referrer-Policy", "no-referrer")
	w.Header().Set("Cache-Control", "no-store")
	if !strings.EqualFold(r.Host, s.host) {
		fail(w, problem{http.StatusForbidden, "Откройте адрес, указанный на читалке"})
		return
	}
	route := r.URL.Path
	if origin := r.Header.Get("Origin"); origin != "" && origin != s.address() {
		fail(w, denied())
		return
	}
	if r.Header.Get("Sec-Fetch-Site") == "cross-site" && r.Method != "GET" && r.Method != "HEAD" {
		fail(w, denied())
		return
	}

	if web.ServeAsset(w, r) {
		return
	}
	if route == davPrefix || strings.HasPrefix(route, davPrefix+"/") {
		s.serveDAV(w, r)
		return
	}
	handle := routes[r.Method+" "+route]
	if handle == nil {
		fail(w, problem{http.StatusNotFound, "Адрес не найден"})
		return
	}
	if err := handle(s, w, r); err != nil {
		fail(w, err)
	}
}
