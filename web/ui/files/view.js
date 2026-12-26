import { i18n, t } from "../../i18n.js";
import { refreshLibrary, showStorage, stopScanPolling } from "../device.js";
import {
  $,
  addRadioChoices,
  artwork,
  button,
  cloneTemplate,
  el,
  icon,
  iconButton,
  setNotice,
} from "../dom.js";
import { bindFileActions } from "./actions.js";
import { downloadLink, files, isEpub, parent, routeURL, sourceExtension, trail } from "./paths.js";
import { collator, dateFormat, humanSize, localError } from "../format.js";
import { state } from "../state.js";

function fileArtwork(entry) {
  if (entry.dir) return "folder";
  const ext = sourceExtension(entry.name).toLowerCase();
  switch (ext) {
    case ".epub":
      return "epub";
    case ".fb2":
    case ".fb2.zip":
      return "fb2";
    case ".pdf":
      return "pdf";
    case ".doc":
    case ".docx":
      return "doc";
    default:
      return "file";
  }
}
const sortOptions = () => [
  ["name", t("Имени")],
  ["modified", t("Дате")],
  ["size", t("Размеру")],
];
const sortBy = addRadioChoices($("sort"), sortOptions());
let ascending = true;
function showSortOrder() {
  const labels = {
    name: [t("А → Я"), t("Я → А")],
    modified: [t("Сначала старые"), t("Сначала новые")],
    size: [t("Сначала маленькие"), t("Сначала большие")],
  };
  $("sort-order").setAttribute("aria-pressed", String(ascending));
  $("order-caption").textContent = labels[sortBy.value][ascending ? 0 : 1];
}
showSortOrder();

function currentRoute() {
  const hash = location.hash.slice(1),
    sep = hash.indexOf("?");
  const key = sep === -1 ? hash : hash.slice(0, sep);
  const path = sep === -1 ? state.path : new URLSearchParams(hash.slice(sep + 1)).get("path");
  return { view: key === "device" ? "device" : "files", path: path && path.startsWith("/") ? path : "/" };
}

function breadcrumbs() {
  const nav = $("crumbs");
  nav.replaceChildren();
  $("up").disabled = state.path === "/";
  trail(state.path, (path, name) => {
    if (nav.childElementCount) nav.append(el("span", "separator", "›"));
    const node = el(path === state.path ? "span" : "a");
    if (path !== state.path) node.href = routeURL(state.view, path);
    else node.setAttribute("aria-current", "location");
    if (path === "/") node.append(artwork("drive"));
    node.append(name);
    nav.append(node);
  });
}
$("up").onclick = () => {
  if (state.connected && state.path !== "/") location.hash = routeURL(state.view, parent(state.path));
};
function selectTab() {
  for (const view of ["files", "device"]) {
    const tab = $("tab-" + view);
    tab.href = routeURL(view, state.path);
    if (state.view === view) tab.setAttribute("aria-current", "page");
    else tab.removeAttribute("aria-current");
  }
}

async function navigate() {
  if (!state.connected) return;
  setNotice();
  const route = currentRoute();
  state.path = route.path;
  state.view = route.view;
  state.selected.clear();
  $("search").value = "";
  selectTab();
  $("folder-stats").hidden = state.view === "device";
  $("device").hidden = state.view !== "device";
  $("library").hidden = state.view === "device";
  stopScanPolling();
  if (state.view === "device") {
    state.navigationId++;
    await refreshLibrary();
    return;
  }
  breadcrumbs();
  await reload();
}
window.addEventListener("hashchange", navigate);
// Reopening the root also clears a search or selection when the hash is unchanged.
$("home").onclick = (event) => {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || location.hash !== $("home").hash)
    return;
  event.preventDefault();
  navigate();
};
async function reload() {
  const id = ++state.navigationId;
  state.ready = false;
  state.entries = [];
  state.selected.clear();
  render();
  try {
    const data = await files(state.path);
    if (id !== state.navigationId) return;
    state.readerInfo.storage = data.storage;
    showStorage();
    state.path = data.path || state.path;
    state.entries = data.entries || [];
    state.ready = true;
    breadcrumbs();
    selectTab();
    render();
  } catch (e) {
    if (id !== state.navigationId || !state.connected) return;
    $("empty").textContent = t("Не удалось открыть папку.");
    setNotice(localError(e), true);
  }
}
function visibleEntries() {
  const query = $("search").value.toLocaleLowerCase(i18n.language).trim(),
    key = sortBy.value;
  return state.entries
    .filter((e) => e.name.toLocaleLowerCase(i18n.language).includes(query))
    .sort((a, b) => {
      if (!!a.dir !== !!b.dir) return a.dir ? -1 : 1;
      const delta = key === "name" ? collator.compare(a.name, b.name) : (a[key] || 0) - (b[key] || 0);
      return (ascending ? delta : -delta) || collator.compare(a.name, b.name);
    });
}

function renderSelection(list) {
  const count = state.selected.size,
    visibleChosen = list.filter((e) => state.selected.has(e.path)).length;
  $("select-all").checked = list.length > 0 && visibleChosen === list.length;
  $("select-all").indeterminate = visibleChosen > 0 && visibleChosen < list.length;
  $("select-all").disabled = !list.length;
  $("selection").hidden = !count;
  $("n-selected").textContent = t("Выбрано: ") + count;
}
function render() {
  const list = visibleEntries();
  $("mkdir").disabled = !state.ready;
  $("upload").disabled = !state.ready || state.transferring;
  $("drop").disabled = $("upload").disabled;
  $("rows").replaceChildren();
  const frag = document.createDocumentFragment();
  for (const entry of list) {
    const epub = isEpub(entry),
      type = entry.dir
        ? t("Папка")
        : epub
          ? "EPUB"
          : (entry.name.match(/\.([a-zа-я0-9]{1,8})$/i)?.[1] || t("Файл")).toUpperCase();
    const row = cloneTemplate("file-row");
    row.className = entry.dir ? "folder" : epub ? "epub" : "";
    row.classList.toggle("selected", state.selected.has(entry.path));
    const checkBox = row.querySelector("input");
    checkBox.checked = state.selected.has(entry.path);
    checkBox.setAttribute("aria-label", t("Выбрать ") + entry.name);
    checkBox.onchange = () => {
      if (checkBox.checked) state.selected.add(entry.path);
      else state.selected.delete(entry.path);
      row.classList.toggle("selected", checkBox.checked);
      renderSelection(list);
    };
    const nameCell = row.querySelector(".file-cell"),
      glyph = el("span", "type-glyph"),
      details = el("span");
    glyph.append(artwork(fileArtwork(entry)));
    details.append(el("span", "fname", entry.name));
    details.append(el("span", "file-desc", entry.dir ? type : type + " · " + humanSize(entry.size)));
    let name;
    if (entry.dir) {
      name = el("a", "name-btn");
      name.href = routeURL(state.view, entry.path);
    } else if (epub) {
      name = button("", "name-btn", () => editEpub(entry));
      name.title = t("Открыть в редакторе EPUB");
    } else name = downloadLink(entry.path, "name-btn", t("Скачать ") + entry.name);
    name.append(glyph, details);
    nameCell.append(name);
    const dt = entry.modified ? new Date(entry.modified * 1000) : null;
    const bar = row.querySelector(".row-buttons");
    if (!entry.dir) {
      const down = downloadLink(entry.path, "icon-btn", t("Скачать ") + entry.name);
      down.append(icon("download"));
      bar.append(down);
    }
    bar.append(iconButton(t("Действия с «") + entry.name + t("»"), "more", () => entryMenu(entry)));
    row.querySelector(".type-cell").textContent = type;
    row.querySelector(".size-cell").textContent = entry.dir ? "—" : humanSize(entry.size);
    row.querySelector(".date-cell").textContent =
      dt && Number.isFinite(dt.getTime()) ? dateFormat.format(dt) : "—";
    frag.append(row);
  }
  $("rows").append(frag);
  renderSelection(list);
  $("empty").hidden = list.length !== 0;
  $("empty").textContent = !state.ready
    ? t("Загрузка списка…")
    : $("search").value
      ? t("По вашему запросу ничего не найдено.")
      : t("Папка пуста.");
  const folders = list.filter((e) => e.dir).length;
  $("counts").textContent = state.ready
    ? t("Папок: ") +
      folders +
      t(" · Файлов: ") +
      (list.length - folders) +
      " · " +
      humanSize(list.reduce((n, e) => n + (e.dir ? 0 : Number(e.size) || 0), 0))
    : "";
}
$("refresh").onclick = reload;
$("hidden-files").onchange = reload;
$("search").oninput = () => {
  state.selected.clear();
  render();
};
$("sort").onchange = () => {
  ascending = sortBy.value === "name";
  showSortOrder();
  render();
};
$("sort-order").onclick = () => {
  ascending = !ascending;
  showSortOrder();
  render();
};
$("select-all").onchange = () => {
  for (const e of visibleEntries()) {
    if ($("select-all").checked) state.selected.add(e.path);
    else state.selected.delete(e.path);
  }
  render();
};
$("unselect").onclick = () => {
  state.selected.clear();
  render();
};

function translateSort() {
  const options = sortOptions();
  $("sort")
    .querySelectorAll(".choice-row span")
    .forEach((span, index) => {
      span.textContent = options[index][1];
    });
  showSortOrder();
}

const { entryMenu, editEpub } = bindFileActions(reload);

export { breadcrumbs, navigate, reload, render, translateSort };
