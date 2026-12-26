package reader

import (
	"bufio"
	"io"
	"io/fs"
	"os"
	"regexp"
	"strings"
)

type Model struct {
	Name, Code string
	Preview    bool
}

// InkView may return a code, a display name, or both, e.g. PocketBook 615 (PB615).
const modelCodePattern = `([0-9]{3,4}(?:[A-Z][A-Z0-9]{0,2})?(?:-[0-9]{1,2})?)`

var (
	modelNumber   = regexp.MustCompile(`(?i)^(?:Pocket(?:Book)?[ \t]*)?(?:PB)?` + modelCodePattern + `$`)
	firmwareModel = regexp.MustCompile(`(?i)^U` + modelCodePattern + `[.][0-9]+[.][0-9]+[.][0-9]+(?:$|[ \t])`)
	modelName     = regexp.MustCompile(`(?i)^PocketBook +[A-Z0-9][A-Z0-9 +()._-]{0,63}$`)
)

// The launcher shares a private per-run file with both normal and recovery workers.
// Only a model name and code are exposed by /api/status.
func readModel(path string) Model {
	data, err := os.ReadFile(path)
	if err != nil {
		return Model{}
	}
	_, info, ok := strings.Cut(string(data), "\n") // launcher language
	if !ok {
		return Model{}
	}
	model, rest, ok := strings.Cut(info, "\n")
	if !ok {
		return Model{}
	}
	firmware, _, _ := strings.Cut(rest, "\n")
	model = strings.TrimSpace(model)
	if i := strings.LastIndex(model, "("); i >= 0 && strings.HasSuffix(model, ")") {
		if match := modelNumber.FindStringSubmatch(strings.TrimSpace(model[i+1 : len(model)-1])); match != nil {
			return numberedReader(match[1])
		}
	}
	if match := modelNumber.FindStringSubmatch(model); match != nil {
		return numberedReader(match[1])
	}
	var r Model
	if match := firmwareModel.FindStringSubmatch(strings.TrimSpace(firmware)); match != nil {
		r = numberedReader(match[1])
	}
	if modelName.MatchString(model) && !strings.EqualFold(model, "PocketBook unknown") {
		r.Name = model
	}
	return r
}

// Some firmware builds omit the InkView model APIs. Only use the fixed system
// files on the reader, and never send raw configuration values to the browser.
func DetectModel(path string, system fs.FS) Model {
	r := readModel(path)
	if r.Code != "" {
		return r
	}
	for _, name := range []string{"var/run/device.cfg", "ebrmain/config/device.cfg", "ebrmain/.version"} {
		file, err := system.Open(name)
		if err != nil {
			continue
		}
		number := systemModelNumber(file)
		file.Close()
		if number != "" {
			detected := numberedReader(number)
			if r.Name != "" {
				detected.Name = r.Name
			}
			return detected
		}
	}
	return r
}

func systemModelNumber(file io.Reader) string {
	scanner := bufio.NewScanner(io.LimitReader(file, 32<<10))
	for scanner.Scan() {
		line := strings.TrimSpace(strings.TrimPrefix(scanner.Text(), "\ufeff"))
		key, value, ok := strings.Cut(line, "=")
		if !ok {
			if match := firmwareModel.FindStringSubmatch(line); match != nil {
				return match[1]
			}
			continue
		}
		value = strings.Trim(strings.TrimSpace(value), "\"'")
		switch strings.ToLower(strings.TrimSpace(key)) {
		case "model", "variant":
			if match := modelNumber.FindStringSubmatch(strings.TrimPrefix(value, "U")); match != nil {
				return match[1]
			}
		case "ver", "version":
			if match := firmwareModel.FindStringSubmatch(value); match != nil {
				return match[1]
			}
		}
	}
	return ""
}

// Firmware codes whose marketed names differ from the numeric fallback.
var modelNames = map[string]string{"740-2": "PocketBook 740 Pro"}

func numberedReader(number string) Model {
	number = strings.ToUpper(number)
	name := "PocketBook " + number
	if displayName, ok := modelNames[number]; ok {
		name = displayName
	}
	return Model{Name: name, Code: "PB" + number}
}
