// Command worker owns the network session separately from the InkView process.
package main

import (
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"strings"
	"time"

	"github.com/ealol2142/PocketFlow"
	"github.com/ealol2142/PocketFlow/internal/reader"
)

const recoveryMinutes = 15

func main() {
	icon := flag.String("desktop-icon", "", "install or restore the PocketFlow menu icon locally")
	libraryScan := flag.Bool("library-scan", false, "refresh the PocketBook library after publishing a book")
	fallback := flag.Bool("recovery", false, fmt.Sprintf("use the stock reader to display connection details for %d minutes", recoveryMinutes))
	card := flag.String("card", "", "write a recovery connection card as an EPUB")
	flag.Parse()
	if *icon != "" {
		root, err := os.OpenRoot(reader.StorageRoot)
		if err == nil {
			err = changeIcon(root, *icon)
			root.Close()
		}
		if err != nil {
			fmt.Println("PocketFlow\n\nНе удалось изменить значок.\nCould not change the menu icon.")
			fmt.Println(err)
			os.Exit(1)
		}
		fmt.Println("PocketFlow\n\nМеню обновлено. Перезагрузите PocketBook.\nMenu updated. Restart your PocketBook.")
		return
	}
	if *libraryScan {
		if err := pocketflow.RunLibraryScan(); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		return
	}
	if root, err := os.OpenRoot(reader.StorageRoot); err == nil {
		os.Setenv("POCKETFLOW_ICON_STATE", startMenu(root, os.Getenv("POCKETFLOW_SETUP_MENU") == "1"))
		root.Close()
	}
	session, err := pocketflow.StartDevice()
	if err != nil {
		fmt.Println(startupError(err))
		os.Exit(1)
	}
	if err := connectionCard(session.URL, os.Getenv("POCKETFLOW_QR"), *card); err != nil {
		fmt.Fprintln(os.Stderr, "Не удалось создать QR-код:", err)
	}
	serve(session, *fallback, os.Stdin, os.Stdout, recoveryMinutes*time.Minute)
}

// UI and recovery shell read one line. Only the status token controls retries.
func startupError(err error) string {
	if errors.Is(err, reader.ErrNoAddress) {
		if os.Getenv("POCKETFLOW_LANG") == "ru" {
			return "RETRY Подключите PocketBook к Wi-Fi"
		}
		return "RETRY Connect your PocketBook to Wi-Fi"
	}
	return "ERR " + strings.NewReplacer("\r", " ", "\n", " ").Replace(err.Error())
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
	go func() {
		_, _ = io.Copy(io.Discard, control)
		close(done)
	}()
	select {
	case <-done:
	case <-session.StopRequested:
	}
}
