import { t } from "../../i18n.js";
import { illustrationPicker, imageDialog, imagesPerPage } from "./gallery.js";
import { button, el, iconButton } from "../dom.js";

// Only retain one batch of thumbnails. The cover job stores page and image
// numbers so it can be rendered at full resolution after the dialog closes.
function pdfPicker(doc, select, selected, saved, onEdit) {
  const turns = new Map(saved),
    limit = imagesPerPage;
  if (selected?.pdf && !saved.has(selected.key)) turns.set(selected.key, selected.pdf.angle);
  const { host, body, title, close } = imageDialog(t("Страницы и изображения PDF"), release);
  const toolbar = el("div", "gallery-heading"),
    nav = el("div", "gallery-nav");
  const box = el("div", "book-images"),
    status = el("span", "help");
  status.setAttribute("role", "status");
  let start = 0,
    pagesStart = 0,
    detail,
    loading = false;
  const urls = [];
  const back = button(t("К страницам"), "mini pdf-back", () => show(pagesStart));
  const previous = iconButton(t("Предыдущие изображения"), "previous", () =>
    show(Math.max(0, start - limit), detail),
  );
  const next = iconButton(t("Следующие изображения"), "next", () => show(start + limit, detail));
  next.classList.add("pdf-next");
  const jump = el("input"),
    range = el("span");
  jump.type = "text";
  jump.inputMode = "numeric";
  jump.maxLength = 5;
  jump.setAttribute("aria-label", t("Перейти к странице"));
  jump.title = t("Перейти к странице");
  function go() {
    const n = Number(jump.value);
    if (!loading && Number.isInteger(n) && n >= 1 && n <= doc.count) show(n - 1);
    else jump.value = String(start + 1);
  }
  jump.onchange = go;
  jump.onkeydown = (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      go();
    }
  };
  nav.append(previous, jump, range, next);
  toolbar.append(back, nav);
  body.append(
    el(
      "p",
      "help",
      t(
        "Поверните миниатюру и нажмите «Повернуть в книге». Чтобы изменить только обложку, нажмите «На обложку».",
      ),
    ),
    status,
    box,
  );
  host.insertBefore(toolbar, body);
  function release() {
    box.replaceChildren();
    for (const url of urls.splice(0)) URL.revokeObjectURL(url);
  }
  async function show(offset, item) {
    if (!host.open || loading) return;
    loading = true;
    release();
    body.scrollTop = 0;
    start = offset;
    detail = item;
    if (!detail) pagesStart = start;
    const total = detail ? detail.photos : doc.count,
      end = Math.min(start + limit, total);
    title.textContent = detail ? t("Изображения на странице ") + detail.pdf.number : t("Страницы PDF");
    previous.disabled = next.disabled = jump.disabled = back.disabled = true;
    back.hidden = !detail;
    jump.hidden = !!detail;
    jump.value = String(start + 1);
    range.textContent =
      (detail ? String(start + 1) : "") + (start + 1 === end ? "" : "–" + end) + " / " + total;
    nav.hidden = !!detail && total <= limit;
    status.hidden = false;
    status.textContent = t("Загружаем миниатюры…");
    const items = [];
    for (let i = start; i < end; i++) {
      const number = detail ? detail.pdf.number : i + 1,
        photo = detail ? i : -1;
      try {
        const { thumb, photos } = await doc.render(number, photo);
        if (!host.open) return;
        const thumbnail = URL.createObjectURL(thumb);
        urls.push(thumbnail);
        const name = t("Страница ") + number + (detail ? " · " + t("Рисунок ") + (i + 1) : "");
        items.push({
          key: number + ":" + photo,
          pdf: { number, photo },
          name,
          thumb,
          thumbnail,
          mime: "application/pdf",
          photos: detail?.photos ?? photos,
        });
      } catch {
        if (!host.open) return;
      }
    }
    if (items.length)
      illustrationPicker(
        box,
        items,
        (item) => {
          close();
          select(item);
        },
        () => selected,
        { turns, saved, onEdit, parts: (item) => show(0, item) },
      );
    status.hidden = items.length === end - start;
    status.textContent = status.hidden
      ? ""
      : t("Некоторые миниатюры недоступны. Можно выбрать другую страницу.");
    previous.disabled = !start;
    next.disabled = end >= total;
    jump.disabled = back.disabled = loading = false;
  }
  host.showModal();
  const page = selected?.pdf;
  pagesStart = page ? Math.floor((page.number - 1) / limit) * limit : 0;
  if (page && page.photo >= 0) show(Math.floor(page.photo / limit) * limit, selected);
  else show(pagesStart);
}

export { pdfPicker };
