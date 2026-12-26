package bookzip

import (
	"archive/zip"
	"fmt"
	"hash/crc32"
	"html"
	"io"
)

const (
	MediaType     = "application/epub+zip"
	ContainerPath = "META-INF/container.xml"
)

// WriteMimetype must be the first write. Readers that scan local headers
// need a stored entry with known sizes, no extra fields and no data descriptor.
func WriteMimetype(z *zip.Writer) error {
	header := zip.FileHeader{
		Name: "mimetype", Method: zip.Store,
		CRC32:              crc32.ChecksumIEEE([]byte(MediaType)),
		CompressedSize64:   uint64(len(MediaType)),
		UncompressedSize64: uint64(len(MediaType)),
	}
	w, err := z.CreateRaw(&header)
	if err != nil {
		return err
	}
	_, err = io.WriteString(w, MediaType)
	return err
}

// WriteText writes a compressed XML or XHTML member.
func WriteText(z *zip.Writer, name, text string) error {
	w, err := z.Create(name)
	if err != nil {
		return err
	}
	_, err = io.WriteString(w, text)
	return err
}

func WriteContainer(z *zip.Writer, packagePath string) error {
	const container = `<?xml version="1.0" encoding="utf-8"?>
<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0">
  <rootfiles>
    <rootfile full-path="%s" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`
	return WriteText(z, ContainerPath, fmt.Sprintf(container, html.EscapeString(packagePath)))
}
