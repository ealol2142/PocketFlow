// Package pocketflow serves a user-selected storage volume over a local connection.
package pocketflow

import (
	"net"
	"os"

	"github.com/ealol2142/PocketFlow/internal/reader"
	"github.com/ealol2142/PocketFlow/internal/server"
)

const version = "1.5.1-local"

// Session is the running file server shared by the device and desktop preview.
type Session = server.Session

// Start serves a local directory without exposing the host's device settings.
func Start(dir, addr string) (*Session, error) {
	return server.Listen(dir, addr, server.Config{
		Version: version, Model: reader.Model{Preview: true},
	})
}

// StartDevice uses the reader's Wi-Fi address, internal volume and library service.
func StartDevice() (*Session, error) {
	ip, err := reader.LocalIP()
	if err != nil {
		return nil, err
	}
	cfg := server.Config{Version: version, Model: reader.DetectModel(os.Getenv("POCKETFLOW_DEVICE_FILE"), os.DirFS("/"))}
	if scanner := reader.NewScanner(); scanner != nil {
		cfg.Scanner = scanner
	}
	return server.Listen(reader.StorageRoot, net.JoinHostPort(ip, reader.Port), cfg)
}

// RunLibraryScan is the worker's -library-scan entry point.
func RunLibraryScan() error { return reader.RunLibraryScan() }
