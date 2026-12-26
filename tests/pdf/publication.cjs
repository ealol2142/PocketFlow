const { test } = require("node:test");
const assert = require("node:assert/strict");
const { fixture, unpack, line, read } = require("./fixture.cjs");

test("Write the EPUB container, omit blank sheets and preserve destinations", async () => {
  const same = await unpack(
    fixture("q 120 0 0 80 0 0 cm /Art Do Q", false, "q 120 0 0 80 0 0 cm /Art Do Q"),
    { mode: "images", title: "<A> & {B}" },
  );
  assert.equal(Object.keys(same)[0], "mimetype");
  assert.equal(new TextDecoder().decode(same.mimetype), "application/epub+zip");
  assert.match(read(same, "book.opf"), /<dc:title>&lt;A&gt; &amp; \{B\}<\/dc:title>/);
  assert.equal(Object.keys(same).filter((k) => /\.(png|jpg)$/.test(k)).length, 1);
  assert.match(read(same, "p2.xhtml"), /src="p1\.(png|jpg)"/);
  const emptyLeaf = await unpack(fixture("", false, line(134, "The real first line.")), { mode: "text" });
  assert.equal(emptyLeaf["OEBPS/p1.xhtml"], undefined);
  assert.match(read(emptyLeaf, "p2.xhtml"), /The real first line/);
  let separateCover;
  const withCover = await unpack(fixture("q 120 0 0 180 0 0 cm /Art Do Q", false, line(134, "Title page.")), {
    mode: "text",
    coverItem: { number: 1, photo: -1, angle: 0 },
    onCover(f) {
      separateCover = f;
    },
  });
  assert.ok(separateCover.size);
  assert.equal(withCover["OEBPS/p1.xhtml"], undefined);
  assert.match(read(withCover, "nav.xhtml"), /href="p2.xhtml"/);
  const pair = fixture(
    line(40, "A networking book about net-"),
    false,
    line(143, "working and communication."),
  );
  const rejoined = await unpack(pair, { mode: "text" });
  assert.equal(rejoined["OEBPS/p2.xhtml"], undefined);
  assert.match(read(rejoined, "p1.xhtml").replace(/<[^>]*>/g, ""), /book about networking and communication/);
  assert.equal(read(rejoined, "book.opf").match(/<itemref /g).length, 1);
  assert.match(read(rejoined, "nav.xhtml"), /href="p1.xhtml#p2"/);
  assert.match(read(rejoined, "p1.xhtml"), /id="p2"/);
  assert.match(read(rejoined, "toc.ncx"), /src="p1.xhtml#p2"/);
});

test("Resolve the printed contents, EPUB navigation and NCX to the same targets", async () => {
  // Three bookmarks point to the same wrong page. Match actual headings
  // and compare the printed contents with both reader navigation formats.
  const printed = [
    line(160, "Contents"),
    line(145, "Chapter 1 ............ 1"),
    line(136, "1.1. The long"),
    line(129, "title ........... 1"),
    line(120, "1.2. This & that . . . . 1"),
  ].join("\n");
  const headings = [
    line(160, "Chapter 1"),
    line(140, "1.1. The long title"),
    line(130, "First paragraph."),
    line(90, "1.2. This & that"),
    line(78, "Second paragraph."),
  ].join("\n");
  const withOutline = await unpack(fixture(printed, false, headings, true), {
    mode: "text",
    title: "My & Your Book",
  });
  const nav = read(withOutline, "nav.xhtml"),
    ncx = read(withOutline, "toc.ncx"),
    front = read(withOutline, "p1.xhtml");
  const labels = ["Chapter 1", "1.1. The long title", "1.2. This &amp; that"];
  const targets = ["p2.xhtml", "p2.xhtml#s2", "p2.xhtml#s3"];
  for (const contents of [front, nav]) {
    assert.deepEqual(
      Array.from(contents.matchAll(/<a href="([^"]+)">([^<]+)<\/a>/g), (m) => m.slice(1)),
      targets.map((href, i) => [href, labels[i]]),
    );
  }
  assert.doesNotMatch(front, /pf-contents-|\.\.\./);
  assert.match(nav, /Chapter 1<\/a><ol><li>/);
  assert.match(ncx, /<docTitle><text>My &amp; Your Book<\/text>/);
  assert.match(ncx, /name="dtb:depth" content="2"/);
  assert.deepEqual(
    Array.from(ncx.matchAll(/<content src="([^"]+)"/g), (m) => m[1]),
    targets,
  );
  assert.match(read(withOutline, "book.opf"), /<spine toc="ncx">/);
  const opf = read(withOutline, "book.opf");
  assert.match(opf, /unique-identifier="pocketflow-pdf"/);
  const uid = opf.match(/<dc:identifier id="pocketflow-pdf">(urn:uuid:[0-9a-f-]{36})<\/dc:identifier>/)?.[1];
  assert.ok(uid && ncx.includes('<meta name="dtb:uid" content="' + uid + '"/>'));
  const targetBody = read(withOutline, "p2.xhtml");
  assert.ok(targetBody.includes('<body><h1 dir="auto">Chapter 1</h1>'));
  for (const i of [1, 2])
    assert.ok(targetBody.includes('<h2 id="s' + (i + 1) + '" dir="auto">' + labels[i] + "</h2>"));
  // No PDF outline. Verify wrapped titles against the book before making
  // them clickable, and keep unmatched entries legible with their folios.
  const paper =
    printed.replaceAll(" 1\n", " 2\n").replace(/ 1$/, " 2") + "\n" + line(105, "Missing ............ 2");
  const inferred = await unpack(fixture(paper, false, headings), { mode: "text" });
  for (const file of ["p1.xhtml", "nav.xhtml", "toc.ncx"]) {
    const body = read(inferred, file);
    assert.deepEqual(
      Array.from(body.matchAll(/<(?:a href|content src)="([^"]+)"/g), (m) => m[1]),
      targets,
    );
    assert.doesNotMatch(body, /pf-contents-/);
    assert.match(body, /1\.1\. The long title/);
  }
  assert.match(read(inferred, "p1.xhtml"), /Missing\s+.*2<\/p>/);
  assert.doesNotMatch(read(inferred, "nav.xhtml"), /Missing/);
  const unrelated = await unpack(fixture(paper, false, line(125, "The wrong destination.")), {
    mode: "text",
  });
  assert.match(read(unrelated, "nav.xhtml"), /Страница 2/);
  assert.doesNotMatch(read(unrelated, "p1.xhtml"), /pf-contents-|<a href=/);
});

test("Respect paragraph flow in text mode and fixed pages in image mode", async () => {
  const twoParas = fixture(line(30, "What does a protocol do?"), false, line(153, "A human analogy."));
  for (const mode of ["text", "auto"]) {
    const paragraphs = await unpack(twoParas, { mode });
    const chapter = read(paragraphs, "p1.xhtml");
    assert.match(chapter, /protocol do\?<\/p>\s*<p[^>]*>A human analogy\./);
    assert.doesNotMatch(chapter, /pagebreak|page-break|break-before/);
    assert.equal(paragraphs["OEBPS/p2.xhtml"], undefined);
  }
  const pictures = await unpack(twoParas, { mode: "images" });
  assert.match(read(pictures, "p2.xhtml"), /viewport/);
  assert.equal(read(pictures, "book.opf").match(/<itemref /g).length, 2);
});

test("Disambiguate repeated headings after learning the printed page offset", async () => {
  const { bookContents } = await import("../../web/pdf/contents.mjs");
  const outline = [
    ["Introduction", 5],
    ["First principles", 8],
    ["Second thoughts", 10],
    ["Exercises", 12],
    ["Exercises", 46],
  ];
  const pdf = {
    numPages: 80,
    getOutline: async () => outline.map(([title, page]) => ({ title, dest: [page - 1] })),
  };
  const contents = await bookContents(pdf, new Map(), String);
  const lines = (values) => values.map((text) => ({ text, size: 12 }));
  const printed = lines(["Contents", ...outline.map(([title, page]) => title + " ... " + (page - 2))]);
  contents.mark(1, printed);
  for (const [i, [title, page]] of outline.entries()) {
    const row = printed[i + 1].contentsRow;
    assert.equal(row.entry.page, page);
    const body = lines([title]);
    contents.mark(page, body);
    assert.equal(body[0].sectionHeading.entry, row.entry);
  }
});
