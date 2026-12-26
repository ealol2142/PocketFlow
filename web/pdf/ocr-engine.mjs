import { nativeImageScale } from "./page-image.mjs";
// A recognizer owns one local WASM worker for the duration of a PDF conversion.
function workerClient() {
  const worker = new Worker(new URL("./ocr/worker.js", import.meta.url));
  let pending, failure;
  function stop(error = new Error("Сеанс OCR закрыт.")) {
    if (failure) return;
    failure = error;
    worker.terminate();
    pending?.reject(error);
    pending = undefined;
  }
  worker.onerror = (event) => stop(new Error(event.message || "Не удалось запустить OCR."));
  worker.onmessageerror = () => stop(new Error("Не удалось прочитать ответ OCR."));
  worker.onmessage = ({ data }) => {
    if (data.error) return stop(new Error(data.error));
    pending?.resolve(data);
    pending = undefined;
  };
  return {
    request(data, transfer = []) {
      if (failure) return Promise.reject(failure);
      if (pending) return Promise.reject(new Error("OCR уже обрабатывает страницу."));
      return new Promise((resolve, reject) => {
        pending = { resolve, reject };
        try {
          worker.postMessage(data, transfer);
        } catch (error) {
          stop(error);
        }
      });
    },
    stop,
  };
}

function pngBytes(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) return reject(new Error("Не удалось подготовить страницу для OCR."));
      blob.arrayBuffer().then(resolve, reject);
    }, "image/png");
  });
}

// Tesseract can completely omit a photograph or drawing from its layout result.
// Measure visible ink outside recognized words on a thumbnail in page coordinates.
function inspectArtwork(canvas, boxes) {
  const preview = document.createElement("canvas");
  try {
    const scale = Math.min(1, 600 / Math.max(canvas.width, canvas.height));
    const w = (preview.width = Math.max(1, Math.round(canvas.width * scale)));
    const h = (preview.height = Math.max(1, Math.round(canvas.height * scale)));
    const ctx = preview.getContext("2d", { alpha: false, willReadFrequently: true });
    ctx.drawImage(canvas, 0, 0, w, h);
    const pixels = ctx.getImageData(0, 0, w, h).data;
    const masked = new Uint8Array(w * h);
    const sx = w / canvas.width,
      sy = h / canvas.height;
    for (const { x0, y0, x1, y1 } of boxes) {
      const left = Math.max(0, Math.floor(x0 * sx) - 1),
        right = Math.min(w, Math.ceil(x1 * sx) + 1);
      const top = Math.max(0, Math.floor(y0 * sy) - 1),
        bottom = Math.min(h, Math.ceil(y1 * sy) + 1);
      for (let y = top; y < bottom; y++) masked.fill(1, y * w + left, y * w + right);
    }
    const histogram = new Uint32Array(256);
    let allWhite = true;
    for (let i = 0; i < pixels.length; i += 4) {
      const light = (pixels[i] + 2 * pixels[i + 1] + pixels[i + 2]) >>> 2;
      histogram[light]++;
      if (light < 253) allWhite = false;
    }
    let paper = 255,
      count = 0;
    while (paper > 0 && (count += histogram[paper]) < w * h * 0.2) paper--;
    const cutoff = Math.min(226, paper - 28);
    let ink = 0,
      outside = 0;
    // Disregard the narrow scanner shadow along a page's outer edge.
    const marginX = Math.floor(w * 0.015),
      marginY = Math.floor(h * 0.015);
    for (let y = marginY; y < h - marginY; y++) {
      for (let x = marginX; x < w - marginX; x++) {
        const pos = y * w + x,
          i = pos * 4;
        const light = (pixels[i] + 2 * pixels[i + 1] + pixels[i + 2]) / 4;
        if (
          light >= cutoff &&
          Math.max(pixels[i], pixels[i + 1], pixels[i + 2]) -
            Math.min(pixels[i], pixels[i + 1], pixels[i + 2]) <
            50
        )
          continue;
        ink++;
        if (!masked[pos]) outside++;
      }
    }
    const illustrated = outside > w * h * 0.012 || (outside > w * h * 0.0008 && outside > ink * 0.1);
    return { illustrated, allWhite };
  } finally {
    preview.width = preview.height = 0;
  }
}

function isWhitePage(ctx, w, h) {
  // Check at full resolution before declaring a faint pencil mark a blank page.
  for (let y = 0; y < h; y += 64) {
    const { data } = ctx.getImageData(0, y, w, Math.min(h - y, 64));
    for (let i = 0; i < data.length; i += 4) {
      if (Math.min(data[i], data[i + 1], data[i + 2]) < 253) return false;
    }
  }
  return true;
}

export async function createPageRecognizer() {
  const client = workerClient();
  try {
    await client.request({ init: true });
  } catch (error) {
    client.stop(error);
    throw error;
  }
  return {
    async recognize(page) {
      const base = page.getViewport({ scale: 1 });
      const native = await nativeImageScale(page, base);
      const desired = Number.isFinite(native) ? Math.min(300 / 72, Math.max(216 / 72, native)) : 216 / 72;
      const scale = Math.min(
        desired,
        3200 / Math.max(base.width, base.height),
        Math.sqrt(6000000 / (base.width * base.height)),
      );
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement("canvas");
      try {
        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));
        const ctx = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
        await page.render({ canvas, canvasContext: ctx, viewport, background: "#ffffff" }).promise;
        const image = await pngBytes(canvas);
        const { result } = await client.request({ image, dpi: Math.max(70, Math.round(scale * 72)) }, [
          image,
        ]);
        const { paragraphs, confidence, boxes, graphic, uncertain } = result;
        const { allWhite, illustrated } = inspectArtwork(canvas, boxes);
        const blank = !paragraphs.length && allWhite && isWhitePage(ctx, canvas.width, canvas.height);
        return {
          paragraphs,
          confidence,
          illustrated: graphic || illustrated,
          uncertain: !blank && uncertain,
          blank,
        };
      } finally {
        canvas.width = canvas.height = 0;
      }
    },
    close: () => client.stop(),
  };
}
