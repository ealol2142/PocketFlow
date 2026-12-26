package reader

import (
	"errors"
	"fmt"
	"os/exec"
	"syscall"
	"time"
)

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
