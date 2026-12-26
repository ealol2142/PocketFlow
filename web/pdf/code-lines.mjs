// Position is significant in a listing. PDF.js usually puts an indent in the
// first glyph's x coordinate, and may report a wide gap as one synthetic space.
const knownFixed =
  /courier|consolas|lucida.?console|menlo|ubuntumono|monaco|typewriter|monospace|(?:liberation|dejavusans|sourcecodepro|inconsolata|noto.?sans|pt)mono|sourcecodepro|inconsolata/i;
const marginNumber = /^[①-⑳❶-❿⓫-⓴]$/u;
const unrenderable = /[\u007f-\u009f\uE000-\uF8FF]/u;
const codeSyntax =
  /^(?:>>>\s|(?:async\s+)?def\s+[\p{L}_][\w\p{L}]*\s*\(|class\s+[\p{L}_][\w\p{L}]*\s*[(:]|(?:for\s+.+\s+in\s+|if\s+|elif\s+|while\s+).+:\s*$)/u;
const measuredFonts = new WeakMap();

function fontInfo(face, style) {
  if (face && measuredFonts.has(face)) return measuredFonts.get(face);
  const fixed = knownFixed.test(face?.name || "") || style?.fontFamily === "monospace" || !!face?.isMonospace;
  let advance = 0;
  if (fixed && face?.widths) {
    const widths = Object.values(face.widths).filter((w) => w > 0);
    if (widths.length && widths.every((w) => Math.abs(w - widths[0]) <= 1))
      advance = widths[0] * (face.fontMatrix?.[0] || 0.001);
  }
  const info = { fixed, advance, wingdings: /(?:^|\+)Wingdings(?:-Regular|PS)?$/i.test(face?.name || "") };
  if (face) measuredFonts.set(face, info);
  return info;
}

function middle(values) {
  return values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
}

function columnCount(distance, pitch) {
  const columns = Math.round(distance / pitch);
  return Number.isFinite(columns) &&
    columns >= 0 &&
    columns <= 512 &&
    Math.abs(distance / pitch - columns) <= 0.36
    ? columns
    : -1;
}

function writeBlock(rows, bodyLeft, first, print) {
  const pitch = middle(rows.flatMap((r) => r.cells.map((c) => c.pitch)));
  const left = Math.min(...rows.map((r) => r.cells[0].x));
  let origin = left;
  const margin = rows.find((r) => r.marker)?.marker;
  // Measure from the rule on each sheet, since facing pages can have
  // different margins. Carry only the immediately preceding listing.
  const ruleLeft = print?.ruled?.top?.left;
  const prior = first === 0 && print?.previousGrid;
  const indent =
    prior && Math.abs(prior.pitch / pitch - 1) < 0.03
      ? columnCount(left - ruleLeft, pitch) - prior.offset
      : -1;
  if (margin) {
    // The callout lives outside the listing. Its glyph plus one separating
    // cell is the gutter, even if its associated code is several levels deep.
    const gutter = margin.transform[4] + margin.width + pitch;
    const firstColumn = columnCount(left - gutter, pitch);
    if (firstColumn >= 0) origin = left - firstColumn * pitch;
  } else if (indent >= 0 && indent <= 64 && indent % 2 === 0) {
    origin = left - indent * pitch;
  } else if (Number.isFinite(bodyLeft)) {
    const firstColumn = columnCount(left - bodyLeft, pitch);
    // Keep an indented excerpt when its surrounding prose shares the grid.
    // A small separate text-frame inset establishes the listing's own margin.
    if (firstColumn >= 0 && firstColumn <= 32 && firstColumn % 4 === 0) origin = bodyLeft;
    else if (
      first < 3 &&
      left - bodyLeft > 2.5 * pitch &&
      !(first === 0 && print?.introducesCode && left - bodyLeft < 5 * pitch)
    ) {
      // Above the first prose paragraph, a listing can continue from the
      // preceding page. Only accept a small new inset when prose on the
      // previous page explicitly introduces a new example with a colon.
      return false;
    }
  }
  const distances = rows.slice(1).map((r, i) => rows[i].line.y - r.line.y);
  const size = rows[0].cells[0].height;
  const regular = distances.filter((d) => d >= size * 0.85 && d <= size * 1.65);
  const leading = regular.length ? middle(regular) : size * 1.2;
  for (const [index, row] of rows.entries()) {
    let right = origin,
      text = "";
    for (const cell of row.cells) {
      const spaces = columnCount(cell.x - right, pitch);
      if (spaces < 0 || Math.abs(cell.pitch / pitch - 1) > 0.12) return false;
      text += " ".repeat(spaces) + cell.str;
      right = cell.x + cell.width;
    }
    row.line.code = text;
    if (row.marker) row.line.codeMarker = row.marker.str.trim();
    if (index && rows[index - 1].line.y - row.line.y > leading * 1.65) row.line.codeBlankBefore = true;
  }
  const offset = columnCount(origin - ruleLeft, pitch);
  if (offset >= 0 && offset <= 8) rows.at(-1).line.codeGrid = { pitch, offset };
  return true;
}

function resetCode(line) {
  delete line.code;
  delete line.codeMarker;
  delete line.codeBlankBefore;
  delete line.codeGrid;
}

// Call after getOperatorList with fontExtraProperties enabled. Each line.runs
// contains the original ordered PDF.js TextItems. False requests a page image.
export function codeBlocks(lines, styles, page, print) {
  const fonts = new Map();
  function font(id) {
    if (!fonts.has(id)) {
      const face = page.commonObjs?.has(id) ? page.commonObjs.get(id) : null;
      fonts.set(id, fontInfo(face, styles?.[id]));
    }
    return fonts.get(id);
  }

  const rows = [],
    margins = [];
  let complete = true;
  // A mixed-page retry may reorder the lines or abort at a different row.
  lines.forEach(resetCode);
  for (const line of lines) {
    const runs = line.runs.filter((r) => r.str.trim());
    // Some publishers draw a list marker twice, right to left. Fold only
    // that leading pair. Retain the offsets of later superscript references.
    if (
      runs.length > 2 &&
      runs[0].str.trim() === "\u0089" &&
      runs[1].str.trim() === "\u0089" &&
      runs[0].fontName === runs[1].fontName &&
      font(runs[0].fontName).wingdings &&
      /^\s*\u0089\u0089/u.test(line.text)
    ) {
      line.text = line.text.replace(/^(\s*)\u0089\u0089/u, "$1• ");
      line.bulletPair = true;
    }
    for (const item of runs) {
      if (!unrenderable.test(item.str)) continue;
      if (line.bulletPair && (item === runs[0] || item === runs[1])) continue;
      // A symbol font can encode the list marker as a control character.
      // Only normalize a standalone marker before the first word.
      if (
        item === runs[0] &&
        runs.length > 1 &&
        /^[\u0081\uF06E\uE06D]$/u.test(item.str.trim()) &&
        font(item.fontName).wingdings
      ) {
        line.text = line.text.replace(/^(\s*)[\u0081\uF06E\uE06D]/u, "$1•");
        continue;
      }
      if (!font(item.fontName).wingdings || /[\u007f-\u009f\uE000-\uF08B\uF096-\uF8FF]/u.test(item.str)) {
        complete = false;
        continue;
      }
      // Wingdings encodes the black circled digits 1–10 in the private-use area.
      line.text = line.text.replace(/[\uF08C-\uF095]/gu, (c) =>
        String.fromCharCode(0x2776 + c.charCodeAt(0) - 0xf08c),
      );
    }
    const marker = runs.length > 1 && marginNumber.test(runs[0].str.trim()) ? runs[0] : null;
    const source = marker ? runs.slice(1) : runs;
    if (!source.length || !source.every((r) => font(r.fontName).fixed)) {
      if (codeSyntax.test(line.text.trim())) return false;
      if (line.text.trim().length >= 28 && source.length) margins.push(source[0].transform[4]);
      rows.push(null);
      continue;
    }
    const cells = [];
    for (const item of source) {
      const [a, b, c, d, x] = item.transform;
      if (
        item.dir === "rtl" ||
        a <= 0 ||
        d <= 0 ||
        Math.abs(b) + Math.abs(c) > d * 0.15 ||
        unrenderable.test(item.str)
      )
        return false;
      const length = Array.from(item.str).length;
      const pitch = font(item.fontName).advance * a || item.width / length;
      // If an item swallowed multiple spaces within its string, the x
      // coordinates only expose its total width, not where to restore them.
      if (!(pitch > 0) || Math.abs(item.width / pitch - length) > 0.6) return false;
      cells.push({ x, width: item.width, height: d, pitch, str: item.str });
    }
    rows.push({ line, cells, marker });
  }
  const bodyLeft = margins.length ? middle(margins) : undefined;
  let first = 0;
  while (first < rows.length) {
    if (!rows[first]) {
      first++;
      continue;
    }
    let end = first + 1;
    while (end < rows.length && rows[end]) end++;
    const listing = rows.slice(first, end);
    if (!writeBlock(listing, bodyLeft, first, print)) {
      // Never keep the partially aligned prefix of a failed block.
      // Other complete listings can still be emitted as searchable code.
      complete = false;
      for (const { line } of listing) resetCode(line);
    }
    first = end;
  }
  return complete;
}
