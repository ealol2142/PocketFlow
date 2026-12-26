import { OPS } from "./pdf.min.mjs";
import { citationGroup, citationSeparator } from "./references.mjs";

// A raised reference sits immediately after prose. Keep the actual bounds
// for clipping and artwork checks. Powers, indices and stacked terms still
// use the original image when their geometry cannot be reflowed safely.
function inlineReference(line, item, previous) {
  if (!line) return false;
  const [a, b, c, d, x, y] = item.transform;
  const rise = y - line.y,
    gap = x - line.right;
  if (
    !(
      a > 0 &&
      !b &&
      !c &&
      d > 0 &&
      item.dir !== "rtl" &&
      rise > 0.14 * line.size &&
      rise < 0.75 * line.size &&
      Math.abs(gap) < 0.4 * line.size
    )
  )
    return false;
  // Raised ordinal suffixes in publication titles can use a full-size font.
  if (d <= line.size * 1.05 && /^(?:st|nd|rd|th)$/.test(item.str.trim()) && /\d$/.test(line.text))
    return true;
  if (d >= 0.82 * line.size) return false;
  const label = item.str.trim(),
    left = line.text.trimEnd();
  const group = label.replace(/[.,;‐‑‒–—-]$/u, "");
  const adjacent =
    line.refs &&
    (line.refs.has(line.runs.at(-1)) || (!line.runs.at(-1).str.trim() && line.refs.has(line.runs.at(-2))));
  if (adjacent && /\d$/u.test(left) && citationSeparator.test(label)) return true;
  if (!citationGroup.test(group) && !/^[*∗⁎†‡]+$/u.test(label)) return false;
  if (adjacent && citationSeparator.test(left.slice(-1))) return true;
  if (/\p{L}{2,}[\p{Pe}\p{Pf}"'.,:;!?…]*$/u.test(left)) return true;
  // A note can follow an abbreviation, a percentage or a parenthesised
  // identifier. Keep isolated mathematical expressions out of prose.
  if (/^[*∗⁎†‡]+$/u.test(label) && /\p{L}{2,}/u.test(left) && /[\p{L}\p{N}%‰]$/u.test(left)) return true;
  if (/\p{L}{2,}/u.test(left) && /(?:\p{L}{2,}\d+|\d+\.\d+)[)\]»]?$/u.test(left)) return true;
  // Technical identifiers can end in digits. A bare number raised to a
  // power does not qualify, even when its exponent is a known source.
  if (/(?:\b(?:RFC|IEN)\s*\d+|\b(?:IEEE\s+)?\d{3}(?:\.\d+)+|\b[A-Z]{2,}[a-z]?\d+)$/u.test(left)) return true;
  return /^\d{3,5}$/u.test(left) && /\b(?:RFC|IEN)\s*$/u.test(previous?.text || "");
}

// A list can continue at the left margin in small raised type. Infer the
// new baseline from the following prose, keeping the original glyph boxes.
function continuedReference(last, item, next) {
  if (
    !last?.refs?.has(last.runs.at(-1)) ||
    !citationSeparator.test(last.text.trimEnd().slice(-1)) ||
    !citationGroup.test(item.str.trim()) ||
    !next?.str?.trim()
  )
    return;
  const [u, v, w, d, x, y] = item.transform,
    [a, b, c, size, start, base] = next.transform;
  if (
    !(
      u > 0 &&
      !v &&
      !w &&
      a > 0 &&
      !b &&
      !c &&
      size > 0 &&
      Math.abs(size - last.size) < 0.15 * size &&
      d > 0 &&
      d < 0.82 * size &&
      y - base > 0.14 * size &&
      y - base < 0.75 * size &&
      Math.abs(start - x - item.width) < 0.5 * size &&
      last.y - base > 0.75 * size &&
      last.y - base < 1.65 * size
    )
  )
    return;
  return { text: "", x, y: base, size, right: x, dir: item.dir, runs: [], continuedCitation: true };
}

// PDF.js can omit discretionary hyphens from getTextContent while retaining
// them in the painted glyphs. Only trust an unambiguous match in reading order.
export function restoreSoftHyphens(lines, ops) {
  const parts = [];
  let found = false;
  for (let i = 0; i < ops.fnArray.length; i++) {
    if (ops.fnArray[i] !== OPS.showText && ops.fnArray[i] !== OPS.showSpacedText) continue;
    const glyphs = ops.argsArray[i]?.[0];
    if (!Array.isArray(glyphs)) continue;
    for (const glyph of glyphs)
      if (glyph?.unicode) {
        parts.push(glyph.unicode);
        if (glyph.unicode.includes("\u00ad")) found = true;
      }
  }
  if (!found) return;
  const compact = (s) => s.normalize("NFKC").replace(/\s/gu, "");
  const painted = compact(parts.join(""));
  const plain = painted.replaceAll("\u00ad", "");
  const rows = lines.map((l) => compact(l.text).replaceAll("\u00ad", ""));
  const body = rows.join("");
  let offset = plain.indexOf(body);
  if (!body || offset < 0 || offset !== plain.lastIndexOf(body)) return;
  const breaks = new Set();
  let removed = 0;
  for (const m of painted.matchAll(/\u00ad/gu)) breaks.add(m.index - removed++);
  for (const [i, line] of lines.entries()) {
    offset += rows[i].length;
    if (breaks.has(offset) && /\p{L}$/u.test(rows[i])) line.softHyphen = true;
  }
}

function linesFrom(items, view) {
  const result = [];
  let line;
  let complex = false;
  for (const [i, item] of items.entries()) {
    if (typeof item.str !== "string") continue;
    const [a, b, c, d, x, y] = item.transform;
    const size = Math.max(1, Math.hypot(c, d) || Math.hypot(a, b));
    if ((Math.abs(b) > size * 0.15 || a <= 0 || d <= 0 || item.dir === "ttb") && item.str.trim())
      complex = true;
    // The synthetic space after a superscript inherits its rise and size.
    // It is not a baseline for the next word.
    if (line?.refs?.has(line.runs.at(-1)) && !item.hasEOL && !item.str.trim()) {
      line.text += item.str;
      continue;
    }
    const continuation = !line && continuedReference(result.at(-1), item, items[i + 1]);
    if (continuation) {
      line = continuation;
      result.push(line);
    }
    const reference = continuation || inlineReference(line, item, result.at(-2));
    // At the foot of a page the raised number is printed first. Measure
    // the line from the following text, keeping both glyph boxes intact.
    if (
      view &&
      line &&
      !reference &&
      /^\d{1,3}$/u.test(line.text.trim()) &&
      line.y < view[1] + 0.45 * (view[3] - view[1]) &&
      line.size < 0.8 * size &&
      line.y - y > 0.15 * size &&
      line.y - y < 0.55 * size &&
      x - line.right > 0.2 * size &&
      x - line.right < 2.4 * size &&
      /^\p{L}/u.test(item.str.trim())
    ) {
      line.noteMarker = line.runs.find((r) => r.str.trim());
      line.y = y;
      line.size = size;
    }
    if (!reference && (!line || Math.abs(y - line.y) > size * 0.55)) {
      line = { text: "", x, y, size, right: x, dir: item.dir, runs: [] };
      result.push(line);
    }
    if (line.text.trim() && !item.str.trim() && item.width > 3 * size) complex = true;
    if (
      !reference &&
      line.text.trim() &&
      item.str.trim() &&
      Math.abs(line.y - y) > 0.22 * Math.min(line.size, size)
    )
      complex = true;
    line.runs.push(item);
    if (item.str.trim()) {
      const left = (item.dir === "rtl" ? x - item.width : x) - size * 0.25;
      const right = x + item.width + size * 0.25;
      if (!line.bounds) line.bounds = [left, y - size * 0.35, right, y + size * 1.2];
      else {
        line.bounds[0] = Math.min(line.bounds[0], left);
        line.bounds[1] = Math.min(line.bounds[1], y - size * 0.35);
        line.bounds[2] = Math.max(line.bounds[2], right);
        line.bounds[3] = Math.max(line.bounds[3], y + size * 1.2);
      }
    }
    if (reference) {
      line.refs ||= new Map();
      line.refs.set(item, line.text.length + item.str.length - item.str.trimStart().length);
    } else if (line.text && item.str.trim() && item.dir !== "rtl") {
      const gap = x - line.right;
      if (gap > 3 * size) complex = true;
      if (gap > size * 0.16 && !/\s$/.test(line.text) && !/^\s/.test(item.str)) line.text += " ";
    }
    line.text += item.str;
    line.right = x + item.width;
    if (item.hasEOL) line = null;
  }
  const lines = result.filter((l) => l.text.trim());
  // Re-entering a previous vertical region is common in separately drawn columns.
  for (let i = 1; i < lines.length; i++) {
    const prev = lines[i - 1],
      cur = lines[i];
    if (cur.y - prev.y > 2 * cur.size && Math.abs(cur.x - prev.x) > 3 * cur.size) complex = true;
  }
  return { lines, complex };
}

export function pageLines(items, view, ops) {
  const { lines, complex } = linesFrom(items, view);
  restoreSoftHyphens(lines, ops);
  const text = lines
    .map((line) => line.text)
    .join("")
    .trim();
  return { lines, complex, text };
}
