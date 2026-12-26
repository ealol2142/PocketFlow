import { outlineLimit, titleKey } from "./outline.mjs";

const number = (s) => s.match(/^\s*(\d+(?:\.\d+)+)\.?\s/u)?.[1];
const contentsHeading =
  /^(?:(?:краткое|подробное)\s+)?(?:оглавление|содержание|contents|table of contents)$/iu;
export const shortTitle = (s) =>
  s.match(
    /^(?:chapter|part|appendix|глава|часть|приложение)\s+((?:\d+|[IVXLCDM]+|[A-ZА-Я])[\s.:–—-]+.+)$/iu,
  )?.[1];
export const leader = /(?:(?:\.\s*){3,}|…+\s*)(\d{1,5}|[IVXLCDM]{1,8})\s*$/u;
// A long title may leave room for just two dots. Require a real PDF
// bookmark before accepting such a short leader.
const bookmarkLeader = /(?:(?:\.\s*){2,}|…+\s*)(\d{1,5}|[IVXLCDM]{1,8})\s*$/u;

function samePrintedTitle(a, b) {
  if (a.length < 20 || Math.abs(a.length - b.length) > 3) return false;
  let left = 0,
    right = 0;
  while (left < a.length && a[left] === b[left]) left++;
  while (right < a.length - left && a.at(-1 - right) === b.at(-1 - right)) right++;
  return Math.min(left, right) >= 6 && left + right >= 0.8 * Math.max(a.length, b.length);
}

const minAgreements = 3;

function indexOutline(roots, chapterStarts) {
  const infer = !roots.length;
  const entries = [],
    byPage = new Map(),
    byTitle = new Map(),
    printedPages = new Set();
  function index(items, depth) {
    for (const e of items) {
      e.depth = depth;
      e.id = entries.push(e);
      e.key = titleKey(e.title);
      if (e.page) {
        if (!byTitle.has(e.key)) byTitle.set(e.key, []);
        byTitle.get(e.key).push(e);
        if (!infer && !depth) chapterStarts.set(e.page, e.title);
        if (!byPage.has(e.page)) byPage.set(e.page, []);
        byPage.get(e.page).push(e);
      }
      index(e.children, depth + 1);
    }
  }
  index(roots, 0);

  return { index, entries, byPage, byTitle, printedPages, infer };
}

function inferRows(page, lines, first, numPages, outline) {
  const { entries, index, printedPages } = outline;
  const rows = [];
  let start = first,
    previous = entries.at(-1)?.page || 0;
  for (let i = first; i < lines.length; i++) {
    const end = lines[i].text.match(leader);
    if (!end) continue;
    const folio = Number(end[1]);
    if (!Number.isInteger(folio)) {
      start = i + 1;
      continue;
    }
    if (folio < previous || !folio || folio > numPages) return false;
    const group = lines.slice(start, i + 1);
    const original = group.map((l) => l.text.trim()).join(" ");
    const title = original.replace(leader, "").trim();
    if (group.length <= 5 && title.length <= 300 && titleKey(title).length >= 3) {
      rows.push({ group, entry: { page: folio, title, printed: title, original, children: [] } });
    }
    start = i + 1;
    previous = folio;
  }
  if (rows.length < 2 || entries.length + rows.length > outlineLimit) return false;
  for (const { group, entry } of rows) {
    index([entry], 0);
    const row = { entry, length: group.length };
    for (const line of group) line.contentsRow = row;
  }
  printedPages.add(page);
  return true;
}

function matchBookmark(title, physical, fullRow, trustedOffset, outline) {
  const { byPage, byTitle } = outline;
  const label = titleKey(title),
    section = number(title);
  const exact = byTitle.get(label) || [];
  const candidates =
    exact.length === 1
      ? exact
      : (byPage.get(physical) || []).filter(
          (e) =>
            e.key === label ||
            titleKey(shortTitle(e.title) || "") === label ||
            (section && number(e.title) === section && fullRow) ||
            // Allow an isolated OCR error inside a long title only on a
            // verified page and with both ends of the title intact.
            (trustedOffset && fullRow && samePrintedTitle(label, e.key)),
        );
  // Repeated labels such as chapter summaries can have a bookmark
  // on the facing page. Require a unique neighbouring exact match.
  if (!candidates.length && exact.length > 1 && Number.isInteger(physical)) {
    const near = exact.filter((e) => Math.abs(e.page - physical) === 1);
    if (near.length === 1) candidates.push(near[0]);
  }

  if (candidates.length !== 1) return;
  return { entry: candidates[0], exact: exact.length === 1, section, label };
}

function translatedRows(page, groups, outline) {
  const { byPage, entries, printedPages } = outline;
  // A translated edition can retain older bookmark wording. Compare
  // row counts or use a known adjacent entry to infer the position.
  // Restore the original row unless the body confirms the new wording.
  for (const [physical, rows] of groups) {
    const targets = byPage.get(physical) || [];
    const offsets = new Set();
    for (const [i, r] of rows.entries()) {
      const known = r.at(-1).contentsRow?.entry;
      if (known) offsets.add(known.id - 1 - i);
    }
    if (offsets.size > 1 || (!offsets.size && rows.length !== targets.length)) continue;
    const [base] = offsets;
    for (const [i, group] of rows.entries()) {
      const entry = base === undefined ? targets[i] : entries[base + i];
      if (
        !entry?.page ||
        Math.abs(entry.page - physical) > 1 ||
        entry.printed ||
        entry.candidate ||
        group.length > 4 ||
        !group.length
      )
        continue;
      const original = group.map((l) => l.text.trim()).join(" ");
      // A duplicated word in the printed contents is only removed if
      // the resulting title is verified against the body below.
      const title = original
        .replace(bookmarkLeader, "")
        .trim()
        .replace(/(^|\s)(\p{L}{5,})\s+\2(?=\s|$)/gu, "$1$2");
      if (titleKey(title).length < 4 || title.length > 240) continue;
      const row = { entry, length: group.length, original, title };
      entry.candidate = row;
      for (const l of group) l.contentsRow = row;
      printedPages.add(page);
    }
  }
}

function partialTitle(page, line, entries) {
  const prefix = line.text.trim(),
    section = number(prefix),
    label = titleKey(prefix);
  const matches =
    section &&
    label.length >= 12 &&
    entries.filter(
      (e) => e.page && number(e.title) === section && e.key.length > label.length && e.key.startsWith(label),
    );
  if (matches?.length === 1) {
    const entry = matches[0];

    const row = { entry, page, prefix, length: 1 };
    entry.partial = line.contentsRow = row;
    return row;
  }
}

export function printedContents(roots, chapterStarts, numPages) {
  const outline = indexOutline(roots, chapterStarts);
  const { byTitle, entries, byPage, printedPages, infer } = outline;
  // Front matter can shift printed page numbers. Learn the offset from
  // unique titles before resolving titles that recur in several chapters.
  let shift,
    agreements = 0,
    printedIndex = 0,
    carry;

  function continueRow(page, lines, heading) {
    // Only join across a page boundary when the previous fragment was
    // actually emitted and both pieces together match the exact bookmark.
    if (carry?.emitted && carry.page === page - 1 && lines.length > 1 && !heading) {
      const { entry, prefix } = carry;
      const end = lines[0].text.match(bookmarkLeader);
      if (
        end &&
        titleKey(prefix + lines[0].text.slice(0, end.index)) === entry.key &&
        (agreements < minAgreements || Number(end[1]) + shift === entry.page)
      ) {
        entry.printedIndex ??= ++printedIndex;
        carry.joined = true;
        lines.shift();
        printedPages.add(page);
      }
    }
    carry = undefined;
  }

  function matchRow(page, lines, start, i, folio, physical) {
    for (let first = i; first >= Math.max(start, i - 4); first--) {
      const title = lines
        .slice(first, i + 1)
        .map((l) => l.text.trim())
        .join(" ")
        .replace(bookmarkLeader, "")
        .replace(/\.{3,}[\s.*-]*$/u, "")
        .replace(/\s+\.(?=\s)/gu, ".")
        .trim();
      if (!title) continue;

      const match = matchBookmark(title, physical, first === start, agreements >= minAgreements, outline);
      if (!match) continue;
      const { entry, label, section, exact } = match;
      entry.printedIndex ??= ++printedIndex;
      if (exact && Number.isInteger(folio)) {
        const offset = entry.page - folio;
        agreements = shift === offset ? agreements + 1 : 1;
        shift = offset;
      }
      // Dot leaders can occupy every space in a bold heading.
      entry.printed =
        (entry.key === label || section) && !/^(?:глава|chapter)\.\d/iu.test(title) ? title : entry.title;
      entry.printKey = label;
      const row = { entry, length: i - first + 1 };
      for (let j = first; j <= i; j++) lines[j].contentsRow = row;
      printedPages.add(page);
      break;
    }
  }

  function printedRows(page, lines, head) {
    const heading = contentsHeading.test(lines[0].text.trim());
    if (!heading && !contentsHeading.test(head?.trim()) && !printedPages.has(page - 1)) return false;
    if (infer) return inferRows(page, lines, heading ? 1 : 0, numPages, outline);

    continueRow(page, lines, heading);
    // A printed entry may occupy several lines. Only consume a prefix
    // when the combined title agrees with a real bookmark.
    const groups = new Map();
    let start = heading ? 1 : 0;
    for (const [i, line] of lines.entries()) {
      const end = line.text.match(bookmarkLeader);
      if (!end) {
        // Part headings are often the only rows without a page number.
        const label = titleKey(line.text);
        const parts = (byTitle.get(label) || []).filter((e) => !e.depth);
        if (i >= start && parts.length === 1 && lines.some((l) => bookmarkLeader.test(l.text))) {
          const entry = parts[0];
          entry.printed = entry.title;
          entry.printedIndex ??= ++printedIndex;
          line.contentsRow = { entry, length: 1 };
          printedPages.add(page);
          start = i + 1;
        }
        continue;
      }
      const folio = Number(end[1]);
      const physical = agreements >= minAgreements ? folio + shift : folio;
      if (Number.isInteger(physical)) {
        if (!groups.has(physical)) groups.set(physical, []);
        groups.get(physical).push(lines.slice(start, i + 1));
      }

      matchRow(page, lines, start, i, folio, physical);
      start = i + 1;
    }
    translatedRows(page, groups, outline);
    if (printedPages.has(page) && start === lines.length - 1)
      carry = partialTitle(page, lines.at(-1), entries);
    return printedPages.has(page);
  }
  return { printedRows, entries, byPage, printedPages, infer };
}
