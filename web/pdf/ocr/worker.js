// Classic worker so the unmodified Emscripten core can load with importScripts.
importScripts("./tesseract-core-lstm.js");

let core, api;

async function readModel(language) {
  const name = language + ".traineddata";
  const response = await fetch(name + ".gz");
  if (!response.ok) throw new Error("Не удалось загрузить " + name + " (HTTP " + response.status + ").");
  let bytes;
  if (typeof DecompressionStream === "function") {
    const stream = response.body.pipeThrough(new DecompressionStream("gzip"));
    bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  } else {
    const {gunzipSync} = await import("../zip.mjs");
    bytes = gunzipSync(new Uint8Array(await response.arrayBuffer()));
  }
  core.FS.writeFile(name, bytes);
}

async function init() {
  core = await TesseractCore();
  await Promise.all(["rus", "eng"].map(readModel));
  api = new core.TessBaseAPI();
  if (api.Init(null, "eng+rus", 1) !== 0) throw new Error("Не удалось открыть языковые модели OCR.");
  for (const language of ["rus","eng"]) core.FS.unlink(language + ".traineddata");
  // Automatic page segmentation without orientation detection (no OSD model).
  api.SetPageSegMode(3);
}

function doubtfulScript(line) {
  const words = line.words.filter(word => /\p{L}/u.test(word.text));
  const latin = words.filter(word => /\p{Script=Latin}/u.test(word.text));
  const cyrillic = words.filter(word => /\p{Script=Cyrillic}/u.test(word.text));
  if (!latin.length || !cyrillic.length) return false;
  if (latin.some(word => /\p{Script=Cyrillic}/u.test(word.text))) return true;
  // A bilingual OCR line can score highly despite replacing a few short words
  // with lookalikes from the other alphabet. Keep the original for comparison.
  const minority = latin.length < cyrillic.length ? latin : cyrillic;
  return minority.length * 2 <= words.length &&
    minority.every(word => word.confidence < 65 || word.text.replace(/[^\p{L}]/gu, "").length <= 2);
}

function joinLines(text, value) {
  if (text.endsWith("\u00ad")) return text.slice(0, -1) + value;
  if (/\p{L}[-‐]$/u.test(text) && /^\p{Ll}/u.test(value)) return text + value;
  return text + (text ? " " : "") + value;
}

// Tesseract can start a fresh block halfway through a flush-left paragraph.
// Learn the page's ordinary line spacing and line width from nearby text.
function paragraphGeometry(blocks) {
  const lines = blocks.flatMap(block => (block.paragraphs || []).flatMap(p => p.lines || []));
  const widths = lines.map(l => l.bbox.x1 - l.bbox.x0).sort((a,b) => a-b);
  const steps = [];
  for (let i = 1; i < lines.length; i++) {
    const a = lines[i-1].bbox, b = lines[i].bbox;
    const height = Math.max(a.y1 - a.y0, b.y1 - b.y0);
    const step = b.y0 - a.y0;
    if (Math.abs(a.x0 - b.x0) < height && step >= height * 0.85 && step <= height * 2.7) steps.push(step);
  }
  steps.sort((a,b) => a-b);
  return {width:widths[Math.floor(widths.length / 2)], step:steps.length >= 2 ? steps[Math.floor(steps.length / 4)] : 0};
}

function sameParagraph(previous, next, geometry) {
  if (!previous || !next || !geometry.step || /^\s*(?:[•▪–—]|\d{1,3}[.)]\s)/u.test(next.text)) return false;
  const a = previous.bbox, b = next.bbox;
  const ha = a.y1 - a.y0, hb = b.y1 - b.y0;
  return previous.text.trim().length >= 18 && a.x1 - a.x0 >= geometry.width * 0.72 &&
    Math.min(ha,hb) >= Math.max(ha,hb) * 0.68 && Math.abs(a.x0 - b.x0) <= ha * 0.36 &&
    b.y0 >= a.y1 - 1 && Math.abs((b.y0 - a.y0) - geometry.step) <= geometry.step * 0.18;
}

function readPage({image, dpi}) {
  core.FS.writeFile("/input", new Uint8Array(image));
  try {
    if (api.SetImageFile(1, 0) !== 0) throw new Error("OCR не смог открыть изображение страницы.");
    api.SetSourceResolution(dpi);
    if (api.Recognize(null) !== 0) throw new Error("Ошибка распознавания страницы.");
    const {blocks} = JSON.parse(api.GetJSONText(0));
    const paragraphs = [], boxes = [];
    const geometry = paragraphGeometry(blocks);
    let previousLine;
    let graphic = false, doubtful = false, words = 0, weak = 0;
    for (const block of blocks) {
      // Tesseract's PolyBlockType 6–15 covers tables, equations, images and rules.
      if (block.blocktype >= 6 && block.blocktype <= 15) {
        graphic = true;
        previousLine = undefined;
      }
      for (const paragraph of block.paragraphs || []) {
        // A very weak block is usually noise (e.g. hatching in a drawing).
        // Its original pixels survive and any clearer surrounding text remains.
        if (paragraph.confidence < 45 || !/[\p{L}\p{N}]/u.test(paragraph.text)) {
          doubtful = true;
          previousLine = undefined;
          continue;
        }
        let text = "";
        for (const line of paragraph.lines) {
          const value = line.text.trim();
          if (!value) continue;
          doubtful ||= doubtfulScript(line);
          text = joinLines(text, value);
          for (const word of line.words) {
            if (!word.text.trim()) continue;
            if (/[\p{L}\p{N}]/u.test(word.text)) {
              words++;
              if (word.confidence < 60) weak++;
            }
            if (word.confidence >= 35) boxes.push(word.bbox);
          }
        }
        if (!text) continue;
        // Paragraphs split within a single block already reflect Tesseract's indent analysis.
        if (paragraph === block.paragraphs[0] && sameParagraph(previousLine, paragraph.lines[0], geometry)) {
          paragraphs[paragraphs.length - 1] = joinLines(paragraphs[paragraphs.length - 1], text);
        } else paragraphs.push(text);
        previousLine = paragraph.lines[paragraph.lines.length - 1];
      }
    }
    const confidence = api.MeanTextConf();
    const uncertain = doubtful || !words || confidence < (words <= 3 ? 82 : 72) || weak > words * 0.2;
    return {paragraphs, confidence, boxes, graphic, uncertain};
  } finally {
    api.Clear();
    core.FS.unlink("/input");
  }
}

self.onmessage = async ({data}) => {
  try {
    if (data.init) {
      await init();
      self.postMessage({ready:true});
    } else {
      self.postMessage({result:readPage(data)});
    }
  } catch (error) {
    self.postMessage({error:error.message || String(error)});
  }
};
