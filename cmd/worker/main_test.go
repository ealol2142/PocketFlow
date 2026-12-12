package main

import (
	"bufio"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/ealol2142/PocketFlow"
)

// Exercise the listener and the handshake used by the native UI and stock reader.
func TestWorkerLifetime(t *testing.T) {
	for _, mode := range []string{"ui-closed", "recovery-timeout", "browser-stop"} {
		t.Run(mode, func(t *testing.T) {
			sess, err := pocketflow.Start(t.TempDir(), "127.0.0.1:0")
			if err != nil {
				t.Fatal(err)
			}
			control, hold := io.Pipe()
			defer hold.Close()
			info, output := io.Pipe()
			defer info.Close()
			done := make(chan struct{})
			go func() { serve(sess, mode != "ui-closed", control, output, 2*time.Second); output.Close(); close(done) }()
			line, err := bufio.NewReader(info).ReadString('\n')
			if err != nil || line != fmt.Sprintf("READY %s\n", sess.URL) {
				t.Fatal(line, err)
			}
			client := &http.Client{Timeout: time.Second}
			if mode == "ui-closed" {
				hold.Close()
			}
			if mode == "browser-stop" {
				resp, err := client.Post(sess.URL+"/api/stop", "application/json", strings.NewReader(`{"confirmed":true}`))
				if err != nil {
					t.Fatal(err)
				}
				resp.Body.Close()
				if resp.StatusCode != 200 {
					t.Fatal(resp.StatusCode)
				}
			}
			select {
			case <-done:
			case <-time.After(4 * time.Second):
				t.Fatal("server did not stop")
			}
			if resp, e := client.Get(sess.URL + "/"); e == nil {
				resp.Body.Close()
				t.Fatal("listener remained open")
			}
		})
	}
}
