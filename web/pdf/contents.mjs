import { finishNavigation } from "./navigation.mjs";
import { readOutline, titleKey } from "./outline.mjs";
import { printedContents, leader, shortTitle } from "./printed-contents.mjs";

function nearbyHeadings(page, byPage) {
  // Match entire headings, including wrapped titles. Never link to a
  // mention inside a sentence. Check neighbours for shifted PDF outlines.
  const pending = new Map(),
    abbreviated = new Map();
  for (const p of [page, page - 1, page + 1]) {
    for (const e of byPage.get(p) || []) {
      if (e.match) continue;
      const candidate = e.candidate && titleKey(e.candidate.title);
      for (const label of [e.key, e.printKey, candidate]) {
        if (label && label.length >= 3 && !pending.has(label)) pending.set(label, e);
      }
      // Only omit the type prefix on the exact destination page, with
      // the number/letter and the entire remaining title still present.
      const short = shortTitle(e.candidate?.title || e.title);
      if (p === page && short && titleKey(short).length >= 4) abbreviated.set(titleKey(short), e);
    }
  }

  return { pending, abbreviated };
}

function scanHeadings(page, lines, byPage, pending) {
  // OCR can combine an uppercase heading with the next table cell,
  // or the bookmark can omit the final letter. Keep the source text.
  for (const e of byPage.get(page) || []) {
    if (e.match || e.key.length < 18) continue;
    const upper = e.title.toUpperCase();
    const full = lines.find((l) => l.text.startsWith(upper) && /^\p{Lu}$/u.test(l.text.slice(upper.length)));
    if (full && !pending.has(titleKey(full.text))) pending.set(titleKey(full.text), e);
    const i = lines.findIndex((l) => l.text.startsWith(upper + " "));
    if (i >= 0) {
      const rest = lines[i].text.slice(upper.length).trim();
      lines.splice(i, 1, { text: upper }, { text: rest });
    }
  }
}

function headingLines(lines) {
  // A superscript can belong to a footnote on the heading itself.
  // Ignore it for matching only when the same page has the note, and
  // keep the marker in the resulting heading for pageNotes to resolve.
  const notes = new Set(lines.filter((l) => l.noteMarker).map((l) => l.noteMarker.str.trim()));
  const suffixes = lines.map((l) => {
    if (l.refs?.size !== 1 || !notes.size) return;
    const [[run, index]] = l.refs,
      mark = run.str.trim();
    if (notes.has(mark) && l.text.slice(index).trim() === mark) return mark;
  });
  const names = lines.map((l, i) =>
    titleKey(suffixes[i] ? l.text.trimEnd().slice(0, -suffixes[i].length) : l.text),
  );
  const sizes = lines
    .filter((l) => l.size && l.text.length >= 25)
    .map((l) => l.size)
    .sort((a, b) => a - b);
  const normal = sizes[sizes.length >> 1];

  return { suffixes, names, normal };
}

function markHeadings(page, lines, scanned, outline, chapterStarts) {
  const { byPage, infer } = outline;
  const { pending, abbreviated } = nearbyHeadings(page, byPage);
  if (!pending.size && !byPage.has(page)) return;
  if (scanned && !infer) scanHeadings(page, lines, byPage, pending);
  const { suffixes, names, normal } = headingLines(lines);
  for (const e of byPage.get(page) || []) {
    if (!e.match && e.key.length === 2 && lines.some((l, i) => l.size > normal && names[i] === e.key))
      pending.set(e.key, e);
  }
  for (let i = 0; i < lines.length; i++) {
    let label = "",
      match,
      last;
    for (let j = i; j < Math.min(lines.length, i + 5); j++) {
      const refs = lines[j].refs;
      if (
        !names[j] ||
        (j > i && suffixes[j - 1]) ||
        (refs && !suffixes[j] && ![...refs.keys()].every((r) => /^[*∗⁎†‡]+$/u.test(r.str.trim()))) ||
        leader.test(lines[j].text)
      )
        break;
      label += names[j];
      const e = pending.get(label) || (i === 0 && abbreviated.get(label));
      if (!e || e.match) continue;
      // A command name in a listing can precede a larger heading with
      // exactly the same spelling. Prefer the heading on its own page.
      if (
        i === j &&
        normal &&
        lines[i].size <= normal &&
        (e.page === page + 1 ||
          lines.some((l, k) => k > i && names[k] === label && l.size > lines[i].size * 1.1))
      )
        continue;
      match = e;
      last = j;
    }
    if (!match) continue;
    match.match = page;
    const matchedKey = names.slice(i, last + 1).join("");
    if (
      match.candidate &&
      (titleKey(match.candidate.title) === matchedKey ||
        (abbreviated.get(matchedKey) === match &&
          titleKey(shortTitle(match.candidate.title) || "") === matchedKey))
    ) {
      match.printed = match.candidate.title;
      match.candidate.confirmed = true;
    }
    if (infer && i === 0) chapterStarts.set(page, match.title);
    const heading = { entry: match, length: last - i + 1, first: lines[i].text, note: suffixes[last] };
    if (abbreviated.get(matchedKey) === match) heading.title = match.printed || match.title;
    for (let j = i; j <= last; j++) lines[j].sectionHeading = heading;
    i = last;
  }
}

export async function bookContents(pdf, chapterStarts, escape) {
  const roots = await readOutline(pdf);

  const outline = printedContents(roots, chapterStarts, pdf.numPages);
  const { printedRows, entries, byPage, printedPages, infer } = outline;
  function mark(page, lines, head, scanned = false) {
    if (!lines.length || printedRows(page, lines, head) || !entries.length) return;

    markHeadings(page, lines, scanned, outline, chapterStarts);
  }

  function finish(zip, destinations, redirects, uid, title) {
    return finishNavigation(
      { roots, entries, printedPages, infer, escape },
      zip,
      destinations,
      redirects,
      uid,
      title,
    );
  }
  return { mark, finish, hasDestination: (page) => byPage.has(page) };
}

// Do not merge partial titles cut by a figure or a code block.
export function contentsBlock(lines, i, escape) {
  const line = lines[i],
    row = line.contentsRow || line.sectionHeading;
  if (!row) return;
  const { entry } = row;
  // A figure can overlap the end of a wrapped heading. Anchor its
  // first line without duplicating the continuation inside the picture.
  const length =
    line.sectionHeading && row.first === line.text ? Math.min(row.length, lines.length - i) : row.length;
  const group = lines.slice(i, i + length);
  // A display font containing only chapter numbers can look monospace.
  // Trust the number only as part of a verified, complete chapter title.
  const chapterNumber =
    row.title &&
    length === row.length &&
    length > 1 &&
    /^\d+\.?$/u.test(line.text.trim()) &&
    line.size > 1.35 * group[1]?.size;
  if (
    group.length !== length ||
    group.some(
      (l, j) =>
        (l.code !== undefined && !(j === 0 && chapterNumber)) || (l.contentsRow || l.sectionHeading) !== row,
    )
  )
    return;
  const depth = Math.min(entry.depth, 3);
  if (line.contentsRow) {
    row.emitted = true;

    const emphasis = depth ? "" : "font-weight:bold;page-break-after:avoid";
    const style = `margin:${depth ? ".3em" : "1em"} 0 .3em ${depth}em;text-indent:0;text-align:left;${emphasis}`;
    const label = escape(row.prefix || row.title || entry.printed);
    return {
      length,
      html: `<p dir="auto" style="${style}"><a href="pf-contents-${entry.id}">${label}</a></p>`,
    };
  }
  const note = length === row.length && row.note;
  const title = group.map((l) => l.text.trim()).join(" ");
  const heading =
    (length === row.length && row.title) || (note ? title.slice(0, -note.length).trimEnd() : title);
  const suffix = note ? "<sup>" + escape(note) + "</sup>" : "";
  const tag = "h" + (depth + 1);
  // The spine writer knows whether this heading opens a new file, shares
  // the page's first block, or needs a separate fragment within the file.
  return {
    length,
    heading,
    section: entry,
    html: `<${tag} dir="auto">${escape(heading)}${suffix}</${tag}>`,
  };
}
