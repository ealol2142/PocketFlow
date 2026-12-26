package epub

import (
	"errors"
	"strings"
)

const reflowCSS = `/* PocketFlow: reflow v1 */
html { font-size: 100%; }
body { font-family: serif; line-height: 1.35; margin-left: 3%; margin-right: 3%; }
img { max-width: 100%; height: auto; }`

const inkPadCSS = `/* PocketFlow InkPad 3 Pro */
html, body { width: auto !important; min-width: 0 !important; max-width: 100% !important; }
body { font-size: 1em !important; font-family: serif; line-height: 1.35; margin-left: 3% !important; margin-right: 3% !important; }
body p { font-size: 1em; line-height: 1.35 !important; orphans: 2; widows: 2; }
img, svg, table { max-width: 100% !important; }
img { height: auto !important; }
pre { white-space: pre-wrap; overflow-wrap: anywhere; }
h1, h2, h3 { page-break-after: avoid; }`

func chapterWithStyle(raw []byte, inkpad bool) ([]byte, bool, error) {
	root, err := parseXML(raw, true)
	if err != nil {
		return nil, false, err
	}
	if !root.named(htmlNS, "html") {
		return nil, false, errors.New("spine document is not XHTML")
	}
	head := root.child(htmlNS, "head")
	if head == nil {
		return nil, false, errors.New("XHTML spine document has no head")
	}
	profile := reflowCSS
	if inkpad {
		profile = inkPadCSS
	}
	// Also recognize styles embedded by the previous app when editing a copy.
	legacy := strings.Replace(profile, "PocketFlow", "PocketBook Shelf", 1)
	if inkpad {
		legacy = strings.Replace(profile, "PocketFlow", "PocketShelf", 1)
	}
	legacyCover := strings.Replace(coverCSS, "PocketFlow", "PocketBook Shelf", 1)
	for _, s := range head.children {
		if !s.named(htmlNS, "style") {
			continue
		}
		switch s.text() {
		case profile, legacy, coverCSS, legacyCover:
			return raw, false, nil
		}
	}
	tag := head.childTag("style")
	style := "<" + tag + ` type="text/css">` + profile + "</" + tag + ">"
	var changes edits
	changes.inside(head, style, false, !inkpad)
	out, err := changes.apply(raw)
	return out, true, err
}
