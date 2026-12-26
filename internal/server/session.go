// Package server owns one file-sharing session and its HTTP and WebDAV handlers.
package server

import (
	"net"
	"net/http"
	"os"
	"sync"
	"time"

	"github.com/ealol2142/PocketFlow/internal/catalog"
	"github.com/ealol2142/PocketFlow/internal/reader"
	"golang.org/x/net/webdav"
)

// LibraryIndex queues a firmware scan when the server publishes a book.
type LibraryIndex interface {
	Request()
	Status() string
}

// Config records the device capabilities for one session. A nil Scanner
// denotes a desktop preview or a firmware without a library service.
type Config struct {
	Version string
	Model   reader.Model
	Scanner LibraryIndex
}

type Session struct {
	StopRequested <-chan struct{}
	URL           string
	server        *http.Server
	shelf         *shelf
}

// Close waits for file operations to finish before releasing the volume.
func (s *Session) Close() {
	_ = s.server.Close()
	s.shelf.requests.Lock()
	defer s.shelf.requests.Unlock()
	_ = s.shelf.root.Close()
}

func Listen(dir, addr string, cfg Config) (*Session, error) {
	root, err := os.OpenRoot(dir)
	if err != nil {
		return nil, err
	}
	listener, err := net.Listen("tcp4", addr)
	if err != nil {
		_ = root.Close()
		return nil, err
	}
	s := &shelf{
		reader: cfg.Model, version: cfg.Version, scanner: cfg.Scanner,
		stop: make(chan struct{}), root: root, host: listener.Addr().String(),
		started: time.Now(), catalog: &catalog.Client{Version: cfg.Version},
	}
	s.dav = &webdav.Handler{Prefix: davPrefix, FileSystem: davVolume{s}, LockSystem: webdav.NewMemLS()}
	srv := &http.Server{
		Handler:           s,
		ReadHeaderTimeout: 12 * time.Second,
		IdleTimeout:       90 * time.Second,
		MaxHeaderBytes:    64 << 10,
	}
	go srv.Serve(listener)
	return &Session{StopRequested: s.stop, URL: s.address(), server: srv, shelf: s}, nil
}

type shelf struct {
	reader   reader.Model
	version  string
	stop     chan struct{}
	stopOnce sync.Once
	requests sync.RWMutex
	root     *os.Root
	host     string
	started  time.Time
	dav      http.Handler
	mutation sync.Mutex
	catalog  *catalog.Client
	scanner  LibraryIndex
}

func (s *shelf) address() string { return "http://" + s.host }
