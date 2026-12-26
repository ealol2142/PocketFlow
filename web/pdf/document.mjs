import { getDocument, GlobalWorkerOptions } from "./pdf.min.mjs";
import { documentBytes, documentMiB, pageLimit } from "./limits.mjs";

const assets = new URL("./", import.meta.url).href;
GlobalWorkerOptions.workerSrc = assets + "pdf.worker.min.mjs";

// Own the PDF.js worker until opening succeeds. The caller then owns close().
// Only the conversion path needs the extra glyph data to restore word breaks.
export async function openDocument(file, { metadataOnly = false, conversion = false } = {}) {
  if (file.size > documentBytes) {
    throw new Error(`Для обработки в браузере выберите PDF до ${documentMiB} МиБ.`);
  }
  const task = getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    cMapUrl: assets + "cmaps/",
    cMapPacked: true,
    standardFontDataUrl: assets + "standard_fonts/",
    wasmUrl: assets + "wasm/",
    iccUrl: assets + "iccs/",
    isEvalSupported: false,
    disableWorkerRendering: true,
    enableXfa: false,
    ...(metadataOnly ? { disableFontFace: true } : {}),
    fontExtraProperties: conversion,
  });
  const close = () => task.destroy();
  try {
    const pdf = await task.promise;
    if (!metadataOnly && pdf.numPages > pageLimit) {
      throw new Error(`Для обработки разделите PDF на части до ${pageLimit} страниц.`);
    }
    if (!metadataOnly && pdf.isPureXfa) {
      throw new Error("PDF с интерактивной формой XFA можно загрузить без изменений.");
    }
    return { pdf, close };
  } catch (error) {
    await close();
    if (error?.name === "PasswordException") {
      throw new Error(
        "PDF требует пароль. Для подготовки выберите доступную копию или отправьте PDF без изменений.",
      );
    }
    throw error;
  }
}
