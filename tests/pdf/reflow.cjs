const { test } = require("node:test");
const assert = require("node:assert/strict");

test("Repair print hyphenation while retaining compounds and punctuation", async () => {
  const { joinLines } = await import("../../web/pdf/word-breaks.mjs");
  const spellings = new Set(["книга-справочник", "networking"]);
  for (const [left, right, result] of [
    ["крупнейшей инженер-", "ной системой", "крупнейшей инженерной системой"],
    ["коммута‐", "торов", "коммутаторов"],
    ["но-", "утбуки", "ноутбуки"],
    ["на-", "столько", "настолько"],
    ["веб-", "камеры", "веб-камеры"],
    ["когда-", "либо", "когда-либо"],
    ["кое-", "кто", "кое-кто"],
    ["по-", "русски", "по-русски"],
    ["книга-", "справочник", "книга-справочник"],
    ["TCP-соединени-", "ем", "TCP-соединением"],
    ["сервер-", "ном", "серверном"],
    ["ящи-", "ка", "ящика"],
    ["net-", "working", "networking"],
    ["end-", "to-end", "end-to-end"],
    ["Wi-", "Fi", "Wi-Fi"],
    ["TCP-", "соединение", "TCP-соединение"],
    ["одна —", "другая", "одна — другая"],
    ["сло\u00ad", "во", "слово"],
  ])
    assert.equal(joinLines(left, right, spellings), result);
});

test("Merge paragraphs across page boundaries and link notes in both directions", async () => {
  const { scanChapters } = await import("../../web/pdf/scan-chapters.mjs");
  let scanText;
  const scans = scanChapters({
    writeChapter: (_, title, body) => (scanText = body),
    destinations: new Map(),
    chapterStarts: new Map(),
    escape: (s) => s,
  });
  scans.add(1, { paragraphs: ["Разные компью-"] });
  scans.add(2, { paragraphs: ["теры и веб-"] });
  scans.add(3, { paragraphs: ["камеры."] });
  scans.flush();
  assert.equal(scanText.replace(/<[^>]*>/g, ""), "Разные компьютеры и веб-камеры.");
  assert.match(scanText, /id="p2"/);
  // Keep a sentence intact across a misaligned chapter bookmark, and
  // retain notes, superscripts and images in the correct reading order.
  const destinations = new Map(),
    redirects = new Map(),
    sections = [];
  const flow = scanChapters({
    writeChapter: (n, title, html) => sections.push({ n, title, html }),
    destinations,
    redirects,
    chapterStarts: new Map([[2, "Chapter 2. Protocols"]]),
    escape: (s) => s,
  });
  flow.add(1, { paragraphs: ["A first passage about", "Note text"], trailingNoteCount: 1 });
  flow.addBlocks(2, [{ text: "networks2.", html: "networks<sup>2</sup>." }]);
  flow.addBlocks(3, [
    { heading: "Chapter 2", html: "<h2>Chapter 2</h2>" },
    { text: "The diagram", html: "The diagram" },
  ]);
  flow.addBlocks(4, [{ html: "<figure>image</figure>" }, { text: "caption", html: "caption" }]);
  flow.addBlocks(5, [{ html: "<pre>code</pre>" }]);
  flow.flush();
  assert.deepEqual(
    sections.map((s) => s.n),
    [1, 3],
  );
  assert.equal(redirects.get(2), 3);
  assert.equal(destinations.get(3), "p3.xhtml");
  assert.equal(destinations.get(4), "p3.xhtml#p4");
  assert.match(
    sections[0].html,
    /about <span id="p2"><\/span>networks<sup>2<\/sup>\.<\/p>\s*<aside.*Note text/,
  );
  assert.match(
    sections[1].html,
    /diagram<\/p>\s*<figure id="p4">image<\/figure>\s*<p dir="auto">caption<\/p>\s*<pre id="p5">code/,
  );
  // Count UTF-8 bytes, preserve continuations and link directly to
  // chapters, even when the heading starts partway through a PDF page.
  const chapters = [],
    pageMap = new Map();
  const chunks = scanChapters({
    writeChapter: (n, title, html) => chapters.push({ n, html }),
    destinations: pageMap,
    chapterStarts: new Map(),
    escape: (s) => s,
  });
  const prose = (text) => ({ text, html: text });
  const sub = { id: 7, depth: 1 },
    inner = { id: 8, depth: 2 };
  chunks.addBlocks(1, [prose("Пример ".repeat(3400) + "завер-")]);
  chunks.addBlocks(2, [prose("шается."), prose("Следующий абзац.")]);
  chunks.addBlocks(3, [
    prose("Текст ".repeat(1600) + "конец."),
    { heading: "Раздел", section: sub, html: "<h2>Раздел</h2>" },
    prose("Введение."),
  ]);
  chunks.addBlocks(4, [
    { heading: "Подраздел", section: inner, html: "<h3>Подраздел</h3>" },
    prose("Пример."),
  ]);
  chunks.flush();
  assert.deepEqual(
    chapters.map((p) => p.n),
    [1, 3, "3-1"],
  );
  assert.match(chapters[0].html, /завершается\./);
  assert.equal(pageMap.get(2), "p1.xhtml#p2");
  assert.equal(pageMap.get(3), "p3.xhtml");
  assert.equal(sub.href, "p3-1.xhtml");
  assert.equal(inner.href, "p3-1.xhtml#p4");
  assert.equal(inner.href, pageMap.get(4));
  assert.match(chapters[2].html, /<h3 id="p4">Подраздел<\/h3>/);
  chunks.addBlocks(5, [prose("Продолжение ".repeat(2300) + "начи-")]);
  chunks.addBlocks(6, [prose("нается здесь."), prose("Новая мысль.")]);
  chunks.flush();
  assert.deepEqual(
    chapters.slice(3).map((p) => p.n),
    [5, "6-1"],
  );
  assert.match(chapters[3].html, /начинается здесь\.<\/p>$/);
  assert.match(chapters[4].html, /Новая мысль\./);
  chunks.addBlocks(7, [prose("Сноска*."), prose("Материал ".repeat(3000)), prose("Заключение.")], {
    notes: ["* Примечание."],
  });
  chunks.flush();
  assert.equal(chapters.length, 6);
  assert.match(chapters.at(-1).html, /href="notes.xhtml#note-7-1">\[1\]/);
  assert.doesNotMatch(chapters.at(-1).html, /Примечание\.|<aside/);
  assert.match(chunks.noteFiles[0].blocks.join(""), /id="note-7-1".*href="p7.xhtml#call-7-1".*Примечание\./);
  chunks.add(8, {
    paragraphs: ["Доходность 5% *. Риск **. Следующее предложение.", "* Первая.", "** Вторая."],
    trailingNoteCount: 2,
  });
  chunks.flush();
  assert.match(chapters.at(-1).html, /5%<sup>.*\[2\].*Риск<sup>.*\[3\]/);
  assert.doesNotMatch(chapters.at(-1).html, /Первая|Вторая/);
  assert.match(chunks.noteFiles[0].blocks.join(""), /p8.xhtml#call-8-2/);
  // A second star within a word broken by OCR must not consume a note.
  chunks.add(9, { paragraphs: ["Об* наружен факт*.", "* Подробнее."], trailingNoteCount: 1 });
  chunks.add(10, { paragraphs: ["Lost marker.", "* Комментарий. — Примеч. ред."], trailingNoteCount: 1 });
  chunks.add(11, { paragraphs: ["Chart.", "* Period covered."], trailingNoteCount: 1 });
  chunks.flush();
  assert.match(chapters.at(-1).html, /факт<sup>.*#note-9-1/);
  assert.match(chapters.at(-1).html, /Lost marker\. <sup>.*#note-10-1/);
  assert.match(chapters.at(-1).html, /<aside.*Period covered\./);
  assert.doesNotMatch(chapters.at(-1).html, /note-11-1/);
  assert.match(chunks.noteFiles[0].blocks.join(""), /p9.xhtml#call-10-1/);
  // Split long sets of endnotes without changing the numbering or the
  // chapter used by the return link, even across a page continuation.
  chunks.add(12, { paragraphs: ["A word* and", "* " + "note ".repeat(6000)], trailingNoteCount: 1 });
  chunks.add(13, { paragraphs: ["another word*.", "* " + "more ".repeat(3000)], trailingNoteCount: 1 });
  chunks.flush();
  assert.match(chapters.at(-1).html, /href="notes2.xhtml#note-13-1">\[7\]/);
  assert.match(chunks.noteFiles[1].blocks[0], /href="p12.xhtml#call-13-1"/);
});

test("Match printed headings to bookmarks and chapter destinations", async () => {
  const { scanChapters } = await import("../../web/pdf/scan-chapters.mjs");
  // Tagged scans use semantic paragraphs, not the underlying OCR glyphs.
  // A second page of contents and two headings on the same page must work.
  const { bookContents } = await import("../../web/pdf/contents.mjs");
  {
    const { contentsBlock } = await import("../../web/pdf/contents.mjs");
    const menu = await bookContents(
      {
        numPages: 8,
        getOutline: async () => [
          { title: "Chapter 5. Storage", dest: [1] },
          { title: "File systems", dest: [2] },
          { title: "Summary", dest: [3] },
          { title: "Summary", dest: [7] },
        ],
      },
      new Map(),
      (s) => s,
    );
    const printed = [{ text: "Contents" }, { text: "Summary ... 5" }, { text: "Summary ... 6" }];
    menu.mark(1, printed);
    assert.equal(printed[1].contentsRow.entry.page, 4);
    assert.equal(printed[2].contentsRow, undefined);
    const heading = [
      { text: "5", size: 70, code: "5" },
      { text: "Storage", size: 22 },
    ];
    menu.mark(2, heading);
    assert.equal(contentsBlock(heading, 0, (s) => s).heading, "Chapter 5. Storage");
    heading[0].size = 12;
    assert.equal(
      contentsBlock(heading, 0, (s) => s),
      undefined,
    );
    const call = { text: "File systems1", refs: new Map([[{ str: "1" }, 12]]) };
    const lines = [call, { text: "Body text" }, { text: "1 More detail", noteMarker: { str: "1" } }];
    menu.mark(3, lines.slice(0, 2));
    assert.equal(call.sectionHeading, undefined);
    menu.mark(3, lines);
    const block = contentsBlock(lines, 0, (s) => s);
    assert.equal(block.heading, "File systems");
    assert.match(block.html, /File systems<sup>1<\/sup>/);
  }
  {
    const starts = new Map(),
      files = {},
      targets = new Map();
    const menu = await bookContents(
      {
        numPages: 4,
        getOutline: async () => [
          { title: "Chapter 1", dest: [1] },
          { title: "First steps", dest: [1] },
          { title: "Chapter 2", dest: [2] },
          { title: "Examples", dest: [2] },
          { title: "Original title", dest: [3] },
        ],
      },
      starts,
      (s) => s,
    );
    assert.deepEqual([...starts].slice(0, 2), [
      [2, "Chapter 1. First steps"],
      [3, "Chapter 2. Examples"],
    ]);
    const flow = scanChapters({
      contents: menu,
      chapterStarts: starts,
      destinations: targets,
      escape: (s) => s,
      writeChapter: (n, t, html) => (files["OEBPS/p" + n + ".xhtml"] = Buffer.from(html)),
    });
    flow.add(1, {
      paragraphs: [
        "Contents",
        "Chapter 1. First steps ... 2",
        "Chapter 2. Examples ... 3",
        "Updated Updated edition ... 4",
      ],
    });
    flow.add(2, { paragraphs: ["Chapter 1. First steps", "Text."] });
    flow.add(3, { paragraphs: ["Chapter 2. Examples", "Text."] });
    flow.add(4, { paragraphs: ["Updated edition", "More text."] });
    flow.flush();
    menu.finish(files, targets, new Map(), "test", "Title");
    const printed = Buffer.from(files["OEBPS/p1.xhtml"]).toString();
    assert.equal(printed.match(/<a href=/g)?.length, 3);
    assert.match(printed, />Updated edition<\/a>/);
  }
  {
    const { pageNotes } = await import("../../web/pdf/references.mjs");
    const blocks = [
      { text: "Paragraph1", html: "Paragraph<sup>1</sup>" },
      ...["1 First note", "2 Second note"].map((text) => ({
        text,
        html: text,
        note: true,
        raisedNote: true,
      })),
    ];
    const unpaired = pageNotes(
      8,
      blocks,
      [],
      (s) => s,
      (id) => "[" + id + "]",
    );
    assert.equal(blocks[0].html, "Paragraph[8-1]");
    assert.equal(unpaired.length, 1);
    assert.match(unpaired[0], /<aside .*2 Second note/);
  }
  // A PDF assembled from files may have a duplicate bookmark folder,
  // a cover placeholder and the entire book under a production filename.
  const assembled = new Map();
  await bookContents(
    {
      numPages: 7,
      getOutline: async () => [
        { title: "Personal", items: [{ title: "Examples", dest: [4] }] },
        { title: "Artwork", dest: [0] },
        {
          title: "inside_v2.pdf",
          dest: [1],
          items: [
            { title: "Intro", dest: [2] },
            { title: "Examples", dest: [4] },
            { title: "Index", dest: [6] },
          ],
        },
      ],
    },
    assembled,
    (s) => s,
  );
  assert.deepEqual(
    [...assembled],
    [
      [3, "Intro"],
      [5, "Examples"],
      [7, "Index"],
    ],
  );
  const wrappedStarts = new Map(),
    wrappedFiles = {},
    wrappedDests = new Map();
  const wrappedMenu = await bookContents(
    {
      numPages: 5,
      getOutline: async () => [
        { title: "1.1 Starting here", dest: [2] },
        { title: "1.2 A title which crosses the page", dest: [3] },
        { title: "1.3 Final section", dest: [4] },
      ],
    },
    wrappedStarts,
    (s) => s,
  );
  const across = scanChapters({
    contents: wrappedMenu,
    chapterStarts: wrappedStarts,
    destinations: wrappedDests,
    escape: (s) => s,
    writeChapter: (n, t, html) => (wrappedFiles["OEBPS/p" + n + ".xhtml"] = Buffer.from(html)),
  });
  across.add(1, { paragraphs: ["Contents", "1.1 Starting here .. 3", "1.2 A title which crosses"] });
  across.add(2, { paragraphs: ["the page ... 4", "1.3 Final section ... 5"] });
  for (const [i, s] of [
    "1.1 Starting here",
    "1.2 A title which crosses the page",
    "1.3 Final section",
  ].entries())
    across.add(i + 3, { paragraphs: [s, "More text."] });
  across.flush();
  wrappedMenu.finish(wrappedFiles, wrappedDests, new Map(), "test", "Title");
  const printedAcross = Buffer.from(wrappedFiles["OEBPS/p1.xhtml"]).toString();
  assert.equal(printedAcross.match(/<a href=/g)?.length, 3);
  assert.match(printedAcross, />1\.2 A title which crosses the page<\/a>/);
  assert.equal(printedAcross.match(/the page/g).length, 1);
  const starts = new Map(),
    scanTargets = new Map(),
    scanParts = {};
  const toc = await bookContents(
    {
      numPages: 4,
      getOutline: async () => [
        { title: "Introduction", dest: [2] },
        { title: "Examples", dest: [3], items: [{ title: "Details", dest: [3] }] },
      ],
    },
    starts,
    (s) => s,
  );
  const tagged = scanChapters({
    contents: toc,
    chapterStarts: starts,
    destinations: scanTargets,
    escape: (s) => s,
    writeChapter: (n, title, html) => (scanParts["OEBPS/p" + n + ".xhtml"] = Buffer.from(html)),
  });
  tagged.add(1, { paragraphs: ["Contents", "Introduction ... III"] });
  tagged.add(2, { paragraphs: ["Examples ... 1", "Details ... 1"] });
  tagged.add(3, { paragraphs: ["Introduction", "Start here."] });
  tagged.add(4, {
    paragraphs: ["Examples", "This example*.", "Details", "End.", "* A note."],
    trailingNoteCount: 1,
  });
  tagged.flush();
  const menu = toc.finish(scanParts, scanTargets, new Map(), "test", "Test");
  const scanPrinted = Buffer.from(scanParts["OEBPS/p1.xhtml"]).toString();
  for (const link of [
    'href="p3.xhtml">Introduction',
    'href="p4.xhtml">Examples',
    'href="p4.xhtml#s3">Details',
  ]) {
    assert.ok(scanPrinted.includes(link) && menu.navigation.includes(link), link);
  }
  assert.match(scanParts["OEBPS/p4.xhtml"].toString(), /<h2 id="s3"[^>]*>Details/);
  assert.match(tagged.noteFiles[0].blocks[0], /p4.xhtml#call-4-1/);
  // The bookmark can include "Chapter" while the typeset page shows
  // only a large numeral and a wrapped title. Follow the printed order
  // when both the resolved pages and the printed contents confirm it.
  const bookStarts = new Map(),
    bookTargets = new Map(),
    bookParts = {};
  const outline = await bookContents(
    {
      numPages: 4,
      getOutline: async () => [
        {
          title: "Part One",
          dest: [1],
          items: [
            { title: "Chapter 2. Examples", dest: [3] },
            { title: "Chapter 1. First steps\0\0", dest: [2] },
          ],
        },
      ],
    },
    bookStarts,
    (s) => s,
  );
  const typeset = scanChapters({
    chapterStarts: bookStarts,
    destinations: bookTargets,
    escape: (s) => s,
    contents: outline,
    writeChapter: (n, title, html) => (bookParts["OEBPS/p" + n + ".xhtml"] = Buffer.from(html)),
  });
  typeset.add(1, {
    paragraphs: ["Contents", "Part One ... 2", "Chapter 1 . First steps ... 3", "Chapter 2 . Examples ... 4"],
  });
  typeset.add(2, { paragraphs: ["Part One"] });
  typeset.add(3, { paragraphs: ["1", "First", "steps", "Text."] });
  typeset.add(4, { paragraphs: ["2 Examples", "More text."] });
  typeset.flush();
  const orderedMenu = outline.finish(bookParts, bookTargets, new Map(), "test", "Title");
  assert.match(orderedMenu.navigation, /Chapter 1\. First steps.*Chapter 2\. Examples/);
  assert.doesNotMatch(orderedMenu.legacy, /\0|1 \./);
  assert.match(bookParts["OEBPS/p2.xhtml"].toString(), /<h2 [^>]*>Chapter 1\. First steps<\/h2>/);
});

test("Recognize code blocks and retain indentation across mirrored margins", async () => {
  // An ambiguous first column on a continuation page must not force
  // independent, unambiguous listings later on the page into images.
  const { codeBlocks } = await import("../../web/pdf/code-lines.mjs");
  const fixedLine = (x, y, text, fontName = "fixed") => ({
    text,
    x,
    y,
    size: 10,
    runs: [{ str: text, transform: [10, 0, 0, 10, x, y], fontName, width: 5 * text.length }],
  });
  const samples = [
    fixedLine(40, 160, "partial()"),
    fixedLine(10, 135, "Some normal prose between two examples.", "normal"),
    fixedLine(10, 110, "if condition:"),
    fixedLine(30, 98, "test()"),
  ];
  assert.equal(codeBlocks(samples, { fixed: { fontFamily: "monospace" } }, {}), false);
  assert.equal(samples[0].code, undefined);
  assert.equal(samples[3].code, "    test()");
  // Mirrored pages have different physical margins. The continuation
  // starts six cells from the rule, two for the gutter and four for code.
  const mono = { fixed: { fontFamily: "monospace" } };
  const end = [fixedLine(20, 40, "for item in data:")];
  const start = [
    fixedLine(45, 160, "print(item)"),
    fixedLine(15, 135, "Some normal prose following the example.", "normal"),
  ];
  assert.ok(codeBlocks(end, mono, {}, { ruled: { top: { left: 10 } } }));
  const next = { ruled: { top: { left: 15 } }, previousGrid: end[0].codeGrid };
  assert.ok(codeBlocks(start, mono, {}, next));
  assert.equal(start[0].code, "    print(item)");
  assert.equal(codeBlocks(start, mono, {}, { ...next, previousGrid: { pitch: 8, offset: 2 } }), false);
  assert.equal(start[0].code, undefined);
  const example = [fixedLine(31, 160, "var = 12"), fixedLine(31, 148, "print(var)"), start[1]];
  assert.equal(codeBlocks(example, mono, {}, {}), false);
  assert.ok(codeBlocks(example, mono, {}, { introducesCode: true }));
  assert.equal(example[0].code, "var = 12");
  assert.equal(codeBlocks([fixedLine(10, 170, "if bad:", "normal"), ...samples], mono, {}), false);
  assert.equal(samples[3].code, undefined);
  const { keepListingsTogether } = await import("../../web/pdf/mixed-page.mjs");
  const yaml = ["metadata:", "  name: demo", "spec:", "  replicas: 1"].map((code, i) => ({
    code,
    text: code,
    y: 120 - 12 * i,
    size: 10,
  }));
  const shell = [
    { text: "$ tool --file", size: 10, y: 50 },
    { text: "➥ config.yaml", size: 10, y: 38 },
  ];
  const apart = [
    { lines: [yaml[0]] },
    { lines: [yaml[1]] },
    {},
    { lines: [yaml[3]] },
    { lines: [shell[0]] },
    {},
  ];
  keepListingsTogether([...yaml, ...shell], apart);
  assert.ok(apart.every((r) => !r.lines));
  const whole = yaml.map((l) => ({ lines: [l] }));
  keepListingsTogether(yaml, whole);
  assert.ok(whole.every((r) => r.lines));
});
