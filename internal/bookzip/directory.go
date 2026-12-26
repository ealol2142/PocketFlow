// Package bookzip shares bounded ZIP handling between book import, EPUB editing and recovery cards.
package bookzip

import (
	"bytes"
	"encoding/binary"
	"errors"
	"io"
)

// The end-of-central-directory record can be followed by a 16-bit comment.
const (
	MinSize    = 22
	maxComment = 1<<16 - 1
)

// Limits bounds memory needed for the ZIP directory before archive/zip
// allocates its table. The importer and EPUB editor have different budgets.
type Limits struct {
	Entries        int
	DirectoryBytes int64
}

// Check accepts single-volume, non-ZIP64 archives whose directory ends
// exactly at the end-of-central-directory record.
func (l Limits) Check(f io.ReaderAt, size int64) error {
	if size < MinSize {
		return errors.New("missing ZIP directory")
	}
	tail := make([]byte, min(size, MinSize+maxComment))
	start := size - int64(len(tail))
	if _, err := f.ReadAt(tail, start); err != nil {
		return err
	}
	for i := len(tail) - MinSize; i >= 0; i-- {
		record := tail[i:]
		if !bytes.HasPrefix(record, []byte("PK\x05\x06")) {
			continue
		}
		comment := binary.LittleEndian.Uint16(record[20:])
		if MinSize+int(comment) != len(record) {
			continue
		}

		diskNumbers := binary.LittleEndian.Uint32(record[4:])
		localCount := binary.LittleEndian.Uint16(record[8:])
		total := binary.LittleEndian.Uint16(record[10:])
		length := int64(binary.LittleEndian.Uint32(record[12:]))
		offset := int64(binary.LittleEndian.Uint32(record[16:]))
		if diskNumbers != 0 || localCount != total || total == 0 || int(total) > l.Entries ||
			length > l.DirectoryBytes || offset+length != start+int64(i) {
			return errors.New("unsupported ZIP directory size or format")
		}
		return nil
	}
	return errors.New("missing ZIP directory")
}
