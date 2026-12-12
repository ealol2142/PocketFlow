package pocketflow

import (
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"
)

func fakeLibraryScanner(t *testing.T, script string) (string, string) {
	t.Helper()
	dir := t.TempDir()
	path := filepath.Join(dir, "fake-scanner")
	if err := os.WriteFile(path, []byte("#!/bin/sh\ncd \"$(dirname \"$0\")\" || exit 1\n"+script), 0700); err != nil {
		t.Fatal(err)
	}
	return path, dir
}

func waitForScan(t *testing.T, condition func() bool) {
	t.Helper()
	for deadline := time.Now().Add(8 * time.Second); time.Now().Before(deadline); {
		if condition() {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("timed out waiting for scanner")
}

func TestFirmwareScanStopsItsChildOnMarkerOrTimeout(t *testing.T) {
	for _, tc := range []struct {
		name   string
		output string
		wantOK bool
	}{
		{"split marker on stdout", "printf 'Scan fi'; sleep 0.04; printf 'nished'", true},
		{"split marker on stderr", "printf 'Scan' >&2; sleep 0.04; printf ' finished' >&2", true},
		{"ignores termination after marker", "trap '' TERM; printf 'Scan finished'", true},
		{"partial marker times out", "printf 'Scan almost finished'", false},
		{"clean exit without marker", "exit 0", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			path, dir := fakeLibraryScanner(t, "echo $$ > pid\n"+tc.output+"\nexec sleep 90\n")
			err := runFirmwareScan(path, 500*time.Millisecond)
			if (err == nil) != tc.wantOK {
				t.Fatalf("unexpected result: %v", err)
			}
			raw, err := os.ReadFile(filepath.Join(dir, "pid"))
			if err != nil {
				t.Fatal(err)
			}
			pid, err := strconv.Atoi(strings.TrimSpace(string(raw)))
			if err != nil {
				t.Fatal(err)
			}
			if err := syscall.Kill(pid, 0); !errors.Is(err, syscall.ESRCH) {
				t.Fatalf("scanner PID %d still exists: %v", pid, err)
			}
		})
	}
}

func testLibraryScanner(dir string) *libraryScanner {
	return &libraryScanner{
		dir: dir, program: filepath.Join(dir, "fake-scanner"),
		helper:   []string{os.Args[0], "-test.run=^TestLibraryScanChild$", "--", "supervise", dir},
		debounce: 200 * time.Millisecond, timeout: 5 * time.Second,
	}
}

// Both roles run in fresh processes, just as the device UI launches its worker
// and the worker launches the detached supervisor.
func TestLibraryScanChild(t *testing.T) {
	args := os.Args
	if len(args) < 3 || args[len(args)-3] != "--" {
		return
	}
	s := testLibraryScanner(args[len(args)-1])
	switch args[len(args)-2] {
	case "supervise":
		if err := s.supervise(); err != nil {
			t.Fatal(err)
		}
	case "request":
		for i := 0; i < 5; i++ {
			s.request()
		}
		s.close()
	}
}

func TestLibraryScanSurvivesWorkerExitAndCoalescesRequests(t *testing.T) {
	_, dir := fakeLibraryScanner(t, `
echo $$ >> starts
while [ ! -e release ]; do sleep 0.03; done
printf 'Scan finished\n'
exec sleep 90
`)
	s := testLibraryScanner(dir)
	if status := s.status(); status != "idle" {
		t.Fatalf("initial status = %s", status)
	}
	// The first worker exits before the debounce interval ends.
	worker := exec.Command(os.Args[0], "-test.run=^TestLibraryScanChild$", "--", "request", dir)
	worker.Env = append(os.Environ(), "GORACE=atexit_sleep_ms=0")
	if output, err := worker.CombinedOutput(); err != nil {
		t.Fatalf("first worker: %v: %s", err, output)
	}
	// A second session may start on the device while that request is in flight.
	starts := func() int {
		data, _ := os.ReadFile(filepath.Join(dir, "starts"))
		return len(strings.Fields(string(data)))
	}
	waitForScan(t, func() bool { return s.status() == "running" && starts() == 1 })
	for i := 0; i < 5; i++ {
		s.request()
	}
	s.close()
	if err := os.WriteFile(filepath.Join(dir, "release"), nil, 0600); err != nil {
		t.Fatal(err)
	}
	waitForScan(t, func() bool { return s.status() == "done" })
	if n := starts(); n != 2 {
		t.Fatalf("got %d scanner starts, want 2", n)
	}
}

func TestLibraryScanFailedHelperCanRetry(t *testing.T) {
	_, dir := fakeLibraryScanner(t, "echo 'Scan finished'\n")
	s := testLibraryScanner(dir)
	good := s.helper
	s.helper = []string{filepath.Join(dir, "no-such-helper")}
	s.request()
	if status := s.status(); status != "error" {
		t.Fatalf("launch failure status = %s", status)
	}
	s.helper = good
	s.request()
	waitForScan(t, func() bool { return s.status() == "done" })
}

func TestLibraryScanAbandonedQueueBecomesRetryable(t *testing.T) {
	_, dir := fakeLibraryScanner(t, "echo 'Scan finished'\n")
	s := testLibraryScanner(dir)
	good := s.helper
	s.helper = []string{"/usr/bin/true"}
	s.request()
	waitForScan(t, func() bool { return s.status() == "error" })
	s.helper = good
	s.request()
	waitForScan(t, func() bool { return s.status() == "done" })
}

func TestUnavailableLibraryScanner(t *testing.T) {
	var s *libraryScanner
	s.request()
	s.close()
	if s.status() != "unavailable" {
		t.Fatal("missing scanner was reported available")
	}
}
