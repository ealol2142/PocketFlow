package main

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

const desktopFixture = `{
 "version":"5", "other":"keep",
 "applications":{"_comment":["unchanged"],"U_notes":{"path":"other.app"}},
 "view":{"groups":[{"title":"@Games","apps":[]},{"title":"@General","sort":"fixed","apps":["PB_Library","U_notes"]}]}
}`

func iconFixture(t *testing.T, config string) *os.Root {
	t.Helper()
	root, err := os.OpenRoot(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { root.Close() })
	for _, name := range []string{"applications", "system/config/desktop"} {
		if err := root.MkdirAll(name, 0755); err != nil {
			t.Fatal(err)
		}
	}
	if err := root.WriteFile("applications/PocketFlow.app", []byte("app"), 0755); err != nil {
		t.Fatal(err)
	}
	if err := root.WriteFile("system/config/desktop/view.json", []byte(config), 0644); err != nil {
		t.Fatal(err)
	}
	return root
}

func TestDesktopIcon(t *testing.T) {
	root := iconFixture(t, desktopFixture)
	const config = "system/config/desktop/view.json"
	for i := 0; i < 2; i++ {
		if err := changeIcon(root, "install"); err != nil {
			t.Fatal(err)
		}
	}
	raw, err := root.ReadFile(config)
	if err != nil {
		t.Fatal(err)
	}
	var cfg struct {
		Applications map[string]json.RawMessage
		View         struct{ Groups []struct{ Apps []string } }
	}
	if err := json.Unmarshal(raw, &cfg); err != nil {
		t.Fatal(err)
	}
	var entry map[string]string
	if err := json.Unmarshal(cfg.Applications["U_PocketFlow"], &entry); err != nil {
		t.Fatal(err)
	}
	group := cfg.View.Groups[1].Apps
	if entry["title"] != "PocketFlow" || entry["path"] != "/mnt/ext1/applications/PocketFlow.app" || len(group) != 3 || group[0] != "PB_Library" || group[1] != "U_notes" || group[2] != "U_PocketFlow" || len(cfg.View.Groups[0].Apps) != 0 || !bytes.Contains(raw, []byte(`"other":"keep"`)) {
		t.Fatal(string(raw))
	}
	var prev []byte
	for _, field := range []string{"icon", "focused_icon"} {
		path, err := filepath.Rel("/mnt/ext1", entry[field])
		if err != nil {
			t.Fatal(err)
		}
		bmp, err := root.ReadFile(path)
		if err != nil || len(bmp) < 1078 || string(bmp[:2]) != "BM" || binary.LittleEndian.Uint16(bmp[28:]) != 8 || binary.LittleEndian.Uint32(bmp[18:]) != 120 || binary.LittleEndian.Uint32(bmp[22:]) != 120 || bytes.Equal(prev, bmp) {
			t.Fatal(field, err)
		}
		prev = bmp
	}
	if err := changeIcon(root, "restore"); err != nil {
		t.Fatal(err)
	}
	before, err := root.ReadFile(config)
	if err != nil || string(before) != desktopFixture {
		t.Fatal("restore changed the original config")
	}
	if menuStatus(root) != "restored" {
		t.Fatal("restored menu was not detected")
	}
}

func TestMenuStatusIsReadOnly(t *testing.T) {
	root := iconFixture(t, desktopFixture)
	if got := menuStatus(root); got != "" {
		t.Fatalf("unexpected status %q", got)
	}
	if _, e := root.Lstat(viewBackup); !os.IsNotExist(e) {
		t.Fatal("regular launch should not create a menu backup")
	}
	if e := changeIcon(root, "install"); e != nil {
		t.Fatal(e)
	}
	if menuStatus(root) != "configured" {
		t.Fatal("missing installed entry")
	}
	before, err := root.ReadFile(viewFile)
	if err != nil {
		t.Fatal(err)
	}
	if err := root.Remove(iconFile); err != nil {
		t.Fatal(err)
	}
	if got := menuStatus(root); got != "missing" {
		t.Fatal(got)
	}
	if _, e := root.Lstat(iconFile); !os.IsNotExist(e) {
		t.Fatal("check must not recreate bitmap")
	}
	after, err := root.ReadFile(viewFile)
	if err != nil || !bytes.Equal(before, after) {
		t.Fatal("read-only check altered menu")
	}
	if err := changeIcon(root, "restore"); err != nil {
		t.Fatal(err)
	}
	if got := menuStatus(root); got != "restored" {
		t.Fatal(got)
	}
}

func TestDesktopIconPreservesPersonalSettings(t *testing.T) {
	for _, v := range []string{"invalid", `{"applications":{},"view":{}}`, `{"applications":{"U_PocketFlow":{"title":"My custom app"}},"view":{"groups":[{"title":"@General","apps":["a"]}]}}`} {
		root := iconFixture(t, v)
		if changeIcon(root, "install") == nil {
			t.Fatalf("accepted unsupported view %s", v)
		}
		if raw, err := root.ReadFile("system/config/desktop/view.json"); err != nil || string(raw) != v {
			t.Fatal("changed unsupported view")
		}
	}
	root := iconFixture(t, desktopFixture)
	if err := changeIcon(root, "install"); err != nil {
		t.Fatal(err)
	}
	if err := root.WriteFile("system/config/desktop/view.json", []byte("later change"), 0644); err != nil {
		t.Fatal(err)
	}
	if changeIcon(root, "restore") == nil {
		t.Fatal("overwrote newer settings")
	}
	if raw, _ := root.ReadFile("system/config/desktop/view.json"); string(raw) != "later change" {
		t.Fatal(string(raw))
	}
}

const servicesFixture = `{
 "version":"6", "applications":{"_comment":["keep"],"U_notes":{"path":"other.app"}},
 "view":{"groups":[{"title":"@General","sort":"fixed","apps":["PB_Library","U_notes"]},
 {"title":"@Services","sort":"title","apps":["PB_Dropbox","PB_Cloud","PB_SendToPB"]},
 {"title":"@Games","apps":[]}]}
}`

func TestServicesInstallAndUpgrade(t *testing.T) {
	for _, legacy := range []bool{false, true} {
		root := iconFixture(t, servicesFixture)
		if legacy {
			// This is the exact registration made by the previous General installer.
			old := strings.Replace(servicesFixture, `"U_notes"]`, `"U_notes","U_PocketFlow"]`, 1)
			old = strings.Replace(old, `"other.app"}}`, `"other.app"},"U_PocketFlow":{"path":"/mnt/ext1/applications/PocketFlow.app","title":"PocketFlow","icon":"/mnt/ext1/applications/icons/desktop_app_pocketflow.bmp","focused_icon":"/mnt/ext1/applications/icons/desktop_app_pocketflow_f.bmp"}}`, 1)
			if err := root.WriteFile(viewFile, []byte(old), 0644); err != nil {
				t.Fatal(err)
			}
			if err := root.WriteFile(viewBackup, []byte(servicesFixture), 0600); err != nil {
				t.Fatal(err)
			}
			if err := root.MkdirAll("applications/icons", 0755); err != nil {
				t.Fatal(err)
			}
			if err := root.WriteFile("applications/icons/desktop_app_pocketflow.bmp", []byte("previous"), 0644); err != nil {
				t.Fatal(err)
			}
		}
		if err := changeIcon(root, "install"); err != nil {
			t.Fatal(legacy, err)
		}
		updated, err := root.ReadFile(viewFile)
		if err != nil || !bytes.Contains(updated, []byte(`"PB_SendToPB","U_PocketFlow"]`)) || !bytes.Contains(updated, []byte(`"PB_Library","U_notes"]`)) || bytes.Count(updated, []byte(`"U_PocketFlow"`)) != 2 || !bytes.Contains(updated, []byte(iconFile)) {
			t.Fatal(legacy, err, string(updated))
		}
		if err := changeIcon(root, "install"); err != nil {
			t.Fatal(err)
		}
		again, _ := root.ReadFile(viewFile)
		if !bytes.Equal(updated, again) {
			t.Fatal("changed on repeated launch")
		}
		if legacy {
			old, _ := root.ReadFile("applications/icons/desktop_app_pocketflow.bmp")
			if string(old) != "previous" {
				t.Fatal("overwrote old artwork")
			}
		}
		if err := changeIcon(root, "restore"); err != nil {
			t.Fatal(err)
		}
		restored, _ := root.ReadFile(viewFile)
		if string(restored) != servicesFixture {
			t.Fatal("lost original menu")
		}
	}
}

func TestFirstLaunchAndRestore(t *testing.T) {
	root := iconFixture(t, servicesFixture)
	if got := startMenu(root, false); got != "" {
		t.Fatal(got)
	}
	if b, _ := root.ReadFile(viewFile); string(b) != servicesFixture {
		t.Fatal("alternate launch changed menu")
	}
	if got := startMenu(root, true); got != "restartServices" {
		t.Fatal(got)
	}
	if got := startMenu(root, true); got != "services" {
		t.Fatal(got)
	}
	if err := root.Remove(focusFile); err != nil {
		t.Fatal(err)
	}
	if got := startMenu(root, true); got != "restartServices" {
		t.Fatal("missing icon not restored", got)
	}
	if err := changeIcon(root, "restore"); err != nil {
		t.Fatal(err)
	}
	if got := startMenu(root, true); got != "restored" {
		t.Fatal(got)
	}
	if b, _ := root.ReadFile(viewFile); string(b) != servicesFixture {
		t.Fatal("restored menu was overwritten")
	}
	for _, bmp := range [][]byte{normalIcon, focusedIcon} {
		pixels := bmp[1078:]
		ink := 0
		for _, shade := range pixels {
			if shade < 150 {
				ink++
			}
		}
		if ink < 1000 || ink > 3000 || pixels[0] != 255 || pixels[len(pixels)-1] != 255 {
			t.Fatal("expected an outline on white", ink)
		}
	}
}
