import { t } from "../i18n.js";
import { getStatus, libraryStatus } from "./api.js";
import { $, el, setNotice } from "./dom.js";
import { humanSize, localError } from "./format.js";
import { state } from "./state.js";

function showStorage() {
  const storage = state.readerInfo.storage;
  const valid =
    Number.isSafeInteger(storage?.total) &&
    storage.total > 0 &&
    Number.isSafeInteger(storage.free) &&
    storage.free >= 0 &&
    storage.free <= storage.total;
  $("storage-stats").hidden = !!state.readerInfo.preview && !valid;
  $("storage-example").hidden = !state.readerInfo.preview;
  $("storage-text").textContent = valid
    ? t("Свободно {free} из {total}", { free: humanSize(storage.free), total: humanSize(storage.total) })
    : t("Объём памяти недоступен");
  const meter = $("storage-meter");
  const usedLabel = $("storage-used");
  meter.hidden = !valid;
  usedLabel.hidden = !valid;
  if (valid) {
    const used = storage.total - storage.free;
    meter.max = storage.total;
    meter.value = used;
    const percent = Math.round((100 * used) / storage.total);
    const display = percent === 0 && used > 0 ? "<1" : percent === 100 && storage.free > 0 ? ">99" : percent;
    usedLabel.textContent = t("Занято {percent}%", { percent: display });
  }
}
async function refreshReaderInfo() {
  if (!state.connected) return;
  const id = state.navigationId;
  try {
    const data = await getStatus();
    if (id !== state.navigationId) return;
    state.readerInfo = data;
    showReaderInfo();
  } catch (_) {
    /* A background refresh must not interrupt file transfers. */
  }
}
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) refreshReaderInfo();
});
function showReaderInfo() {
  if (!state.readerInfo) return;
  showStorage();
  const { model, modelCode, preview } = state.readerInfo;
  const label = model && model !== "PocketBook" ? model : modelCode ? "PocketBook " + modelCode : "";
  const heading = preview ? t("Локальное демо") : label || "PocketBook";
  document.querySelectorAll(".device-name").forEach((n) => (n.textContent = heading));
  document.querySelectorAll(".connection .led").forEach((n) => (n.hidden = !!preview));
  const detail = label && modelCode && !label.includes(modelCode) ? label + " (" + modelCode + ")" : label;
  $("device-model").textContent = preview ? t("Читалка не подключена") : detail || t("Не определена");
  const iconStatus = {
    services: t("Ярлык PocketFlow добавлен в раздел «Сервисы»."),
    restartServices: t(
      "Ярлык готов. Перезагрузите PocketBook и откройте «Приложения» → «Сервисы» → PocketFlow.",
    ),
    restart: t("Перезагрузите PocketBook. Ярлык появится в разделе «Общие»."),
    legacy: t("В разделе «Общие» остался прежний ярлык PocketFlow."),
    failed: t("Не удалось записать значок PocketFlow. Проверьте свободное место."),
    missing: t("В меню есть ярлык PocketFlow, но файлы значка отсутствуют. Для запуска используйте PFStart."),
    configured: t("Значок PocketFlow прописан в меню читалки."),
    restored: t("Восстановлен стандартный значок."),
    unsupported: t("Меню этой прошивки отличается. Настройки значка оставлены без изменений."),
  };
  const note = $("icon-status");
  note.textContent = iconStatus[state.readerInfo.iconState] || "";
  note.hidden = !note.textContent;
}

let scanPoll,
  scanRequest = 0;
async function refreshLibrary(request = false) {
  clearTimeout(scanPoll);
  const seq = ++scanRequest,
    button = $("library-scan"),
    note = $("library-scan-status");
  button.disabled = true;
  try {
    const data = await libraryStatus(request);
    if (seq !== scanRequest || state.view !== "device" || !state.connected) return;
    const labels = {
      queued: t("Обновление в очереди…"),
      running: t("Читалка обновляет сведения о книгах…"),
      done: t("Обновление завершено. Откройте библиотеку на читалке."),
      error: t("Читалка не подтвердила завершение. Можно повторить обновление."),
      unavailable: t("Сканер доступен на читалке с установленным приложением."),
    };
    note.textContent = labels[data.status] || "";
    const busy = ["queued", "running"].includes(data.status);
    button.disabled = busy || data.status === "unavailable";
    if (busy) scanPoll = setTimeout(refreshLibrary, 1200);
  } catch (err) {
    if (seq !== scanRequest) return;
    note.textContent = localError(err);
    button.disabled = false;
  }
  note.hidden = !note.textContent;
}
$("library-scan").onclick = () => refreshLibrary(true);

function stopScanPolling() {
  clearTimeout(scanPoll);
  scanRequest++;
}
// This hint is for the computer viewing the page. Users can also choose a
// different machine, for example when they scan the QR code on a phone.
function computerPlatform() {
  const platform = navigator.userAgentData?.platform || navigator.platform || "";
  const client = platform + " " + navigator.userAgent;
  if (
    /Android|iPhone|iPad|iPod|CrOS/i.test(client) ||
    (/Mac/i.test(platform) && navigator.maxTouchPoints > 1)
  )
    return "other";
  if (/^Win/i.test(platform) || /Windows NT/i.test(client)) return "windows";
  if (/^Mac/i.test(platform) || /Macintosh/i.test(client)) return "mac";
  if (/Linux/i.test(client)) return "linux";
  return "other";
}
function showDavHelp(platform) {
  for (const button of $("dav-platform").children) {
    button.setAttribute("aria-pressed", String(button.dataset.dav === platform));
  }
  for (const note of $("dav-help").children) note.hidden = note.id !== "dav-" + platform;
  const url = location.origin + "/dav/";
  $("dav-url").textContent =
    platform === "linux" ? url.replace(/^http:/, "dav:").replace(/^https:/, "davs:") : url;
}
for (const button of $("dav-platform").children) button.onclick = () => showDavHelp(button.dataset.dav);
showDavHelp(computerPlatform());
$("copy-dav").onclick = async () => {
  const url = $("dav-url").textContent;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(url);
    } else {
      const area = el("textarea", "clipboard-proxy");
      area.value = url;
      document.body.append(area);
      area.select();
      const copied = document.execCommand("copy");
      area.remove();
      if (!copied) throw new Error();
    }
    setNotice(t("Адрес WebDAV скопирован."));
  } catch (_) {
    const range = document.createRange();
    range.selectNodeContents($("dav-url"));
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    setNotice(t("Скопируйте выделенный адрес WebDAV."));
  }
};

export { refreshLibrary, refreshReaderInfo, showReaderInfo, showStorage, stopScanPolling };
