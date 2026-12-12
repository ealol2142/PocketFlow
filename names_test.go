package pocketflow

import (
	"os"
	"path"
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/ealol2142/PocketFlow/epub"
)

func TestSuggestedBookName(t *testing.T) {
	for _, tc := range []struct {
		source string
		meta   epub.Metadata
		want   string
	}{
		{"Strugackie_A._Piknik_Na_Obochine — InkPad.epub", epub.Metadata{Title: "Пикник на обочине", Author: "Аркадий Стругацкий; Борис Стругацкий"}, "Аркадий Стругацкий, Борис Стругацкий — Пикник на обочине.epub"},
		{"morgan_richard_vidoizmenennyi_uglerod.fb2", epub.Metadata{Author: "Ричард Морган", Title: "Видоизменённый углерод"}, "Ричард Морган — Видоизменённый углерод.epub"},
		{"morgan_richard_vidoizmenennyi_uglerod.fb2", epub.Metadata{}, "morgan richard vidoizmenennyi uglerod.epub"},
		{"Strugackie_A._Piknik_Na_Obochine — InkPad (2).epub", epub.Metadata{Title: "Strugackie_A._Piknik_Na_Obochine"}, "Strugackie A. Piknik Na Obochine.epub"},
		{"Name_With_Spaces.FB2.ZIP", epub.Metadata{}, "Name With Spaces.epub"},
		{"a.epub", epub.Metadata{Author: "Emily/Иван", Title: "Ночь: ещё?\nДа!"}, "Emily Иван — Ночь ещё Да!.epub"},
		{"foo.epub", epub.Metadata{Title: "Use_this()"}, "Use_this().epub"},
		{"Use_this().epub", epub.Metadata{Title: "Use_this()"}, "Use_this().epub"},
		{"Иван Петров — Весна — InkPad.epub", epub.Metadata{Author: "Иван Петров"}, "Иван Петров — Весна.epub"},
		{"a.epub", epub.Metadata{Title: "NUL"}, "_NUL.epub"},
	} {
		if got := suggestedBookName(tc.source, tc.meta); got != tc.want {
			t.Errorf("%q: got %q, want %q", tc.source, got, tc.want)
		}
	}
}

func TestGeneratedBookNamesFitReaderAndKeepTitle(t *testing.T) {
	body := strings.Repeat("Ё🕮", 120)
	got := suggestedBookName("x.fb2", epub.Metadata{Author: body, Title: "Заглавие " + body})
	if len(got) > 255 || !utf8.ValidString(got) || !strings.Contains(got, " — Заглавие") || !strings.HasSuffix(got, ".epub") {
		t.Fatal(got)
	}
}

func TestAvailableBookNameHonorsExplicitNameAndAvoidsCollisions(t *testing.T) {
	dir := t.TempDir()
	root, err := os.OpenRoot(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	s := shelf{root: root}
	if err := root.Mkdir("Книги", 0755); err != nil {
		t.Fatal(err)
	}
	name := "Своя_книга.EPUB"
	got, err := s.availableBookName("Книги", name)
	if err != nil || got != "Книги/"+name {
		t.Fatal(got, err)
	}
	for _, used := range []string{"своя_книга.epub", "Своя_книга (2).EPUB"} {
		if err := root.WriteFile("Книги/"+used, []byte("исходник"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	got, err = s.availableBookName("Книги", name)
	if err != nil || got != "Книги/Своя_книга (3).EPUB" {
		t.Fatal(got, err)
	}
	long := strings.Repeat("Я", 125) + ".epub"
	if err := root.WriteFile("Книги/"+long, nil, 0600); err != nil {
		t.Fatal(err)
	}
	got, err = s.availableBookName("Книги", long)
	if base := path.Base(got); err != nil || !utf8.ValidString(base) || len(base) > 255 || !strings.HasSuffix(base, " (2).epub") {
		t.Fatal(got, err)
	}
	for _, bad := range []string{"x", "x.fb2", ".epub", "..epub", "a/b.epub", "com2.epub", "CON.foo.EPUB", "lpt¹.EPUB", ".pocketflow-private.epub", ".pocketshelf-private.epub"} {
		if validBookName(bad) {
			t.Errorf("accepted invalid %q", bad)
		}
		if _, err := s.availableBookName("Книги", bad); err == nil {
			t.Errorf("allocated invalid %q", bad)
		}
	}
}
