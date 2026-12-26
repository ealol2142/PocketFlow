// A page can contain ordinary paragraphs, drawings and typeset equations.
// Keep overlapping rows together, then alternate text and raster regions.
import { canReflowPage } from "./text-page.mjs";
import { codeBlocks } from "./code-lines.mjs";
import { pageFragments } from "./page-image.mjs";

function ordinary(line, codeOK, page, styles) {
  if (line.dir === "rtl" || /[�\p{Co}\u007f-\u009f]/u.test(line.text)) return false;
  const code = line.code !== undefined;
  if (!code && !/\p{L}{2}/u.test(line.text) && !/\.{5,}\s*\d+$/u.test(line.text)) return false;
  if (!code && /[=∑∏∫√∮∂∇≠≈≤≥]/u.test(line.text) && (line.text.match(/\p{L}{3,}/gu) || []).length < 3)
    return false;
  let right = line.x;
  const runs = line.runs.filter((r) => r.str.trim());
  if (line.bulletPair) runs.splice(1, 1);
  if (!codeOK && !code) {
    const probe = { ...line };
    delete probe.code;
    if (!codeBlocks([probe], styles, page) || probe.code !== undefined) return false;
  }
  return runs.every((r) => {
    const [a, b, c, d, x, y] = r.transform;
    const ok =
      a > 0 &&
      d > 0 &&
      !b &&
      !c &&
      r.dir !== "ttb" &&
      (line.noteMarker === r || line.refs?.has(r) || Math.abs(y - line.y) < 0.22 * line.size) &&
      (code || (x - right < 2 * line.size && x >= right - 0.5 * line.size));
    right = x + r.width;
    return ok;
  });
}

// Labels and arrows can be painted after the entire listing. If they
// intersect any of its lines, keep the original block together. Resuming
// text below a cropped line can reset the indentation of YAML or Python.
export function keepListingsTogether(source, rows) {
  const kept = new Map();
  for (const row of rows) for (const line of row.lines || []) kept.set(line, row);
  for (let start = 0; start < source.length; ) {
    const first = source[start];
    if (first.code === undefined && !/^[$#]\s/u.test(first.text)) {
      start++;
      continue;
    }
    let end = start + 1;
    while (end < source.length) {
      const prev = source[end - 1],
        line = source[end],
        dy = prev.y - line.y;
      if (
        dy < 0.65 * line.size ||
        dy > 2.25 * line.size ||
        (line.code === undefined && !/^➥/u.test(line.text))
      )
        break;
      end++;
    }
    const group = source.slice(start, end);
    if (group.length > 1 && group.some((l) => !kept.has(l) || l.code === undefined)) {
      for (const l of group) if (kept.has(l)) delete kept.get(l).lines;
    }
    start = end;
  }
}

// If text extraction is unsafe, two sections on the same sheet can still
// have distinct targets. Keep every pixel and cut only through white space
// immediately above a verified heading. No text is emitted from this path.
export async function sectionPictures(page, lines, print) {
  if (page.rotate) return;
  const starts = lines.filter((l) => l.sectionHeading && l.sectionHeading.first === l.text);
  if (starts.length < 2 || starts.length > 8) return;
  const blocks = [{ hi: page.view[3], section: starts[0].sectionHeading.entry }];
  for (const l of starts.slice(1)) {
    const cut = l.y + l.size;
    if (cut < page.view[1] + l.size || cut > blocks.at(-1).hi - 2 * l.size) return;
    blocks.at(-1).lo = cut;
    blocks.push({ hi: cut, section: l.sectionHeading.entry });
  }
  blocks.at(-1).lo = page.view[1];
  if (await pageFragments(page, blocks, print?.ruled)) return blocks;
}

export async function mixedPage(page, ops, lines, styles, print) {
  if (page.rotate || !lines.length || lines.length > 2000) return;
  // A verified part title on its own page can be shorter than a
  // paragraph. Preserve it when the only decorations are simple rules.
  if (
    lines[0].sectionHeading?.length === lines.length &&
    lines.every((l) => l.sectionHeading === lines[0].sectionHeading) &&
    canReflowPage(page, ops, lines, print)
  )
    return [{ lines }];
  const artwork = [];
  if (!canReflowPage(page, ops, lines, print, artwork)) return;
  // A margin printed before the body can share a line with the chapter
  // title. Keep it out of the middle of the prose and out of the text count.
  const [x0, y0, x1, y1] = page.view;
  const footer = lines[0];
  const folio = footer.runs
    .filter((r) => r.str.trim())
    .find((r) => {
      const x = (r.transform[4] + r.width / 2 - x0) / (x1 - x0);
      return (
        (x < 0.15 || x > 0.85) &&
        /^\d+$/.test(r.str.trim()) &&
        [page.pageNumber, page.pageNumber - 1].includes(Number(r.str))
      );
    });
  const skip =
    folio &&
    footer.y < y0 + 0.08 * (y1 - y0) &&
    footer.text.length < 80 &&
    lines[1]?.y > footer.y + (y1 - y0) * 0.5;
  const source = lines.slice(skip ? 1 : 0).map((l) => ({ ...l }));
  const ordered = source.slice().sort((a, b) => b.y - a.y || a.x - b.x);
  const codeOK = codeBlocks(ordered, styles, page, print);
  const regions = artwork.map(([lo, hi]) => ({ lo, hi }));
  for (const line of ordered) {
    const row = { lo: Infinity, hi: -Infinity };
    for (const r of line.runs) {
      if (!r.str.trim()) continue;
      const [a, b, c, d, , y] = r.transform;
      if (b || c || a <= 0 || d <= 0) {
        // Rotated diagram labels must stay in the figure. Bound both
        // endpoints of the glyph run and its ascent in page coordinates.
        const scale = Math.hypot(a, b),
          pad = 1.2 * Math.hypot(c, d);
        if (!scale || !pad || r.dir === "ttb" || !Number.isFinite(r.width)) return;
        const end = y + (b * r.width) / scale;
        row.lo = Math.min(row.lo, y - pad, end - pad);
        row.hi = Math.max(row.hi, y + pad, end + pad);
        continue;
      }
      row.lo = Math.min(row.lo, y - 0.22 * d);
      row.hi = Math.max(row.hi, y + 0.78 * d);
    }
    if (ordinary(line, codeOK, page, styles)) row.lines = [line];
    if (line.sectionHeading?.first === line.text) row.heading = line.sectionHeading;
    regions.push(row);
  }
  // Multiple baselines in the same band (columns, indices, fractions)
  // cannot be joined without changing their meaning.
  const rows = [];
  for (const r of regions.sort((a, b) => b.hi - a.hi)) {
    const last = rows.at(-1);
    if (last && r.hi > last.lo) {
      last.lo = Math.min(last.lo, r.lo);
      last.heading ||= r.heading;
      // Closely set lines in a verified multiline title may overlap.
      // Any other overlap (including artwork) still requires a snapshot.
      const heading = r.lines?.[0].sectionHeading;
      if (heading && heading === last.lines?.[0].sectionHeading) last.lines.push(...r.lines);
      else delete last.lines;
    } else rows.push(r);
  }
  keepListingsTogether(source, rows);
  const blocks = [];
  for (const r of rows) {
    let block = blocks.at(-1);
    // A clipped heading is kept as pixels. Give it a separate anchor
    // from a preceding illustration if there is a clear gap. The renderer
    // still requires a completely blank scanline before making the cut.
    if (!block || !!block.lines !== !!r.lines || (!r.lines && r.heading && block.lo - r.hi > 4)) {
      block = { hi: r.hi, lines: r.lines ? [] : null };
      blocks.push(block);
    }
    if (r.lines) block.lines.push(...r.lines);
    else if (r.heading) block.section ||= r.heading.entry;
    block.lo = r.lo;
  }
  // A folio or caption alone does not justify slicing up a page.
  if (!blocks.some((b) => b.lines?.some((l) => l.text.trim().length >= 24))) return;
  const cuts = blocks.filter((b) => !b.lines);
  if (cuts.length > 20) return;
  if (cuts.length && !(await pageFragments(page, blocks, print?.ruled))) return;
  return blocks;
}
