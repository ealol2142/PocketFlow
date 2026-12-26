package catalog

import (
	"testing"

	"github.com/ealol2142/PocketFlow/epub"
)

func TestCatalogMatchesEdition(t *testing.T) {
	docs := []catalogBook{{Title: "Текст другой книги", Authors: []string{"Автор"}, Cover: 1}, {Title: "Книга", Authors: []string{"Иван Петров"}, Cover: 7}, {Title: "Книга", Authors: []string{"Другой Автор"}, Cover: 8}}
	if n := chooseCover(epub.Metadata{Title: "Книга", Author: "Петров, Иван"}, docs); n != 7 {
		t.Fatal(n)
	}
	if n := chooseCover(epub.Metadata{Title: "Книга"}, docs); n != 0 {
		t.Fatal("ambiguous cover")
	}
}
