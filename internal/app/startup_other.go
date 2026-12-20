//go:build !windows

package app

func (a *App) StartupRepairNeeded() bool { return a.Settings().Enabled && PatchProblem(a.PatchState()) }

func spotifyLegacyActive() bool { return false }
