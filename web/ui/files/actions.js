import { t } from "../../i18n.js";
import { createFolder, deleteEntries, downloadArchive, getBook, moveEntries, renameEntry } from "../api.js";
import { editBook } from "../books/editor.js";
import {
  activeModal,
  busyDialog,
  closeDialog,
  field,
  openDialog,
  openForm,
  submitActions,
} from "../dialog.js";
import { $, button, el, icon, setError, setNotice } from "../dom.js";
import { downloadLink, files, isEpub, parent, trail } from "./paths.js";
import { localError } from "../format.js";
import { limits, state } from "../state.js";

function bindFileActions(reload) {
  let zipping = false;
  const editEpub = (entry) => editBook(entry, reload);

  async function changed(message) {
    busyDialog(false);
    closeDialog();
    setNotice(message);
    if (state.view !== "device") await reload();
  }
  function entryMenu(entry) {
    openDialog(t("Действия"));
    const body = $("dialog-body"),
      menu = el("div", "menu");
    body.append(el("p", "path-note", entry.path), menu);
    function item(title, key, fun, cls) {
      const b = button("", "", fun);
      if (cls) b.className = cls;
      b.append(icon(key), title);
      menu.append(b);
    }
    if (isEpub(entry)) item(t("Редактировать EPUB"), "book", () => editEpub(entry));
    if (entry.dir)
      item(t("Скачать папку в ZIP"), "download", () => {
        closeDialog();
        archive([entry.path]);
      });
    else {
      const link = downloadLink(entry.path, "", t("Скачать файл"));
      link.append(icon("download"), t("Скачать файл"));
      menu.append(link);
    }
    item(t("Переименовать"), "pencil", () => nameDialog(entry));
    item(t("Переместить"), "folder", () => moveDialog([entry.path]));
    item(t("Удалить"), "trash", () => deleteDialog([entry.path]), "danger-text");
  }
  function nameDialog(entry) {
    const folder = state.path;
    const id = openDialog(entry ? t("Переименовать") : t("Новая папка"));
    const f = openForm();
    f.append(el("p", "path-note", entry ? entry.path : folder));
    const input = field(
      f,
      "name",
      entry ? t("Новое имя") : t("Название папки"),
      entry ? entry.name : "",
      true,
    );
    input.maxLength = limits().nameBytes;
    if (entry && isEpub(entry)) {
      const suggest = button(t("Взять имя из метаданных"), "mini", async () => {
        suggest.disabled = true;
        try {
          const book = await getBook(entry.path);
          if (activeModal(id) && book.suggestedName) {
            input.value = book.suggestedName;
            input.focus();
            input.select();
            setError($("dialog-error"));
          }
        } catch (e) {
          if (activeModal(id)) setError($("dialog-error"), localError(e));
        } finally {
          suggest.disabled = false;
        }
      });
      const row = el("div", "actions");
      row.append(suggest);
      f.append(row);
    }
    submitActions(f, entry ? t("Сохранить") : t("Создать"), async () => {
      const name = input.value;
      if (entry) await renameEntry(entry.path, name);
      else await createFolder(folder, name);
      await changed(entry ? t("Новое имя: «") + name + t("».") : t("Папка «") + name + t("» создана."));
    });
    input.focus();
    input.select();
  }
  function deleteDialog(paths) {
    openDialog(t("Удалить выбранное?"));
    const f = openForm();
    f.append(
      el(
        "p",
        "",
        paths.length === 1
          ? t("Элемент будет удалён из памяти книги.")
          : t("Из памяти книги будут удалены выбранные элементы (") + paths.length + ").",
      ),
    );
    const list = el("ul", "delete-list");
    for (const path of paths) list.append(el("li", "", path));
    f.append(list);
    f.append(el("p", "help", t("Удалять можно файлы и пустые папки. Операцию нельзя отменить.")));
    submitActions(
      f,
      t("Удалить"),
      async () => {
        await deleteEntries(paths);
        await changed(t("Удалено: ") + paths.length + ".");
      },
      true,
    );
  }
  function moveDialog(paths) {
    const id = openDialog(t("Переместить в папку")),
      f = openForm();
    let destination = parent(paths[0]),
      loadId = 0;
    const info = el(
      "div",
      "path-note",
      paths.length === 1 ? paths[0] : t("Выбрано элементов: ") + paths.length,
    );
    const crumbs = el("nav", "picker-crumbs"),
      list = el("div", "picker-list");
    crumbs.setAttribute("aria-label", t("Папка назначения"));
    f.append(info, el("p", "field-label", t("Папка назначения")), crumbs, list);
    const submit = submitActions(f, t("Переместить сюда"), async () => {
      await moveEntries(paths, destination);
      await changed(t("Перемещено в «") + destination + t("»."));
    });
    async function browse(path) {
      const generation = ++loadId;
      submit.disabled = true;
      setError($("dialog-error"));
      list.replaceChildren(el("p", "help", t("Загрузка…")));
      crumbs.replaceChildren();
      trail(path, (p, name) => {
        if (crumbs.childElementCount) crumbs.append(el("span", "", "/"));
        crumbs.append(button(name, "", () => browse(p)));
      });
      try {
        const found = await files(path);
        if (!activeModal(id) || generation !== loadId) return;
        const dirs = (found.entries || []).filter((e) => e.dir && !paths.includes(e.path));
        list.replaceChildren();
        for (const dir of dirs) {
          const b = button("", "folder-choice", () => browse(dir.path));
          b.append(icon("folder"), dir.name);
          list.append(b);
        }
        if (!dirs.length) list.append(el("p", "help", t("Нет доступных вложенных папок.")));
        destination = found.path || path;
        submit.disabled = paths.every((p) => parent(p) === destination);
      } catch (e) {
        if (activeModal(id) && generation === loadId) {
          list.replaceChildren();
          setError($("dialog-error"), localError(e));
        }
      }
    }
    browse(destination);
  }
  async function archive(paths) {
    if (zipping) return;
    zipping = true;
    $("multi-download").disabled = true;
    setNotice(t("Подготовка ZIP…"));
    try {
      const objectURL = URL.createObjectURL(await downloadArchive(paths));
      const link = el("a");
      link.href = objectURL;
      link.download = "PocketFlow.zip";
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(objectURL), 60000);
      setNotice(t("Архив PocketFlow.zip передан браузеру для скачивания."));
    } catch (e) {
      if (state.connected) setNotice(localError(e), true);
    } finally {
      zipping = false;
      $("multi-download").disabled = false;
    }
  }
  $("mkdir").onclick = () => nameDialog(null);
  $("multi-delete").onclick = () => deleteDialog([...state.selected]);
  $("multi-move").onclick = () => moveDialog([...state.selected]);
  $("multi-download").onclick = () => archive([...state.selected]);

  return { entryMenu, editEpub };
}

export { bindFileActions };
