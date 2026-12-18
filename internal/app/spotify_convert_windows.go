//go:build windows

package app

import "os/exec"
import "syscall"

func hideConverter(cmd *exec.Cmd) { cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true} }
