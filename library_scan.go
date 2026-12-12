package pocketflow

import (
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"time"
)

type libraryScanner struct {
	program  string
	dir      string
	helper   []string
	debounce time.Duration
	timeout  time.Duration
}

func newLibraryScanner() *libraryScanner {
	for _, program := range []string{"/ebrmain/bin/scanner.app", "/ebrmain/cramfs/bin/scanner.app"} {
		if st, err := os.Stat(program); err == nil && st.Mode().IsRegular() && syscall.Access(program, 1) == nil {
			return &libraryScanner{
				program: program, dir: "/tmp/pocketflow-library-scan",
				helper: []string{"/proc/self/exe", "-library-scan"}, debounce: 1200 * time.Millisecond, timeout: 2 * time.Minute,
			}
		}
	}
	return nil
}

const (
	scanQueued  byte = 'q'
	scanRunning byte = 'r'
	scanDone    byte = 'd'
	scanError   byte = 'e'
)

func scanLock(f *os.File, how int) error {
	for {
		err := syscall.Flock(int(f.Fd()), how)
		if err != syscall.EINTR {
			return err
		}
	}
}

// The state file has a single byte. Its short-lived lock orders a save against
// the beginning and end of a scan, even across separate UI sessions.
func (s *libraryScanner) withState(fn func(*os.File) error) error {
	if err := os.MkdirAll(s.dir, 0700); err != nil {
		return err
	}
	f, err := os.OpenFile(filepath.Join(s.dir, "state"), os.O_RDWR|os.O_CREATE, 0600)
	if err != nil {
		return err
	}
	defer f.Close()
	if err := scanLock(f, syscall.LOCK_EX); err != nil {
		return err
	}
	return fn(f)
}

func writeScanState(f *os.File, value byte) error {
	_, err := f.WriteAt([]byte{value}, 0)
	return err
}

func readScanState(f *os.File) (byte, error) {
	var state [1]byte
	_, err := f.ReadAt(state[:], 0)
	return state[0], err
}

func (s *libraryScanner) claim() (*os.File, error) {
	owner, err := os.OpenFile(filepath.Join(s.dir, "owner"), os.O_RDWR|os.O_CREATE, 0600)
	if err != nil {
		return nil, err
	}
	if err := scanLock(owner, syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		owner.Close()
		return nil, err
	}
	return owner, nil
}

func (s *libraryScanner) status() string {
	if s == nil {
		return "unavailable"
	}
	var state byte
	err := s.withState(func(f *os.File) error {
		var err error
		state, err = readScanState(f)
		if errors.Is(err, io.EOF) {
			return nil
		}
		if err != nil || (state != scanQueued && state != scanRunning) {
			return err
		}
		// A supervisor that died before recording its result drops its lock.
		// Make its stale busy status retryable, including after a UI restart.
		owner, err := s.claim()
		if errors.Is(err, syscall.EWOULDBLOCK) {
			return nil
		}
		if err != nil {
			return err
		}
		defer owner.Close()
		state = scanError
		return writeScanState(f, state)
	})
	if err != nil {
		return "error"
	}
	switch state {
	case 0:
		return "idle"
	case scanQueued:
		return "queued"
	case scanRunning:
		return "running"
	case scanDone:
		return "done"
	default:
		return "error"
	}
}

func (s *libraryScanner) request() {
	if s == nil {
		return
	}
	_ = s.withState(func(state *os.File) error {
		if err := writeScanState(state, scanQueued); err != nil {
			return err
		}
		owner, err := s.claim()
		if errors.Is(err, syscall.EWOULDBLOCK) {
			return nil // The current supervisor will consume this request.
		}
		if err != nil {
			return writeScanState(state, scanError)
		}
		defer owner.Close()

		cmd := exec.Command(s.helper[0], s.helper[1:]...)
		cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
		// The supervisor inherits ownership on fd 3. The worker can disappear
		// immediately after Start returns, including during the debounce.
		cmd.ExtraFiles = []*os.File{owner}
		if err := cmd.Start(); err != nil {
			return writeScanState(state, scanError)
		}
		go cmd.Wait()
		return nil
	})
}

// Work is handed off synchronously by request. The supervisor has its own
// session and no dependency on the worker's stdin, stdout or storage handle.
func (s *libraryScanner) close() {}

// RunLibraryScan is the worker's -library-scan entry point on PocketBook.
func RunLibraryScan() error {
	s := newLibraryScanner()
	if s == nil {
		return errors.New("firmware library scanner unavailable")
	}
	return s.supervise()
}

func (s *libraryScanner) supervise() error {
	owner := os.NewFile(3, "scanner ownership")
	if owner == nil {
		return errors.New("missing library scanner ownership")
	}
	defer owner.Close()
	syscall.CloseOnExec(3)
	own, err := owner.Stat()
	if err != nil {
		return err
	}
	expected, err := os.Stat(filepath.Join(s.dir, "owner"))
	if err != nil || !os.SameFile(own, expected) {
		return errors.New("invalid library scanner ownership")
	}
	if err := scanLock(owner, syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		return err
	}
	for {
		time.Sleep(s.debounce)
		if err := s.withState(func(f *os.File) error { return writeScanState(f, scanRunning) }); err != nil {
			return err
		}
		scanErr := runFirmwareScan(s.program, s.timeout)
		var again bool
		err := s.withState(func(f *os.File) error {
			state, err := readScanState(f)
			if err != nil {
				return err
			}
			again = state == scanQueued
			if again {
				return nil
			}
			// Release ownership under the state lock so a concurrent request
			// either gets picked up here or starts a fresh supervisor.
			defer owner.Close()
			if scanErr != nil {
				return writeScanState(f, scanError)
			}
			return writeScanState(f, scanDone)
		})
		if err != nil {
			return err
		}
		if !again {
			return scanErr
		}
	}
}

const firmwareScanMarker = "Scan finished"

type scanOutput struct {
	matched  int
	finished chan struct{}
}

// Only the initial 'S' can start another match. Retain the prefix length
// between writes, even when the firmware logs a long line without a newline.
func (w *scanOutput) Write(p []byte) (int, error) {
	if w.matched == len(firmwareScanMarker) {
		return len(p), nil
	}
	for _, c := range p {
		if c == firmwareScanMarker[w.matched] {
			w.matched++
			if w.matched == len(firmwareScanMarker) {
				close(w.finished)
				break
			}
		} else if c == firmwareScanMarker[0] {
			w.matched = 1
		} else {
			w.matched = 0
		}
	}
	return len(p), nil
}

func runFirmwareScan(program string, timeout time.Duration) error {
	output := &scanOutput{finished: make(chan struct{})}
	cmd := exec.Command(program)
	// Sending both streams to the same writer makes os/exec use one pipe.
	cmd.Stdout, cmd.Stderr = output, output
	cmd.WaitDelay = time.Second
	if err := cmd.Start(); err != nil {
		return err
	}
	exited := make(chan error, 1)
	go func() { exited <- cmd.Wait() }()
	timer := time.NewTimer(timeout)
	defer timer.Stop()
	var result error
	select {
	case <-output.finished:
	case err := <-exited:
		select {
		case <-output.finished:
			return nil
		default:
			if err != nil {
				return fmt.Errorf("firmware scanner exited: %w", err)
			}
			return errors.New("firmware scanner exited before completion")
		}
	case <-timer.C:
		result = errors.New("firmware library scan timed out")
	}

	// Some firmware leaves the scanner alive after its completion line.
	// Signal only our direct child, and wait for it on every exit path.
	_ = cmd.Process.Signal(syscall.SIGTERM)
	select {
	case <-exited:
	case <-time.After(time.Second):
		_ = cmd.Process.Kill()
		<-exited
	}
	return result
}
