package epub

import (
	"errors"
	"fmt"
)

// These errors have specific recovery instructions in the user interface.
// Use errors.Is so a filename or an added diagnostic cannot change the reason.
var (
	ErrImageSelection  = errors.New("invalid EPUB image selection")
	ErrImageRotation   = errors.New("unsupported EPUB image rotation")
	ErrRightsManaged   = errors.New("rights-managed EPUBs cannot be edited")
	ErrDRMEncrypted    = errors.New("DRM-encrypted EPUBs cannot be edited")
	ErrSigned          = errors.New("signed EPUBs cannot be edited")
	ErrFixedLayout     = errors.New("fixed-layout EPUB cannot be reflowed")
	ErrLanguage        = errors.New("use a language tag such as ru or en-US")
	ErrCoverDimensions = fmt.Errorf("cover exceeds %d megapixels or %d pixels per side", MaxImagePixels/1_000_000, MaxImageSide)
	ErrCoverSize       = fmt.Errorf("cover exceeds %d MiB", MaxCoverBytes>>20)
	ErrCoverFormat     = errors.New("cover must be a JPEG or PNG image")
	ErrArchiveSize     = fmt.Errorf("EPUB must be a regular ZIP up to %d MiB", MaxArchiveBytes>>20)
	ErrExpandedSize    = fmt.Errorf("EPUB expands beyond %d MiB", MaxExpandedBytes>>20)
)
