import { t } from "../../i18n.js";
import { coverPicker } from "../books/cover.js";
import { fixedLayoutHint, inkPadLayoutHint, metadataChanges, metadataFields } from "../books/metadata.js";
import { displayName, pdfBookName, removeCopySuffix, sourceTitle, validManualName } from "../books/names.js";
import { closeDialog, openDialog } from "../dialog.js";
import { $, addRadioChoices, cloneTemplate, setError } from "../dom.js";
import { isPDF, sourceExtension } from "./paths.js";
import { uploadFiles } from "./transfers.js";
import { humanSize, localError } from "../format.js";
import { limits, state } from "../state.js";

// Each file keeps its own format and naming choices, even when the user
// temporarily switches back to sending the original.
function uploadOptions(file, section, settingsChanged, refresh) {
  const part = (key) => section.querySelector('[data-part="' + key + '"]');
  const control = (key) => section.querySelector('[data-key="' + key + '"]');
  const enabled = control("enabled");
  const name = control("name"),
    layout = control("layout");
  name.maxLength = limits().nameBytes;
  const ext = sourceExtension(file.name),
    stem = file.name.slice(0, file.name.length - ext.length);
  const kind = ext.toLowerCase();
  const existingEpub = kind === ".epub";
  const pdf = isPDF(file);
  const supported = existingEpub || pdf || state.readerInfo.conversionFormats.includes(kind);
  const sourceFormat = ext ? ext.slice(1).toUpperCase() + t(" (исходный формат)") : t("Исходный формат");
  const mode = addRadioChoices(
    control("mode"),
    existingEpub
      ? [
          ["original", t("Сохранить содержимое EPUB")],
          ["prepare", t("Редактировать EPUB")],
        ]
      : [
          ["original", sourceFormat],
          ["prepare", "EPUB"],
        ],
  );
  if (existingEpub) control("mode").querySelector("legend").textContent = t("Обработка EPUB");
  const naming = addRadioChoices(control("naming"), [
    ["original", t("Исходное")],
    ["book", t("Автор — Название")],
    ["custom", t("Ввести вручную")],
  ]);
  const pdfMode = addRadioChoices(control("pdf-mode"), [
    ["text", t("Текстовая книга с распознаванием сканов")],
    ["auto", t("Текст и снимки сложных страниц")],
    ["images", t("Все страницы изображениями")],
  ]);
  const layoutHint = part("layout-note");
  layoutHint.id = control("mode").querySelector("input").name + "-layout-help";
  layout.setAttribute("aria-describedby", layoutHint.id);
  section.querySelector(".book-filename").textContent = file.name;
  section.querySelector(".file-size").textContent = humanSize(file.size);
  control("mode").disabled = !supported;
  control("naming").querySelector('input[value="book"]').disabled = !supported;
  let preferredMode = supported ? "prepare" : "original";
  let preferredNaming = supported ? "book" : "original";
  part("pdf").hidden = !pdf;
  enabled.setAttribute("aria-label", t("Адаптировать книгу «") + file.name + t("»"));
  let namingEdited = false;
  const prepare = () => enabled.checked && mode.value === "prepare";
  const requiresMeta = () => enabled.checked && (prepare() || naming.value === "book");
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
  control("mode").onchange = () => {
    if (!namingEdited) naming.value = prepare() ? "book" : "original";
    settingsChanged();
  };
  control("naming").onchange = () => {
    namingEdited = true;
    settingsChanged();
  };
  control("pdf-mode").onchange = refresh;

  return {
    file,
    ext,
    stem,
    existingEpub,
    pdf,
    part,
    enabled,
    name,
    layout,
    layoutHint,
    naming,
    pdfMode,
    prepare,
    requiresMeta,
    embeddedCover: existingEpub || kind === ".fb2" || kind === ".fb2.zip",
  };
}

function showLayout(options, fixedSource) {
  const { pdf, part, layout, layoutHint, pdfMode } = options;
  const asImages = pdf && pdfMode.value === "images";
  if (pdf) {
    const hints = {
      text: t(
        "Можно менять шрифт и искать слова. Сканы без текста распознаются в этом браузере на русском и английском. Это может занять несколько минут.",
      ),
      auto: t(
        "Текстовые страницы можно читать с любым размером шрифта. Сканы и сложные страницы сохраняются снимками.",
      ),
      images: t("Каждая страница сохраняется целиком с исходной вёрсткой."),
    };
    part("pdf-hint").textContent = hints[pdfMode.value];
  }
  layout.disabled = fixedSource || asImages;
  if (asImages) {
    layoutHint.textContent = t(
      "Страницы сохраняются изображениями. Чтобы менять шрифт и интервалы, выберите режим текстовой книги ниже.",
    );
  } else {
    layoutHint.textContent = fixedSource ? fixedLayoutHint() : inkPadLayoutHint();
  }
}

function bindFilename(options, dest, source, inputs) {
  const { file, part, name, enabled, naming, ext, stem, existingEpub, pdf, prepare } = options;
  let manualName;
  const outExt = () => (prepare() ? ".epub" : ext);
  const suggestedName = () => {
    const meta = prepare()
      ? {
          title: inputs.title.value.trim() || source.title,
          author: inputs.author.value.trim() || source.author,
        }
      : source;
    if (pdf && prepare()) return pdfBookName(meta.title, meta.author, stem, dest);
    return displayName(meta.title, meta.author, stem, outExt());
  };
  function updateModeStatus() {
    let label = t("Без изменений");
    if (prepare()) label = existingEpub ? t("Адаптация EPUB") : t("Создание EPUB");
    else if (enabled.checked && name.value.trim() && name.value.trim() !== file.name)
      label = t("Только переименование");
    const status = part("current-mode");
    if (status.textContent !== label) status.textContent = label;
  }
  function refresh() {
    name.disabled = naming.value !== "custom";
    name.required = enabled.checked && !name.disabled;
    const automatic = naming.value === "book" ? suggestedName() : stem + outExt();
    name.value = !enabled.checked
      ? file.name
      : naming.value === "custom"
        ? (manualName ?? automatic)
        : automatic;
    name.title = name.value;
    const editingName = enabled.checked && naming.value === "custom";
    part("manual-name").hidden = !editingName;
    part("name-preview").hidden = editingName;
    part("filename").textContent = name.value;
    updateModeStatus();
  }

  function output() {
    const manual = naming.value === "custom" ? name.value.trim() : "";
    if (naming.value === "custom" && !validManualName(manual, outExt())) {
      name.focus();
      throw new Error(
        t("Проверьте имя файла «") +
          file.name +
          t("». Укажите допустимое имя") +
          (outExt() ? t(" с расширением ") + outExt() : "") +
          ".",
      );
    }
    const byBook = naming.value === "book";
    const uploadName = manual || (byBook ? suggestedName() : file.name);
    const targetName = byBook && prepare() && pdf ? uploadName : manual;

    return { naming: byBook ? "book" : "original", targetName, uploadName };
  }

  name.oninput = () => {
    manualName = name.value;
    name.title = name.value;
    updateModeStatus();
  };
  name.onkeydown = (event) => {
    if (event.key === "Enter") event.preventDefault();
  };

  return { refresh, output };
}

function uploadBook(file, list, changed, dest) {
  const section = cloneTemplate("upload-book");
  list.append(section);

  const options = uploadOptions(file, section, settingsChanged, refresh);
  const { enabled, part, stem, pdf, layout, pdfMode, embeddedCover, prepare, requiresMeta } = options;
  const source = { title: "", author: "", language: "", isbn: "", fixed: false };
  const inputs = metadataFields(section.querySelector(".meta-fields"));
  inputs.title.placeholder = removeCopySuffix(sourceTitle(stem));
  let pending = false,
    started = false;
  const values = () => ({
    title: inputs.title.value.trim() || source.title || removeCopySuffix(sourceTitle(stem)),
    author: inputs.author.value.trim() || source.author,
    isbn: source.isbn,
  });
  const cover = coverPicker(section.querySelector(".cover-slot"), values, { inline: true, pdf });
  const filename = bindFilename(options, dest, source, inputs);

  function refresh() {
    part("settings").disabled = !enabled.checked;
    part("prepare").disabled = !prepare();
    filename.refresh();
    part("metastatus").hidden = !requiresMeta() || !part("metastatus").textContent;

    showLayout(options, source.fixed);
    changed();
  }
  async function loadMeta() {
    if (started || (!requiresMeta() && !embeddedCover)) return;
    if (embeddedCover) cover.setCurrent(null, t("Проверяем обложку…"));
    started = true;
    pending = true;
    part("metastatus").textContent = t("Читаем метаданные на вашем устройстве…");
    refresh();
    try {
      let meta;
      if (pdf) {
        const { openPdfPreview } = await import("/pdf/preview.mjs");
        const doc = await openPdfPreview(file);
        if (!section.isConnected || !$("dialog").open) {
          await doc.close();
          return;
        }
        meta = doc.metadata;
        cover.attachPdf(doc);
      } else {
        const { readMetadata } = await import("/pdf/local-metadata.mjs");
        meta = await readMetadata(file);
      }
      if (!section.isConnected || !$("dialog").open) return;
      if (embeddedCover) cover.setCurrent(meta.cover);
      for (const key of Object.keys(source)) if (meta[key]) source[key] = meta[key];
      for (const [key, input] of Object.entries(inputs)) if (!input.dataset.edited) input.value = source[key];
      part("metastatus").textContent = "";
    } catch (_) {
      if (pdf) cover.attachPdf(null);
      if (embeddedCover) cover.setCurrent(null, t("Не удалось проверить обложку"));
      part("metastatus").textContent = t("Метаданные не удалось прочитать. Можно заполнить поля вручную.");
    } finally {
      pending = false;
      cover.sync();
      refresh();
    }
  }
  function settingsChanged() {
    if (!prepare()) cover.pauseSearch();
    cover.showSelection(prepare());
    refresh();
    loadMeta();
  }
  section.querySelector(".meta-fields").addEventListener("input", () => {
    cover.sync();
    refresh();
  });
  settingsChanged();
  return {
    get waiting() {
      return pending && requiresMeta();
    },
    job() {
      if (!enabled.checked) return { file, prepare: false, uploadName: file.name };
      return {
        file,
        prepare: prepare(),
        layout: layout.checked && !layout.disabled,
        pdfMode: pdfMode.value,
        ...filename.output(),
        metadata: metadataChanges(inputs, source),
        cover: cover.value,
        pdfTurns: cover.pdfTurns,
      };
    },
  };
}

function chooseUpload(fileList, dest) {
  const queue = Array.from(fileList);
  if (!queue.length || !state.connected || state.transferring || $("dialog").open) return;
  openDialog(queue.length === 1 ? t("Загрузка файла") : t("Загрузка файлов"));
  $("dialog-body").append($("upload-options").content.cloneNode(true));
  $("upload-destination").textContent = t("Папка на читалке · ") + dest;
  const start = $("start-upload"),
    books = [];
  const changed = () => {
    start.disabled = books.some((book) => book.waiting);
  };
  for (const file of queue) books.push(uploadBook(file, $("upload-sources"), changed, dest));
  $("cancel-upload").onclick = closeDialog;
  $("dialog-body").querySelector("form").onsubmit = (event) => {
    event.preventDefault();
    if (start.disabled || state.transferring) return;
    try {
      const jobs = books.map((book) => book.job());
      closeDialog();
      uploadFiles(jobs, dest);
    } catch (e) {
      setError($("dialog-error"), localError(e));
    }
  };
  $("upload-sources").querySelector('[data-key="enabled"]')?.focus();
}

function bindUploads() {
  let pickerDestination = "/";
  $("upload").onclick = $("drop").onclick = () => {
    pickerDestination = state.path;
    $("uploads").click();
  };
  $("uploads").onchange = () => {
    chooseUpload($("uploads").files, pickerDestination);
    $("uploads").value = "";
  };
  $("hide-transfers").onclick = () => ($("transfers").hidden = true);
  let dragDepth = 0;
  const hasFiles = (e) => Array.from(e.dataTransfer?.types || []).includes("Files");
  window.addEventListener("dragenter", (e) => {
    if (hasFiles(e)) {
      e.preventDefault();
      dragDepth++;
      if (!$("library").hidden && !$("drop").disabled && !$("dialog").open)
        document.body.classList.add("dragging");
    }
  });
  window.addEventListener("dragleave", (e) => {
    if (hasFiles(e) && --dragDepth <= 0) {
      dragDepth = 0;
      document.body.classList.remove("dragging");
    }
  });
  window.addEventListener("dragover", (e) => {
    if (hasFiles(e)) e.preventDefault();
  });
  window.addEventListener("drop", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth = 0;
    document.body.classList.remove("dragging");
    if (!$("library").hidden && !$("drop").disabled) chooseUpload(e.dataTransfer.files, state.path);
  });
}

export { bindUploads, chooseUpload };
