import { AnnotationMode } from "./pdf.min.mjs";
import { fragmentLimit } from "./limits.mjs";
import { codeBlocks } from "./code-lines.mjs";
import { pageLines } from "./line-layout.mjs";
import { pageFigure } from "./markup.mjs";
import { mixedPage, sectionPictures } from "./mixed-page.mjs";
import { printMargins } from "./print-page.mjs";
import { bodyFont, textBody } from "./prose.mjs";
import { markEntries } from "./references.mjs";
import { readScanLayer } from "./scan-layer.mjs";
import { canReflowPage } from "./text-page.mjs";
import { rememberWords } from "./word-breaks.mjs";

// All mutable state is scoped to one book. Only directly adjacent pages
// can continue a paragraph, table, code sample or bibliography entry.
export function createPageReader({ mode, coverItem, stats, words, contents, addImage, onProgress }) {
  const runningHeads = new Set();
  let previousBlock,
    nextEntry,
    recognizer,
    fragmentCount = 0;

  async function recognize(page) {
    onProgress(page.pageNumber, stats.totalPages, "ocr");
    if (!recognizer) {
      const { createPageRecognizer } = await import("./ocr-engine.mjs");
      recognizer = await createPageRecognizer();
    }
    const scan = await recognizer.recognize(page);
    if (scan.paragraphs.length) stats.ocrPages++;
    return scan;
  }

  function skipPage(n, text, ops) {
    // Preserve all outline targets and at least one spine item. Count pages
    // by physical number, even when a blank sheet is omitted from the EPUB.
    if (
      mode !== "text" ||
      text.items.some((r) => r.str?.trim()) ||
      contents.hasDestination(n) ||
      (n === stats.totalPages && n <= stats.blankPages + stats.imagePages + 1)
    )
      return false;
    if (!ops.fnArray.length) {
      stats.blankPages++;
      return true;
    }
    // The reader installs this exact sheet as its own cover page.
    if (n === 1 && coverItem?.number === 1 && coverItem.photo === -1) {
      stats.imagePages++;
      return true;
    }
    return false;
  }

  async function mixedContent(page, ops, lines, styles, print, paragraphs, expected) {
    const n = page.pageNumber;
    contents.mark(n, lines, print?.ruled?.head?.str);
    const blocks =
      (await mixedPage(page, ops, lines, styles, print)) || (await sectionPictures(page, lines, print));
    if (!blocks) return;
    const count = blocks.filter((b) => b.image).length;
    if (fragmentCount + count > fragmentLimit) return;
    if (!count) nextEntry = markEntries(blocks[0].lines, print?.ruled?.head?.str, expected);
    if (count === blocks.length) stats.imagePages++;
    else if (count) stats.fragmentPages++;
    fragmentCount += count;
    return blocks.flatMap((block, i) => {
      if (block.lines) return paragraphs(block.lines);
      const name = addImage(block.image, n + "-" + i);
      return { section: block.section, html: pageFigure(name, n) };
    });
  }

  async function read(page, turns) {
    const prior = previousBlock,
      expected = nextEntry,
      n = page.pageNumber;
    previousBlock = nextEntry = undefined;
    // A manually corrected page must not be replaced by its old text layer.
    if (mode === "images" || turns) return {};
    const text = await page.getTextContent({ includeMarkedContent: mode === "text" });
    const ops = await page.getOperatorList({ annotationMode: AnnotationMode.ENABLE });
    if (skipPage(n, text, ops)) return { skip: true };
    const print = printMargins(text.items, page, n, runningHeads, ops);
    if (print && prior) {
      print.previousGrid = prior.grid;
      print.introducesCode = !prior.note && /[:：]$/u.test(prior.text || "");
    }
    const { lines, complex, text: chars } = pageLines(print ? print.items : text.items, page.view, ops);
    const size = bodyFont(lines, page.view);
    const paragraphs = (part) => textBody(part, words, page, size);
    rememberWords(lines, words);

    let annotations;
    const readable = chars && !chars.includes("�");
    if (readable && !complex) {
      annotations = await page.getAnnotations({ intent: "display" });
      if (
        !annotations.length &&
        codeBlocks(lines, text.styles, page, print) &&
        canReflowPage(page, ops, lines, print)
      ) {
        const head = print?.ruled?.head?.str;
        contents.mark(n, lines, head);
        nextEntry = markEntries(lines, head, expected);
        const content = paragraphs(lines);
        previousBlock = content.at(-1);
        return { content };
      }
    }
    const ruled = print?.ruled;
    if (mode !== "text") return { ruled };
    let scan = await readScanLayer(page, text, ops);
    if (scan?.needsOCR || (!scan && !readable)) {
      scan = await recognize(page);
    } else if (scan?.paragraphs?.length) {
      stats.layerPages++;
    } else if (!scan && chars) {
      annotations ??= await page.getAnnotations({ intent: "display" });
      if (annotations.every((a) => a.subtype === "Link" && !a.hasAppearance)) {
        const content = await mixedContent(page, ops, lines, text.styles, print, paragraphs, expected);
        previousBlock = content?.at(-1);
        return { content, ruled };
      }
    }
    return { scan, ruled };
  }
  return { read, close: () => recognizer?.close() };
}
