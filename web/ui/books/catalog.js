import { t } from "../../i18n.js";
import { searchCatalog, thumbnailPath } from "../api.js";
import { field } from "../dialog.js";
import { addRadioChoices, button, cloneTemplate, el } from "../dom.js";
import { localError } from "../format.js";

// Catalog requests start only after an explicit click. Preserve manually
// edited search terms when the book metadata finishes loading.
function coverSearch(bookValues, inline, choose, selected) {
  let controller;
  const providers = [
    ["apple", "Apple Books"],
    ["openlibrary", "Open Library"],
  ];

  const searchBox = cloneTemplate("cover-search");
  const provider = addRadioChoices(searchBox.querySelector("fieldset"), providers);
  const searchFields = searchBox.querySelector(".book-grid");
  const results = searchBox.querySelector(".cover-grid");
  const status = searchBox.querySelector('[role="status"]');
  const search = searchBox.querySelector("button");
  search.onclick = find;
  if (inline) {
    search.title = t("Отправить запрос выбранному каталогу");
    searchBox.querySelector('[data-part="privacy"]').remove();
  }
  const terms = {};
  for (const [key, label] of [
    ["title", t("Название для поиска")],
    ["author", t("Автор для поиска")],
    ["isbn", "ISBN"],
  ]) {
    const input = field(searchFields, "search-" + key, label);
    input.maxLength = key === "isbn" ? 32 : 512;
    input.oninput = () => {
      input.dataset.edited = "1";
      if (key !== "isbn" && !terms.isbn.dataset.edited) terms.isbn.value = "";
    };
    input.onkeydown = (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        search.click();
      }
    };
    terms[key] = input;
  }

  function pauseSearch() {
    if (controller) {
      controller.abort();
      controller = null;
      search.disabled = false;
      status.textContent = "";
    }
  }
  function sync() {
    const values = bookValues();
    for (const [key, input] of Object.entries(terms)) {
      if (!input.dataset.edited) {
        const changedQuery = terms.title.dataset.edited || terms.author.dataset.edited;
        input.value = key === "isbn" && changedQuery ? "" : values[key] || "";
      }
    }
  }
  if (!inline) sync();
  async function find() {
    if (search.matches(":disabled")) return;
    sync();
    const params = new URLSearchParams({ provider: provider.value });
    for (const [key, input] of Object.entries(terms))
      if (input.value.trim()) params.set(key, input.value.trim());
    if (!params.has("title") && !params.has("isbn")) {
      status.textContent = t("Введите название или ISBN.");
      return;
    }
    pauseSearch();
    const current = new AbortController();
    controller = current;
    search.disabled = true;
    results.replaceChildren();
    status.textContent = t("Ищем обложки…");
    try {
      if (params.has("isbn")) {
        const { normalizeISBN } = await import("/pdf/local-metadata.mjs");
        if (current.signal.aborted) return;
        const normalized = normalizeISBN(params.get("isbn"));
        if (!normalized) {
          status.textContent = t("Проверьте ISBN или очистите поле для поиска по названию.");
          return;
        }
        params.set("isbn", normalized);
      }
      const data = await searchCatalog(params, current.signal);
      if (current.signal.aborted || !searchBox.isConnected) return;
      const catalogName = providers.find(([key]) => key === params.get("provider"))[1];
      for (const item of data.items || []) {
        if (!/^(?:(?:id|apple):\d+|isbn:[\dXx-]+)$/.test(item.id) || typeof item.thumbnail !== "string")
          continue;
        const url = new URL(item.thumbnail, location.origin);
        if (url.origin !== location.origin || url.pathname !== thumbnailPath) continue;
        const thumbnail = url.href,
          title = String(item.title || t("Обложка")),
          author = String(item.author || "");
        const card = button("", "cover-card", () =>
          choose({ id: item.id, thumbnail, title, author, catalog: catalogName }),
        );
        card.dataset.id = item.id;
        card.dataset.selectedLabel = t("Выбрана");
        card.setAttribute("aria-pressed", String(selected() === item.id));
        const img = el("img");
        img.alt = "";
        img.loading = "lazy";
        img.src = thumbnail;
        const caption = el("span", "cover-title", title);
        img.onerror = () => {
          card.disabled = true;
          caption.textContent = title + t(" · изображение недоступно");
        };
        card.append(img, caption);
        if (author) card.append(el("span", "help", author));
        if (item.edition) card.append(el("span", "help", String(item.edition)));
        results.append(card);
      }
      status.textContent = results.children.length
        ? catalogName + t(" · выберите подходящую обложку.")
        : catalogName + t(" · обложки не найдены. Попробуйте изменить запрос.");
    } catch (e) {
      if (!current.signal.aborted) status.textContent = t("Поиск не удался. ") + localError(e);
    } finally {
      if (controller === current) {
        controller = null;
        search.disabled = false;
      }
    }
  }

  function markSelection(id) {
    for (const card of results.children) card.setAttribute("aria-pressed", String(card.dataset.id === id));
  }
  return { element: searchBox, markSelection, sync, pauseSearch };
}

export { coverSearch };
