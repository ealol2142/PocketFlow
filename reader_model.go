package pocketflow

import (
	"os"
	"regexp"
	"strings"
)

type readerModel struct {
	name, code string
	preview    bool
}

// InkView may return a code, a display name, or both, e.g. PocketBook 615 (PB615).
var (
	modelNumber   = regexp.MustCompile(`(?i)^(?:PocketBook +)?(?:PB)?([0-9]{3,4}(?:[A-Z][A-Z0-9]{0,2})?(?:-[0-9]{1,2})?)$`)
	firmwareModel = regexp.MustCompile(`(?i)^U([0-9]{3,4}(?:[A-Z][A-Z0-9]{0,2})?(?:-[0-9]{1,2})?)[.][0-9]+[.][0-9]+[.][0-9]+$`)
	modelName     = regexp.MustCompile(`(?i)^PocketBook +[A-Z0-9][A-Z0-9 +()._-]{0,63}$`)
)

// The launcher shares a private per-run file with both normal and recovery workers.
// Only a model name and code are exposed by /api/status.
func readReaderModel(path string) readerModel {
	data, err := os.ReadFile(path)
	if err != nil {
		return readerModel{}
	}
	_, info, ok := strings.Cut(string(data), "\n") // launcher language
	if !ok {
		return readerModel{}
	}
	model, rest, ok := strings.Cut(info, "\n")
	if !ok {
		return readerModel{}
	}
	firmware, _, _ := strings.Cut(rest, "\n")
	model = strings.TrimSpace(model)
	if i := strings.LastIndex(model, " ("); i >= 0 && strings.HasSuffix(model, ")") {
		if match := modelNumber.FindStringSubmatch(model[i+2 : len(model)-1]); match != nil {
			return numberedReader(match[1])
		}
	}
	if match := modelNumber.FindStringSubmatch(model); match != nil {
		return numberedReader(match[1])
	}
	var r readerModel
	if match := firmwareModel.FindStringSubmatch(strings.TrimSpace(firmware)); match != nil {
		r = numberedReader(match[1])
	}
	if modelName.MatchString(model) && !strings.EqualFold(model, "PocketBook unknown") {
		r.name = model
	}
	return r
}

func numberedReader(number string) readerModel {
	number = strings.ToUpper(number)
	name := "PocketBook " + number
	if number == "740-2" {
		name = "PocketBook 740 Pro"
	}
	return readerModel{name: name, code: "PB" + number}
}
