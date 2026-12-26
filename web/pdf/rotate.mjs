import { OPS } from "./pdf.min.mjs";

// The UI addresses an entire page as "page:-1" and embedded images from 0.
export function groupRotations(changes, pageCount) {
  const edits = new Map();
  for (const [key, angle] of Object.entries(changes)) {
    const [number, photo] = key.split(":").map(Number);
    if (
      !/^[1-9]\d*:(?:-1|0|[1-9]\d*)$/.test(key) ||
      number > pageCount ||
      !Number.isSafeInteger(photo) ||
      ![90, 180, 270].includes(angle)
    ) {
      throw new Error("Некорректный поворот в PDF.");
    }
    if (!edits.has(number)) edits.set(number, new Map());
    edits.get(number).set(photo, angle);
  }
  return edits;
}

// Preview and conversion run in different workers. Identify each raster by
// its first appearance, never by a worker-specific object id.
export async function pagePictures(page) {
  const { fnArray, argsArray } = await page.getOperatorList();
  const refs = new Map(),
    pictures = [];
  for (let i = 0; i < fnArray.length; i++) {
    const op = fnArray[i];
    if (
      op !== OPS.paintImageXObject &&
      op !== OPS.paintInlineImageXObject &&
      op !== OPS.paintImageXObjectRepeat
    )
      continue;
    const ref = argsArray[i][0];
    if (!refs.has(ref)) {
      refs.set(ref, pictures.length);
      pictures.push({ ref, indices: [] });
    }
    pictures[refs.get(ref)].indices.push(i);
  }
  return pictures;
}

// Only instrument this page's private output canvas. PDF.js can share a
// decoded bitmap across many pages. Never change that bitmap or its cache.
export async function renderEdits(page, params, angles) {
  const pictures = await pagePictures(page);
  const edits = new Map(),
    pending = new Set();
  for (const [photo, angle] of angles) {
    const picture = pictures[photo];
    if (!picture) throw new Error("Не удалось найти изображение PDF для поворота.");
    for (const i of picture.indices) {
      edits.set(i, angle);
      pending.add(i);
    }
  }
  let index;
  const ctx = params.canvasContext,
    draw = ctx.drawImage;
  // The bundled PDF.js draws image operators with source and destination
  // rectangles. Fit quarter turns inside the original frame without cropping.
  ctx.drawImage = function (source, ...args) {
    const angle = edits.get(index);
    if (!angle || args.length !== 8) return draw.call(this, source, ...args);
    const [sx, sy, sw, sh, x, y, w, h] = args;
    const { a, b, c, d } = this.getTransform();
    const width = Math.hypot(a, b) * w,
      height = Math.hypot(c, d) * h;
    if (!width || !height) return draw.call(this, source, ...args);
    this.save();
    try {
      this.translate(x + w / 2, y + h / 2);
      this.scale(w / width, h / height);
      this.rotate((angle * Math.PI) / 180);
      const scale = angle % 180 ? Math.min(width / height, height / width) : 1;
      this.scale(scale, scale);
      draw.call(this, source, sx, sy, sw, sh, -width / 2, -height / 2, width, height);
      pending.delete(index);
    } finally {
      this.restore();
    }
  };
  try {
    await page.render({
      ...params,
      operationsFilter: (i) => {
        index = i;
        return true;
      },
    }).promise;
    if (pending.size)
      throw new Error(
        "Не удалось повернуть изображение PDF. Сбросьте поворот или поверните страницу целиком.",
      );
  } finally {
    ctx.drawImage = draw;
  }
}
