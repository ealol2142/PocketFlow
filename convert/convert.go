package convert

import (
	"errors"
	"fmt"
	"os"
	"path"
)

// ToEPUB writes a reading copy to a separate empty staging file owned by the caller.
func ToEPUB(input, originalName, output string) error {
	f, err := os.Open(input)
	if err != nil {
		return err
	}
	defer f.Close()
	fi, err := f.Stat()
	if err != nil {
		return err
	}
	if !fi.Mode().IsRegular() || fi.Size() <= 0 || fi.Size() > maxArchive {
		return fmt.Errorf("conversion requires a regular file up to %d MiB", maxArchive>>20)
	}
	name := path.Base(originalName)
	_, kind := SplitName(name)
	title, _ := FilenameTitle(name)
	b := book{title: title, lang: "und", targets: map[string]*target{}}

	if err := b.importSource(f, fi.Size(), kind); err != nil {
		return err
	}
	if err := b.validate(); err != nil {
		return err
	}
	return b.writeStaged(output, fi)
}

func (b *book) writeStaged(output string, input os.FileInfo) (err error) {
	out, err := os.OpenFile(output, os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	defer func() {
		if ce := out.Close(); err == nil {
			err = ce
		}
	}()
	si, err := out.Stat()
	if err != nil {
		return err
	}
	if !si.Mode().IsRegular() || si.Size() != 0 || os.SameFile(input, si) {
		return errors.New("output must be a separate empty regular staging file")
	}
	defer func() {
		if err != nil {
			_ = out.Truncate(0)
		}
	}()
	return b.emit(out)
}
