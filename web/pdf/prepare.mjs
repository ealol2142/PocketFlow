// Runs on the uploading computer or phone. Process one PDF page at a time.
import { bookContents } from "./contents.mjs";
import { openDocument } from "./document.mjs";
import { screen } from "./limits.mjs";
import { pdfFields } from "./local-metadata.mjs";
import { pageFigure, pageHead, xml } from "./markup.mjs";
import { createPageReader } from "./page-content.mjs";
import { imageBudget, pageImage } from "./page-image.mjs";
import { createPublication } from "./publication.mjs";
import { groupRotations } from "./rotate.mjs";
import { scanChapters } from "./scan-chapters.mjs";

async function bookMetadata(pdf, file, customTitle) {
  const fields = await pdfFields(pdf);
  const name = file.name.replace(/\.pdf$/i, "") || "Книга";
  return {
    name,
    title: (customTitle || fields.title || name).normalize("NFC"),
    author: (fields.author || "").normalize("NFC"),
    language: fields.language || "und",
    identifier: fields.identifiers[0],
  };
}

async function renderCover(pdf, { number, photo, angle }, onCover) {
  const { renderPdfItem } = await import("./preview.mjs");
  const { thumb } = await renderPdfItem(pdf, number, photo, screen.longEdge, angle);
  await onCover(new File([thumb], "cover.jpg", { type: "image/jpeg" }));
}

export async function convert(
  file,
  {
    pages = false,
    mode = pages ? "images" : "text",
    title,
    coverItem,
    onCover,
    pdfTurns = {},
    onProgress = () => {},
    onResult = () => {},
  } = {},
) {
  const { pdf, close } = await openDocument(file, { conversion: true });
  let reader;
  try {
    const edits = groupRotations(pdfTurns, pdf.numPages);
    if (coverItem) await renderCover(pdf, coverItem, onCover);
    const metadata = await bookMetadata(pdf, file, title);
    const { writeChapter, addImage, finish } = createPublication(metadata);
    const targetBytes = imageBudget(file.size, pdf.numPages);
    const stats = {
      totalPages: pdf.numPages,
      imagePages: 0,
      layerPages: 0,
      ocrPages: 0,
      illustratedPages: 0,
      fragmentPages: 0,
      blankPages: 0,
    };
    const words = new Set(),
      chapterStarts = new Map(),
      destinations = new Map(),
      redirects = new Map();
    const contents = await bookContents(pdf, chapterStarts, xml);
    const continuous = scanChapters({
      writeChapter,
      destinations,
      chapterStarts,
      redirects,
      escape: xml,
      words,
      contents,
    });
    reader = createPageReader({ mode, coverItem, stats, words, contents, addImage, onProgress });

    // Preserve the image if the scan is uncertain or contains artwork.
    // Only a page with no reflowable text interrupts the running chapter.
    for (let n = 1; n <= pdf.numPages; n++) {
      onProgress(n, pdf.numPages);
      const page = await pdf.getPage(n);
      try {
        const turns = edits.get(n);
        const { skip, content, scan, ruled } = await reader.read(page, turns);
        if (skip) continue;
        if (content) {
          continuous.addBlocks(n, content);
          continue;
        }
        if (scan?.paragraphs?.length) {
          let illustration = "";
          if (scan.illustrated || scan.uncertain) {
            const name = addImage(await pageImage(page, { targetBytes, turns, ruled }), n);
            illustration = pageFigure(name, n, true);
            stats.illustratedPages++;
          }
          continuous.add(n, scan, illustration);
          continue;
        }
        const image = await pageImage(page, { targetBytes, turns, ruled });
        const name = addImage(image, n);
        const pageTitle = "Страница " + n;
        continuous.flush();
        writeChapter(n, pageTitle, `<div><img src="${name}" alt="${pageTitle}"/></div>`, pageHead(image));
        destinations.set(n, "p" + n + ".xhtml");
        stats.imagePages++;
      } finally {
        page.cleanup();
      }
    }
    continuous.flush();
    const result = finish({
      contents,
      destinations,
      redirects,
      noteFiles: continuous.noteFiles,
      fixed: stats.imagePages === pdf.numPages,
    });
    onResult({ ...stats, textPages: pdf.numPages - stats.imagePages - stats.blankPages });
    return result;
  } finally {
    try {
      await reader?.close();
    } finally {
      await close();
    }
  }
}
