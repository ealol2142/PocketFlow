package server

import (
	"io"
	"net/http"
)

const maxMultipartOverhead = 16 << 20

func (s *shelf) upload(w http.ResponseWriter, r *http.Request) error {
	dir, e := s.directory(r.URL.Query().Get("path"))
	if e != nil {
		return e
	}
	stages := s.stage(dir)
	defer stages.cleanup()
	r.Body = http.MaxBytesReader(w, r.Body, maxFileBytes+maxMultipartOverhead)
	mr, e := r.MultipartReader()
	if e != nil {
		return bad("Ожидалась загрузка файла")
	}
	var moves []pair
	for {
		part, e := mr.NextPart()
		if e == io.EOF {
			break
		}
		if e != nil {
			return e
		}
		if part.FormName() != "file" || part.FileName() == "" {
			part.Close()
			continue
		}
		if len(moves) >= maxSelection {
			return bad("Слишком много файлов")
		}
		dest, e := s.child(dir, part.FileName())
		if e != nil {
			return e
		}
		if e = s.absent(dest); e != nil {
			return e
		}
		tmp, e := stages.save(part, maxFileBytes, "Слишком большой файл")
		if e != nil {
			return e
		}
		moves = append(moves, pair{tmp, dest})
		if e = part.Close(); e != nil {
			return e
		}
	}
	if len(moves) == 0 {
		return bad("Выберите файл")
	}
	if e = stages.publish(r.Context(), moves...); e != nil {
		return e
	}
	sendJSON(w, http.StatusCreated, map[string]any{"count": len(moves)})
	return nil
}
