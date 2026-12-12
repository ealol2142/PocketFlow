// Command worker owns the network session separately from the InkView process.
package main

import (
	"flag"
	"fmt"
	"io"
	"os"
	"strings"
	"time"

	"github.com/ealol2142/PocketFlow"
)

func main() {
	libraryScan := flag.Bool("library-scan", false, "refresh the PocketBook library after publishing a book")
	fallback := flag.Bool("recovery", false, "use the stock reader to display connection details for 15 minutes")
	card := flag.String("card", "", "write a recovery connection card as an EPUB")
	flag.Parse()
	if *libraryScan {
		if err := pocketflow.RunLibraryScan(); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		return
	}
	session, err := pocketflow.StartDevice()
	if err != nil {
		fmt.Printf("ERR %s\n", strings.NewReplacer("\r", " ", "\n", " ").Replace(err.Error()))
		os.Exit(1)
	}
	if err := connectionCard(session.URL, os.Getenv("POCKETFLOW_QR"), *card); err != nil {
		fmt.Fprintln(os.Stderr, "Не удалось создать QR-код:", err)
	}
	serve(session, *fallback, os.Stdin, os.Stdout, 15*time.Minute)
}

func serve(session *pocketflow.Session, fallback bool, control io.Reader, output io.Writer, lifetime time.Duration) {
	defer session.Close()
	if _, err := fmt.Fprintf(output, "READY %s\n", session.URL); err != nil {
		return
	}
	if fallback {
		timer := time.NewTimer(lifetime)
		defer timer.Stop()
		select {
		case <-timer.C:
		case <-session.StopRequested:
		}
		return
	}
	done := make(chan struct{})
	go func() { _, _ = io.Copy(io.Discard, control); close(done) }()
	select {
	case <-done:
	case <-session.StopRequested:
	}
}
