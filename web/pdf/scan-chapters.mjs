// Keep source-page destinations even where a printed page ends inside a word.
export function scanChapters({writeChapter, destinations, chapterStarts, escape}) {
  let section = null;
  function insertNotes() {
    section.blocks.push(...section.pending);
    section.pending.length = 0;
  }
  function flush() {
    if (!section) return;
    insertNotes();
    writeChapter(section.first, section.title, section.blocks.join("\n"));
    section = null;
  }
  function add(page, scan, illustration) {
    const end = scan.paragraphs.length - (scan.trailingNoteCount || 0);
    const paras = scan.paragraphs.slice(0,end).map(s => s.trim()).filter(Boolean);
    const notes = scan.paragraphs.slice(end);
    const start = chapterStarts.get(page);
    const last = section?.lastParagraph;
    const continues = last && paras.length && !start && (section.softHyphen ||
      (/^\p{Ll}/u.test(paras[0]) && /[\p{L}\p{N},;–—-]$/u.test(last)));
    // Prefer a paragraph or chapter boundary when splitting unchaptered books.
    if (start || (section?.length > 60000 && !continues)) flush();
    if (!section) section = {first:page, title:start || "Страница " + page, blocks:[], pending:[], length:0};
    const id = "p" + page;
    destinations.set(page, "p" + section.first + ".xhtml#" + id);
    let anchor = '<span id="'+id+'" epub:type="pagebreak" role="doc-pagebreak" aria-label="'+page+'"></span>';
    const tail = paras.at(-1);
    if (continues && section.lastParagraph) {
      const separator = section.softHyphen || /[-‐]$/.test(last) ? "" : " ";
      const i = section.blocks.length-1;
      section.blocks[i] = section.blocks[i].slice(0,-4) + separator + anchor + escape(paras.shift()) + '</p>';
      anchor = "";
    }
    if (!continues || paras.length) insertNotes();
    for (const para of paras) {
      section.blocks.push('<p dir="auto">'+anchor+escape(para)+'</p>');
      anchor = "";
    }
    if (anchor) section.blocks.push(anchor);
    for (const note of notes) section.pending.push('<aside epub:type="footnote"><p dir="auto">'+escape(note)+'</p></aside>');
    if (illustration) {
      insertNotes();
      section.blocks.push(illustration);
    }
    section.length += scan.paragraphs.join(" ").length;
    section.lastParagraph = illustration ? "" : tail;
    section.softHyphen = !!scan.endsWithSoftHyphen;
  }
  return {add, flush};
}
