import { t } from "../../i18n.js";
import { coverSearch } from "./catalog.js";
import { epubPicker, nativeRotation, rasterCover } from "./gallery.js";
import { pdfPicker } from "./pdf-gallery.js";
import { $, button, cloneTemplate, el, setError } from "../dom.js";
import { humanSize } from "../format.js";
import { limits } from "../state.js";

function bindCoverFile(local, localErrorNode, select) {
  const limit = limits().coverBytes;
  const size = humanSize(limit);
  local.title = t("JPEG или PNG, до {limit}", { limit: size });
  local.onchange = () => {
    const file = local.files[0];
    if (!file) return;
    if (
      file.size > limit ||
      !(/image\/(jpeg|png)/i.test(file.type) || (!file.type && /\.(jpe?g|png)$/i.test(file.name)))
    ) {
      local.value = "";
      setError(localErrorNode, t("Выберите изображение JPEG или PNG до {limit}.", { limit: size }));
      return;
    }
    select({ file });
  };
}

function coverPicker(container, bookValues, { inline = false, images = [], pdf = false } = {}) {
  const panel = cloneTemplate("cover-picker");
  if (pdf || images.length) panel.querySelector("h4").textContent = t("Изображения и обложка");
  const comparison = panel.querySelector(".cover-comparison");
  const current = comparison.querySelector(".current-cover");
  const currentLabel = current.querySelector("span");
  const original = current.querySelector("img");
  original.alt = t("Текущая обложка");
  const chosen = comparison.querySelector(".chosen-cover");
  const chosenImage = chosen.querySelector("img");
  const chosenLabel = chosen.querySelector("span");
  const reset = chosen.querySelector("button");
  const edited = panel.querySelector(".edit-count");
  const sourceRow = panel.querySelector(".cover-source-row");
  const local = sourceRow.querySelector("input");
  const localErrorNode = panel.querySelector(".error");
  const originalCover = images.find((image) => image.cover);

  reset.onclick = () => {
    if (originalCover) turns.delete(originalCover.key);
    select(null);
  };
  bindCoverFile(local, localErrorNode, select);
  let originalURL = "",
    pdfDoc;
  let turns = new Map();
  let selection = null,
    objectURL = "",
    active = true;
  function showEdits() {
    edited.hidden = !turns.size || !active;
    edited.textContent = t("Поворотов в книге · ") + turns.size;
    if (pdf && turns.size)
      edited.append(el("small", "", t("Страницы с поворотами сохранятся в EPUB как изображения.")));
  }
  function setCurrent(src, label) {
    currentLabel.textContent = label || (src ? t("Текущая обложка") : t("Обложка не выбрана"));
    reset.textContent = src ? t("Оставить исходную") : t("Сбросить выбор");
    if (originalURL) URL.revokeObjectURL(originalURL);
    originalURL = "";
    original.hidden = !src;
    if (!src) {
      original.removeAttribute("src");
      return;
    }
    if (typeof src !== "string") originalURL = URL.createObjectURL(src);
    original.onerror = () => {
      original.hidden = true;
      currentLabel.textContent = t("Не удалось открыть изображение");
    };
    original.src = originalURL || src;
  }

  const catalog = coverSearch(bookValues, inline, select, () => selection?.id);
  const { pauseSearch, sync } = catalog;
  const browse =
    pdf &&
    button(t("Страницы и изображения PDF"), "btn pdf-browse", () =>
      pdfPicker(pdfDoc, select, selection, turns, showEdits),
    );
  setCurrent(originalCover?.thumbnail);
  if (browse) {
    browse.setAttribute("aria-haspopup", "dialog");
    browse.disabled = true;
    sourceRow.prepend(browse);
  } else if (images.length) {
    const open = button(t("Изображения в книге") + " · " + images.length, "btn epub-browse", () => {
      epubPicker(images, selection, turns, (item, edits) => {
        turns = edits;
        select(item);
      });
    });
    open.setAttribute("aria-haspopup", "dialog");
    sourceRow.prepend(open);
  }

  panel.append(catalog.element);
  container.append(panel);

  function clearObjectURL() {
    if (objectURL) URL.revokeObjectURL(objectURL);
    objectURL = "";
  }
  $("dialog").addEventListener(
    "close",
    () => {
      pauseSearch();
      clearObjectURL();
      if (originalURL) URL.revokeObjectURL(originalURL);
      pdfDoc?.close().catch(() => {});
    },
    { once: true },
  );
  function showSelection(enabled) {
    active = enabled;
    showEdits();
    current.hidden = inline && active && !!selection;
    chosen.hidden = !active || !selection;
    catalog.markSelection(active ? selection?.id : null);
  }
  function select(item) {
    clearObjectURL();
    selection = item;
    setError(localErrorNode);
    if (!item?.file) local.value = "";
    if (item?.file || item?.thumb) objectURL = URL.createObjectURL(item.file || item.thumb);
    showSelection(active);
    chosenImage.hidden = !item;
    chosenImage.alt = t("Выбранная обложка");
    const angle = item?.pdf?.angle || turns.get(item?.key) || 0;
    chosenImage.style.transform = "rotate(" + angle + "deg)";
    if (item) chosenImage.src = objectURL || item.thumbnail;
    else chosenImage.removeAttribute("src");
    chosenLabel.replaceChildren();
    if (item) {
      const source = item.file
        ? t("Файл") + " · " + item.file.name
        : item.name?.split("/").pop() || [item.catalog, item.title, item.author].filter(Boolean).join(" · ");
      chosenLabel.append(
        t("Выбранная обложка"),
        el("small", "", source + (angle ? " · " + angle + "°" : "")),
      );
      comparison.scrollIntoView?.({ block: "nearest" });
    }
    reset.hidden = !item;
  }
  select(null);
  async function appendEdits(data) {
    const rotations = Object.fromEntries(turns);
    if (selection?.file) data.set("cover", selection.file, selection.file.name);
    if (selection?.id) data.set("coverId", selection.id);
    if (selection?.key) {
      if (nativeRotation(selection)) {
        data.set("coverKey", selection.key);
      } else {
        data.set("cover", await rasterCover(selection, rotations[selection.key] || 0), "cover.jpg");
        delete rotations[selection.key];
      }
    }
    if (Object.keys(rotations).length) data.set("rotations", JSON.stringify(rotations));
  }
  function attachPdf(doc) {
    pdfDoc = doc;
    if (doc) browse.disabled = false;
    else
      browse.replaceWith(
        el("p", "help", t("Просмотр PDF недоступен. Вы можете отправить оригинал без изменений.")),
      );
  }
  return {
    sync,
    pauseSearch,
    setCurrent,
    showSelection,
    appendEdits,
    attachPdf,
    get pdfTurns() {
      return pdf ? Object.fromEntries(turns) : undefined;
    },
    get value() {
      return selection?.pdf ? { pdf: selection.pdf } : selection;
    },
  };
}

export { coverPicker };
