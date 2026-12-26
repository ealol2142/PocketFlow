import { OPS, Util } from "./pdf.min.mjs";

// Many printed books put the folio on the outer edge of a running head,
// with a rule above or below. Require a separate folio, an isolated line
// of small type, and a rule aligned with that edge before removing it.
function numberedHeader(ink, view, page) {
  const [x0, y0, x1, y1] = view,
    w = x1 - x0,
    h = y1 - y0;
  const [, , , size, , base] = ink[0].transform;
  if (base < y1 - h * 0.1 || size <= 0 || size > h * 0.03) return;
  const row = [];
  for (const r of ink) {
    const [a, b, c, d, , y] = r.transform;
    if (Math.abs(y - base) > size * 0.25) break;
    if (a <= 0 || b || c || d < size * 0.7 || d > size * 1.25) return;
    row.push(r);
  }
  if (
    row.length < 2 ||
    row.length === ink.length ||
    ink.slice(row.length).some((r) => r.transform[5] + r.height > base - size * 0.6)
  )
    return;
  const folio = [row[0], row.at(-1)].find((r) => {
    const mid = (r.transform[4] + r.width / 2 - x0) / w;
    return (
      (mid < 0.2 || mid > 0.8) &&
      /^[1-9]\d{0,3}$/.test(r.str.trim()) &&
      [page, page - 1].includes(Number(r.str))
    );
  });
  if (!folio) return;
  const str = row
    .filter((r) => r !== folio)
    .map((r) => r.str.trim())
    .join(" ");
  if (str.length <= 120 && /\p{L}/u.test(str)) return { row, folio, str };
}

// Tagged PDFs can mark each piece of a running head as a separate Artifact.
// Check the whole candidate against the marked text before discarding it.
function artifactHeader(ops, row) {
  const target = row
    .map((r) => r.str)
    .join("")
    .replace(/\s/gu, "");
  const stack = [];
  let text = "";
  for (const [i, op] of ops.fnArray.entries()) {
    const args = ops.argsArray[i];
    if (op === OPS.beginMarkedContent || op === OPS.beginMarkedContentProps) {
      stack.push(stack.at(-1) || (args[0]?.name ?? args[0]) === "Artifact");
    } else if (op === OPS.endMarkedContent) stack.pop();
    else if (op === OPS.showText || op === OPS.showSpacedText) {
      if (!stack.at(-1) || !Array.isArray(args.at(-1))) return false;
      text += args
        .at(-1)
        .map((g) => g?.unicode || "")
        .join("")
        .replace(/\s/gu, "");
      if (text === target) return true;
      if (!target.startsWith(text)) return false;
    }
  }
  return false;
}

// Locate a printed folio paired with a long, thin rule. The page count can
// include a front cover. Do not treat a short footnote rule or an arbitrary
// number in a table as the edge of the text area.
function ruledMargins(ink, page, pageNumber, seen, ops) {
  const [x0, y0, x1, y1] = page.view,
    w = x1 - x0,
    h = y1 - y0;
  const folio = [ink[0], ink[1], ink.at(-1)].find((r) => {
    const [a, b, c, d, x, y] = r.transform;
    const mid = (x + r.width / 2 - x0) / w;
    return (
      a > 0 &&
      d > 0 &&
      !b &&
      !c &&
      y > y0 &&
      y < y0 + 0.1 * h &&
      (mid < 0.23 || mid > 0.77 || Math.abs(mid - 0.5) < 0.1) &&
      /^[1-9]\d{0,3}$/u.test(r.str.trim()) &&
      [pageNumber, pageNumber - 1].includes(Number(r.str))
    );
  });
  const head = ink[0],
    [, , , size, , y] = head.transform;
  const key = "ruled|" + head.str.trim() + "|" + Math.round(y) + "|" + Math.round(size);
  // A chapter's last page may have a running head but no page number.
  if (!ops) return;
  const header = !folio && numberedHeader(ink, page.view, pageNumber);
  if (!header && !folio && !seen.has(key)) return;
  const paired =
    head !== folio &&
    y > y1 - 0.1 * h &&
    size > 0 &&
    (!folio || size <= folio.height * 1.1) &&
    head.str.length < 120 &&
    !head.transform[1] &&
    !head.transform[2];
  const stack = [];
  let matrix = [1, 0, 0, 1, 0, 0],
    width = 1,
    top,
    bottom;
  // Only plain horizontal strokes aligned with a margin label are candidates.
  for (const [i, op] of ops.fnArray.entries()) {
    const args = ops.argsArray[i];
    if (op === OPS.paintFormXObjectBegin) {
      if (args[0] && !args[0].every((v, j) => v === [1, 0, 0, 1, 0, 0][j])) return;
      stack.push({ matrix, width });
    } else if (op === OPS.save) stack.push({ matrix, width });
    else if (op === OPS.restore || op === OPS.paintFormXObjectEnd) {
      if (!stack.length) return;
      ({ matrix, width } = stack.pop());
    } else if (op === OPS.transform) matrix = Util.transform(matrix, args);
    else if (op === OPS.setLineWidth) width = args[0];
    else if (op === OPS.setGState) {
      for (const [key, value] of args[0]) if (key === "LW") width = value;
    } else if (op === OPS.constructPath && args[0] === OPS.stroke && !matrix[1] && !matrix[2]) {
      const path = args[1][0];
      if (
        path?.length !== 6 ||
        path[0] !== 0 ||
        path[3] !== 1 ||
        path[2] !== path[5] ||
        Math.abs(width * matrix[3]) > 1.6
      )
        continue;
      const left = matrix[0] * path[1] + matrix[4],
        right = matrix[0] * path[4] + matrix[4];
      const pos = matrix[3] * path[2] + matrix[5];
      if (Math.abs(right - left) < 0.55 * w) continue;
      const aligned = (r) =>
        Math.min(
          Math.abs(r.transform[4] - Math.min(left, right)),
          Math.abs(r.transform[4] + r.width - Math.max(left, right)),
          Math.abs(r.transform[4] + r.width / 2 - (left + right) / 2),
        ) < r.height;
      const gap = folio && pos - folio.transform[5];
      const below =
        header &&
        y - pos > 0.25 * size &&
        y - pos < 1.5 * size &&
        ink.slice(header.row.length).every((r) => r.transform[5] + r.height < pos);
      if (header && aligned(header.folio) && (below || (pos - y > 0.8 * size && pos - y < 2.2 * size))) {
        return { top: { i, pos, left: Math.min(left, right) }, head: header };
      }
      if (
        folio &&
        gap > 0.7 * folio.height &&
        gap < 2 * folio.height &&
        pos < y0 + 0.12 * h &&
        aligned(folio)
      )
        bottom = { i, pos };
      if (paired && y - pos > 0.25 * size && y - pos < 1.6 * size && pos > y1 - 0.12 * h && aligned(head))
        top = { i, pos };
      if ((!folio || bottom) && (top || !paired)) break;
    }
  }
  if (top && ink.some((r) => r !== head && r.transform[5] + 0.8 * r.height >= top.pos)) top = undefined;
  if (bottom && ink.some((r) => r !== folio && r.transform[5] - 0.25 * r.height <= bottom.pos)) return;
  // Some books print just the upper rule, followed by a centred folio
  // in the same typeface, before painting any of the chapter text.
  if (folio && !bottom) {
    const centre = folio.transform[4] + folio.width / 2;
    if (
      !top ||
      folio !== ink[1] ||
      folio.fontName !== head.fontName ||
      Math.abs(centre - x0 - w / 2) > 0.1 * w ||
      ink[2]?.transform[5] < y0 + 0.3 * h ||
      ink.some((r) => r !== folio && r.transform[5] <= folio.transform[5] + folio.height)
    )
      return;
  }
  if (!bottom && !top) return;
  if (top) seen.add(key);
  return { folio, head: top && head, top, bottom };
}

// Some print PDFs paint both running margins before they paint the body.
// Identify this order explicitly instead of sorting columns or moving body text.
export function printMargins(items, page, pageNumber, seen, ops) {
  if (page.rotate !== 0) return null;
  const ink = items.filter((item) => item.str?.trim());
  if (ink.length < 2) return null;
  let ruled = ruledMargins(ink, page, pageNumber, seen, ops);
  // Prefer a measured rule when available: its left edge restores the
  // indentation of code continued from the preceding sheet.
  if (!ruled && ops) {
    const header = numberedHeader(ink, page.view, pageNumber);
    if (header && artifactHeader(ops, header.row)) ruled = { head: header };
  }
  // In some editions the header is painted last. Check the same rule and
  // folio geometry without changing the reading order of the body.
  const tail = ink.at(-1);
  if (!ruled && tail.transform[5] > page.view[3] - 0.1 * (page.view[3] - page.view[1])) {
    let from = ink.length - 1;
    while (from && Math.abs(ink[from - 1].transform[5] - tail.transform[5]) < 0.25 * tail.height) from--;
    if (from && from < ink.length - 1) {
      const candidate = ruledMargins(
        [...ink.slice(from), ...ink.slice(0, from)],
        page,
        pageNumber,
        seen,
        ops,
      );
      if (candidate?.head?.row?.length === ink.length - from) ruled = candidate;
    }
  }
  if (ruled) {
    if (ruled.head?.row) {
      const omit = new Set(ruled.head.row);
      const edge = omit.has(ink[0]) ? "before" : "after";
      return {
        items: items.filter((item) => !omit.has(item)),
        ruled,
        [edge]: ruled.head.row.map((r) => r.str).join(""),
      };
    }
    const body = items.filter((item) => item !== ruled.folio && item !== ruled.head);
    // Retain paint offsets for exact matching of masked or clipped text.
    const first = ink.findIndex((r) => r !== ruled.folio && r !== ruled.head);
    if (first < 0) return null;
    const before = ink
      .slice(0, first)
      .map((r) => r.str)
      .join("");
    const after = ink.at(-1) === ruled.folio ? ruled.folio.str : "";
    const prefix = ruled.folio && !ruled.bottom ? ink.slice(0, first) : undefined;
    return { items: body, ruled, before, after, prefix };
  }
  if (ink.length < 3) return null;
  const [x0, y0, x1, y1] = page.view,
    w = x1 - x0,
    h = y1 - y0;
  // A paired footer drawn before the main text must be removed before
  // looking for a contents heading. The number can be in a larger font.
  const first = ink[0];
  if (first.transform[5] < y0 + 0.08 * h && first.transform[5] > y0 && first.height > 0) {
    const row = ink.filter((r) => Math.abs(r.transform[5] - first.transform[5]) < first.height * 0.25);
    const folio = [row[0], row.at(-1)].find((r) => {
      const mid = (r.transform[4] + r.width / 2 - x0) / w;
      return (
        (mid < 0.15 || mid > 0.85) &&
        /^[1-9]\d{0,3}$/u.test(r.str.trim()) &&
        [pageNumber, pageNumber - 1].includes(Number(r.str))
      );
    });
    if (
      folio &&
      row.length >= 2 &&
      row.length < ink.length &&
      row.every((r, i) => r === ink[i] && !r.transform[1] && !r.transform[2]) &&
      ink[row.length].transform[5] > y0 + h * 0.5 &&
      ink.slice(row.length).every((r) => r.transform[5] > first.transform[5] + first.height)
    ) {
      const str = row.map((r) => r.str).join("");
      if (str.length < 100 && /\p{L}/u.test(str)) {
        const omit = new Set(row);
        return { items: items.filter((r) => !omit.has(r)), before: str };
      }
    }
  }
  const pageIndex = ink.slice(0, 2).findIndex((item) => {
    const [a, b, c, d, x, y] = item.transform;
    return (
      a > 0 &&
      d > 0 &&
      !b &&
      !c &&
      item.str.trim() === String(pageNumber) &&
      y < y0 + 0.13 * h &&
      Math.abs(x + item.width / 2 - (x0 + w / 2)) < 0.18 * w
    );
  });
  if (pageIndex < 0 || ink[pageIndex + 1].transform[5] < ink[pageIndex].transform[5] + h * 0.2) return null;
  const folio = ink[pageIndex],
    prefix = ink.slice(0, pageIndex + 1);
  const omit = new Set([folio]);
  if (pageIndex === 1) {
    const head = ink[0],
      top = (head.transform[5] - y0) / h;
    if (top < 0.86 || head.fontName !== folio.fontName || head.str.length > 120) return null;
    const key = head.str.trim() + "|" + Math.round(top * 100);
    if (seen.has(key)) omit.add(head);
    seen.add(key);
  }
  const body = items.filter((item) => !omit.has(item));
  return { items: body, prefix };
}
