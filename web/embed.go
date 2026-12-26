// Package web serves PocketFlow's embedded, offline browser interface.
package web

import (
	"bytes"
	"embed"
	"io/fs"
	"mime"
	"net/http"
	"path"
	"strconv"
	"strings"
	"time"
)

//go:embed index.html app.js i18n.js style.css logo.svg desktop.svg interface.svg ui styles pdf
var assets embed.FS

// ServeAsset writes the frontend response if the URL belongs to the embedded site.
// Keep the PDF runtime cacheable but revalidated after an application update.
func ServeAsset(w http.ResponseWriter, r *http.Request) bool {
	name := strings.TrimPrefix(r.URL.Path, "/")
	if name == "" {
		name = "index.html"
	}
	pdf := strings.HasPrefix(name, "pdf/")
	if !pdf {
		if info, err := fs.Stat(assets, name); err != nil || info.IsDir() {
			return false
		}
	}
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		w.WriteHeader(http.StatusMethodNotAllowed)
		return true
	}
	body, err := assets.ReadFile(name)
	if err != nil {
		http.NotFound(w, r)
		return true
	}
	w.Header().Set("Content-Type", contentType(name))
	if pdf {
		w.Header().Set("Cache-Control", "private, no-cache")
		http.ServeContent(w, r, path.Base(name), time.Time{}, bytes.NewReader(body))
		return true
	}
	w.Header().Set("X-Frame-Options", "DENY")
	w.Header().Set("Content-Length", strconv.Itoa(len(body)))
	if r.Method == http.MethodGet {
		_, _ = w.Write(body)
	}
	return true
}

func contentType(name string) string {
	ext := path.Ext(name)
	switch ext {
	case ".js", ".mjs":
		return "text/javascript; charset=utf-8"
	case ".css":
		return "text/css; charset=utf-8"
	case ".html":
		return "text/html; charset=utf-8"
	case ".svg":
		return "image/svg+xml"
	case ".wasm":
		return "application/wasm"
	}
	if t := mime.TypeByExtension(ext); t != "" {
		return t
	}
	return "application/octet-stream"
}
