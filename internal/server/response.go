package server

import (
	"encoding/json"
	"errors"
	"io/fs"
	"net/http"
	"strings"
)

func sendJSON(w http.ResponseWriter, status int, data any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(data)
}

type problem struct {
	code    int
	message string
}

func (e problem) Error() string { return e.message }

func bad(msg string) error { return problem{http.StatusBadRequest, msg} }

func denied() error {
	return problem{http.StatusForbidden, "Эта папка недоступна через сеть"}
}

func fail(w http.ResponseWriter, err error) {
	code, msg := http.StatusInternalServerError, "Не удалось выполнить операцию"
	var p problem
	var oversized *http.MaxBytesError
	switch {
	case errors.As(err, &p):
		code, msg = p.code, p.message
	case errors.As(err, &oversized):
		code, msg = http.StatusRequestEntityTooLarge, "Файл превышает допустимый размер"
	case errors.Is(err, fs.ErrNotExist):
		code, msg = http.StatusNotFound, "Файл или папка не найдены"
	case errors.Is(err, fs.ErrExist):
		code, msg = http.StatusConflict, "Такое имя уже занято"
	case errors.Is(err, fs.ErrPermission):
		code, msg = http.StatusForbidden, "Недостаточно прав для этой операции"
	default:
		msg = err.Error()
	}
	sendJSON(w, code, map[string]string{"error": msg})
}

const maxJSONBytes = 1 << 20

func decode(w http.ResponseWriter, r *http.Request, v any) error {
	if !strings.HasPrefix(r.Header.Get("Content-Type"), "application/json") {
		return bad("Ожидался JSON")
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxJSONBytes)
	if json.NewDecoder(r.Body).Decode(v) != nil {
		return bad("Некорректный JSON")
	}
	return nil
}
