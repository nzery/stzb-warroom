//go:build !windows

package main

import (
	"fmt"
	"os"
)

func main() {
	fmt.Fprintln(os.Stderr, "stzb-window native shell is Windows-only; cross-compile with GOOS=windows GOARCH=amd64")
	os.Exit(1)
}
