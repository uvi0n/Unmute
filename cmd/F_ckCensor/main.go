package main

import (
	_ "embed"
	"github.com/uvi0n/Unmute/internal/launch"
	"os"
	"strings"
)

const version = "v2.6.2"
const identity = "Unmute/Windows-x64/" + version + ";stable"

//go:embed NOTICES.txt
var notices []byte

func main() {
	if len(os.Args) == 2 && os.Args[1] == "--licenses" {
		_, _ = os.Stdout.Write(notices)
		return
	}

	launch.Run(launch.Options{Version: strings.TrimSuffix(strings.TrimPrefix(identity, "Unmute/Windows-x64/"), ";stable")})
}
