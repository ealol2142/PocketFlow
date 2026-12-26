package epub

import (
	"archive/zip"
	"bytes"
	"errors"
	"fmt"
	"io"
	"os"
	"sort"
	"strings"

	"github.com/ealol2142/PocketFlow/internal/bookzip"
)

// Adapt writes to a new path or an existing empty temporary file. It never
// replaces a nonempty file. A failed write removes the incomplete output.
func Adapt(input, output string, opts Options) (err error) {
	b, err := openBook(input)
	if err != nil {
		return err
	}
	defer b.archive.Close()
	p := &plan{b: b, inkpad: opts.InkPad, additions: map[*element]string{}, files: map[string][]byte{}, chapters: map[string]bool{}}
	if err = p.setup(opts); err != nil {
		return err
	}
	inInfo, err := os.Stat(input)
	if err != nil {
		return err
	}
	f, err := os.OpenFile(output, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if errors.Is(err, os.ErrExist) {
		dest, statErr := os.Lstat(output)
		if statErr != nil {
			return statErr
		}
		if !dest.Mode().IsRegular() || dest.Size() != 0 || os.SameFile(inInfo, dest) {
			return errors.New("output must be a separate, empty regular file")
		}
		f, err = os.OpenFile(output, os.O_WRONLY, 0)
		if err == nil {
			opened, e := f.Stat()
			if e != nil || !os.SameFile(dest, opened) || opened.Size() != 0 {
				f.Close()
				return errors.New("output path changed")
			}
		}
	}
	if err != nil {
		return err
	}
	defer func() {
		closeErr := f.Close()
		if err == nil {
			err = closeErr
		}
		if err != nil {
			os.Remove(output)
		}
	}()
	w := zip.NewWriter(f)
	if err = p.write(w); err != nil {
		return err
	}
	if err = w.Close(); err != nil {
		return err
	}
	// Reopen the written copy to check the actual ZIP, resulting package, and
	// aggregate limits after adding or converting resources.
	check, err := openBook(output)
	if err != nil {
		return fmt.Errorf("invalid output EPUB: %w", err)
	}
	return check.archive.Close()
}

func (p *plan) writeMember(w *zip.Writer, name string, data []byte) error {
	if p.frontCover != "" {
		return writeKnownMember(w, name, data, name == p.frontCover)
	}
	member, err := w.Create(name)
	if err != nil {
		return err
	}
	_, err = member.Write(data)
	return err
}

func (p *plan) write(w *zip.Writer) error {
	b := p.b
	if err := bookzip.WriteMimetype(w); err != nil {
		return err
	}
	// Match the sequential ZIP layout used by the reader's home preview.
	front := map[string]bool{}
	if p.frontCover != "" {
		container, err := b.read(bookzip.ContainerPath, 256<<10)
		if err != nil {
			return err
		}
		opf, err := p.packageBytes(false)
		if err != nil {
			return err
		}
		p.files[bookzip.ContainerPath] = container
		p.files[b.packagePath] = opf
		for _, name := range []string{bookzip.ContainerPath, b.packagePath, p.frontCover, p.frontPage, p.frontNav} {
			if name == "" {
				continue
			}
			if front[name] || name == "mimetype" || p.files[name] == nil {
				return errors.New("invalid front matter in EPUB")
			}
			if err := p.writeMember(w, name, p.files[name]); err != nil {
				return err
			}
			front[name] = true
			delete(p.files, name)
		}
	}
	changed := false
	for _, f := range b.archive.File {
		name := f.Name
		if name == "mimetype" || name == b.packagePath || front[name] {
			continue
		}
		if data, ok := p.files[name]; ok {
			if err := p.writeMember(w, name, data); err != nil {
				return err
			}
			continue
		}
		if degrees := p.rotations[name]; degrees != 0 {
			data, err := b.imageData(name, degrees, false)
			if err != nil {
				return err
			}
			if err := p.writeMember(w, name, data); err != nil {
				return err
			}
			continue
		}
		if p.chapters[name] {
			raw, readErr := b.readXML(name, maxXHTML)
			if readErr != nil {
				return readErr
			}
			data, edited, editErr := chapterWithStyle(raw, p.inkpad)
			if editErr != nil {
				return fmt.Errorf("%s: %w", name, editErr)
			}
			if edited {
				if len(data) > maxXHTML {
					return fmt.Errorf("edited chapter %q exceeds 8 MiB", name)
				}
				changed = true
				if err := p.writeMember(w, name, data); err != nil {
					return err
				}
				continue
			}
		} else if !strings.HasSuffix(name, "/") {
			// Verify integrity and declared sizes even though the actual copy uses
			// compressed bytes. At most one resource is inflated at a time.
			r, readErr := f.Open()
			if readErr != nil {
				return readErr
			}
			n, readErr := io.Copy(io.Discard, io.LimitReader(r, int64(f.UncompressedSize64)+1))
			r.Close()
			if readErr != nil {
				return fmt.Errorf("%s: %w", name, readErr)
			}
			if uint64(n) != f.UncompressedSize64 {
				return errors.New("invalid ZIP member size")
			}
		}
		if err := p.copyMember(w, f); err != nil {
			return err
		}
	}
	names := make([]string, 0, len(p.files))
	for name := range p.files {
		if b.files[name] == nil {
			names = append(names, name)
		}
	}
	sort.Strings(names)
	for _, name := range names {
		if err := p.writeMember(w, name, p.files[name]); err != nil {
			return err
		}
	}
	if p.frontCover != "" {
		return nil
	}
	opf, err := p.packageBytes(changed)
	if err != nil {
		return err
	}
	if bytes.Equal(opf, b.data) {
		return w.Copy(b.files[b.packagePath])
	}
	return p.writeMember(w, b.packagePath, opf)
}
