package epub

import "strings"

// NormalizeISBN returns the digits of an ISBN-10 or ISBN-13 with a valid check digit. EPUB
// identifiers can instead be UUIDs, edition ids or arbitrary publisher strings.
func NormalizeISBN(raw string) string {
	s := strings.ToUpper(strings.TrimSpace(raw))
	for _, prefix := range []string{"URN:ISBN:", "ISBN-13:", "ISBN-10:", "ISBN:"} {
		s = strings.TrimPrefix(s, prefix)
	}
	s = strings.NewReplacer("-", "", " ", "").Replace(s)
	if len(s) != 10 && len(s) != 13 {
		return ""
	}
	if len(s) == 13 && !strings.HasPrefix(s, "978") && !strings.HasPrefix(s, "979") {
		return ""
	}
	sum := 0
	for i, r := range s {
		v := int(r - '0')
		if len(s) == 10 && i == 9 && r == 'X' {
			v = 10
		} else if v < 0 || v > 9 {
			return ""
		}
		if len(s) == 10 {
			sum += (10 - i) * v
		} else if i%2 == 0 {
			sum += v
		} else {
			sum += 3 * v
		}
	}
	if (len(s) == 10 && sum%11 == 0) || (len(s) == 13 && sum%10 == 0) {
		return s
	}
	return ""
}
