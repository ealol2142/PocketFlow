package server

import (
	"errors"
	"fmt"

	"github.com/ealol2142/PocketFlow/epub"
)

// Translate actionable validation failures and keep diagnostics for unusual books.
func displayEPUBError(err error) error {
	switch {
	case errors.Is(err, epub.ErrImageSelection):
		return bad("Изображение не найдено. Откройте книгу заново.")
	case errors.Is(err, epub.ErrImageRotation):
		return bad(fmt.Sprintf("Для поворота выберите JPEG, PNG или GIF до %d МиБ и %d мегапикселей.", epub.MaxCoverBytes>>20, epub.MaxImagePixels/1_000_000))
	case errors.Is(err, epub.ErrRightsManaged) || errors.Is(err, epub.ErrDRMEncrypted):
		return bad("У книги есть защита DRM. Редактирование недоступно")
	case errors.Is(err, epub.ErrSigned):
		return bad("У книги есть цифровая подпись. Редактирование изменило бы подписанные данные")
	case errors.Is(err, epub.ErrFixedLayout):
		return bad("У книги фиксированная вёрстка. Снимите флажок адаптации и сохраните копию")
	case errors.Is(err, epub.ErrLanguage):
		return bad("Введите код языка, например ru или en-US")
	case errors.Is(err, epub.ErrCoverDimensions):
		return bad(fmt.Sprintf("Изображение обложки должно быть до %d мегапикселей и до %d пикселей по каждой стороне", epub.MaxImagePixels/1_000_000, epub.MaxImageSide))
	case errors.Is(err, epub.ErrCoverSize):
		return bad(fmt.Sprintf("Обложка должна быть не больше %d МиБ", epub.MaxCoverBytes>>20))
	case errors.Is(err, epub.ErrCoverFormat):
		return bad("Выберите изображение JPEG или PNG")
	case errors.Is(err, epub.ErrArchiveSize):
		return bad(fmt.Sprintf("Для редактирования выберите EPUB не больше %d МиБ", epub.MaxArchiveBytes>>20))
	case errors.Is(err, epub.ErrExpandedSize):
		return bad(fmt.Sprintf("После распаковки книга превышает %d МиБ", epub.MaxExpandedBytes>>20))
	}
	return bad("Не удалось обработать EPUB (" + err.Error() + ")")
}
