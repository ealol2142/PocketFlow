// Preview a local PDF without uploading it or keeping every page in memory.
import { ImageKind } from "./pdf.min.mjs";
import { pagePictures } from "./rotate.mjs";
import { pdfMetadata } from "./local-metadata.mjs";

import { openDocument } from "./document.mjs";

export async function openPdfPreview(file) {
  const { pdf, close } = await openDocument(file);
  return {
    count: pdf.numPages,
    metadata: await pdfMetadata(pdf).catch(() => ({})),
    render: (number, photo) => renderPdfItem(pdf, number, photo),
    close,
  };
}

function paintPicture(canvas, page, ref, edge, angle) {
  let image = ref;
  if (typeof ref === "string") {
    const store = ref.startsWith("g_") ? page.commonObjs : page.objs;
    image = store.get(ref);
  }
  const { width: w, height: h, bitmap, kind, data } = image;
  if (!w || !h || w * h > 20000000) throw new Error("Unsupported image dimensions");
  let source = bitmap;
  if (!source) {
    source = document.createElement("canvas");
    source.width = w;
    source.height = h;
    const ctx = source.getContext("2d"),
      pixels = ctx.createImageData(w, h);
    const rgba = pixels.data;
    if (kind === ImageKind.RGBA_32BPP) rgba.set(data);
    else if (kind === ImageKind.RGB_24BPP) {
      for (let i = 0, j = 0; i < rgba.length; i += 4) {
        rgba[i] = data[j++];
        rgba[i + 1] = data[j++];
        rgba[i + 2] = data[j++];
        rgba[i + 3] = 255;
      }
    } else if (kind === ImageKind.GRAYSCALE_1BPP) {
      const stride = Math.ceil(w / 8);
      for (let y = 0, i = 0; y < h; y++)
        for (let x = 0; x < w; x++, i += 4) {
          rgba[i] = rgba[i + 1] = rgba[i + 2] = data[y * stride + (x >> 3)] & (128 >> (x & 7)) ? 255 : 0;
          rgba[i + 3] = 255;
        }
    } else throw new Error("Unsupported image encoding");
    ctx.putImageData(pixels, 0, 0);
  }
  const scale = Math.min(1, edge / Math.max(w, h));
  const width = Math.max(1, Math.round(w * scale)),
    height = Math.max(1, Math.round(h * scale));
  canvas.width = angle % 180 ? height : width;
  canvas.height = angle % 180 ? width : height;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((angle * Math.PI) / 180);
  ctx.drawImage(source, -width / 2, -height / 2, width, height);
  if (!bitmap) source.width = source.height = 0;
}

// Recognize a printer's wrap only when the spine repeats the large title
// on a clearly identifiable front panel. Ordinary landscape pages keep
// their original size. The full wrap is preserved in the book itself.
export function frontCoverBox(view, items) {
  const [x0, y0, x1, y1] = view,
    w = x1 - x0,
    h = y1 - y0,
    mid = x0 + w / 2;
  if (w < 1.2 * h || w > 1.95 * h) return null;
  const key = (s) =>
    s
      .normalize("NFKC")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]/gu, "");
  const titles = ["", ""],
    sizes = [0, 0];
  let spine,
    em = 0;
  for (const item of items) {
    if (!item.str?.trim()) continue;
    const [a, b, c, d, x] = item.transform;
    if (
      !a &&
      !d &&
      Math.abs(x - mid) < 0.065 * w &&
      item.width > 0.28 * h &&
      Math.abs(c) > 0.022 * h &&
      Math.abs(c) > em
    ) {
      spine = key(item.str);
      em = Math.abs(c);
    } else if (!b && !c && d > 0.055 * h && Math.abs(x - mid) > 0.05 * w) {
      const side = Number(x > mid);
      titles[side] += key(item.str);
      sizes[side] = Math.max(sizes[side], d);
    }
  }
  if (!spine || spine.length < 6) return null;
  const [left, right] = titles.map((s, i) => (s.includes(spine) ? sizes[i] : 0));
  if (Math.max(left, right) <= 1.35 * Math.min(left, right)) return null;
  const gutter = Math.min(0.09 * w, em * 0.72);
  return right > left ? [mid + gutter, y0, x1, y1] : [x0, y0, mid - gutter, y1];
}

// Render the selected source again at cover resolution during conversion.
export async function renderPdfItem(pdf, number, photo = -1, edge = 420, angle = 0) {
  const page = await pdf.getPage(number);
  const canvas = document.createElement("canvas");
  try {
    const box = page.getViewport({ scale: 1 });
    const jacket =
      number === 1 &&
      photo === -1 &&
      !page.rotate &&
      box.width >= 1.2 * box.height &&
      frontCoverBox(page.view, (await page.getTextContent()).items);
    const scale = (photo < 0 ? edge : 48) / (jacket ? box.height : Math.max(box.width, box.height));
    const viewport = page.getViewport({ scale, rotation: (page.rotate + angle) % 360 });
    const [x, y] = jacket ? viewport.convertToViewportPoint(jacket[0], jacket[1]) : [0, 0];
    const [r, b] = jacket
      ? viewport.convertToViewportPoint(jacket[2], jacket[3])
      : [viewport.width, viewport.height];
    canvas.width = Math.max(1, Math.round(Math.abs(r - x)));
    canvas.height = Math.max(1, Math.round(Math.abs(b - y)));
    const transform = jacket ? [1, 0, 0, 1, -Math.min(x, r), -Math.min(y, b)] : undefined;
    // Rendering resolves the asynchronous image references in page.objs.
    await page.render({
      canvas,
      canvasContext: canvas.getContext("2d"),
      viewport,
      transform,
      background: "#fff",
    }).promise;
    const refs = await pagePictures(page);
    if (photo >= 0) paintPicture(canvas, page, refs[photo].ref, edge, angle);
    // Bound the thumbnail decoder's work on photo-heavy PDF covers. Keep
    // small artwork intact and only resample from the original rendering.
    const encode = (c, q) => new Promise((resolve) => c.toBlob(resolve, "image/jpeg", q));
    let thumb = await encode(canvas, edge > 420 ? 0.94 : 0.85);
    const target = 256 * 1024;
    if (edge > 420 && thumb?.size > target) {
      const smaller = document.createElement("canvas");
      try {
        for (const limit of [1600, 1280, 1024, 800]) {
          const ratio = Math.min(1, limit / Math.max(canvas.width, canvas.height));
          smaller.width = Math.max(1, Math.round(canvas.width * ratio));
          smaller.height = Math.max(1, Math.round(canvas.height * ratio));
          const ctx = smaller.getContext("2d");
          ctx.imageSmoothingQuality = "high";
          ctx.drawImage(canvas, 0, 0, smaller.width, smaller.height);
          const candidate = await encode(smaller, 0.86);
          if (candidate && candidate.size < thumb.size) thumb = candidate;
          if (thumb.size <= target) break;
        }
      } finally {
        smaller.width = smaller.height = 0;
      }
    }
    if (!thumb) throw new Error("Cannot encode PDF preview");
    return { thumb, photos: refs.length };
  } finally {
    canvas.width = canvas.height = 0;
    page.cleanup();
  }
}
