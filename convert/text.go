package convert

import (
	"errors"
	"regexp"
	"strings"
)

var textHeading = regexp.MustCompile(`(?i)^(?:(?:пролог|эпилог|предисловие|послесловие|prologue|epilogue|preface)|(?:глава|часть|книга|chapter|part|book)\s+(?:[1-9][0-9]*|[ivxlcdm]+|первая|вторая|третья|четв[её]ртая|пятая|шестая|седьмая|восьмая|девятая|десятая)(?:[.:—–-](?:\s.*)?)?)$`)

func (b *book) text(raw []byte) error {
	data, e := decoded(raw, false)
	if e != nil {
		return e
	}
	for _, r := range string(data) {
		if r < 32 && r != '\t' && r != '\r' && r != '\n' || r == 0xfffe || r == 0xffff {
			return errors.New("TXT contains binary or invalid XML characters")
		}
	}
	s := strings.ReplaceAll(strings.ReplaceAll(string(data), "\r\n", "\n"), "\r", "\n")
	for line := range strings.SplitSeq(s, "\n") {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		b.block()
		if len(line) <= 256 && textHeading.MatchString(line) {
			if e := b.heading(1, line, esc(line)); e != nil {
				return e
			}
			continue
		}
		if e := b.write("<p>" + esc(line) + "</p>"); e != nil {
			return e
		}
	}
	return nil
}
