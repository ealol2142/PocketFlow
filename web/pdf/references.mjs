import { strFromU8, strToU8 } from "./zip.mjs";

const heading =
  /^(?:список (?:использованной )?литературы|литература|библиография|примечания|references|bibliography|endnotes|notes)$/iu;
const entry = /^(?:\[([1-9]\d{0,3})\]|([1-9]\d{0,3})[.)])\s+\S/u;
// Preserve the punctuation printed between citations, including narrow
// spaces. Only the numbers actually printed in a range are link targets.
export const citationGroup = /^\d{1,4}(?:\s*[,;‐‑‒–—-]\s*\d{1,4})*$/u;
export const citationSeparator = /^[,;‐‑‒–—-]\s*$/u;

// Only mark consecutive entries under a bibliography heading. A numbered
// exercise, chapter heading or a year in ordinary prose is not a target.
export function markEntries(lines, runningHead, next) {
  const starts = heading.test(lines[0]?.text.trim() || "") || heading.test(runningHead?.trim() || "");
  if (!starts && !next) return;
  const found = [];
  for (const [i, line] of lines.entries()) {
    const m = entry.exec(line.text.trim());
    if (!m) continue;
    const number = Number(m[1] || m[2]);
    if (!starts && !found.length && (i !== 0 || number !== next)) return;
    // A wrapped publication year can be followed by a period and a URL.
    // The hanging indent distinguishes it from the next entry number.
    if (
      found.length &&
      number >= 1000 &&
      line.x > found.at(-1).line.x + line.size &&
      number !== found.at(-1).number + 1
    )
      continue;
    if (found.length && number !== found.at(-1).number + 1) return;
    found.push({ line, number });
  }
  if (!found.length || (!starts && found.length < 2)) return;
  for (const { line, number } of found) line.entry = number;
  return found.at(-1).number + 1;
}

// Record only our generated inline markup, after printed pages have been
// merged. A destination and a citation may now be in the same spine item.
export function bibliography() {
  const sources = [],
    targets = new Set(),
    entries = new Map();
  function record(page, html) {
    const file = "p" + page + ".xhtml";
    if (html.includes("<sup>")) sources.push(file);
    for (const [, id, num] of html.matchAll(/<span id="(bib-\d+-(\d+))">/g)) {
      targets.add(file);
      // Chapter-local lists may restart at 1. Never guess between duplicates.
      entries.set(num, entries.has(num) ? null : { file, id, back: [] });
    }
  }
  function link(zip) {
    if (!entries.size) return 0;
    let delta = 0;
    function update(file, pattern, replace) {
      const key = "OEBPS/" + file,
        before = zip[key];
      const html = strFromU8(before),
        after = html.replace(pattern, replace);
      if (after === html) return;
      zip[key] = strToU8(after);
      delta += zip[key].length - before.length;
    }
    for (const file of sources) {
      update(file, /<sup>([^<]+)<\/sup>/g, (all, label) => {
        if (!citationGroup.test(label)) return all;
        const linked = label.replace(/\d+/g, (num) => {
          const dest = entries.get(num);
          if (!dest) return num;
          const id = "cite-" + num + "-" + (dest.back.length + 1);
          dest.back.push(file + "#" + id);
          return (
            '<a id="' +
            id +
            '" epub:type="biblioref" href="' +
            dest.file +
            "#" +
            dest.id +
            '">' +
            num +
            "</a>"
          );
        });
        return "<sup>" + linked + "</sup>";
      });
    }
    for (const file of targets) {
      update(file, /<span id="bib-\d+-(\d+)">[^]*?<\/span>/g, (all, num) => {
        const back = entries.get(num)?.back;
        if (!back?.length) return all;
        return (
          all +
          back
            .map(
              (href, i) =>
                ' <a epub:type="backlink" href="' + href + '">↩' + (back.length > 1 ? i + 1 : "") + "</a>",
            )
            .join("")
        );
      });
    }
    return delta;
  }
  return { record, link };
}

const marker = /^([*∗⁎†‡]{1,4}|\d{1,4})[.)]?\s+(?=\S)/u;
export function noteStart(line, normal, view) {
  return (
    line.size < normal * 0.93 &&
    line.y < view[1] + (view[3] - view[1]) * 0.45 &&
    marker.test(line.text.trim())
  );
}

// Footnotes are page-local even when the same symbol occurs in every
// chapter. Resolve them before joining prose from adjacent printed pages.
export function pageNotes(page, blocks, notes, escape, storeNote) {
  const pending = notes.map((text) => ({ text, html: escape(text) }));
  while (blocks.length > 1 && blocks.at(-1).note) {
    const mark = marker.exec(blocks.at(-1).text)[1];
    // An unpaired raised marker still identifies a note. Keep it separate
    // without preventing earlier notes on the page from being linked.
    if (
      !blocks.at(-1).raisedNote &&
      /^\d/.test(mark) &&
      !blocks.some((b) => b.html.includes("<sup>" + mark + "</sup>"))
    )
      break;
    pending.unshift(blocks.pop());
  }
  return pending
    .map(({ text, html }, i) => {
      const prefix = marker.exec(text),
        mark = prefix?.[1];
      // Preserve unpaired captions without inventing destinations in the text.
      const fallback =
        '<aside style="font-size:85%;border-top:1px solid;margin-top:1em"><p dir="auto">' +
        html +
        "</p></aside>";
      if (!mark || pending.filter((n) => marker.exec(n.text)?.[1] === mark).length !== 1) return fallback;
      const matches = [];
      const token =
        /<sup>([\d*∗⁎†‡]+)<\/sup>|(?<=[\p{L}\p{N}»%‰).])\s*([*∗⁎†‡]+)(?=[\s.,;:!?)]|<\/h[1-6]>|$)/gu;
      for (const block of blocks) {
        if (!block.text && !block.heading) continue;
        for (const hit of block.html.matchAll(token)) {
          if ((hit[1] || hit[2]) !== mark) continue;
          matches.push({ block, hit });
        }
      }
      // In OCR a broken word can also contain a stray star. Prefer an
      // unambiguous superscript or a star directly beside punctuation.
      const probable =
        matches.length > 1 && notes.length
          ? matches.filter(
              ({ block, hit }) =>
                hit[1] ||
                /[»)]/u.test(block.html[hit.index - 1]) ||
                /^[.,;:!?)]/u.test(block.html.slice(hit.index + hit[0].length)),
            )
          : matches;
      const key = page + "-" + (i + 1);
      if (probable.length !== 1) {
        // When OCR lost the call entirely, a signed editorial note still
        // belongs to this page. Link at its end instead of guessing a word.
        const end = blocks.findLast((b) => b.text);
        if (
          notes.length &&
          !matches.length &&
          end &&
          /прим\S{0,4}\s+(?:науч\.\s+)?(?:ред|автора|переводчика)/iu.test(text)
        ) {
          end.html += " " + storeNote(key, html.slice(prefix[0].length));
          return;
        }
        return fallback;
      }
      const { block, hit } = probable[0];
      const link = storeNote(key, html.slice(prefix[0].length));
      block.html = block.html.slice(0, hit.index) + link + block.html.slice(hit.index + hit[0].length);
    })
    .filter(Boolean);
}
