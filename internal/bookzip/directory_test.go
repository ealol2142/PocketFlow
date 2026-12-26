package bookzip

import (
	"archive/zip"
	"bytes"
	"strings"
	"testing"
)

func TestDirectoryLimits(t *testing.T) {
	var buf bytes.Buffer
	z := zip.NewWriter(&buf)
	// A signature in the comment isn't a second directory.
	if err := z.SetComment("note PK\x05\x06" + strings.Repeat("x", 64)); err != nil {
		t.Fatal(err)
	}
	if err := WriteMimetype(z); err != nil {
		t.Fatal(err)
	}
	if err := WriteContainer(z, "EPUB/book.opf"); err != nil {
		t.Fatal(err)
	}
	if err := z.Close(); err != nil {
		t.Fatal(err)
	}

	data := buf.Bytes()
	ok := Limits{Entries: 2, DirectoryBytes: 4096}
	for _, tc := range []struct {
		name   string
		limits Limits
		data   []byte
		valid  bool
	}{
		{"ordinary", ok, data, true},
		{"not a ZIP", ok, []byte("text"), false},
		{"truncated comment", ok, data[:len(data)-1], false},
		{"extra bytes", ok, append(bytes.Clone(data), 0), false},
		{"entry budget", Limits{Entries: 1, DirectoryBytes: 4096}, data, false},
		{"directory budget", Limits{Entries: 2, DirectoryBytes: 1}, data, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			err := tc.limits.Check(bytes.NewReader(tc.data), int64(len(tc.data)))
			if (err == nil) != tc.valid {
				t.Fatalf("unexpected directory result: %v", err)
			}
		})
	}
}

func TestEPUBHeader(t *testing.T) {
	var buf bytes.Buffer
	z := zip.NewWriter(&buf)
	if err := WriteMimetype(z); err != nil {
		t.Fatal(err)
	}
	if err := WriteContainer(z, "EPUB/book.opf"); err != nil {
		t.Fatal(err)
	}
	if err := z.Close(); err != nil {
		t.Fatal(err)
	}

	data := buf.Bytes()
	r, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		t.Fatal(err)
	}
	first := r.File[0]
	if first.Name != "mimetype" || first.Method != zip.Store || first.Flags&8 != 0 || len(first.Extra) != 0 || r.File[1].Name != "META-INF/container.xml" {
		t.Fatal("EPUB does not start with an inline, uncompressed mimetype followed by a container")
	}
}
