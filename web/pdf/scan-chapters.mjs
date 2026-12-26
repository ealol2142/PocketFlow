import { lineEnding } from "./word-breaks.mjs";
import { pageNotes } from "./references.mjs";
import { contentsBlock } from "./contents.mjs";
import { strToU8 } from "./zip.mjs";

// Leave room for the XHTML wrapper and links added after reflow. Budget
// encoded bytes, since character counts understate the cost of Cyrillic.
const sectionBytes = 16 * 1024,
  chunkBytes = 40 * 1024;
function blockBytes(html) {
  return strToU8(html).length + 24 + (html.includes('id="bib-') ? 80 : 0);
}

// Some PDF outlines point to the page just before a chapter (e.g. a cover
// added after typesetting). Only move a bookmark for a matching heading.
function matchesHeading(title, first) {
  if (!first?.heading) return false;
  const normalize = (s) =>
    s
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim();
  const label = normalize(first.heading);
  return label.length >= 4 && (normalize(title) + " ").startsWith(label + " ");
}

// Both native text and scans flow through the same spine. Paragraphs carry
// plain text for break detection and escaped inline HTML for the reader.
// Figures, code and headings are opaque blocks and cannot join a paragraph.
export function scanChapters({
  writeChapter,
  destinations,
  chapterStarts,
  redirects,
  escape,
  words,
  contents,
}) {
  let section, held;
  const noteFiles = [];
  let noteNumber = 0;

  // Some readers render even semantic footnotes in the middle of the
  // chapter. Store linked notes in auxiliary spine items with stable IDs.
  function storeNote(key, html) {
    const label = "[" + ++noteNumber + "]";
    const back = "p" + section.first + ".xhtml#call-" + key;
    const note =
      '<aside epub:type="footnote" id="note-' +
      key +
      '"><p dir="auto">' +
      '<a epub:type="backlink" href="' +
      back +
      '">↩ ' +
      label +
      "</a> " +
      html +
      "</p></aside>";
    let file = noteFiles.at(-1);
    const bytes = blockBytes(note);
    if (!file || file.size + bytes > chunkBytes) {
      file = { id: "notes" + (noteFiles.length ? noteFiles.length + 1 : ""), blocks: [], size: 0 };
      noteFiles.push(file);
    }
    file.blocks.push(note);
    file.size += bytes;
    return (
      '<sup><a epub:type="noteref" id="call-' +
      key +
      '" href="' +
      file.id +
      ".xhtml#note-" +
      key +
      '">' +
      label +
      "</a></sup>"
    );
  }

  function insertNotes() {
    section.blocks.push(...section.pending);
    section.pending.length = 0;
  }

  function begin(first, title) {
    section = { first, title, blocks: [], pending: [], size: 0 };
  }

  function finish() {
    if (!section) return;
    insertNotes();
    writeChapter(section.first, section.title, section.blocks.join("\n"));
    section = undefined;
  }

  function append({ page, blocks, notes = [], softHyphen = false }, start) {
    const first = blocks[0]?.text,
      last = section?.tail;
    const continues =
      !start &&
      first &&
      last &&
      (section.softHyphen || (/^\p{Ll}/u.test(first) && /[\p{L}\p{N},;–—‐\u00ad-]$/u.test(last)));
    // Prefer real sections. Never force a page turn within a sentence just
    // because the original PDF ran out of space.
    const major = blocks[0]?.section?.depth <= 1;
    if (start || (!continues && section?.size >= (major ? sectionBytes : chunkBytes))) finish();
    if (!section) begin(page, start || blocks[0]?.heading || "Страница " + page);
    const previousNumber = noteNumber;
    const footnotes = pageNotes(page, blocks, notes, escape, storeNote);
    const hasNotes = footnotes.length || noteNumber !== previousNumber;
    const id = "p" + page;
    let target = section.first === page ? "" : id;
    destinations.set(page, "p" + section.first + ".xhtml" + (target ? "#" + target : ""));

    let index = 0;
    if (continues) {
      const left = section.softHyphen ? last : lineEnding(last, first, words);
      const end = section.blocks.pop().slice(0, -4);
      let prefix = left.length < last.length ? end.slice(0, -1) : end + left.slice(last.length);
      const anchor = '<span id="' + id + '"></span>';
      // Avoid inserting an anchor between syllables of a searchable word.
      if (/\p{L}[-‐\u00ad]$/u.test(last) || section.softHyphen) {
        prefix = prefix.replace(/[\p{L}‐-]*$/u, (word) => anchor + word);
      } else prefix += anchor;
      section.blocks.push(prefix + blocks[0].html + "</p>");
      section.size += blockBytes(blocks[0].html);
      target = "";
      index = 1;
    }
    if (index < blocks.length) insertNotes();
    for (; index < blocks.length; index++) {
      const b = blocks[index];
      // A section can start halfway down a printed page. Keep local
      // notes with their calls, and never separate a title from its text.
      // If several successive pages each continue the previous sentence,
      // use a paragraph boundary inside the page instead.
      const splitProse = section.size >= 48 * 1024 && b.text && blocks[index - 1]?.text;
      if (
        index &&
        !hasNotes &&
        !blocks[index - 1].heading &&
        ((b.section?.depth <= 1 && section.size >= sectionBytes) || splitProse)
      ) {
        const title = b.heading || section.title;
        finish();
        begin(page + "-" + index, title);
      }
      let html = b.text ? '<p dir="auto">' + b.html + "</p>" : b.html;
      if (b.section) {
        // File starts work as plain spine links on PocketBook. Otherwise
        // put the ID on the heading itself, reusing a page ID if present.
        if (section.blocks.length && !target) target = "s" + b.section.id;
        b.section.href = "p" + section.first + ".xhtml" + (target ? "#" + target : "");
      }
      if (target) html = html.replace(/^<(\w+)/, '<$1 id="' + target + '"');
      section.blocks.push(html);
      section.size += blockBytes(html);
      target = "";
    }
    section.pending.push(...footnotes);
    for (const note of footnotes) section.size += blockBytes(note);
    section.tail = blocks.at(-1)?.text;
    section.softHyphen = softHyphen;
  }

  function addBlocks(page, blocks, options = {}) {
    let start = chapterStarts.get(page);
    if (held) {
      if (!start && matchesHeading(held.title, blocks[0])) {
        redirects?.set(held.page, page);
        start = held.title;
        append(held);
      } else append(held, held.title);
      held = undefined;
    }
    const current = { page, blocks, ...options };
    if (start && !matchesHeading(start, blocks[0])) held = { ...current, title: start };
    else append(current, start);
  }

  function add(page, scan, illustration) {
    const end = scan.paragraphs.length - (scan.trailingNoteCount || 0);
    const lines = scan.paragraphs
      .slice(0, end)
      .map((s) => s.trim())
      .filter(Boolean)
      .map((text) => ({ text }));
    contents?.mark(page, lines, undefined, true);
    const blocks = [];
    for (let i = 0; i < lines.length; ) {
      const special = contentsBlock(lines, i, escape);
      const { text } = lines[i];
      blocks.push(special || { text, html: escape(text) });
      i += special?.length || 1;
    }
    if (illustration) blocks.push({ html: illustration });
    addBlocks(page, blocks, { notes: scan.paragraphs.slice(end), softHyphen: scan.endsWithSoftHyphen });
  }

  function flush() {
    if (held) append(held, held.title);
    held = undefined;
    finish();
  }
  return { add, addBlocks, flush, noteFiles };
}
