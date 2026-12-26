// Reflow OCR that is invisible or covered by the scanned sheet. Ordinary PDF
// text drawn over a background picture continues through the digital path.
import { joinLines } from "./word-breaks.mjs";
import { OPS, Util } from "./pdf.min.mjs";

const images = new Set([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject]);
const show = new Set([
  OPS.showText,
  OPS.showSpacedText,
  OPS.nextLineShowText,
  OPS.nextLineSetSpacingShowText,
]);
const compact = (str) => str.normalize("NFKC").replace(/[\s\u00ad\u200b-\u200f\ufeff]/gu, "");
const clean = (str) =>
  str
    .replace(/\u00ad\s*/g, "")
    .replace(/\s+/gu, " ")
    .trim();
const quantile = (sorted, f) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * f))] || 0;

function scanOperations(ops, viewport) {
  if (!ops.fnArray.some((op) => images.has(op))) return null;
  const initial = { matrix: viewport.transform, mode: 0, fillAlpha: 1, strokeAlpha: 1 };
  let state = { ...initial };
  const stack = [],
    marks = [],
    glyphRuns = [],
    raw = new Map();
  let fullImages = 0,
    extraImages = 0,
    lastSheet = -1,
    lastVisible = -1,
    hasText = false;
  let sharedIDs = false;
  for (let i = 0; i < ops.fnArray.length; i++) {
    const op = ops.fnArray[i],
      a = ops.argsArray[i];
    if (op === OPS.save || op === OPS.paintFormXObjectBegin) {
      stack.push({ ...state });
      if (op === OPS.paintFormXObjectBegin && a[0]) state.matrix = Util.transform(state.matrix, a[0]);
      if (op === OPS.paintFormXObjectBegin) sharedIDs = true;
    } else if (op === OPS.restore || op === OPS.paintFormXObjectEnd) {
      state = stack.pop() || { ...initial };
    } else if (op === OPS.transform) state.matrix = Util.transform(state.matrix, a);
    else if (op === OPS.setTextRenderingMode) state.mode = a[0];
    else if (op === OPS.setGState) {
      for (const [key, value] of a[0]) {
        if (key === "ca") state.fillAlpha = value;
        else if (key === "CA") state.strokeAlpha = value;
      }
    } else if (op === OPS.beginMarkedContent || op === OPS.beginMarkedContentProps) {
      marks.push(a[1] ?? marks.at(-1));
    } else if (op === OPS.endMarkedContent) marks.pop();
    else if (show.has(op)) {
      hasText = true;
      const paint = state.mode & 3;
      if (
        ((paint === 0 || paint === 2) && state.fillAlpha > 0) ||
        ((paint === 1 || paint === 2) && state.strokeAlpha > 0)
      )
        lastVisible = i;
      const id = marks.at(-1),
        glyphs = a.at(-1);
      if (Array.isArray(glyphs)) {
        const str = glyphs.map((glyph) => glyph?.unicode || "").join("");
        glyphRuns.push(str);
        if (id != null) {
          if (!raw.has(id)) raw.set(id, []);
          raw.get(id).push(str);
        }
      }
    } else if (images.has(op)) {
      const box = [Infinity, Infinity, -Infinity, -Infinity];
      Util.axialAlignedBoundingBox([0, 0, 1, 1], state.matrix, box);
      const w = viewport.width,
        h = viewport.height;
      const coverage =
        (Math.max(0, Math.min(w, box[2]) - Math.max(0, box[0])) *
          Math.max(0, Math.min(h, box[3]) - Math.max(0, box[1]))) /
        (w * h);
      if (coverage >= 0.84) {
        fullImages++;
        lastSheet = i;
      } else if (box[2] - box[0] > w * 0.018 && box[3] - box[1] > h * 0.012) extraImages++;
    }
  }
  if (!fullImages || (hasText && lastVisible > lastSheet)) return null;
  return { raw: sharedIDs ? new Map() : raw, glyphRuns, art: extraImages > 0 || fullImages > 1 };
}

function position(item, viewport, index) {
  const m = Util.transform(viewport.transform, item.transform);
  return {
    x: m[4],
    y: m[5],
    size: Math.max(1, Math.hypot(m[2], m[3])),
    w: item.width * viewport.scale,
    tilted: Math.abs(m[1]) > 0.16 * Math.abs(m[0]) || m[0] <= 0 || item.dir === "ttb",
    text: item.str,
    rtl: item.dir === "rtl",
    index,
  };
}

function linesOf(runs) {
  const ordered = runs.filter((r) => r.text.trim());
  const normal = quantile(
    ordered.map((r) => r.size).sort((a, b) => a - b),
    0.5,
  );
  for (const r of ordered) {
    // A drop cap usually has its baseline two lines below its own first line.
    if (r.size < 1.7 * normal || !/^\p{L}$/u.test(r.text.trim())) continue;
    const first = ordered
      .filter(
        (q) =>
          q !== r &&
          q.size < 0.75 * r.size &&
          q.x >= r.x + r.w * 0.67 &&
          q.x <= r.x + r.w + normal &&
          q.y <= r.y &&
          q.y >= r.y - r.size,
      )
      .sort((a, b) => a.y - b.y)[0];
    if (first) r.readingY = first.y;
  }
  ordered.sort((a, b) => (a.readingY ?? a.y) - (b.readingY ?? b.y) || a.x - b.x);
  const lines = [];
  for (const r of ordered) {
    let row = lines.at(-1);
    const y = r.readingY ?? r.y;
    if (!row || y - row.y > 0.38 * Math.min(row.size, r.size)) {
      row = { y, size: r.size, runs: [] };
      lines.push(row);
    }
    row.runs.push(r);
  }
  for (const l of lines) {
    l.runs.sort((a, b) => a.x - b.x || a.index - b.index);
    l.x = l.runs[0].x;
    l.right = Math.max(...l.runs.map((r) => r.x + r.w));
    l.text = runText(l.runs);
  }
  return lines;
}

function runText(runs, reflow = true) {
  let text = "",
    previous;
  for (const r of runs) {
    if (!r.text) continue;
    const newLine = previous && Math.abs(r.y - previous.y) > Math.min(r.size, previous.size) * 0.45;
    if (reflow && newLine && /\p{L}[-‐]\s*$/u.test(text) && /^\s*\p{Ll}/u.test(r.text)) {
      text = joinLines(text.trimEnd(), r.text.trimStart());
      previous = r;
      continue;
    }
    if (previous && !/\s$/u.test(text) && !/^\s/u.test(r.text)) {
      const gap = r.x - previous.x - previous.w;
      if (newLine || gap > Math.min(r.size, previous.size) * 0.16) {
        const dropCap = previous.text.trim().length === 1 && previous.size > r.size * 1.6 && previous.x < r.x;
        if (
          !dropCap &&
          !/\u00ad$/u.test(text) &&
          !(newLine && /\p{L}[-‐]$/u.test(text) && /^\p{Ll}/u.test(r.text))
        )
          text += " ";
      }
    }
    text += r.text;
    previous = r;
  }
  return text;
}

function geometricParagraphs(lines) {
  if (!lines.length) return [];
  const heights = lines.map((l) => l.size).sort((a, b) => a - b),
    size = quantile(heights, 0.5);
  const left = quantile(
    lines.map((l) => l.x).sort((a, b) => a - b),
    0.2,
  );
  const steps = lines
    .slice(1)
    .map((l, i) => l.y - lines[i].y)
    .filter((v) => v > size * 0.65 && v < size * 2.4)
    .sort((a, b) => a - b);
  const step = quantile(steps, 0.5) || size * 1.35;
  const groups = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i],
      prev = lines[i - 1];
    const indent = prev && l.x - left > 0.8 * size && l.x - prev.x > 0.65 * size;
    const title =
      prev && Math.max(l.size, prev.size) > 1.22 * size && Math.abs(l.size - prev.size) > 0.18 * size;
    if (
      !prev ||
      l.y - prev.y > 1.48 * step ||
      indent ||
      title ||
      /^\s*(?:[•▪◦]|\d{1,3}[.)])\s/u.test(l.text)
    )
      groups.push([]);
    groups.at(-1).push(...l.runs);
  }
  return groups.map((group) => runText(group));
}

// Find a gutter through the body rather than interleaving two prose columns
// by baseline. Spanning headings remain between the adjacent column sections.
function untaggedParagraphs(lines, width) {
  const all = lines.flatMap((l) => l.runs),
    size = quantile(
      all.map((r) => r.size).sort((a, b) => a - b),
      0.5,
    );
  if (lines.length < 5 || !size) return geometricParagraphs(lines);
  let best;
  for (let cut = width * 0.25; cut <= width * 0.75; cut += Math.max(1, width * 0.025)) {
    const margin = 0.38 * size;
    let left = 0,
      right = 0,
      shared = 0,
      crossed = 0;
    for (const row of lines) {
      if (row.runs.some((r) => r.x < cut + margin && r.x + r.w > cut - margin)) {
        crossed++;
        continue;
      }
      const a = row.runs.filter((r) => r.x + r.w <= cut),
        b = row.runs.filter((r) => r.x >= cut);
      if (a.length) left++;
      if (b.length) right++;
      if (a.length && b.length) shared++;
    }
    const score = Math.min(left, right) + shared - 3 * crossed;
    if (shared >= 3 && crossed <= lines.length * 0.2 && (!best || score > best.score)) best = { cut, score };
  }
  if (!best) return geometricParagraphs(lines);
  const left = [],
    right = [],
    out = [];
  function flush() {
    const l = linesOf(left),
      r = linesOf(right);
    const typicalLength = (rows) =>
      quantile(
        rows.map((row) => row.text.length).sort((a, b) => a - b),
        0.5,
      );
    if (Math.min(l.length, r.length) >= 3 && Math.min(typicalLength(l), typicalLength(r)) >= 18) {
      const columns = left.filter((run) => run.rtl).length > left.length / 2 ? [r, l] : [l, r];
      for (const column of columns) out.push(...geometricParagraphs(column));
    } else {
      // Short cells beside longer values usually form a table. Keep the rows
      // alongside the original page rather than separating values from labels.
      out.push(...linesOf([...left, ...right]).map((line) => line.text));
    }
    left.length = 0;
    right.length = 0;
  }
  for (const row of lines) {
    if (row.runs.some((r) => r.x < best.cut && r.x + r.w > best.cut)) {
      flush();
      out.push(row.text);
    } else {
      for (const r of row.runs) (r.x < best.cut ? left : right).push(r);
    }
  }
  flush();
  return out;
}

function taggedRuns(items, viewport) {
  const groups = [],
    stack = [];
  for (const [i, item] of items.entries()) {
    if (item.type === "beginMarkedContent" || item.type === "beginMarkedContentProps") {
      stack.push({
        id: item.id || stack.at(-1)?.id,
        artifact: item.tag === "Artifact" || stack.at(-1)?.artifact,
      });
    } else if (item.type === "endMarkedContent") stack.pop();
    else if (typeof item.str === "string" && item.str) {
      const ctx = stack.at(-1),
        id = ctx?.id,
        artifact = !!ctx?.artifact;
      let g = groups.at(-1);
      if (!g || g.id !== id || g.artifact !== artifact) {
        g = { id, artifact, runs: [] };
        groups.push(g);
      }
      g.runs.push(position(item, viewport, i));
    }
  }
  return groups;
}

// PDF.js omits U+00AD from TextContent and may insert spaces between the
// letters of a tracked heading. Tagged OCR glyph runs retain both distinctions.
function groupText(group, raw) {
  const fallback = runText(group.runs),
    key = Number(/_mc(\d+)$/u.exec(group.id)?.[1]);
  const chunks = raw.get(key);
  if (!chunks) return fallback;
  const original = chunks.join(""),
    chars = compact(original);
  if (chars !== compact(runText(group.runs, false)) || !chars) return fallback;
  // Some OCR writers position every word independently and never encode word
  // spaces. Their explicit glyphs still take precedence at discretionary breaks.
  if (
    !/\s/u.test(original) &&
    (original.match(/\p{L}/gu) || []).length > 25 &&
    (fallback.match(/\p{L}{3,}/gu) || []).length >= 3
  )
    return fallback;
  const cuts = new Map();
  let offset = 0,
    previous;
  for (const r of group.runs) {
    const n = compact(r.text).length;
    if (!n) continue;
    if (
      previous &&
      (Math.abs(r.y - previous.y) > 0.5 * Math.min(r.size, previous.size) ||
        r.x - previous.x - previous.w > 0.4 * Math.min(r.size, previous.size))
    ) {
      const dropCap = previous.text.trim().length === 1 && previous.size > r.size * 1.6 && previous.x < r.x;
      if (!dropCap) cuts.set(offset, Math.abs(r.y - previous.y) > 0.5 * Math.min(r.size, previous.size));
    }
    offset += n;
    previous = r;
  }
  let text = "";
  offset = 0;
  for (const chunk of chunks) {
    if (cuts.get(offset) && /\p{L}[-‐]\s*$/u.test(text) && /^\s*\p{Ll}/u.test(chunk)) {
      text = joinLines(text.trimEnd(), chunk.trimStart());
    } else {
      if (cuts.has(offset) && text && chunk && !/[\s\u00ad]$/u.test(text) && !/^\s/u.test(chunk)) text += " ";
      text += chunk;
    }
    offset += compact(chunk).length;
  }
  return text;
}

function restoreSoftHyphens(groups, chunks) {
  const source = chunks.join("");
  if (!source.includes("\u00ad")) return;
  const runs = groups.flatMap((g) => g.runs);
  if (compact(source) !== compact(runs.map((r) => r.text).join(""))) return;
  const positions = new Set();
  let pos = 0;
  for (const char of source) {
    if (char === "\u00ad") positions.add(pos);
    pos += compact(char).length;
  }
  pos = 0;
  for (const run of runs) {
    let marked = "";
    for (const char of run.text.replace(/\u00ad/gu, "")) {
      marked += char;
      pos += compact(char).length;
      if (positions.delete(pos)) marked += "\u00ad";
    }
    run.text = marked;
  }
}

function semanticParagraphs(tree, groups, raw) {
  const byId = new Map(groups.filter((g) => g.id && !g.artifact).map((g) => [g.id, g]));
  const used = new Set(),
    blocks = [];
  let art = false;
  function visit(node, block) {
    if (!node) return;
    if (node.role === "Table" || node.role === "Figure" || node.role === "Formula") art = true;
    if (/^(?:P|H[1-6]?|LBody|Caption|TR|TD|TH)$/u.test(node.role || "")) {
      if (!block) {
        block = [];
        blocks.push(block);
      } else if (block.length && block.at(-1) !== null) block.push(null); // Separate adjacent table cells or paragraphs within a cell.
    }
    if (node.type === "content" && byId.has(node.id) && !used.has(node.id)) {
      const group = byId.get(node.id);
      if (block) block.push(group);
      else blocks.push([group]);
      used.add(node.id);
    }
    for (const child of node.children || []) visit(child, block);
  }
  visit(tree, null);
  // A partial structure tree must never silently discard text. Read unlisted
  // groups in paint order when the supplied structure omits any body content.
  const body = groups.filter((g) => !g.artifact && g.runs.some((r) => r.text.trim()));
  if (
    !body.length ||
    body.some((g) => !used.has(g.id)) ||
    new Set(body.map((g) => g.id)).size !== body.length
  )
    return { art };
  const populated = blocks.filter((b) => b.length);
  const paragraphs = populated.map((b) => b.map((g) => (g ? groupText(g, raw) : " ")).join(""));
  const firstRuns = populated.map((b) => b.flatMap((g) => g?.runs || []).find((r) => r.text.trim()));
  return { art, paragraphs, firstRuns };
}

function complexLayout(lines, viewport) {
  const rightStarts = [];
  for (const line of lines) {
    if (line.runs.some((r) => r.tilted)) return true;
    if ((line.text.match(/\b\d+[.,]\d+\b/gu) || []).length >= 5) return true;
    for (let i = 1; i < line.runs.length; i++) {
      const r = line.runs[i],
        before = line.runs[i - 1];
      if (
        r.x > viewport.width * 0.22 &&
        r.x < viewport.width * 0.84 &&
        r.x - before.x - before.w > 1.5 * line.size
      )
        rightStarts.push({ x: r.x, y: line.y });
    }
  }
  // Repeated, vertically distinct rows that start a second cell at a shared
  // x-coordinate distinguish aligned columns from a single justified line.
  return rightStarts.some(
    (p) =>
      new Set(rightStarts.filter((q) => Math.abs(q.x - p.x) < viewport.width * 0.013).map((q) => q.y)).size >=
      3,
  );
}

function pageNumber(paragraph, lines, viewport) {
  if (lines.length < 2) return false;
  const tokens = paragraph.trim().split(/\s+/u);
  if (
    tokens.filter((s) => /^\d{1,4}$/u.test(s)).length !== 1 ||
    !tokens.every((s) => /^\d{1,4}$/u.test(s) || /^(?=.*[\p{P}\p{S}])[\p{P}\p{S}ОоOo4]+$/u.test(s))
  )
    return false;
  const l = lines.at(-1),
    prev = lines.at(-2);
  return (
    compact(l.text) === compact(paragraph) &&
    l.y > viewport.height * 0.7 &&
    Math.abs((l.x + l.right) / 2 - viewport.width * 0.5) < viewport.width * 0.12 &&
    l.y - prev.y > l.size * 1.65
  );
}

async function inkOutsideText(page, runs) {
  const base = page.getViewport({ scale: 1 }),
    scale = 650 / Math.max(base.width, base.height);
  const view = page.getViewport({ scale }),
    w = Math.ceil(view.width),
    h = Math.ceil(view.height);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  try {
    const ctx = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
    await page.render({ canvas, canvasContext: ctx, viewport: view, background: "#ffffff" }).promise;
    const data = ctx.getImageData(0, 0, w, h).data,
      mask = new Uint8Array(w * h);
    for (const r of runs) {
      const x1 = Math.max(0, Math.floor((r.x - r.size * 0.22) * scale)),
        x2 = Math.min(w, Math.ceil((r.x + r.w + r.size * 0.25) * scale));
      const y1 = Math.max(0, Math.floor((r.y - r.size * 1.1) * scale)),
        y2 = Math.min(h, Math.ceil((r.y + r.size * 0.36) * scale));
      for (let y = y1; y < y2; y++) mask.fill(1, y * w + x1, y * w + x2);
    }
    let unmatched = 0,
      ink = 0,
      longest = 0;
    for (let y = 2; y < h - 2; y++) {
      let streak = 0;
      for (let x = 2; x < w - 2; x++) {
        const i = y * w + x,
          j = i * 4;
        // Large saturated illustrations can be visually important even when
        // light. Fold their darkest colour channel into the luminance test.
        const dark =
          (data[j] + 2 * data[j + 1] + data[j + 2]) / 4 < 185 ||
          Math.min(data[j], data[j + 1], data[j + 2]) < 135;
        if (dark) ink++;
        if (dark && !mask[i]) {
          unmatched++;
          streak++;
          longest = Math.max(longest, streak);
        } else streak = 0;
      }
    }
    return unmatched > Math.max(w * h * 0.0024, ink * 0.055) || longest > w * 0.22;
  } finally {
    canvas.width = canvas.height = 0;
  }
}

export async function readScanLayer(page, textItemsOrContent, ops) {
  const viewport = page.getViewport({ scale: 1 });
  const scan = scanOperations(ops || (await page.getOperatorList()), viewport);
  if (!scan) return null;
  let items = textItemsOrContent?.items || textItemsOrContent || [];
  const sample = items.map((i) => i.str || "").join("");
  const good = (sample.match(/[\p{L}\p{N}]/gu) || []).length;
  if (good < 3 || (sample.match(/[\ufffd\p{Co}\p{Cc}]/gu) || []).length > Math.max(1, good * 0.025))
    return { needsOCR: true };
  const tree = await page.getStructTree().catch(() => null);
  if (tree && !items.some((i) => i.type === "beginMarkedContentProps"))
    items = (await page.getTextContent({ includeMarkedContent: true })).items;
  const groups = taggedRuns(items, viewport),
    runs = groups.flatMap((g) => g.runs).filter((r) => r.text.trim());
  const body = groups.filter((g) => !g.artifact).flatMap((g) => g.runs);
  const semantics = semanticParagraphs(tree, groups, scan.raw);
  if (!body.some((r) => /[\p{L}\p{N}]/u.test(r.text))) return { needsOCR: true };
  if (!semantics.paragraphs) restoreSoftHyphens(groups, scan.glyphRuns);
  const lines = linesOf(body);
  const original = semantics.paragraphs || untaggedParagraphs(lines, viewport.width);
  if (original.length > 1 && pageNumber(original.at(-1), lines, viewport)) original.pop();
  const kept = original.map((s, i) => ({ s, first: semantics.firstRuns?.[i] })).filter((p) => clean(p.s));
  const paragraphs = kept.map((p) => clean(p.s));
  let trailingNoteCount = 0;
  const normal = quantile(
    lines.map((l) => l.size).sort((a, b) => a - b),
    0.5,
  );
  for (let i = kept.length - 1; i > 0; i--) {
    const r = kept[i].first;
    if (!r || r.y < viewport.height * 0.5 || (r.size >= normal * 0.98 && r.y < viewport.height * 0.75)) break;
    const mark = paragraphs[i].match(/^([∗⁎*+]{1,4}|•)\s+(?=\S)/u)?.[1];
    if (!mark) break;
    // OCR sometimes reads a star as a bullet or plus. Require a matching
    // call above, and distinguish a translator's credit from a list item.
    if (/[+•]/u.test(mark)) {
      if (
        mark === "•" ? !/прим\S{0,5}\s+(?:переводчика|ред|автора)/iu.test(paragraphs[i]) : !mark.includes("*")
      )
        break;
      const call = "*".repeat(mark.length);
      if (!paragraphs.slice(0, i).some((s) => Array.from(s.matchAll(/\*+/g)).some((m) => m[0] === call)))
        break;
      paragraphs[i] = call + paragraphs[i].slice(mark.length);
    }
    trailingNoteCount++;
  }
  if (
    !paragraphs.length ||
    (paragraphs.length === 1 && /^[\s\p{P}\p{S}]*\d{1,4}[\s\p{P}\p{S}]*$/u.test(paragraphs[0]))
  )
    return { needsOCR: true };
  let illustrated = scan.art || semantics.art || complexLayout(lines, viewport);
  if (!illustrated) {
    try {
      illustrated = await inkOutsideText(page, runs);
    } catch {
      illustrated = true;
    }
  }
  const lastBody = kept[kept.length - 1 - trailingNoteCount];
  return { paragraphs, illustrated, trailingNoteCount, endsWithSoftHyphen: /\u00ad\s*$/u.test(lastBody.s) };
}
