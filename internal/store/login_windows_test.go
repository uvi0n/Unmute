package store

import "testing"

func TestLoginPlayers(t *testing.T) {
	t.Setenv("LOCALAPPDATA", t.TempDir())
	st := Open()
	st.WindowsStartup(false)
	if !Open().Settings().Autostart {
		t.Fatal("new install")
	}
	for _, row := range []struct {
		mode   string
		ym, sp bool
	}{{"spotify", false, true}, {"yandex", true, false}, {"off", false, false}, {"both", true, true}, {"", false, true}} {
		st.UpdateSettings(func(c *Settings) { c.LoginPlayers = row.mode; c.SpotifyAuto = true; c.Enabled = false })
		st.WindowsStartup(false)
		if st.Settings().Enabled || !st.Settings().SpotifyAuto {
			t.Fatal("manual launch")
		}
		st.WindowsStartup(true)
		c := Open().Settings()
		if c.Enabled != row.ym || c.SpotifyAuto != row.sp || c.LoginPlayers != row.mode {
			t.Fatal(row.mode)
		}
	}
	st.UpdateSettings(func(c *Settings) { c.LoginPlayers = "both"; c.Autostart = false; c.Enabled = false })
	st.WindowsStartup(true)
	if st.Settings().Enabled || st.Settings().Autostart {
		t.Fatal("autostart disabled")
	}
}
