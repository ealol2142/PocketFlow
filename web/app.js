import { i18n, t } from "./i18n.js";
import { getStatus, stopServer } from "./ui/api.js";
import { refreshLibrary, showReaderInfo, stopScanPolling } from "./ui/device.js";
import { dismissDialog } from "./ui/dialog.js";
import { $, bindIcons, setNotice } from "./ui/dom.js";
import { cancelSizePrompt } from "./ui/files/transfers.js";
import { bindUploads } from "./ui/files/upload.js";
import { breadcrumbs, navigate, render, translateSort } from "./ui/files/view.js";
import { localError, updateFormats } from "./ui/format.js";
import { state } from "./ui/state.js";

bindIcons();
bindUploads();
let connectionText = () => t("Подключение к устройству…");
function showConnection(message) {
  connectionText = message;
  cancelSizePrompt();
  state.navigationId++;
  dismissDialog();
  state.connected = false;
  state.ready = false;
  state.entries = [];
  state.selected.clear();
  stopScanPolling();
  ["tabs", "library", "device", "footer", "transfers"].forEach((id) => ($(id).hidden = true));
  $("rows").replaceChildren();
  $("transfer-list").replaceChildren();
  setNotice();
  $("startup").hidden = false;
  $("connection-message").textContent = connectionText();
  $("retry").hidden = false;
}

async function start() {
  $("retry").hidden = true;
  connectionText = () => t("Подключение к устройству…");
  $("connection-message").textContent = connectionText();
  try {
    const data = await getStatus();
    state.connected = true;
    $("startup").hidden = true;
    ["tabs", "footer"].forEach((id) => ($(id).hidden = false));
    state.readerInfo = data;
    showReaderInfo();
    $("device-name").textContent = data.name || "PocketFlow";
    $("version").textContent = ["PocketFlow", data.version].filter(Boolean).join(" ");
    $("device-url").textContent = location.origin;
    await navigate();
  } catch (e) {
    showConnection(
      () => t("Нет связи с читалкой. Проверьте Wi-Fi и откройте PocketFlow на устройстве. ") + localError(e),
    );
  }
}
$("retry").onclick = start;

i18n.onChange(() => {
  updateFormats();

  translateSort();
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
    await stopServer();
    showConnection(() => t("Сервер остановлен. Для нового подключения откройте PocketFlow на читалке."));
  } catch (e) {
    setNotice(localError(e), true);
  }
};
