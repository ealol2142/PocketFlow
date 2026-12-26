import { t } from "../../i18n.js";
import { $, button, cloneTemplate, el, iconButton } from "../dom.js";

// The two pickers share the same parent dialog, keyboard and close lifecycle.
function imageDialog(label, onClose) {
  const host = cloneTemplate("image-dialog");
  host.setAttribute("aria-label", label);
  const title = host.querySelector("h2"),
    body = host.querySelector(".pdf-pages");
  title.textContent = label;
  const close = () => host.close();
  host.querySelector(".modal-head").append(iconButton(t("Закрыть"), "close", close));
  const parentDialog = $("dialog");
  parentDialog.addEventListener("close", close, { once: true });
  host.addEventListener(
    "close",
    () => {
      parentDialog.removeEventListener("close", close);
      onClose?.();
      host.remove();
    },
    { once: true },
  );
  document.body.append(host);
  return { host, body, title, close };
}

const imagesPerPage = 6;
// Keep a small page of illustrations mounted on large, scanned books.
const nativeRotation = (item) => ["image/jpeg", "image/png", "image/gif"].includes(item.mime);
function illustrationPicker(container, images, select, selection, options = {}) {
  const turns = options.turns || new Map();
  const heading = el("div", "gallery-heading");
  const title = el("h4", "", t("Изображения в книге") + " · " + images.length);
  const grid = el("div", "image-grid"),
    summary = el("span", "help");
  summary.setAttribute("aria-live", "polite");
  const controls = el("div", "gallery-nav");
  const previous = iconButton(t("Предыдущие изображения"), "previous", () => show(page - 1));
  const next = iconButton(t("Следующие изображения"), "next", () => show(page + 1));
  const pageNumber = el("span");
  controls.append(previous, pageNumber, next);
  heading.append(title, controls);
  heading.hidden = !!options.parts;
  const limit = imagesPerPage;
  controls.hidden = images.length <= limit;
  const preview = el("div", "image-preview");
  preview.hidden = true;
  let page = 0,
    enlarged;
  function hidePreview() {
    enlarged = null;
    preview.hidden = true;
    preview.replaceChildren();
  }
  function refresh() {
    const selected = selection(),
      key = selected?.key;
    for (const item of images) {
      if (!item.pdf && !nativeRotation(item) && key !== item.key) turns.delete(item.key);
    }
    for (const card of grid.children) {
      const angle = turns.get(card.dataset.key) || 0;
      const chosen = key === card.dataset.key && (!selected.pdf || angle === selected.pdf.angle);
      const pick = card.querySelector(".pick-image");
      const apply = card.querySelector(".apply-turn");
      if (apply) {
        const saved = options.saved.get(card.dataset.key) || 0;
        apply.hidden = !angle && !saved;
        apply.textContent = angle && angle !== saved ? t("Повернуть в книге") : t("Сбросить в книге");
        const badge = card.querySelector(".saved-angle");
        badge.hidden = !saved;
        badge.textContent = t("В книге · ") + saved + "°";
      }
      card.classList.toggle("picked", chosen);
      pick.setAttribute("aria-pressed", String(chosen));
      pick.textContent = chosen ? t("Выбрана") : t("На обложку");
      card.querySelector("img").style.transform = "rotate(" + angle + "deg)";
      card.querySelector(".turn-value").textContent = angle + "°";
    }
    if (enlarged)
      preview.querySelector("img").style.transform = "rotate(" + (turns.get(enlarged) || 0) + "deg)";
    const coverOnly = key && !nativeRotation(selected) && !options.parts;
    summary.textContent = coverOnly
      ? t("Для этого формата поворот применяется только к обложке.")
      : turns.size
        ? t("Изображений с поворотом в копии: ") + turns.size
        : "";
    summary.hidden = !!options.parts || !summary.textContent;
  }
  function show(index) {
    hidePreview();
    page = index;
    grid.replaceChildren();
    previous.disabled = !page;
    next.disabled = (page + 1) * limit >= images.length;
    pageNumber.textContent = page + 1 + " / " + Math.ceil(images.length / limit);
    for (const item of images.slice(page * limit, (page + 1) * limit)) {
      const card = el("div", "image-card");
      card.dataset.key = item.key;
      const label = item.name.split("/").pop();
      const figure = button("", "image-thumb", () => {
        if (enlarged === item.key) {
          hidePreview();
          return;
        }
        enlarged = item.key;
        const full = el("img");
        full.alt = label;
        full.src = item.thumbnail;
        const close = button(t("Свернуть"), "mini", () => {
          hidePreview();
          figure.focus();
        });
        preview.replaceChildren(full, close);
        preview.hidden = false;
        refresh();
        preview.scrollIntoView?.({ block: "nearest" });
      });
      figure.title = t("Увеличить изображение");
      const img = el("img");
      img.alt = label;
      img.loading = "lazy";
      img.decoding = "async";
      const caption = el("span", "image-name", label);
      caption.title = item.name;
      figure.append(img);
      if (item.cover) figure.append(el("span", "image-badge", t("Текущая")));
      const actions = el("div", "image-turns");
      function rotate(by) {
        const angle = ((turns.get(item.key) || 0) + by + 360) % 360;
        if (angle) turns.set(item.key, angle);
        else turns.delete(item.key);
        if (item.pdf) refresh();
        else if (!nativeRotation(item) || selection()?.key === item.key) select(item);
        else if (item.cover && !selection()) select(angle ? item : null);
        else refresh();
      }
      const left = iconButton(t("Повернуть влево") + " · " + label, "turnLeft", () => rotate(-90));
      const right = iconButton(t("Повернуть вправо") + " · " + label, "turnRight", () => rotate(90));
      actions.append(left, el("span", "turn-value"), right);
      const pick = button("", "mini pick-image", () => {
        if (item.pdf) {
          select({ ...item, pdf: { ...item.pdf, angle: turns.get(item.key) || 0 } });
        } else if (selection()?.key === item.key) {
          if (item.cover) turns.delete(item.key);
          select(null);
        } else select(item);
      });
      pick.title = t("Использовать как обложку") + " · " + label;
      img.onerror = () => {
        caption.textContent = t("Не удалось открыть изображение");
        left.disabled = right.disabled = pick.disabled = figure.disabled = true;
        const apply = card.querySelector(".apply-turn");
        if (apply) apply.disabled = true;
      };
      img.src = item.thumbnail;
      card.append(figure, caption, actions, pick);
      if (item.pdf) {
        const saved = el("span", "saved-angle");
        const apply = button("", "mini apply-turn", () => {
          const angle = turns.get(item.key) || 0;
          if (angle && angle !== options.saved.get(item.key)) options.saved.set(item.key, angle);
          else {
            options.saved.delete(item.key);
            turns.delete(item.key);
          }
          options.onEdit();
          refresh();
        });
        figure.append(saved);
        card.append(apply);
      }
      if (options.parts && item.pdf.photo === -1 && item.photos) {
        const parts = button(t("Картинки") + " · " + item.photos, "mini pdf-parts", () =>
          options.parts(item),
        );
        parts.title = t("Изображения на странице ") + item.pdf.number;
        card.append(parts);
      }
      grid.append(card);
    }
    refresh();
  }
  if (images.length) {
    container.append(heading, grid, preview, summary);
    show(0);
  } else container.append(el("p", "help", t("В книге нет отдельных изображений.")));
  return { refresh, turns };
}

async function rasterCover(item, angle) {
  const img = new Image();
  img.src = item.thumbnail;
  await img.decode();
  const w = img.naturalWidth,
    h = img.naturalHeight;
  if (!w || !h) throw new Error(t("Не удалось открыть изображение"));
  const scale = Math.min(1, 2400 / Math.max(w, h));
  const canvas = el("canvas");
  canvas.width = Math.max(1, Math.round((angle % 180 ? h : w) * scale));
  canvas.height = Math.max(1, Math.round((angle % 180 ? w : h) * scale));
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((angle * Math.PI) / 180);
  ctx.drawImage(img, (-w * scale) / 2, (-h * scale) / 2, w * scale, h * scale);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.94));
  if (!blob) throw new Error(t("Не удалось открыть изображение"));
  return blob;
}

function epubPicker(images, selected, saved, apply) {
  const { host, body, close } = imageDialog(t("Изображения в книге"));
  host.classList.add("epub-preview");
  const box = el("div", "book-images"),
    actions = el("div", "modal-actions");
  let choice = selected,
    gallery;
  const turns = new Map(saved);
  gallery = illustrationPicker(
    box,
    images,
    (item) => {
      choice = item;
      gallery.refresh();
    },
    () => choice,
    { turns },
  );
  const toolbar = box.querySelector(".gallery-heading");
  toolbar.querySelector("h4").textContent = t("Всего изображений · ") + images.length;
  body.append(box);
  actions.append(
    button(t("Отмена"), "btn secondary", close),
    button(t("Применить"), "btn primary", () => {
      close();
      apply(choice, turns);
    }),
  );
  host.insertBefore(toolbar, body);
  host.append(actions);
  host.showModal();
}

export { epubPicker, illustrationPicker, imageDialog, imagesPerPage, nativeRotation, rasterCover };
