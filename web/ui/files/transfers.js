import { i18n, t } from "../../i18n.js";
import { uploadForm, uploadURL } from "../api.js";
import { refreshReaderInfo } from "../device.js";
import { $, button, cloneTemplate, el, setNotice } from "../dom.js";
import { isPDF, leaf } from "./paths.js";
import { reload, render } from "./view.js";
import { humanSize, localError } from "../format.js";
import { state } from "../state.js";

let cancelSizeChoice;
function cancelSizePrompt() {
  cancelSizeChoice?.();
}
function transfer(file, path, job, progress, status) {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    const { prepare } = job;
    status.textContent = t("Передача на читалку…");
    progress.value = 0;
    progress.hidden = false;
    request.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total) progress.value = event.loaded / event.total;
    };
    request.upload.onload = () => {
      progress.removeAttribute("value");
      status.textContent = prepare ? t("Подготовка EPUB на читалке…") : t("Сохранение на читалке…");
    };
    request.open("POST", uploadURL(path, job));
    request.responseType = "json";
    request.onerror = request.onabort = () =>
      reject(new Error(t("Передача прервана. Проверьте соединение.")));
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
    request.send(uploadForm(file, job));
  });
}
function choosePdfSize(file, epubFile, row, status) {
  status.textContent = epubFile
    ? "PDF " + humanSize(file.size) + " → EPUB " + humanSize(epubFile.size) + t(". Что передать?")
    : t("EPUB превышает лимит подготовки. Исходный PDF — ") + humanSize(file.size) + ".";
  const actions = el("div", "actions pdf-size-actions");
  row.append(actions);
  return new Promise((resolve) => {
    function finish(choice) {
      actions.remove();
      cancelSizeChoice = null;
      resolve(choice);
    }
    cancelSizeChoice = () => finish("skip");
    actions.append(button(t("Отправить PDF"), "btn secondary", () => finish("original")));
    if (epubFile) actions.append(button(t("Отправить EPUB"), "btn secondary", () => finish("epub")));
    actions.append(button(t("Пропустить"), "mini", cancelSizeChoice));
  });
}

// Avoid prompting over a small absolute change to a small document.
const growthFactor = 1.5;
const growthAllowance = 512 * 1024;
async function preparePdfUpload(job, row, status, progress) {
  const file = job.file;
  status.textContent = t("Открываем PDF в браузере…");
  progress.hidden = false;
  const pdf = await import("/pdf/prepare.mjs");
  let source, stats;
  try {
    source = await pdf.convert(file, {
      mode: job.pdfMode,
      title: job.metadata?.title,
      pdfTurns: job.pdfTurns,
      coverItem: job.cover?.pdf,
      onCover(file) {
        job.cover = { file };
      },
      onResult(value) {
        stats = value;
      },
      onProgress(page, total, step) {
        const stage = step === "ocr" ? t("Распознавание текста") : t("Подготовка PDF");
        status.textContent = stage + t(" · страница ") + page + t(" из ") + total;
        if (total) progress.value = page / total;
      },
    });
  } catch (e) {
    if (e.name !== "EpubSizeLimit") throw e;
  }
  if (!state.connected) return null;
  if (!source || (source.size > growthFactor * file.size && source.size - file.size > growthAllowance)) {
    progress.hidden = true;
    const choice = await choosePdfSize(file, source, row, status);
    if (choice === "skip") return null;
    if (choice === "original") return { source: file, job: { prepare: false, uploadName: file.name } };
  }
  if (job.pdfMode === "text" && stats) {
    const counts = [t("С текстом — ") + stats.textPages + t(" из ") + stats.totalPages];
    if (stats.fragmentPages) counts.push(t("с фрагментами страниц — ") + stats.fragmentPages);
    if (stats.illustratedPages) counts.push(t("из них со снимком — ") + stats.illustratedPages);
    if (stats.imagePages) counts.push(t("только изображением — ") + stats.imagePages);
    if (stats.blankPages) counts.push(t("пропущено пустых страниц — ") + stats.blankPages);
    row.append(el("p", "help", counts.join(", ") + "."));
    if (stats.ocrPages) row.append(el("p", "help", t("Распознано с помощью OCR — ") + stats.ocrPages + "."));
  }
  return { source, job };
}

async function uploadFiles(queue, dest) {
  $("language")
    .querySelectorAll("button")
    .forEach((button) => (button.disabled = true));
  state.transferring = true;
  $("upload").disabled = true;
  $("drop").disabled = true;
  $("transfers").hidden = false;
  $("hide-transfers").hidden = true;
  $("transfer-list").replaceChildren();
  $("transfer-dest").textContent = t("Папка назначения: ") + dest;
  setNotice();
  const jobs = queue.map((job) => {
    const file = job.file;
    const row = cloneTemplate("transfer-row");
    row.querySelector("strong").textContent = file.name;
    const status = row.querySelector(".transfer-status"),
      progress = row.querySelector("progress");
    status.textContent = t("В очереди");
    progress.setAttribute("aria-label", t("Обработка файла ") + file.name);
    $("transfer-list").append(row);
    return { job, row, status, progress };
  });
  $("transfers").focus();
  let successful = 0;
  for (const { job, row, status, progress } of jobs) {
    const file = job.file;
    if (!state.connected) break;
    try {
      const outgoing =
        job.prepare && isPDF(file)
          ? await preparePdfUpload(job, row, status, progress)
          : { source: file, job };
      if (!outgoing) {
        status.textContent = t("Пропущен");
        continue;
      }
      const result = await transfer(outgoing.source, dest, outgoing.job, progress, status);
      if (outgoing.job.prepare) status.textContent = t("Сохранено: ") + leaf(result.path);
      else {
        const label =
          outgoing.job.uploadName === file.name
            ? t("Загружено без изменений")
            : t("Загружено под новым именем");
        status.textContent = label + " · " + outgoing.job.uploadName;
      }
      if (outgoing.job.prepare && result.notice)
        row.append(
          el(
            "p",
            "help",
            result.notice
              .split(/(?<=\.) /)
              .map(i18n.message)
              .join(" "),
          ),
        );
      successful++;
    } catch (e) {
      status.textContent = t("Ошибка: ") + localError(e);
      status.classList.add("danger-text");
    } finally {
      progress.remove();
    }
  }
  $("language")
    .querySelectorAll("button")
    .forEach((button) => (button.disabled = false));
  state.transferring = false;
  $("hide-transfers").hidden = false;
  if (!state.connected) return;
  if (state.view !== "device" && state.path === dest) await reload();
  else {
    render();
    refreshReaderInfo();
  }
  setNotice(
    t("Загружено файлов: ") + successful + t(" из ") + queue.length + ".",
    successful !== queue.length,
  );
}

export { cancelSizePrompt, uploadFiles };
