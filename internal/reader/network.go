// Package reader isolates PocketBook firmware and network integration.
package reader

import (
	"errors"
	"net"
	"strings"
)

const (
	StorageRoot = "/mnt/ext1"
	Port        = "8787"
)

// ErrNoAddress means there is no usable local IPv4 address yet.
var ErrNoAddress = errors.New("no local IPv4 address")

// LocalIP prefers the wireless interface over other active IPv4 interfaces.
func LocalIP() (string, error) {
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
		return "", ErrNoAddress
	}
	return fallback, nil
}
