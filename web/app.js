"use strict";
const { t } = i18n;
const $ = id => document.getElementById(id);
const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};
const shapes = {
  up: '<path d="M12 20V4m-7 7 7-7 7 7"/>',
  device: '<rect x="5" y="2" width="14" height="20" rx="2.5"/><path d="M8 6h8m-8 4h8m-6 8h4"/>',
  edit: '<path d="M11 4H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-6M19 2l3 3-11 11-4 1 1-4zM16 5l3 3"/>',
  drive: '<rect x="2" y="13" width="20" height="7" rx="2"/><path d="m2 15 4-11h12l4 11M6 16.5h1m3 0h1"/>',
  wifi: '<path d="M2 8a16 16 0 0 1 20 0M5 12a11 11 0 0 1 14 0M8.5 15.5a5.5 5.5 0 0 1 7 0"/><circle cx="12" cy="19" r="1" fill="currentColor"/>',
  stop: '<circle cx="12" cy="12" r="9"/><rect x="9" y="9" width="6" height="6" fill="currentColor"/>',
  list: '<path d="M8 5h13M8 12h13M8 19h13M3 5h.1M3 12h.1M3 19h.1" stroke-width="2.6"/>',
  folder: '<path d="M3 7V5a1 1 0 0 1 1-1h5l2 3h9a1 1 0 0 1 1 1v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z"/>',
  "folder-plus": '<path d="M3 7V5a1 1 0 0 1 1-1h5l2 3h9a1 1 0 0 1 1 1v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z"/><path d="M12 10v6m-3-3h6"/>',
  book: '<path d="M6 4h12a1 1 0 0 1 1 1v15H7a3 3 0 0 1-3-3V7a3 3 0 0 1 2-3Zm-2 13c0-1 1-2 3-2h12M9 7h6"/>',
  file: '<path d="M6 3h8l5 5v13H6zM14 3v6h5"/>',
  upload: '<path d="M12 16V3m-5 5 5-5 5 5M4 15v5h16v-5"/>',
  download: '<path d="M12 3v13m-5-5 5 5 5-5M4 16v4h16v-4"/>',
  refresh: '<path d="M20 10a8 8 0 1 0-1.6 7M20 4v6h-6"/>',
  search: '<circle cx="10" cy="10" r="6.5"/><path d="m15 15 5.5 5.5"/>',
  more: '<circle cx="4.5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19.5" cy="12" r="1"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  pencil: '<path d="m4 16 11-11 4 4L8 20l-5 1 1-5Zm8-8 4 4"/>',
  trash: '<path d="M3 6h18M9 6V3h6v3M6 6l1 14h10l1-14M10 10v6m4-6v6"/>',
  previous: '<path d="m15 5-7 7 7 7"/>',
  next: '<path d="m9 5 7 7-7 7"/>',
  turnLeft: '<path d="M3 4v6h6M3 10a9 9 0 1 1 2 8"/>',
  turnRight: '<path d="M21 4v6h-6m6 0a9 9 0 1 0-2 8"/>',
  home: '<path d="M3 11l9-8 9 8m-16-1v10h14V10"/>'
};
function icon(key) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  node.setAttribute("viewBox","0 0 24 24");
  node.setAttribute("aria-hidden","true");
  node.setAttribute("class","icon");
  node.setAttribute("fill","none");
  node.setAttribute("stroke","currentColor");
  node.setAttribute("stroke-width","1.8");
  node.setAttribute("stroke-linecap","round");
  node.setAttribute("stroke-linejoin","round");
  node.innerHTML = shapes[key]; // All shapes are local, constant markup.
  return node;
}
document.querySelectorAll("[data-icon]").forEach(node => node.append(icon(node.dataset.icon)));
// The file list reuses the same locally bundled artwork at both icon sizes.
function artwork(key) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns,"svg"), use = document.createElementNS(ns,"use");
  svg.setAttribute("class","art");
  svg.setAttribute("viewBox",key === "library" ? "0 0 96 88" : "0 0 64 64");
  svg.setAttribute("aria-hidden","true");
  use.setAttribute("href","/interface.svg#" + key);
  svg.append(use);
  return svg;
}
function fileArtwork(entry) {
  if (entry.dir) return "folder";
  const ext = sourceExtension(entry.name).toLowerCase();
  switch (ext) {
    case ".epub": return "epub";
    case ".fb2": case ".fb2.zip": return "fb2";
    case ".pdf": return "pdf";
    case ".doc": case ".docx": return "doc";
    default: return "file";
  }
}
document.querySelectorAll("[data-art]").forEach(node => node.append(artwork(node.dataset.art)));
let nextChoiceGroup = 0;
function addRadioChoices(fieldset, options) {
  const name = "choice-" + ++nextChoiceGroup;
  const list = el("div","choice-list");
  for (const [value,caption] of options) {
    const label = el("label","choice-row"), input = el("input");
    input.type = "radio";
    input.name = name;
    input.value = value;
    input.checked = !list.childElementCount;
    label.append(input,el("span","",caption));
    list.append(label);
  }
  fieldset.append(list);
  const radios = Array.from(list.querySelectorAll("input"));
  return {
    get value() { return radios.find(radio => radio.checked).value; },
    set value(value) { radios.find(radio => radio.value === value).checked = true; }
  };
}
const sortOptions = () => [["name",t("Имени")],["modified",t("Дате")],["size",t("Размеру")]];
const sortBy = addRadioChoices($("sort"),sortOptions());
let ascending = true;
function showSortOrder() {
  const labels = {
    name: [t("А → Я"), t("Я → А")],
    modified: [t("Сначала старые"), t("Сначала новые")],
    size: [t("Сначала маленькие"), t("Сначала большие")]
  };
  $("sort-order").setAttribute("aria-pressed", String(ascending));
  $("order-caption").textContent = labels[sortBy.value][ascending ? 0 : 1];
}
showSortOrder();
const state = { connected: false, view: "files", path: "/", entries: [], selected: new Set(), ready: false };
let cancelSizeChoice;
let navigationId = 0, modalId = 0, modalBusy = false, transferring = false, zipping = false;
let collator, dateFormat, sizeFormat;
function updateFormats() {
  collator = new Intl.Collator(i18n.language, {numeric:true, sensitivity:"base"});
  dateFormat = new Intl.DateTimeFormat(i18n.language, {year:"numeric",month:"2-digit",day:"2-digit"});
  sizeFormat = new Intl.NumberFormat(i18n.language, {maximumFractionDigits:1});
}
updateFormats();
const downloadURL = path => "/download?" + new URLSearchParams({path});
const parent = path => path.slice(0,path.lastIndexOf("/")) || "/";
const leaf = path => path.split("/").filter(Boolean).pop() || "/";
const isEpub = entry => !entry.dir && /\.epub$/i.test(entry.name);
const routeURL = (view,path) => "#" + view + "?" + new URLSearchParams({path});
const localError = e => e && e.message ? i18n.message(e.message) : t("Не удалось выполнить операцию.");
function humanSize(value) {
  let n = Number(value) || 0, i = 0;
  const units = [t("Б"),t("КиБ"),t("МиБ"),t("ГиБ"),t("ТиБ")];
  while (n >= 1024 && i < units.length-1) { n /= 1024; i++; }
  return sizeFormat.format(n) + " " + units[i];
}
function setNotice(message = "", bad = false) {
  $("notice").textContent = message;
  $("notice").classList.toggle("bad",bad);
  $("notice").hidden = !message;
}
function setError(node, message = "") { node.textContent = message; node.hidden = !message; }
let connectionText = () => t("Подключение к устройству…");
function showConnection(message) {
  connectionText = message;
  cancelSizeChoice?.();
  navigationId++; modalId++;
  state.connected = false; state.ready = false; state.entries = []; state.selected.clear();
  if ($("dialog").open) $("dialog").close();
  ["tabs","library","device","footer","transfers"].forEach(id => $(id).hidden = true);
  $("rows").replaceChildren(); $("transfer-list").replaceChildren();
  setNotice();
  $("startup").hidden = false;
  $("connection-message").textContent = connectionText();
  $("retry").hidden = false;
}
async function check(response) {
  if (response.ok) return response;
  let message;
  try { message = (await response.json()).error; } catch (_) { /* HTTP status fallback */ }
  throw new Error(message || t("Ошибка устройства (HTTP ") + response.status + ").");
}
async function api(url, options = {}) {
  const response = await check(await fetch(url,{cache:"no-store",...options}));
  if (response.status === 204) return {};
  const data = await response.text();
  return data.trim() ? JSON.parse(data) : {};
}
const post = (url,body) => api(url,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
function files(path) {
  return api("/api/files?" + new URLSearchParams({path,hidden:$("hidden-files").checked ? "1" : "0"}));
}
let readerInfo;
function showStorage() {
  const storage = readerInfo.storage;
  const valid = Number.isSafeInteger(storage?.total) && storage.total > 0 &&
    Number.isSafeInteger(storage.free) && storage.free >= 0 && storage.free <= storage.total;
  $("storage-stats").hidden = !!readerInfo.preview && !valid;
  $("storage-example").hidden = !readerInfo.preview;
  $("storage-text").textContent = valid
    ? t("Свободно {free} из {total}").replace("{free}",humanSize(storage.free)).replace("{total}",humanSize(storage.total))
    : t("Объём памяти недоступен");
  const meter = $("storage-meter");
  const usedLabel = $("storage-used");
  meter.hidden = !valid;
  usedLabel.hidden = !valid;
  if (valid) {
    const used = storage.total - storage.free;
    meter.max = storage.total;
    meter.value = used;
    const percent = Math.round(100 * used / storage.total);
    const display = percent === 0 && used > 0 ? "<1" : percent === 100 && storage.free > 0 ? ">99" : percent;
    usedLabel.textContent = t("Занято {percent}%").replace("{percent}",display);
  }
}
async function refreshReaderInfo() {
  if (!state.connected) return;
  const id = navigationId;
  try {
    const data = await api("/api/status");
    if (id !== navigationId) return;
    readerInfo = data;
    showReaderInfo();
  } catch (_) { /* A background refresh must not interrupt file transfers. */ }
}
document.addEventListener("visibilitychange",() => {
  if (!document.hidden) refreshReaderInfo();
});
function showReaderInfo() {
  if (!readerInfo) return;
  showStorage();
  const {model,modelCode,preview} = readerInfo;
  const label = model && model !== "PocketBook" ? model : modelCode ? "PocketBook " + modelCode : "";
  const heading = preview ? t("Локальное демо") : label || "PocketBook";
  document.querySelectorAll(".device-name").forEach(n => n.textContent = heading);
  document.querySelectorAll(".connection .led").forEach(n => n.hidden = !!preview);
  const detail = label && modelCode && !label.includes(modelCode) ? label + " (" + modelCode + ")" : label;
  $("device-model").textContent = preview ? t("Читалка не подключена") : detail || t("Не определена");
  const iconStatus = {
    services:t("Ярлык PocketFlow добавлен в раздел «Сервисы»."),
    restartServices:t("Ярлык готов. Перезагрузите PocketBook и откройте «Приложения» → «Сервисы» → PocketFlow."),
    restart:t("Перезагрузите PocketBook. Ярлык появится в разделе «Общие»."),
    legacy:t("В разделе «Общие» остался прежний ярлык PocketFlow."),
    failed:t("Не удалось записать значок PocketFlow. Проверьте свободное место."),
    missing:t("В меню есть ярлык PocketFlow, но файлы значка отсутствуют. Для запуска используйте PFStart."),
    configured:t("Значок PocketFlow прописан в меню читалки."),
    restored:t("Восстановлен стандартный значок."),
    unsupported:t("Меню этой прошивки отличается. Настройки значка оставлены без изменений."),
  };
  const note=$("icon-status");
  note.textContent=iconStatus[readerInfo.iconState] || "";
  note.hidden=!note.textContent;
}
async function start() {
  $("retry").hidden = true;
  connectionText = () => t("Подключение к устройству…");
  $("connection-message").textContent = connectionText();
  try {
    const data = await api("/api/status");
    state.connected = true;
    $("startup").hidden = true;
    ["tabs","footer"].forEach(id => $(id).hidden = false);
    readerInfo = data;
    showReaderInfo();
    $("device-name").textContent = data.name || "PocketFlow";
    $("version").textContent = ["PocketFlow",data.version].filter(Boolean).join(" ");
    $("device-url").textContent = location.origin;
    await navigate();
  } catch (e) {
    showConnection(() => t("Нет связи с читалкой. Проверьте Wi-Fi и откройте PocketFlow на устройстве. ") + localError(e));
  }
}
$("retry").onclick = start;
function currentRoute() {
  const hash = location.hash.slice(1), sep = hash.indexOf("?");
  const key = sep === -1 ? hash : hash.slice(0,sep);
  const path = sep === -1 ? state.path : new URLSearchParams(hash.slice(sep+1)).get("path");
  return {view:key === "device" ? "device" : "files", path:path && path.startsWith("/") ? path : "/"};
}
function trail(path, add) {
  add("/", t("Память книги"));
  let built = "";
  for (const name of path.split("/").filter(Boolean)) { built += "/" + name; add(built,name); }
}
function breadcrumbs() {
  const nav = $("crumbs"); nav.replaceChildren();
  $("up").disabled = state.path === "/";
  trail(state.path,(path,name) => {
    if (nav.childElementCount) nav.append(el("span","separator","›"));
    const node = el(path===state.path ? "span" : "a");
    if (path !== state.path) node.href = routeURL(state.view,path); else node.setAttribute("aria-current","location");
    if (path === "/") node.append(artwork("drive"));
    node.append(name); nav.append(node);
  });
}
$("up").onclick = () => {
  if (state.connected && state.path !== "/") location.hash = routeURL(state.view,parent(state.path));
};
function selectTab() {
  for (const view of ["files","device"]) {
    const tab = $("tab-" + view);
    tab.href = routeURL(view,state.path);
    if (state.view === view) tab.setAttribute("aria-current","page"); else tab.removeAttribute("aria-current");
  }
}
let scanPoll, scanRequest = 0;
async function refreshLibrary(request = false) {
  clearTimeout(scanPoll);
  const seq = ++scanRequest, button = $("library-scan"), note = $("library-scan-status");
  button.disabled = true;
  try {
    const data = request ? await post("/api/library",{}) : await api("/api/library");
    if (seq !== scanRequest || state.view !== "device" || !state.connected) return;
    const labels = {
      queued:t("Обновление в очереди…"), running:t("Читалка обновляет сведения о книгах…"),
      done:t("Обновление завершено. Откройте библиотеку на читалке."),
      error:t("Читалка не подтвердила завершение. Можно повторить обновление."),
      unavailable:t("Сканер доступен на читалке с установленным приложением.")
    };
    note.textContent = labels[data.status] || "";
    const busy = ["queued","running"].includes(data.status);
    button.disabled = busy || data.status === "unavailable";
    if (busy) scanPoll = setTimeout(refreshLibrary,1200);
  } catch (err) {
    if (seq !== scanRequest) return;
    note.textContent = localError(err);
    button.disabled = false;
  }
  note.hidden = !note.textContent;
}
$("library-scan").onclick = () => refreshLibrary(true);
async function navigate() {
  if (!state.connected) return;
  setNotice();
  const route = currentRoute();
  state.path = route.path; state.view = route.view;
  state.selected.clear(); $("search").value = "";
  selectTab();
  $("folder-stats").hidden = state.view === "device";
  $("device").hidden = state.view !== "device"; $("library").hidden = state.view === "device";
  clearTimeout(scanPoll); scanRequest++;
  if (state.view === "device") { navigationId++; await refreshLibrary(); return; }
  breadcrumbs(); await reload();
}
window.addEventListener("hashchange",navigate);
// Reopening the root also clears a search or selection when the hash is unchanged.
$("home").onclick = event => {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || location.hash !== $("home").hash) return;
  event.preventDefault();
  navigate();
};
async function reload() {
  const id = ++navigationId;
  state.ready = false; state.entries = []; state.selected.clear(); render();
  try {
    const data = await files(state.path);
    if (id !== navigationId) return;
    readerInfo.storage = data.storage;
    showStorage();
    state.path = data.path || state.path; state.entries = data.entries || []; state.ready = true;
    breadcrumbs(); selectTab(); render();
  } catch (e) {
    if (id !== navigationId || !state.connected) return;
    $("empty").textContent = t("Не удалось открыть папку."); setNotice(localError(e),true);
  }
}
function visibleEntries() {
  const query = $("search").value.toLocaleLowerCase(i18n.language).trim(), key = sortBy.value;
  return state.entries.filter(e => e.name.toLocaleLowerCase(i18n.language).includes(query))
    .sort((a,b) => {
      if (!!a.dir !== !!b.dir) return a.dir ? -1 : 1;
      const delta = key === "name" ? collator.compare(a.name,b.name) : (a[key] || 0)-(b[key] || 0);
      return (ascending ? delta : -delta) || collator.compare(a.name,b.name);
    });
}
function button(label, className, handler) {
  const b = el("button",className,label); b.type = "button"; b.onclick = handler; return b;
}
function iconButton(label,key,handler) {
  const b = button("", "icon-btn",handler); b.title = label; b.setAttribute("aria-label",label); b.append(icon(key)); return b;
}
function downloadLink(path, className, label) {
  const a = el("a",className); a.href = downloadURL(path); a.download = leaf(path);
  a.title = label; a.setAttribute("aria-label",label); return a;
}
function renderSelection(list) {
  const count = state.selected.size, visibleChosen = list.filter(e => state.selected.has(e.path)).length;
  $("select-all").checked = list.length > 0 && visibleChosen === list.length;
  $("select-all").indeterminate = visibleChosen > 0 && visibleChosen < list.length;
  $("select-all").disabled = !list.length;
  $("selection").hidden = !count; $("n-selected").textContent = t("Выбрано: ") + count;
}
function render() {
  const list = visibleEntries();
  $("mkdir").disabled = !state.ready; $("upload").disabled = !state.ready || transferring; $("drop").disabled = $("upload").disabled;
  $("rows").replaceChildren(); const frag = document.createDocumentFragment();
  for (const entry of list) {
    const epub = isEpub(entry), type = entry.dir ? t("Папка") : epub ? "EPUB" : (entry.name.match(/\.([a-zа-я0-9]{1,8})$/i)?.[1] || t("Файл")).toUpperCase();
    const row = el("tr",entry.dir ? "folder" : epub ? "epub" : "");
    row.classList.toggle("selected",state.selected.has(entry.path));
    const cell = el("td","select-cell"), checkBox = el("input"); checkBox.type = "checkbox"; checkBox.checked = state.selected.has(entry.path);
    checkBox.setAttribute("aria-label",t("Выбрать ") + entry.name);
    checkBox.onchange = () => {
      if (checkBox.checked) state.selected.add(entry.path); else state.selected.delete(entry.path);
      row.classList.toggle("selected",checkBox.checked); renderSelection(list);
    };
    cell.append(checkBox); row.append(cell);
    const nameCell = el("td"), glyph = el("span","type-glyph"), details = el("span");
    glyph.append(artwork(fileArtwork(entry))); details.append(el("span","fname",entry.name));
    details.append(el("span","file-desc",entry.dir ? type : type + " · " + humanSize(entry.size)));
    let name;
    if (entry.dir) { name = el("a","name-btn"); name.href = routeURL(state.view,entry.path); }
    else if (epub) { name = button("","name-btn",() => editEpub(entry)); name.title = t("Открыть в редакторе EPUB"); }
    else name = downloadLink(entry.path,"name-btn",t("Скачать ") + entry.name);
    name.append(glyph,details); nameCell.append(name);
    const dt = entry.modified ? new Date(entry.modified * 1000) : null;
    const actions = el("td","row-actions"), bar = el("div","row-buttons");
    if (!entry.dir) { const down = downloadLink(entry.path,"icon-btn",t("Скачать ") + entry.name); down.append(icon("download")); bar.append(down); }
    bar.append(iconButton(t("Действия с «") + entry.name + t("»"),"more",() => entryMenu(entry))); actions.append(bar);
    row.append(nameCell,el("td","type-cell",type),el("td","size-cell",entry.dir ? "—" : humanSize(entry.size)),el("td","date-cell",dt && Number.isFinite(dt.getTime()) ? dateFormat.format(dt) : "—"),actions);
    frag.append(row);
  }
  $("rows").append(frag); renderSelection(list);
  $("empty").hidden = list.length !== 0;
  $("empty").textContent = !state.ready ? t("Загрузка списка…") : $("search").value ? t("По вашему запросу ничего не найдено.") : t("Папка пуста.");
  const folders = list.filter(e => e.dir).length;
  $("counts").textContent = state.ready ? t("Папок: ") + folders + t(" · Файлов: ") + (list.length-folders) + " · " + humanSize(list.reduce((n,e) => n + (e.dir ? 0 : Number(e.size) || 0),0)) : "";
}
$("refresh").onclick = reload; $("hidden-files").onchange = reload;
$("search").oninput = () => { state.selected.clear(); render(); };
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
$("select-all").onchange = () => { for (const e of visibleEntries()) { if ($("select-all").checked) state.selected.add(e.path); else state.selected.delete(e.path); } render(); };
$("unselect").onclick = () => { state.selected.clear(); render(); };
function openDialog(title) {
  modalId++; modalBusy = false;
  $("dialog-title").textContent = title; $("dialog-body").replaceChildren(); $("dialog-body").inert = false;
  $("close-dialog").disabled = false; setError($("dialog-error"));
  if (!$("dialog").open) $("dialog").showModal();
  $("dialog").scrollTop = 0;
  return modalId;
}
function closeDialog() { if (!modalBusy && $("dialog").open) $("dialog").close(); }
$("close-dialog").onclick = closeDialog;
$("dialog").addEventListener("cancel",e => { if (modalBusy) e.preventDefault(); });
$("dialog").addEventListener("close",() => { if (!$("dialog").open) modalId++; });
const activeModal = id => id === modalId && $("dialog").open;
function busyDialog(value) {
  modalBusy = value; $("close-dialog").disabled = value; $("dialog-body").inert = value;
}
function openForm() { const form = el("form","modal-form"); $("dialog-body").append(form); return form; }
function field(form, name, label, value = "", required = false, tip) {
  const box = el("label","field"); box.append(el("span","field-label",label));
  const input = el("input"); input.name = name; input.value = value; input.required = required;
  box.append(input); if (tip) box.append(el("span","help",tip));
  form.append(box); return input;
}
function submitActions(form, label, handle, danger = false) {
  const bar = el("div","modal-actions"), submit = el("button","btn " + (danger ? "danger" : "primary"),label);
  submit.type = "submit"; bar.append(button(t("Отмена"),"btn secondary",closeDialog),submit); form.append(bar);
  const id = modalId;
  form.onsubmit = async e => {
    e.preventDefault(); if (modalBusy || submit.disabled) return;
    busyDialog(true); submit.textContent = t("Выполняется…"); setError($("dialog-error"));
    try { await handle(); }
    catch (err) { if (activeModal(id)) setError($("dialog-error"),localError(err)); }
    finally { if (activeModal(id)) { busyDialog(false); submit.textContent = label; } }
  };
  return submit;
}
async function changed(message) {
  busyDialog(false); closeDialog(); setNotice(message);
  if (state.view !== "device") await reload();
}
function entryMenu(entry) {
  openDialog(t("Действия")); const body = $("dialog-body"), menu = el("div","menu");
  body.append(el("p","path-note",entry.path),menu);
  function item(title,key,fun,cls) {
    const b = button("","",fun); if (cls) b.className = cls;
    b.append(icon(key), title); menu.append(b);
  }
  if (isEpub(entry)) item(t("Редактировать EPUB"),"book",() => editEpub(entry));
  if (entry.dir) item(t("Скачать папку в ZIP"),"download",() => { closeDialog(); archive([entry.path]); });
  else {
    const link = downloadLink(entry.path,"",t("Скачать файл")); link.append(icon("download"),t("Скачать файл")); menu.append(link);
  }
  item(t("Переименовать"),"pencil",() => nameDialog(entry));
  item(t("Переместить"),"folder",() => moveDialog([entry.path]));
  item(t("Удалить"),"trash",() => deleteDialog([entry.path]),"danger-text");
}
function nameDialog(entry) {
  const folder = state.path;
  const id = openDialog(entry ? t("Переименовать") : t("Новая папка"));
  const f = openForm(); f.append(el("p","path-note",entry ? entry.path : folder));
  const input = field(f,"name",entry ? t("Новое имя") : t("Название папки"),entry ? entry.name : "",true);
  input.maxLength = 255;
  if (entry && isEpub(entry)) {
    const suggest = button(t("Взять имя из метаданных"),"mini",async () => {
      suggest.disabled = true;
      try {
        const book = await api("/api/epub?" + new URLSearchParams({path:entry.path}));
        if (activeModal(id) && book.suggestedName) {
          input.value = book.suggestedName; input.focus(); input.select();
          setError($("dialog-error"));
        }
      } catch (e) { if (activeModal(id)) setError($("dialog-error"),localError(e)); }
      finally { suggest.disabled = false; }
    });
    const row = el("div","actions"); row.append(suggest); f.append(row);
  }
  submitActions(f,entry ? t("Сохранить") : t("Создать"),async () => {
    const name = input.value;
    await post(entry ? "/api/rename" : "/api/mkdir",{path:entry ? entry.path : folder,name});
    await changed(entry ? t("Новое имя: «") + name + t("».") : t("Папка «") + name + t("» создана."));
  });
  input.focus(); input.select();
}
function deleteDialog(paths) {
  openDialog(t("Удалить выбранное?"));
  const f = openForm(); f.append(el("p","",paths.length === 1 ? t("Элемент будет удалён из памяти книги.") : t("Из памяти книги будут удалены выбранные элементы (") + paths.length + ")."));
  const list = el("ul","delete-list"); for (const path of paths) list.append(el("li","",path)); f.append(list);
  f.append(el("p","help",t("Удалять можно файлы и пустые папки. Операцию нельзя отменить.")));
  submitActions(f,t("Удалить"),async () => { await post("/api/delete",{paths}); await changed(t("Удалено: ") + paths.length + "."); },true);
}
function moveDialog(paths) {
  const id = openDialog(t("Переместить в папку")), f = openForm();
  let destination = parent(paths[0]), loadId = 0;
  const info = el("div","path-note",paths.length === 1 ? paths[0] : t("Выбрано элементов: ") + paths.length);
  const crumbs = el("nav","picker-crumbs"), list = el("div","picker-list");
  crumbs.setAttribute("aria-label",t("Папка назначения"));
  f.append(info,el("p","field-label",t("Папка назначения")),crumbs,list);
  const submit = submitActions(f,t("Переместить сюда"),async () => {
    await post("/api/move",{paths,dest:destination}); await changed(t("Перемещено в «") + destination + t("»."));
  });
  async function browse(path) {
    const generation = ++loadId;
    submit.disabled = true; setError($("dialog-error")); list.replaceChildren(el("p","help",t("Загрузка…")));
    crumbs.replaceChildren();
    trail(path,(p,name) => {
      if (crumbs.childElementCount) crumbs.append(el("span","","/"));
      crumbs.append(button(name,"",() => browse(p)));
    });
    try {
      const found = await files(path);
      if (!activeModal(id) || generation !== loadId) return;
      const dirs = (found.entries || []).filter(e => e.dir && !paths.includes(e.path));
      list.replaceChildren();
      for (const dir of dirs) { const b = button("","folder-choice",() => browse(dir.path)); b.append(icon("folder"),dir.name); list.append(b); }
      if (!dirs.length) list.append(el("p","help",t("Нет доступных вложенных папок.")));
      destination = found.path || path; submit.disabled = paths.every(p => parent(p) === destination);
    } catch (e) { if (activeModal(id) && generation === loadId) { list.replaceChildren(); setError($("dialog-error"),localError(e)); } }
  }
  browse(destination);
}
async function archive(paths) {
  if (zipping) return;
  zipping = true; $("multi-download").disabled = true;
  setNotice(t("Подготовка ZIP…"));
  try {
    const res = await check(await fetch("/api/zip",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({paths})}));
    const objectURL = URL.createObjectURL(await res.blob());
    const link = el("a"); link.href = objectURL; link.download = "PocketFlow.zip";
    document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(objectURL),60000);
    setNotice(t("Архив PocketFlow.zip передан браузеру для скачивания."));
  } catch(e) { if (state.connected) setNotice(localError(e),true); }
  finally { zipping = false; $("multi-download").disabled = false; }
}
$("mkdir").onclick = () => nameDialog(null);
$("multi-delete").onclick = () => deleteDialog([...state.selected]);
$("multi-move").onclick = () => moveDialog([...state.selected]);
$("multi-download").onclick = () => archive([...state.selected]);
const canPrepare = file => /\.(?:epub|fb2(?:\.zip)?|txt|docx|pdf)$/i.test(file.name);
const isPDF = file => /\.pdf$/i.test(file.name);
function metadataFields(container, initial = {}) {
  const inputs = {};
  for (const [key,label] of [["title",t("Название")],["author",t("Автор")],["language",t("Язык")]]) {
    const input = field(container,key,label,initial[key] || "");
    input.maxLength = key === "language" ? 127 : 1024;
    if (key === "language") input.placeholder = "ru, en-US…";
    input.oninput = () => { input.dataset.edited = "1"; };
    input.onkeydown = event => { if (event.key === "Enter") event.preventDefault(); };
    inputs[key] = input;
  }
  return inputs;
}
function metadataChanges(inputs, original) {
  const changes = {};
  for (const [key,input] of Object.entries(inputs)) {
    const value = input.value.trim();
    if (value && value !== (original[key] || "")) changes[key] = value.normalize("NFC");
  }
  return changes;
}

// Keep a small page of illustrations mounted on large, scanned books.
const nativeRotation = item => ["image/jpeg","image/png","image/gif"].includes(item.mime);
function illustrationPicker(container, images, select, selection, options={}) {
  const turns = options.turns || new Map();
  const heading = el("div","gallery-heading");
  const title = el("h4","",t("Изображения в книге") + " · " + images.length);
  const grid = el("div","image-grid"), summary = el("span","help");
  summary.setAttribute("aria-live","polite");
  const controls = el("div","gallery-nav");
  const previous = iconButton(t("Предыдущие изображения"),"previous",() => show(page-1));
  const next = iconButton(t("Следующие изображения"),"next",() => show(page+1));
  const pageNumber = el("span");
  controls.append(previous,pageNumber,next);
  heading.append(title,controls);
  heading.hidden=!!options.parts;
  const limit = 6;
  controls.hidden = images.length <= limit;
  const preview = el("div","image-preview");
  preview.hidden = true;
  let page = 0, enlarged;
  function hidePreview() {
    enlarged = null; preview.hidden = true; preview.replaceChildren();
  }
  function refresh() {
    const selected=selection(), key=selected?.key;
    for (const item of images) {
      if (!item.pdf && !nativeRotation(item) && key!==item.key) turns.delete(item.key);
    }
    for (const card of grid.children) {
      const angle = turns.get(card.dataset.key) || 0;
      const chosen = key === card.dataset.key && (!selected.pdf || angle===selected.pdf.angle);
      const pick = card.querySelector(".pick-image");
      const apply=card.querySelector(".apply-turn");
      if (apply) {
        const saved=options.saved.get(card.dataset.key)||0;
        apply.hidden=!angle && !saved;
        apply.textContent=angle && angle!==saved ? t("Повернуть в книге") : t("Сбросить в книге");
        const badge=card.querySelector(".saved-angle");
        badge.hidden=!saved;
        badge.textContent=t("В книге · ")+saved+"°";
      }
      card.classList.toggle("picked",chosen);
      pick.setAttribute("aria-pressed",String(chosen));
      pick.textContent = chosen ? t("Выбрана") : t("На обложку");
      card.querySelector("img").style.transform = "rotate("+angle+"deg)";
      card.querySelector(".turn-value").textContent = angle + "°";
    }
    if (enlarged) preview.querySelector("img").style.transform = "rotate("+(turns.get(enlarged)||0)+"deg)";
    const coverOnly = key && !nativeRotation(selected) && !options.parts;
    summary.textContent = coverOnly ? t("Для этого формата поворот применяется только к обложке.") :
      turns.size ? t("Изображений с поворотом в копии: ") + turns.size : "";
    summary.hidden = !!options.parts || !summary.textContent;
  }
  function show(index) {
    hidePreview();
    page=index;
    grid.replaceChildren();
    previous.disabled = !page;
    next.disabled = (page+1)*limit >= images.length;
    pageNumber.textContent = (page+1)+" / "+Math.ceil(images.length/limit);
    for (const item of images.slice(page*limit,(page+1)*limit)) {
      const card=el("div","image-card");
      card.dataset.key=item.key;
      const label = item.name.split("/").pop();
      const figure = button("","image-thumb",() => {
        if (enlarged===item.key) { hidePreview(); return; }
        enlarged=item.key;
        const full=el("img"); full.alt=label; full.src=item.thumbnail;
        const close=button(t("Свернуть"),"mini",()=>{ hidePreview(); figure.focus(); });
        preview.replaceChildren(full,close);
        preview.hidden=false; refresh();
        preview.scrollIntoView?.({block:"nearest"});
      });
      figure.title=t("Увеличить изображение");
      const img=el("img"); img.alt=label; img.loading="lazy"; img.decoding="async";
      const caption=el("span","image-name",label); caption.title=item.name;
      figure.append(img);
      if (item.cover) figure.append(el("span","image-badge",t("Текущая")));
      const actions=el("div","image-turns");
      function rotate(by) {
        const angle=((turns.get(item.key)||0)+by+360)%360;
        if (angle) turns.set(item.key,angle); else turns.delete(item.key);
        if (item.pdf) refresh();
        else if (!nativeRotation(item) || selection()?.key===item.key) select(item);
        else if (item.cover && !selection()) select(angle ? item : null);
        else refresh();
      }
      const left=iconButton(t("Повернуть влево") + " · " + label,"turnLeft",()=>rotate(-90));
      const right=iconButton(t("Повернуть вправо") + " · " + label,"turnRight",()=>rotate(90));
      actions.append(left,el("span","turn-value"),right);
      const pick=button("","mini pick-image",()=>{
        if (item.pdf) {
          select({...item,pdf:{...item.pdf,angle:turns.get(item.key)||0}});
        } else if (selection()?.key===item.key) {
          if (item.cover) turns.delete(item.key);
          select(null);
        } else select(item);
      });
      pick.title=t("Использовать как обложку") + " · " + label;
      img.onerror=()=>{
        caption.textContent=t("Не удалось открыть изображение");
        left.disabled=right.disabled=pick.disabled=figure.disabled=true;
        const apply=card.querySelector(".apply-turn");
        if (apply) apply.disabled=true;
      };
      img.src=item.thumbnail;
      card.append(figure,caption,actions,pick);
      if (item.pdf) {
        const saved=el("span","saved-angle");
        const apply=button("","mini apply-turn",()=>{
          const angle=turns.get(item.key)||0;
          if (angle && angle!==options.saved.get(item.key)) options.saved.set(item.key,angle);
          else { options.saved.delete(item.key); turns.delete(item.key); }
          options.onEdit();
          refresh();
        });
        figure.append(saved);
        card.append(apply);
      }
      if (options.parts && item.pdf.photo===-1 && item.photos) {
        const parts=button(t("Картинки") + " · " + item.photos,"mini pdf-parts",()=>options.parts(item));
        parts.title=t("Изображения на странице ") + item.pdf.number;
        card.append(parts);
      }
      grid.append(card);
    }
    refresh();
  }
  if (images.length) {
    container.append(heading,grid,preview,summary);
    show(0);
  } else container.append(el("p","help",t("В книге нет отдельных изображений.")));
  return {refresh,turns};
}

// Only retain one batch of thumbnails. The cover job stores page and image
// numbers so it can be rendered at full resolution after the dialog closes.
function pdfPicker(doc, select, selected, saved, onEdit) {
  const turns=new Map(saved), limit=6;
  if (selected?.pdf && !saved.has(selected.key)) turns.set(selected.key,selected.pdf.angle);
  const host=el("dialog","pdf-preview");
  host.setAttribute("aria-label",t("Страницы и изображения PDF"));
  const heading=el("div","modal-head"), title=el("h2");
  const toolbar=el("div","gallery-heading"), nav=el("div","gallery-nav");
  const body=el("div","pdf-pages");
  const box=el("div","book-images"), status=el("span","help");
  status.setAttribute("role","status");
  let start=0, pagesStart=0, detail, loading=false;
  const urls=[];
  const back=button(t("К страницам"),"mini pdf-back",()=>show(pagesStart));
  const previous=iconButton(t("Предыдущие изображения"),"previous",()=>show(Math.max(0,start-limit),detail));
  const next=iconButton(t("Следующие изображения"),"next",()=>show(start+limit,detail));
  next.classList.add("pdf-next");
  const jump=el("input"), range=el("span");
  jump.type="text"; jump.inputMode="numeric"; jump.maxLength=5;
  jump.setAttribute("aria-label",t("Перейти к странице"));
  jump.title=t("Перейти к странице");
  function go() {
    const n=Number(jump.value);
    if (!loading && Number.isInteger(n) && n>=1 && n<=doc.count) show(n-1);
    else jump.value=String(start+1);
  }
  jump.onchange=go;
  jump.onkeydown=e=>{ if (e.key==="Enter") { e.preventDefault(); go(); } };
  nav.append(previous,jump,range,next);
  const close=()=>host.close();
  heading.append(title,iconButton(t("Закрыть"),"close",close));
  toolbar.append(back,nav);
  body.append(el("p","help",t("Поверните миниатюру и нажмите «Повернуть в книге». Чтобы изменить только обложку, нажмите «На обложку».")),status,box);
  host.append(heading,toolbar,body);
  document.body.append(host);
  function release() {
    box.replaceChildren();
    for (const url of urls.splice(0)) URL.revokeObjectURL(url);
  }
  $("dialog").addEventListener("close",close,{once:true});
  host.addEventListener("close",()=>{
    $("dialog").removeEventListener("close",close);
    release(); host.remove();
  },{once:true});
  async function show(offset, item) {
    if (!host.open || loading) return;
    loading=true; release();
    body.scrollTop=0;
    start=offset; detail=item;
    if (!detail) pagesStart=start;
    const total=detail ? detail.photos : doc.count, end=Math.min(start+limit,total);
    title.textContent=detail ? t("Изображения на странице ")+detail.pdf.number : t("Страницы PDF");
    previous.disabled=next.disabled=jump.disabled=back.disabled=true;
    back.hidden=!detail;
    jump.hidden=!!detail;
    jump.value=String(start+1);
    range.textContent=(detail ? String(start+1) : "")+(start+1===end?"":"–"+end)+" / "+total;
    nav.hidden=!!detail && total<=limit;
    status.hidden=false;
    status.textContent=t("Загружаем миниатюры…");
    const items=[];
    for (let i=start;i<end;i++) {
      const number=detail ? detail.pdf.number : i+1, photo=detail ? i : -1;
      try {
        const {thumb,photos}=await doc.render(number,photo);
        if (!host.open) return;
        const thumbnail=URL.createObjectURL(thumb);
        urls.push(thumbnail);
        const name=t("Страница ")+number+(detail ? " · "+t("Рисунок ")+(i+1) : "");
        items.push({key:number+":"+photo,pdf:{number,photo},name,thumb,thumbnail,mime:"application/pdf",photos:detail?.photos ?? photos});
      } catch {
        if (!host.open) return;
      }
    }
    if (items.length) illustrationPicker(box,items,item=>{
      close();
      select(item);
    },()=>selected,{turns,saved,onEdit,parts:item=>show(0,item)});
    status.hidden=items.length===end-start;
    status.textContent=status.hidden ? "" : t("Некоторые миниатюры недоступны. Можно выбрать другую страницу.");
    previous.disabled=!start;
    next.disabled=end>=total;
    jump.disabled=back.disabled=loading=false;
  }
  host.showModal();
  const page=selected?.pdf;
  pagesStart=page ? Math.floor((page.number-1)/limit)*limit : 0;
  if (page && page.photo>=0) show(Math.floor(page.photo/limit)*limit,selected);
  else show(pagesStart);
}

async function rasterCover(item, angle) {
  const img = new Image();
  img.src = item.thumbnail;
  await img.decode();
  const w=img.naturalWidth, h=img.naturalHeight;
  if (!w || !h) throw new Error(t("Не удалось открыть изображение"));
  const scale=Math.min(1,2400/Math.max(w,h));
  const canvas=el("canvas");
  canvas.width=Math.max(1,Math.round((angle%180?h:w)*scale));
  canvas.height=Math.max(1,Math.round((angle%180?w:h)*scale));
  const ctx=canvas.getContext("2d");
  ctx.fillStyle="white"; ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.translate(canvas.width/2,canvas.height/2);
  ctx.rotate(angle*Math.PI/180);
  ctx.drawImage(img,-w*scale/2,-h*scale/2,w*scale,h*scale);
  const blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/jpeg",.94));
  if (!blob) throw new Error(t("Не удалось открыть изображение"));
  return blob;
}

function epubPicker(images, selected, saved, apply) {
  const host=el("dialog","pdf-preview epub-preview");
  host.setAttribute("aria-label",t("Изображения в книге"));
  const head=el("div","modal-head"), body=el("div","pdf-pages");
  const close=()=>host.close();
  head.append(el("h2","",t("Изображения в книге")),iconButton(t("Закрыть"),"close",close));
  const box=el("div","book-images"), actions=el("div","modal-actions");
  let choice=selected, gallery;
  const turns=new Map(saved);
  gallery=illustrationPicker(box,images,item=>{
    choice=item;
    gallery.refresh();
  },()=>choice,{turns});
  const toolbar=box.querySelector(".gallery-heading");
  toolbar.querySelector("h4").textContent=t("Всего изображений · ")+images.length;
  body.append(box);
  actions.append(button(t("Отмена"),"btn secondary",close),button(t("Применить"),"btn primary",()=>{
    close();
    apply(choice,turns);
  }));
  host.append(head,toolbar,body,actions);
  document.body.append(host);
  $("dialog").addEventListener("close",close,{once:true});
  host.addEventListener("close",()=>{
    $("dialog").removeEventListener("close",close);
    host.remove();
  },{once:true});
  host.showModal();
}

function coverPicker(container, bookValues, {inline=false,images=[],pdf=false}={}) {
  const panel = el("section","cover-picker inline-cover");
  const heading = el("h4","",pdf || images.length ? t("Изображения и обложка") : t("Обложка"));
  const chosen = el("div","chosen-cover");
  const chosenLabel = el("span"), chosenImage = el("img");
  chosenImage.alt = ""; chosenImage.hidden = true;
  const reset = button("","mini",() => {
    const original=images.find(i=>i.cover);
    if (original) turns.delete(original.key);
    select(null);
  });
  const comparison=el("div","cover-comparison");
  comparison.setAttribute("role","status");
  comparison.setAttribute("aria-atomic","true");
  const current=el("div","current-cover"), original=el("img"), currentLabel=el("span");
  original.alt=t("Текущая обложка");
  original.hidden=true;
  current.append(original,currentLabel);
  chosen.append(chosenImage,chosenLabel,reset);
  comparison.append(current,chosen);
  let originalURL="", pdfDoc;
  let turns=new Map();
  const edited=el("div","edit-count help");
  edited.setAttribute("role","status");
  function showEdits() {
    edited.hidden=!turns.size || !active;
    edited.textContent=t("Поворотов в книге · ")+turns.size;
    if (pdf && turns.size) edited.append(el("small","",t("Страницы с поворотами сохранятся в EPUB как изображения.")));
  }
  function setCurrent(src, label) {
    currentLabel.textContent=label || (src ? t("Текущая обложка") : t("Обложка не выбрана"));
    reset.textContent=src ? t("Оставить исходную") : t("Сбросить выбор");
    original.hidden=!src;
    if (!src) return;
    if (typeof src!=="string") originalURL=URL.createObjectURL(src);
    original.onerror=()=>{original.hidden=true; currentLabel.textContent=t("Не удалось открыть изображение");};
    original.src=originalURL || src;
  }
  const sourceRow=el("div","cover-source-row");
  const local = field(sourceRow,"local-cover",t("Выбрать файл…"));
  local.title = t("JPEG или PNG, до 8 МиБ");
  local.type = "file"; local.accept = "image/jpeg,image/png,.jpg,.jpeg,.png";
  const localErrorNode = el("p","error"); localErrorNode.hidden = true; localErrorNode.setAttribute("role","alert");
  local.closest("label").classList.add("cover-file");
  const searchBox = el("div","cover-search");
  searchBox.append(el("h5","",t("Поиск обложки в каталоге")));
  const providerLabel = el("fieldset","choice-group");
  providerLabel.append(el("legend","",t("Каталог")));
  const provider = addRadioChoices(providerLabel,[["apple","Apple Books"],["openlibrary","Open Library"]]);
  const searchFields = el("div","book-grid");
  const terms = {};
  for (const [key,label] of [["title",t("Название для поиска")],["author",t("Автор для поиска")],["isbn","ISBN"]]) {
    const input = field(searchFields,"search-" + key,label);
    input.maxLength = key === "isbn" ? 32 : 512;
    input.oninput = () => {
      input.dataset.edited = "1";
      if (key !== "isbn" && !terms.isbn.dataset.edited) terms.isbn.value = "";
    };
    input.onkeydown = event => { if (event.key === "Enter") { event.preventDefault(); search.click(); } };
    terms[key] = input;
  }
  const search = button(t("Найти варианты"),"btn secondary",find);
  const info = el("p","help",t("По нажатию читалка передаст поисковый запрос выбранному каталогу."));
  const controls = el("div","catalog-controls"); controls.append(providerLabel,search);
  const status = el("p","help"); status.setAttribute("role","status");
  const results = el("div","cover-grid");
  searchBox.append(searchFields,controls);
  if (inline) search.title = t("Отправить запрос выбранному каталогу");
  else searchBox.append(info);
  searchBox.append(status,results);
  const browse=pdf && button(t("Страницы и изображения PDF"),"btn pdf-browse",()=>pdfPicker(pdfDoc,select,selection,turns,showEdits));
  setCurrent(images.find(i=>i.cover)?.thumbnail);
  if (browse) {
    browse.setAttribute("aria-haspopup","dialog");
    browse.disabled=true;
    sourceRow.prepend(browse);
  } else if (images.length) {
    const open=button(t("Изображения в книге")+" · "+images.length,"btn epub-browse",()=>{
      epubPicker(images,selection,turns,(item,edits)=>{
        turns=edits;
        select(item);
      });
    });
    open.setAttribute("aria-haspopup","dialog");
    sourceRow.prepend(open);
  }
  panel.append(heading,comparison,sourceRow,edited,localErrorNode,searchBox);
  container.append(panel);
  let selection = null, objectURL = "", controller, active=true;
  function clearObjectURL() { if (objectURL) URL.revokeObjectURL(objectURL); objectURL = ""; }
  function pauseSearch() {
    if (controller) {
      controller.abort();
      controller = null;
      search.disabled = false;
      status.textContent = "";
    }
  }
  $("dialog").addEventListener("close",() => {
    pauseSearch(); clearObjectURL();
    if (originalURL) URL.revokeObjectURL(originalURL);
    pdfDoc?.close().catch(()=>{});
  },{once:true});
  function sync() {
    const values = bookValues();
    for (const [key,input] of Object.entries(terms)) {
      if (!input.dataset.edited) {
        const changedQuery = terms.title.dataset.edited || terms.author.dataset.edited;
        input.value = key === "isbn" && changedQuery ? "" : values[key] || "";
      }
    }
  }
  if (!inline) sync();
  function showSelection(enabled) {
    active=enabled;
    showEdits();
    current.hidden=inline && active && !!selection;
    chosen.hidden=!active || !selection;
    for (const card of results.children) card.setAttribute("aria-pressed",String(active && card.dataset.id===selection?.id));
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
    const angle=item?.pdf?.angle || turns.get(item?.key) || 0;
    chosenImage.style.transform = "rotate("+angle+"deg)";
    if (item) chosenImage.src = objectURL || item.thumbnail; else chosenImage.removeAttribute("src");
    chosenLabel.replaceChildren();
    if (item) {
      const source=item.file ? t("Файл")+" · "+item.file.name : item.name?.split("/").pop() ||
        [item.catalog,item.title,item.author].filter(Boolean).join(" · ");
      chosenLabel.append(t("Выбранная обложка"),el("small","",source+(angle ? " · "+angle+"°" : "")));
      comparison.scrollIntoView?.({block:"nearest"});
    }
    reset.hidden = !item;
  }
  local.onchange = () => {
    const file = local.files[0];
    if (!file) return;
    if (file.size > 8 * 1024 * 1024 || !(/image\/(jpeg|png)/i.test(file.type) || (!file.type && /\.(jpe?g|png)$/i.test(file.name)))) {
      local.value = "";
      setError(localErrorNode,t("Выберите изображение JPEG или PNG до 8 МиБ."));
      return;
    }
    select({file});
  };
  async function find() {
    if (search.matches(":disabled")) return;
    sync();
    const params = new URLSearchParams({provider:provider.value});
    for (const [key,input] of Object.entries(terms)) if (input.value.trim()) params.set(key,input.value.trim());
    if (!params.has("title") && !params.has("isbn")) { status.textContent = t("Введите название или ISBN."); return; }
    pauseSearch();
    const current = new AbortController();
    controller = current;
    search.disabled = true; results.replaceChildren(); status.textContent = t("Ищем обложки…");
    try {
      if (params.has("isbn")) {
        const {normalizeISBN} = await import("/pdf/local-metadata.mjs");
        if (current.signal.aborted) return;
        const normalized = normalizeISBN(params.get("isbn"));
        if (!normalized) { status.textContent = t("Проверьте ISBN или очистите поле для поиска по названию."); return; }
        params.set("isbn",normalized);
      }
      const data = await api("/api/covers?" + params,{signal:current.signal});
      if (current.signal.aborted || !panel.isConnected) return;
      const catalogName = params.get("provider") === "apple" ? "Apple Books" : "Open Library";
      for (const item of data.items || []) {
        if (!/^(?:(?:id|apple):\d+|isbn:[\dXx-]+)$/.test(item.id) || typeof item.thumbnail !== "string") continue;
        const url = new URL(item.thumbnail,location.origin);
        if (url.origin !== location.origin || url.pathname !== "/api/cover-thumbnail") continue;
        const thumbnail = url.href, title = String(item.title || t("Обложка")), author = String(item.author || "");
        const card = button("","cover-card",() => select({id:item.id,thumbnail,title,author,catalog:catalogName}));
        card.dataset.id = item.id;
        card.setAttribute("aria-pressed",String(selection?.id === item.id));
        const img = el("img"); img.alt = ""; img.loading = "lazy"; img.src = thumbnail;
        const caption = el("span","cover-title",title);
        img.onerror = () => { card.disabled = true; caption.textContent = title + t(" · изображение недоступно"); };
        card.append(img,caption);
        if (author) card.append(el("span","help",author));
        if (item.edition) card.append(el("span","help",String(item.edition)));
        results.append(card);
      }
      status.textContent = results.children.length ? catalogName + t(" · выберите подходящую обложку.") : catalogName + t(" · обложки не найдены. Попробуйте изменить запрос.");
    } catch (e) {
      if (!current.signal.aborted) status.textContent = t("Поиск не удался. ") + localError(e);
    } finally { if (controller === current) { controller = null; search.disabled = false; } }
  }
  select(null);
  async function appendEdits(data) {
    const rotations=Object.fromEntries(turns);
    if (selection?.file) data.set("cover",selection.file,selection.file.name);
    if (selection?.id) data.set("coverId",selection.id);
    if (selection?.key) {
      if (nativeRotation(selection)) {
        data.set("coverKey",selection.key);
      } else {
        data.set("cover",await rasterCover(selection,rotations[selection.key]||0),"cover.jpg");
        delete rotations[selection.key];
      }
    }
    if (Object.keys(rotations).length) data.set("rotations",JSON.stringify(rotations));
  }
  function attachPdf(doc) {
    pdfDoc=doc;
    if (doc) browse.disabled=false;
    else browse.replaceWith(el("p","help",t("Просмотр PDF недоступен. Вы можете отправить оригинал без изменений.")));
  }
  return {sync, pauseSearch, setCurrent, showSelection, appendEdits, attachPdf,
    get pdfTurns() {return pdf ? Object.fromEntries(turns) : undefined;},
    get value() {return selection?.pdf ? {pdf:selection.pdf} : selection;}};
}

const sourceExtension = name => name.match(/\.fb2\.zip$|\.[^.]+$/i)?.[0] || "";
const filenameEncoder = new TextEncoder();
const nameBytes = value => filenameEncoder.encode(value).length;
const reservedName = name => /^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|CLOCK\$|(?:COM|LPT)[1-9¹²³])$/i.test(name.split(".")[0].trimEnd()) || /^\.(?:pocketflow|pocketshelf)-/i.test(name);
function fitNamePart(text, budget) {
  if (nameBytes(text) <= budget) return text;
  let size = 0, result = "";
  for (const char of text) {
    size += nameBytes(char);
    if (size > budget) break;
    result += char;
  }
  return result.replace(/[ .]+$/g,"");
}
const sourceTitle = stem => stem.replace(/_/g," ").replace(/\s+/g," ").trim();
const removeCopySuffix = value => value.replace(/(?:\s+[—–-]\s+(?:InkPad|PocketBook)(?:\s+\(\d+\))?)+$/i,"").trim();
function displayName(title,author,stem,extension,maxBytes=255) {
  const clean = value => value.replace(/[\\/:*?"<>|\u0000-\u001f\u007f-\u009f\s]+/g," ").replace(/^[. ]+|[. ]+$/g,"");
  const raw = sourceTitle(stem), fallback = removeCopySuffix(raw);
  if (raw !== fallback && !title.includes("/") && removeCopySuffix(sourceTitle(title)) === fallback) title = fallback;
  title = clean(title) || clean(fallback) || "Book";
  author = clean(author.replace(/; /g,", "));
  const budget = maxBytes - nameBytes(extension), sep = " — ";
  let base = title;
  if (author) {
    if (title === clean(fallback) && title.toLowerCase().startsWith((author + sep).toLowerCase()) && title.length > author.length + sep.length) {
      title = title.slice(author.length + sep.length);
    }
    author = fitNamePart(author,budget - nameBytes(sep) - Math.min(nameBytes(title), Math.floor(budget / 2)));
    base = author + sep + fitNamePart(title,budget - nameBytes(author + sep));
  }
  if (reservedName(base + extension)) base = "_" + base;
  return fitNamePart(base,budget) + extension;
}

const layoutTextHint = () => t("Задаёт шрифт с засечками, боковые поля по 3 % и межстрочный интервал 1,35.");
const inkPadLayoutHint = () => layoutTextHint() + t(" Подгоняет иллюстрации и таблицы по ширине страницы и переносит длинные строки кода.");
const fixedLayoutHint = () => t("У этой книги фиксированная вёрстка. Положение текста и иллюстраций задано на каждой странице.");

// Short paths helped the PB740-2 display the Home cover. This is a
// conservative target for automatic PDF names, not a filesystem limit.
function pdfBookName(title,author,stem,folder) {
  title=(title || removeCopySuffix(sourceTitle(stem))).normalize("NFC");
  author=author.normalize("NFC");
  const directory="/mnt/ext1"+(folder === "/" ? "/" : folder+"/");
  // Keep a usable filename even when the directory alone exceeds the target.
  const budget=Math.max(32,88-nameBytes(directory));
  const full=displayName(title,author,stem,".epub");
  if (nameBytes(full)<=budget) return full;

  // Preserve the actual metadata and the selected cover. Drop series and
  // subtitle text from the filename before trimming the main title.
  const main=title.replace(/(?:\s+\([^()]*\)|\s+\[[^\]]*\])+\s*$/u,"").trim() || title;
  let short=main;
  if (nameBytes(displayName(main,author,stem,".epub"))>budget) {
    const first=main.split(/(?:[.:] | [—–] )/,1)[0].trim();
    if ([...first].length>=8) short=first;
  }
  const compact=displayName(short,author,stem,".epub");
  if (nameBytes(compact)<=budget) return compact;
  // Prefer a complete title to a cut-off author and a few letters of title.
  return displayName(short,"",stem,".epub",budget);
}

function uploadBook(file, list, changed, dest) {
  const section = $("upload-book").content.firstElementChild.cloneNode(true);
  list.append(section);
  const part = key => section.querySelector('[data-part="' + key + '"]');
  const control = key => section.querySelector('[data-key="' + key + '"]');
  const enabled = control("enabled"), settings = part("settings"), edits = part("prepare");
  const name = control("name"), layout = control("layout");
  const ext = sourceExtension(file.name), stem = file.name.slice(0,file.name.length - ext.length);
  const existingEpub = ext.toLowerCase() === ".epub";
  const sourceFormat = ext ? ext.slice(1).toUpperCase() + t(" (исходный формат)") : t("Исходный формат");
  const mode = addRadioChoices(control("mode"),existingEpub
    ? [["original",t("Сохранить содержимое EPUB")],["prepare",t("Редактировать EPUB")]]
    : [["original",sourceFormat],["prepare","EPUB"]]);
  if (existingEpub) control("mode").querySelector("legend").textContent = t("Обработка EPUB");
  const naming = addRadioChoices(control("naming"),[["original",t("Исходное")],["book",t("Автор — Название")],["custom",t("Ввести вручную")]]);
  const pdfMode = addRadioChoices(control("pdf-mode"),[
    ["text",t("Текстовая книга с распознаванием сканов")],
    ["auto",t("Текст и снимки сложных страниц")],["images",t("Все страницы изображениями")]
  ]);
  const layoutHint = part("layout-note");
  layoutHint.id = control("mode").querySelector("input").name + "-layout-help";
  layout.setAttribute("aria-describedby",layoutHint.id);
  let namingEdited = false;
  const source = {title:"",author:"",language:"",isbn:"",fixed:false};
  const inputs = metadataFields(section.querySelector(".meta-fields"));
  inputs.title.placeholder = removeCopySuffix(sourceTitle(stem));
  let pending = false, started = false;
  const prepare = () => enabled.checked && mode.value === "prepare";
  const values = () => ({title:inputs.title.value.trim() || source.title || removeCopySuffix(sourceTitle(stem)),
    author:inputs.author.value.trim() || source.author, isbn:source.isbn});
  const cover = coverPicker(section.querySelector(".cover-slot"),values,{inline:true,pdf:isPDF(file)});
  const embeddedCover=existingEpub || /\.fb2(?:\.zip)?$/i.test(file.name);
  let manualName;
  const outExt = () => prepare() ? ".epub" : ext;
  const suggestedName = () => {
    const meta = prepare() ? {title:inputs.title.value.trim() || source.title,author:inputs.author.value.trim() || source.author} : source;
    if (isPDF(file) && prepare()) return pdfBookName(meta.title,meta.author,stem,dest);
    return displayName(meta.title,meta.author,stem,outExt());
  };
  const requiresMeta = () => enabled.checked && (prepare() || naming.value === "book");
  section.querySelector(".book-filename").textContent = file.name;
  section.querySelector(".file-size").textContent = humanSize(file.size);
  control("mode").disabled = !canPrepare(file);
  control("naming").querySelector('input[value="book"]').disabled = !canPrepare(file);
  let preferredMode = canPrepare(file) ? "prepare" : "original";
  let preferredNaming = canPrepare(file) ? "book" : "original";
  part("pdf").hidden = !isPDF(file);
  enabled.setAttribute("aria-label",t("Адаптировать книгу «") + file.name + t("»"));
  function updateModeStatus() {
    let label = t("Без изменений");
    if (prepare()) label = /\.epub$/i.test(file.name) ? t("Адаптация EPUB") : t("Создание EPUB");
    else if (enabled.checked && name.value.trim() && name.value.trim() !== file.name) label = t("Только переименование");
    const status = part("current-mode");
    if (status.textContent !== label) status.textContent = label;
  }
  function refresh() {
    settings.disabled = !enabled.checked;
    edits.disabled = !prepare();
    name.disabled = naming.value !== "custom";
    name.required = enabled.checked && !name.disabled;
    const automatic = naming.value === "book" ? suggestedName() : stem + outExt();
    name.value = !enabled.checked ? file.name : naming.value === "custom" ? (manualName ?? automatic) : automatic;
    name.title = name.value;
    const editingName = enabled.checked && naming.value === "custom";
    part("manual-name").hidden = !editingName;
    part("name-preview").hidden = editingName;
    part("filename").textContent = name.value;
    updateModeStatus();
    part("metastatus").hidden = !requiresMeta() || !part("metastatus").textContent;
    const fixed = source.fixed || (isPDF(file) && pdfMode.value === "images");
    if (isPDF(file)) {
      const hints = {
        text:t("Можно менять шрифт и искать слова. Сканы без текста распознаются в этом браузере на русском и английском. Это может занять несколько минут."),
        auto:t("Текстовые страницы можно читать с любым размером шрифта. Сканы и сложные страницы сохраняются снимками."),
        images:t("Каждая страница сохраняется целиком с исходной вёрсткой.")
      };
      part("pdf-hint").textContent = hints[pdfMode.value];
    }
    layout.disabled = !!fixed;
    if (isPDF(file) && pdfMode.value === "images") {
      layoutHint.textContent = t("Страницы сохраняются изображениями. Чтобы менять шрифт и интервалы, выберите режим текстовой книги ниже.");
    } else {
      layoutHint.textContent = source.fixed ? fixedLayoutHint() : inkPadLayoutHint();
    }
    changed();
  }
  async function loadMeta() {
    if (started || (!requiresMeta() && !embeddedCover)) return;
    if (embeddedCover) cover.setCurrent(null,t("Проверяем обложку…"));
    started = true; pending = true; part("metastatus").textContent = t("Читаем метаданные на вашем устройстве…"); refresh();
    try {
      let meta;
      if (isPDF(file)) {
        const {openPdfPreview}=await import("/pdf/preview.mjs");
        const doc=await openPdfPreview(file);
        if (!section.isConnected || !$("dialog").open) { await doc.close(); return; }
        meta=doc.metadata;
        cover.attachPdf(doc);
      } else {
        const {readMetadata} = await import("/pdf/local-metadata.mjs");
        meta=await readMetadata(file);
      }
      if (!section.isConnected || !$("dialog").open) return;
      if (embeddedCover) cover.setCurrent(meta.cover);
      for (const key of Object.keys(source)) if (meta[key]) source[key] = meta[key];
      for (const [key,input] of Object.entries(inputs)) if (!input.dataset.edited) input.value = source[key];
      part("metastatus").textContent = "";
    } catch (_) {
      if (isPDF(file)) cover.attachPdf(null);
      if (embeddedCover) cover.setCurrent(null,t("Не удалось проверить обложку"));
      part("metastatus").textContent = t("Метаданные не удалось прочитать. Можно заполнить поля вручную.");
    } finally {
      pending = false; cover.sync(); refresh();
    }
  }
  function settingsChanged() {
    if (!prepare()) cover.pauseSearch();
    cover.showSelection(prepare());
    refresh(); loadMeta();
  }
  section.querySelector(".meta-fields").addEventListener("input",() => { cover.sync(); refresh(); });
  name.oninput = () => { manualName = name.value; name.title = name.value; updateModeStatus(); };
  enabled.onchange = () => {
    if (enabled.checked) {
      mode.value = preferredMode;
      naming.value = preferredNaming;
    } else {
      preferredMode = mode.value;
      preferredNaming = naming.value;
      mode.value = "original";
      naming.value = "original";
    }
    settingsChanged();
  };
  name.onkeydown = event => { if (event.key === "Enter") event.preventDefault(); };
  control("mode").onchange = () => {
    if (!namingEdited) naming.value = prepare() ? "book" : "original";
    settingsChanged();
  };
  control("naming").onchange = () => { namingEdited = true; settingsChanged(); };
  control("pdf-mode").onchange = refresh;
  settingsChanged();
  return {
    get waiting() {return pending && requiresMeta();},
    job() {
      if (!enabled.checked) return {file, prepare:false, uploadName:file.name};
      const manual = naming.value === "custom" ? name.value.trim() : "";
      if (naming.value === "custom" && (!manual || !manual.toLowerCase().endsWith(outExt().toLowerCase()) ||
          /[\\/:*?"<>|\u0000-\u001f\u007f-\u009f]/.test(manual) || /[. ]$/.test(manual) || nameBytes(manual) > 255 || reservedName(manual) || !manual.slice(0,manual.length - outExt().length).replace(/[. ]/g,""))) {
        name.focus();
        throw new Error(t("Проверьте имя файла «") + file.name + t("». Укажите допустимое имя") + (outExt() ? t(" с расширением ") + outExt() : "") + ".");
      }
      const byBook = naming.value === "book";
      const uploadName = manual || (byBook ? suggestedName() : file.name);
      const targetName = byBook && prepare() && isPDF(file) ? uploadName : manual;
      return {file, prepare:prepare(), layout:layout.checked && !layout.disabled, pdfMode:pdfMode.value,
        naming:byBook ? "book" : "original", targetName, uploadName,
        metadata:metadataChanges(inputs,source), cover:cover.value,pdfTurns:cover.pdfTurns};
    }
  };
}

function chooseUpload(fileList, dest) {
  const queue = Array.from(fileList);
  if (!queue.length || !state.connected || transferring || $("dialog").open) return;
  openDialog(queue.length === 1 ? t("Загрузка файла") : t("Загрузка файлов"));
  $("dialog-body").append($("upload-options").content.cloneNode(true));
  $("upload-destination").textContent = t("Папка на читалке · ") + dest;
  const start = $("start-upload"), books = [];
  const changed = () => { start.disabled = books.some(book => book.waiting); };
  for (const file of queue) books.push(uploadBook(file,$("upload-sources"),changed,dest));
  $("cancel-upload").onclick = closeDialog;
  $("dialog-body").querySelector("form").onsubmit = event => {
    event.preventDefault();
    if (start.disabled || transferring) return;
    try {
      const jobs = books.map(book => book.job());
      closeDialog();
      uploadFiles(jobs,dest);
    } catch (e) { setError($("dialog-error"),localError(e)); }
  };
  $("upload-sources").querySelector('[data-key="enabled"]')?.focus();
}
function transfer(file,path,job,progress,status) {
  return new Promise((resolve,reject) => {
    const data = new FormData(), request = new XMLHttpRequest();
    const params = new URLSearchParams({path});
    const prepare = job.prepare;
    data.append("file",file,prepare ? file.name : job.uploadName);
    if (prepare) {
      params.set("layout",job.layout ? "1" : "0");
      params.set("naming",job.naming);
      for (const [key,value] of Object.entries(job.metadata)) data.append(key,value);
      if (job.targetName) data.append("name",job.targetName);
      if (job.cover?.file) data.append("cover",job.cover.file,job.cover.file.name);
      if (job.cover?.id) data.append("coverId",job.cover.id);
    }
    status.textContent = t("Передача на читалку…");
    progress.value = 0;
    progress.hidden = false;
    request.upload.onprogress = event => {
      if (event.lengthComputable && event.total) progress.value = event.loaded / event.total;
    };
    request.upload.onload = () => {
      progress.removeAttribute("value");
      status.textContent = prepare ? t("Подготовка EPUB на читалке…") : t("Сохранение на читалке…");
    };
    request.open("POST",(prepare ? "/api/prepare?" : "/api/upload?") + params);
    request.responseType = "json";
    request.onerror = request.onabort = () => reject(new Error(t("Передача прервана. Проверьте соединение.")));
    request.onload = () => {
      const result = request.response;
      if (request.status < 200 || request.status >= 300) {
        reject(new Error(result?.error || t("Ошибка передачи (HTTP ") + request.status + ")."));
      } else if (prepare && !result?.path) {
        reject(new Error(t("Читалка не подтвердила имя подготовленного EPUB. Проверьте папку назначения.")));
      } else {
        resolve(result);
      }
    };
    request.send(data);
  });
}
function choosePdfSize(file, epubFile, row, status) {
  status.textContent = epubFile
    ? "PDF " + humanSize(file.size) + " → EPUB " + humanSize(epubFile.size) + t(". Что передать?")
    : t("EPUB превышает лимит подготовки. Исходный PDF — ") + humanSize(file.size) + ".";
  const actions = el("div","actions pdf-size-actions");
  row.append(actions);
  return new Promise(resolve => {
    function finish(choice) {
      actions.remove(); cancelSizeChoice = null; resolve(choice);
    }
    cancelSizeChoice = () => finish("skip");
    actions.append(button(t("Отправить PDF"),"btn secondary",() => finish("original")));
    if (epubFile) actions.append(button(t("Отправить EPUB"),"btn secondary",() => finish("epub")));
    actions.append(button(t("Пропустить"),"mini",cancelSizeChoice));
  });
}

async function preparePdfUpload(job, row, status, progress) {
  const file = job.file;
  status.textContent = t("Открываем PDF в браузере…");
  progress.hidden = false;
  const pdf = await import("/pdf/prepare.mjs");
  let source, stats;
  try {
    source = await pdf.convert(file,{mode:job.pdfMode,title:job.metadata?.title,pdfTurns:job.pdfTurns,coverItem:job.cover?.pdf,onCover(file){job.cover={file};},
      onResult(value){stats=value;},onProgress(page,total,step) {
      const stage = step === "ocr" ? t("Распознавание текста") : t("Подготовка PDF");
      status.textContent = stage + t(" · страница ") + page + t(" из ") + total;
      if (total) progress.value = page / total;
    }});
  } catch (e) {
    if (e.name !== "EpubSizeLimit") throw e;
  }
  if (!state.connected) return null;
  if (!source || (source.size > 1.5*file.size && source.size-file.size > 512*1024)) {
    progress.hidden = true;
    const choice = await choosePdfSize(file,source,row,status);
    if (choice === "skip") return null;
    if (choice === "original") return {source:file,job:{prepare:false,uploadName:file.name}};
  }
  if (job.pdfMode === "text" && stats) {
    const counts = [t("С текстом — ") + stats.textPages + t(" из ") + stats.totalPages];
    if (stats.fragmentPages) counts.push(t("с фрагментами страниц — ") + stats.fragmentPages);
    if (stats.illustratedPages) counts.push(t("из них со снимком — ") + stats.illustratedPages);
    if (stats.imagePages) counts.push(t("только изображением — ") + stats.imagePages);
    if (stats.blankPages) counts.push(t("пропущено пустых страниц — ") + stats.blankPages);
    row.append(el("p","help",counts.join(", ") + "."));
    if (stats.ocrPages) row.append(el("p","help",t("Распознано с помощью OCR — ") + stats.ocrPages + "."));
  }
  return {source,job};
}

async function uploadFiles(queue,dest) {
  $("language").querySelectorAll("button").forEach(button => button.disabled = true);
  transferring = true; $("upload").disabled = true; $("drop").disabled = true;
  $("transfers").hidden = false; $("hide-transfers").hidden = true; $("transfer-list").replaceChildren();
  $("transfer-dest").textContent = t("Папка назначения: ") + dest;
  setNotice();
  const jobs = queue.map(job => {
    const file = job.file;
    const row = el("li"), status = el("span","transfer-status",t("В очереди")), progress = el("progress");
    progress.max = 1; progress.hidden = true; progress.setAttribute("aria-label",t("Обработка файла ") + file.name);
    status.setAttribute("role","status");
    row.append(el("strong","",file.name),status,progress);
    $("transfer-list").append(row);
    return {job,row,status,progress};
  });
  $("transfers").focus();
  let successful = 0;
  for (const {job,row,status,progress} of jobs) {
    const file = job.file;
    if (!state.connected) break;
    try {
      const outgoing = job.prepare && isPDF(file)
        ? await preparePdfUpload(job,row,status,progress) : {source:file,job};
      if (!outgoing) { status.textContent = t("Пропущен"); continue; }
      const result = await transfer(outgoing.source,dest,outgoing.job,progress,status);
      if (outgoing.job.prepare) status.textContent = t("Сохранено: ") + leaf(result.path);
      else {
        const label = outgoing.job.uploadName === file.name ? t("Загружено без изменений") : t("Загружено под новым именем");
        status.textContent = label + " · " + outgoing.job.uploadName;
      }
      if (outgoing.job.prepare && result.notice) row.append(el("p","help",result.notice.split(/(?<=\.) /).map(i18n.message).join(" ")));
      successful++;
    } catch(e) {
      status.textContent = t("Ошибка: ") + localError(e); status.classList.add("danger-text");
    } finally {
      progress.remove();
    }
  }
  $("language").querySelectorAll("button").forEach(button => button.disabled = false);
  transferring = false; $("hide-transfers").hidden = false;
  if (!state.connected) return;
  if (state.view !== "device" && state.path === dest) await reload();
  else { render(); refreshReaderInfo(); }
  setNotice(t("Загружено файлов: ") + successful + t(" из ") + queue.length + ".",successful !== queue.length);
}
let pickerDestination = "/";
$("upload").onclick = $("drop").onclick = () => {
  pickerDestination = state.path;
  $("uploads").click();
};
$("uploads").onchange = () => {
  chooseUpload($("uploads").files,pickerDestination);
  $("uploads").value = "";
};
$("hide-transfers").onclick = () => $("transfers").hidden = true;
let dragDepth = 0;
const hasFiles = e => Array.from(e.dataTransfer?.types || []).includes("Files");
window.addEventListener("dragenter",e => {
  if (hasFiles(e)) { e.preventDefault(); dragDepth++; if (!$("library").hidden && !$("drop").disabled && !$("dialog").open) document.body.classList.add("dragging"); }
});
window.addEventListener("dragleave",e => { if (hasFiles(e) && --dragDepth <= 0) { dragDepth = 0; document.body.classList.remove("dragging"); } });
window.addEventListener("dragover",e => { if (hasFiles(e)) e.preventDefault(); });
window.addEventListener("drop",e => {
  if (!hasFiles(e)) return;
  e.preventDefault(); dragDepth = 0; document.body.classList.remove("dragging");
  if (!$("library").hidden && !$("drop").disabled) chooseUpload(e.dataTransfer.files,state.path);
});
async function editEpub(entry) {
  const id = openDialog(t("Редактор EPUB")), body = $("dialog-body");
  body.append(el("p","help",t("Чтение метаданных…")));
  try {
    const book = await api("/api/epub?" + new URLSearchParams({path:entry.path}));
    if (!activeModal(id)) return;
    body.replaceChildren(); const form = openForm();
    const f=el("div","editor-fields");
    form.append(el("p","path-note",entry.path),f);
    f.append(el("p","help",t("Копия будет сохранена рядом с исходной книгой. Пустые поля сохраняют прежние значения.")));
    const inputs = metadataFields(f,book);
    const images=(book.images||[]).map(item=>({...item,
      thumbnail:"/api/epub/image?"+new URLSearchParams({path:entry.path,key:item.key})}));
    const cover = coverPicker(f,() => ({title:inputs.title.value || book.title,author:inputs.author.value || book.author,isbn:book.isbn}),{images});
    for (const input of Object.values(inputs)) input.addEventListener("input",cover.sync);
    const reflowLabel = el("label","check"), reflow = el("input"); reflow.type = "checkbox"; reflow.name = "reflow"; reflow.value = "1";
    reflow.disabled = !!book.fixed;
    reflowLabel.append(reflow, t("Адаптировать вёрстку для чтения")); f.append(reflowLabel);
    const layoutHint = el("p","help",book.fixed ? fixedLayoutHint() : layoutTextHint() + t(" Подгоняет иллюстрации по ширине страницы."));
    layoutHint.id = "editor-layout-help";
    reflow.setAttribute("aria-describedby",layoutHint.id);
    f.append(layoutHint);
    const name = field(f,"name",t("Имя файла копии"),"",false,t("Если оставить пустым, имя подберётся автоматически."));
    name.placeholder = t("Необязательно"); name.maxLength = 255;
    submitActions(form,t("Сохранить копию"),async () => {
      const data = new FormData();
      data.set("path",entry.path);
      for (const [key,value] of Object.entries(metadataChanges(inputs,book))) data.set(key,value);
      await cover.appendEdits(data);
      if (reflow.checked && !reflow.disabled) data.set("reflow","1");
      if (name.value.trim()) data.set("name",name.value.trim());
      const result = await api("/api/epub",{method:"POST",body:data});
      openDialog(t("Копия EPUB сохранена"));
      body.append(el("p","success",result.path));
      const actions = el("div","modal-actions");
      const link = downloadLink(result.path,"btn primary",t("Скачать EPUB")); link.append(icon("download"),t("Скачать EPUB"));
      actions.append(button(t("Закрыть"),"btn secondary",closeDialog),link); body.append(actions);
      if (state.view !== "device") await reload();
    });
  } catch(e) {
    if (activeModal(id)) { body.replaceChildren(el("p","path-note",entry.path)); setError($("dialog-error"),localError(e)); }
  }
}
// This hint is for the computer viewing the page. Users can also choose a
// different machine, for example when they scan the QR code on a phone.
function computerPlatform() {
  const platform = navigator.userAgentData?.platform || navigator.platform || "";
  const client = platform + " " + navigator.userAgent;
  if (/Android|iPhone|iPad|iPod|CrOS/i.test(client) || (/Mac/i.test(platform) && navigator.maxTouchPoints > 1)) return "other";
  if (/^Win/i.test(platform) || /Windows NT/i.test(client)) return "windows";
  if (/^Mac/i.test(platform) || /Macintosh/i.test(client)) return "mac";
  if (/Linux/i.test(client)) return "linux";
  return "other";
}
function showDavHelp(platform) {
  for (const button of $("dav-platform").children) {
    button.setAttribute("aria-pressed",String(button.dataset.dav === platform));
  }
  for (const note of $("dav-help").children) note.hidden = note.id !== "dav-" + platform;
  const url = location.origin + "/dav/";
  $("dav-url").textContent = platform === "linux" ? url.replace(/^http:/,"dav:").replace(/^https:/,"davs:") : url;
}
for (const button of $("dav-platform").children) button.onclick = () => showDavHelp(button.dataset.dav);
showDavHelp(computerPlatform());
$("copy-dav").onclick = async () => {
  const url = $("dav-url").textContent;
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(url); }
    else {
      const area = el("textarea","clipboard-proxy"); area.value = url;
      document.body.append(area); area.select(); const copied = document.execCommand("copy"); area.remove();
      if (!copied) throw new Error();
    }
    setNotice(t("Адрес WebDAV скопирован."));
  } catch (_) {
    const range = document.createRange(); range.selectNodeContents($("dav-url"));
    const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range);
    setNotice(t("Скопируйте выделенный адрес WebDAV."));
  }
};
i18n.onChange(() => {
  updateFormats();
  const options = sortOptions();
  $("sort").querySelectorAll(".choice-row span").forEach((span,index) => { span.textContent = options[index][1]; });
  showSortOrder();
  if (!state.connected) {
    $("connection-message").textContent = connectionText();
    return;
  }
  showReaderInfo();
  breadcrumbs();
  render();
  if (state.view === "device") refreshLibrary();
});
start();

$("stop-server").onclick = async () => {
  if (!confirm(t("Остановить передачу файлов по Wi-Fi?"))) return;
  try {
    await post("/api/stop",{confirmed:true});
    showConnection(() => t("Сервер остановлен. Для нового подключения откройте PocketFlow на читалке."));
  } catch(e) { setNotice(localError(e),true); }
};
