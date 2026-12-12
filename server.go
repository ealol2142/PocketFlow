// Package pocketflow serves a user-selected storage volume over a local connection.
package pocketflow

import (
	"bytes"
	"embed"
	"encoding/json"
	"errors"
	"io/fs"
	"mime"
	"net"
	"net/http"
	"net/url"
	"os"
	"path"
	"strconv"
	"strings"
	"sync"
	"time"

	"golang.org/x/net/webdav"
)

//go:embed web/index.html web/app.js web/i18n.js web/logo.svg web/desktop.svg web/interface.svg web/style.css web/pdf
var website embed.FS

const version = "1.2.1"

var assetTypes = map[string]string{
	"/desktop.svg":   "image/svg+xml",
	"/interface.svg": "image/svg+xml",
	"/index.html":    "text/html; charset=utf-8",
	"/app.js":        "text/javascript; charset=utf-8",
	"/i18n.js":       "text/javascript; charset=utf-8",
	"/style.css":     "text/css; charset=utf-8",
	"/logo.svg":      "image/svg+xml",
}

type Session struct {
	StopRequested <-chan struct{}
	URL           string
	server        *http.Server
	requests      *sync.RWMutex
	root          *os.Root
	scanner       *libraryScanner
}

func (s *Session) Close() {
	_ = s.server.Close()
	s.requests.Lock()
	defer s.requests.Unlock()
	_ = s.root.Close()
	if s.scanner != nil {
		s.scanner.close()
	}
}

func localIP() (string, error) {
	ifaces, err := net.Interfaces()
	if err != nil {
		return "", err
	}
	var fallback string
	for _, nic := range ifaces {
		if nic.Flags&net.FlagUp == 0 || nic.Flags&net.FlagLoopback != 0 {
			continue
		}
		addrs, _ := nic.Addrs()
		for _, addr := range addrs {
			ip, _, e := net.ParseCIDR(addr.String())
			if e != nil || ip.To4() == nil || !ip.IsGlobalUnicast() {
				continue
			}
			if strings.HasPrefix(nic.Name, "wl") || strings.HasPrefix(nic.Name, "mlan") {
				return ip.String(), nil
			}
			if fallback == "" {
				fallback = ip.String()
			}
		}
	}
	if fallback == "" {
		if os.Getenv("POCKETFLOW_LANG") == "ru" {
			return "", errors.New("Подключите PocketBook к Wi-Fi")
		}
		return "", errors.New("Connect your PocketBook to Wi-Fi")
	}
	return fallback, nil
}

func StartDevice() (*Session, error) {
	ip, err := localIP()
	if err != nil {
		return nil, err
	}
	reader := detectReaderModel(os.Getenv("POCKETFLOW_DEVICE_FILE"), os.DirFS("/"))
	return start("/mnt/ext1", net.JoinHostPort(ip, "8787"), newLibraryScanner(), reader)
}

func Start(dir, addr string) (*Session, error) {
	return start(dir, addr, nil, readerModel{preview: true})
}

func start(dir, addr string, scanner *libraryScanner, reader readerModel) (*Session, error) {
	root, err := os.OpenRoot(dir)
	if err != nil {
		return nil, err
	}
	ln, err := net.Listen("tcp4", addr)
	if err != nil {
		root.Close()
		return nil, err
	}
	host := ln.Addr().String()
	stop := make(chan struct{})
	s := &shelf{reader: reader, stop: stop, root: root, host: host, started: time.Now(), catalog: &coverCatalog{}}
	if scanner != nil {
		s.scanner = scanner
	}
	dav := &webdav.Handler{Prefix: "/dav", FileSystem: davVolume{s}, LockSystem: webdav.NewMemLS()}
	s.dav = dav
	server := &http.Server{Handler: s, ReadHeaderTimeout: 12 * time.Second, IdleTimeout: 90 * time.Second, MaxHeaderBytes: 64 << 10}
	go server.Serve(ln)
	return &Session{StopRequested: stop, URL: "http://" + host, server: server, root: root, requests: &s.requests, scanner: scanner}, nil
}

type libraryIndex interface {
	request()
	status() string
}

type shelf struct {
	reader   readerModel
	stop     chan struct{}
	stopOnce sync.Once
	requests sync.RWMutex
	root     *os.Root
	host     string
	started  time.Time
	dav      http.Handler
	mutation sync.Mutex
	catalog  *coverCatalog
	scanner  libraryIndex
}

func sendJSON(w http.ResponseWriter, status int, data any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(data)
}

type problem struct {
	code    int
	message string
}

func (e problem) Error() string { return e.message }
func bad(msg string) error      { return problem{400, msg} }
func denied() error {
	return problem{403, "Эта папка недоступна через сеть"}
}
func fail(w http.ResponseWriter, err error) {
	code, msg := 500, "Не удалось выполнить операцию"
	var p problem
	var oversized *http.MaxBytesError
	switch {
	case errors.As(err, &p):
		code, msg = p.code, p.message
	case errors.As(err, &oversized):
		code, msg = 413, "Файл превышает допустимый размер"
	case errors.Is(err, fs.ErrNotExist):
		code, msg = 404, "Файл или папка не найдены"
	case errors.Is(err, fs.ErrExist):
		code, msg = 409, "Такое имя уже занято"
	case errors.Is(err, fs.ErrPermission):
		code, msg = 403, "Недостаточно прав для этой операции"
	default:
		msg = err.Error()
	}
	sendJSON(w, code, map[string]string{"error": msg})
}
func decode(w http.ResponseWriter, r *http.Request, v any) error {
	if !strings.HasPrefix(r.Header.Get("Content-Type"), "application/json") {
		return bad("Ожидался JSON")
	}
	r.Body = http.MaxBytesReader(w, r.Body, 1<<20)
	if json.NewDecoder(r.Body).Decode(v) != nil {
		return bad("Некорректный JSON")
	}
	return nil
}
func (s *shelf) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	s.requests.RLock()
	defer s.requests.RUnlock()
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Referrer-Policy", "no-referrer")
	w.Header().Set("Cache-Control", "no-store")
	if !strings.EqualFold(r.Host, s.host) {
		fail(w, problem{403, "Откройте адрес, указанный на читалке"})
		return
	}
	route := r.URL.Path
	if origin := r.Header.Get("Origin"); origin != "" && origin != "http://"+s.host {
		fail(w, denied())
		return
	}
	if r.Header.Get("Sec-Fetch-Site") == "cross-site" && r.Method != "GET" && r.Method != "HEAD" {
		fail(w, denied())
		return
	}
	if strings.HasPrefix(route, "/pdf/") {
		if r.Method != "GET" && r.Method != "HEAD" {
			w.WriteHeader(405)
			return
		}
		if !fs.ValidPath(strings.TrimPrefix(route, "/")) {
			http.NotFound(w, r)
			return
		}
		body, e := website.ReadFile("web" + route)
		if e != nil {
			http.NotFound(w, r)
			return
		}
		ext := path.Ext(route)
		mimeType := mime.TypeByExtension(ext)
		switch ext {
		case ".mjs", ".js":
			mimeType = "text/javascript; charset=utf-8"
		case ".wasm":
			mimeType = "application/wasm"
		}
		if mimeType == "" {
			mimeType = "application/octet-stream"
		}
		w.Header().Set("Content-Type", mimeType)
		w.Header().Set("Cache-Control", "private, no-cache")
		http.ServeContent(w, r, path.Base(route), time.Time{}, bytes.NewReader(body))
		return
	}
	if route == "/" {
		route = "/index.html"
	}
	if contentType, ok := assetTypes[route]; ok {
		if r.Method != "GET" && r.Method != "HEAD" {
			w.WriteHeader(405)
			return
		}
		b, err := website.ReadFile("web" + route)
		if err != nil {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", contentType)
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Content-Length", strconv.Itoa(len(b)))
		if r.Method == "GET" {
			_, _ = w.Write(b)
		}
		return
	}
	if route == "/dav" || strings.HasPrefix(route, "/dav/") {
		s.serveDAV(w, r)
		return
	}
	var e error
	switch r.Method + " " + route {
	case "POST /api/stop":
		var confirm struct{ Confirmed bool }
		if e = decode(w, r, &confirm); e == nil {
			if !confirm.Confirmed {
				e = bad("Подтвердите остановку сервера")
				break
			}
			sendJSON(w, 200, map[string]bool{"ok": true})
			if f, ok := w.(http.Flusher); ok {
				f.Flush()
			}
			s.stopOnce.Do(func() { close(s.stop) })
		}
	case "GET /api/status":
		sendJSON(w, 200, map[string]any{
			"iconState": os.Getenv("POCKETFLOW_ICON_STATE"),
			"name":      "PocketFlow", "version": version, "address": "http://" + s.host,
			"model": s.reader.name, "modelCode": s.reader.code, "preview": s.reader.preview,
			"storage": s.storage(), "uptime": int(time.Since(s.started).Seconds()),
		})
	case "GET /api/library", "POST /api/library":
		if r.Method == http.MethodPost {
			var input struct{}
			if e = decode(w, r, &input); e != nil {
				break
			}
			if s.scanner == nil {
				e = problem{503, "Сканер библиотеки PocketBook недоступен"}
				break
			}
			s.scanner.request()
		}
		status := "unavailable"
		if s.scanner != nil {
			status = s.scanner.status()
		}
		sendJSON(w, 200, map[string]string{"status": status})
	case "GET /api/files":
		e = s.list(w, r)
	case "GET /download", "HEAD /download":
		e = s.download(w, r)
	case "GET /api/covers":
		e = s.coverChoices(w, r)
	case "GET /api/cover-thumbnail":
		e = s.coverThumbnail(w, r)
	case "GET /api/epub/image":
		e = s.previewImage(w, r)
	case "GET /api/epub":
		e = s.inspect(w, r)
	case "POST /api/zip":
		e = s.archive(w, r)
	case "POST /api/mkdir", "POST /api/rename", "POST /api/move", "POST /api/delete", "POST /api/upload", "POST /api/prepare", "POST /api/epub":
		s.mutation.Lock()
		defer s.mutation.Unlock()
		switch route {
		case "/api/prepare":
			e = s.prepare(w, r)
		case "/api/upload":
			e = s.upload(w, r)
		case "/api/epub":
			e = s.adapt(w, r)
		default:
			e = s.change(w, r)
		}
	default:
		e = problem{404, "Адрес не найден"}
	}
	if e != nil {
		fail(w, e)
	}
}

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
		if !strings.HasPrefix(u.Path, "/dav/") {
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
