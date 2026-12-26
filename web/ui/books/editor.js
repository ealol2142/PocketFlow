import { t } from "../../i18n.js";
import { getBook, imageURL, saveBook } from "../api.js";
import { coverPicker } from "./cover.js";
import { fixedLayoutHint, layoutTextHint, metadataChanges, metadataFields } from "./metadata.js";
import { activeModal, closeDialog, field, openDialog, openForm, submitActions } from "../dialog.js";
import { $, button, el, icon, setError } from "../dom.js";
import { downloadLink } from "../files/paths.js";
import { localError } from "../format.js";
import { limits, state } from "../state.js";

async function editBook(entry, reload) {
  const id = openDialog(t("Редактор EPUB")),
    body = $("dialog-body");
  body.append(el("p", "help", t("Чтение метаданных…")));
  try {
    const book = await getBook(entry.path);
    if (!activeModal(id)) return;
    body.replaceChildren();
    const form = openForm();
    const f = el("div", "editor-fields");
    form.append(el("p", "path-note", entry.path), f);
    f.append(
      el(
        "p",
        "help",
        t("Копия будет сохранена рядом с исходной книгой. Пустые поля сохраняют прежние значения."),
      ),
    );
    const inputs = metadataFields(f, book);
    const images = (book.images || []).map((item) => ({
      ...item,
      thumbnail: imageURL(entry.path, item.key),
    }));
    const cover = coverPicker(
      f,
      () => ({
        title: inputs.title.value || book.title,
        author: inputs.author.value || book.author,
        isbn: book.isbn,
      }),
      { images },
    );
    for (const input of Object.values(inputs)) input.addEventListener("input", cover.sync);
    const reflowLabel = el("label", "check"),
      reflow = el("input");
    reflow.type = "checkbox";
    reflow.name = "reflow";
    reflow.value = "1";
    reflow.disabled = !!book.fixed;
    reflowLabel.append(reflow, t("Адаптировать вёрстку для чтения"));
    f.append(reflowLabel);
    const layoutHint = el(
      "p",
      "help",
      book.fixed ? fixedLayoutHint() : layoutTextHint() + t(" Подгоняет иллюстрации по ширине страницы."),
    );
    layoutHint.id = "editor-layout-help";
    reflow.setAttribute("aria-describedby", layoutHint.id);
    f.append(layoutHint);
    const name = field(
      f,
      "name",
      t("Имя файла копии"),
      "",
      false,
      t("Если оставить пустым, имя подберётся автоматически."),
    );
    name.placeholder = t("Необязательно");
    name.maxLength = limits().nameBytes;
    submitActions(form, t("Сохранить копию"), async () => {
      const data = new FormData();
      data.set("path", entry.path);
      for (const [key, value] of Object.entries(metadataChanges(inputs, book))) data.set(key, value);
      await cover.appendEdits(data);
      if (reflow.checked && !reflow.disabled) data.set("reflow", "1");
      if (name.value.trim()) data.set("name", name.value.trim());
      const result = await saveBook(data);
      openDialog(t("Копия EPUB сохранена"));
      body.append(el("p", "success", result.path));
      const actions = el("div", "modal-actions");
      const link = downloadLink(result.path, "btn primary", t("Скачать EPUB"));
      link.append(icon("download"), t("Скачать EPUB"));
      actions.append(button(t("Закрыть"), "btn secondary", closeDialog), link);
      body.append(actions);
      if (state.view !== "device") await reload();
    });
  } catch (e) {
    if (activeModal(id)) {
      body.replaceChildren(el("p", "path-note", entry.path));
      setError($("dialog-error"), localError(e));
    }
  }
}

export { editBook };
