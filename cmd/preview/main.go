// Command preview runs PocketFlow against a directory on a computer.
package main

import (
	"flag"
	"fmt"
	"log"
	"os"
	"os/signal"
	"syscall"

	"github.com/ealol2142/PocketFlow"
)

func main() {
	folder := flag.String("root", "", "Directory containing the test books")
	addr := flag.String("bind", "127.0.0.1:0", "Local listen address")
	flag.Parse()
	if *folder == "" {
		log.Fatal("set -root to a directory containing books")
	}
	s, e := pocketflow.Start(*folder, *addr)
	if e != nil {
		log.Fatal(e)
	}
	defer s.Close()
	fmt.Println(s.URL)
	done := make(chan os.Signal, 1)
	signal.Notify(done, os.Interrupt, syscall.SIGTERM)
	select {
	case <-done:
	case <-s.StopRequested:
	}
}
