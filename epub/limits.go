package epub

import "github.com/ealol2142/PocketFlow/internal/bookzip"

var directoryLimits = bookzip.Limits{Entries: 12_000, DirectoryBytes: 8 << 20}

// Archive and image budgets are shared with the server. Limit dimensions
// before decoding so a compressed image cannot exhaust the reader's memory.
const (
	MaxArchiveBytes  = 512 << 20
	MaxExpandedBytes = 768 << 20
	maxMember        = 128 << 20
	maxPackage       = 2 << 20
	maxXHTML         = 8 << 20
	MaxImageSide     = 8192
	MaxCoverBytes    = 8 << 20
	MaxImagePixels   = 8_000_000
)

// ValidImageSize reports whether an image can be decoded on the reader.
func ValidImageSize(width, height int) bool {
	return width > 0 && height > 0 && width <= MaxImageSide && height <= MaxImageSide && width*height <= MaxImagePixels
}
