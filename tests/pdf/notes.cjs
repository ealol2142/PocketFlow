const { test } = require("node:test");
const assert = require("node:assert/strict");
const { fixture, unpack, line, read, after, raised } = require("./fixture.cjs");

test("Resolve raised citations and ranges in continuous text", async () => {
  // A small reference painted above the baseline must not turn the
  // containing line into a figure, even between halves of a word.
  const reference = [
    line(150, "A networking book about net-"),
    line(143, "working with the Internet\\)"),
    "BT /F 3 Tf 61.86 144.5 Td (238) Tj ET",
    "BT /F 5 Tf 66.87 143 Td (. More text.) Tj ET",
    line(136, "The rest of the paragraph continues."),
  ].join("\n");
  for (const links of [false, true]) {
    const pages = await unpack(fixture(reference, links), { mode: "text" });
    const text = Buffer.from(pages["OEBPS/p1.xhtml"]).toString();
    assert.match(text, /about networking with the Internet\)<sup>238<\/sup>\. More text\. The rest/);
    assert.doesNotMatch(text, /<img /);
  }
  // Resolve citations after spine merging. An ordinary numbered exercise
  // must not become a destination, even with an identical label.
  const list = [
    line(155, "References"),
    line(137, "237. Previous reference."),
    line(129, "238. Internet Engineering Task Force"),
    "BT /F 5 Tf 15 122 Td (www.ietf.org/query?id=7) Tj ET",
  ].join("\n");
  const paired = await unpack(fixture(reference, false, list), { mode: "text" });
  const linked = read(paired, "p1.xhtml");
  assert.match(
    linked,
    /<sup><a id="cite-238-1" epub:type="biblioref" href="p1.xhtml#bib-2-238">238<\/a><\/sup>/,
  );
  assert.match(
    linked,
    /<span id="bib-2-238">238\. Internet Engineering Task Force www.ietf.org\/query\?id=7<\/span> <a epub:type="backlink" href="p1.xhtml#cite-238-1">↩<\/a>/,
  );
  // The raised group can be one PDF string or split across a line break.
  // Each printed number must have its own destination and return link.
  const sources = [
    line(155, "References"),
    line(137, "255. First published source."),
    line(129, "256. Second published source."),
  ].join("\n");
  const lead = [line(150, "A networking book about net-"), line(143, "working with the Internet\\)")];
  for (const links of [false, true]) {
    for (const [runs, label] of [
      [[raised(61.86, 144.5, "255\\226256")], "255–256"],
      [[raised(61.86, 144.5, "255, 256")], "255, 256"],
      [[raised(61.86, 144.5, "255;256")], "255;256"],
      [[raised(61.86, 144.5, "255,"), raised(6, 137.5, "256")], "255, 256"],
    ]) {
      const wrap = runs.length > 1;
      const stream = [
        ...lead,
        ...runs,
        wrap
          ? "BT /F 5 Tf 11 136 Td (. More text.) Tj ET"
          : "BT /F 5 Tf " + (label.includes(";") ? 72.7 : 73.56) + " 143 Td (. More text.) Tj ET",
        line(wrap ? 129 : 136, "The rest of the paragraph continues."),
      ].join("\n");
      const result = read(await unpack(fixture(stream, links, sources), { mode: "text" }), "p1.xhtml");
      assert.doesNotMatch(result, /<img /);
      assert.ok(
        result
          .replace(/<\/?a\b[^>]*>/g, "")
          .includes("networking with the Internet)<sup>" + label + "</sup>. More text. The rest"),
        label + " " + result,
      );
      for (const num of [255, 256]) {
        assert.ok(
          result.includes('href="p1.xhtml#bib-2-' + num + '">' + num + "</a>"),
          label + " " + links + " " + result,
        );
        assert.ok(result.includes('href="p1.xhtml#cite-' + num + '-1"'));
      }
    }
  }
  const exercise = await unpack(fixture(reference, false, list.replace("References", "Exercises")), {
    mode: "text",
  });
  assert.doesNotMatch(read(exercise, "p1.xhtml"), /biblioref|backlink/);
  const withGradient = async (clip) =>
    read(
      await unpack(
        fixture(
          [...lead, raised(61.86, 144.5, "255, 256"), "q " + clip + " /Shade sh Q", after].join("\n"),
          false,
          sources,
        ),
        { mode: "text" },
      ),
      "p1.xhtml",
    );
  const clipped = await withGradient("10 60 100 45 re W n");
  assert.match(clipped, /bib-2-255.*bib-2-256.*<\/sup><\/p>\s*<figure.*<img /);
  assert.match(clipped, /Another paragraph after the drawing/);
  assert.doesNotMatch(await withGradient(""), /biblioref|networking/);
});

test("Skip ambiguous bibliography entries and keep return links", async () => {
  const { bibliography, markEntries } = await import("../../web/pdf/references.mjs");
  const rows = ["1. Author. Title.", "2000. www.example.org", "2. Next author."].map((text, i) => ({
    text,
    x: i === 1 ? 25 : 8,
    size: 9,
  }));
  assert.equal(markEntries(rows, "Список литературы"), 3);
  assert.deepEqual(
    rows.map((r) => r.entry),
    [1, undefined, 2],
  );
  for (const duplicate of [true, false]) {
    const book = bibliography(),
      files = {};
    for (const [n, body] of [
      [1, "<sup>8</sup> and <sup>8</sup> and <sup>9</sup>"],
      [7, '<span id="bib-7-8">8. Example</span>'],
      [9, duplicate ? '<span id="bib-9-8">8. Another list</span>' : ""],
    ]) {
      book.record(n, body);
      files["OEBPS/p" + n + ".xhtml"] = Buffer.from(body);
    }
    book.link(files);
    assert.match(read(files, "p1.xhtml"), /<sup>9<\/sup>/);
    if (duplicate) assert.doesNotMatch(read(files, "p1.xhtml"), /biblioref/);
    else {
      assert.equal(read(files, "p1.xhtml").match(/href="p7.xhtml#bib-7-8"/g).length, 2);
      assert.match(read(files, "p7.xhtml"), /href="p1.xhtml#cite-8-1".*href="p1.xhtml#cite-8-2"/);
    }
  }
});

test("Move asterisk notes to a linked auxiliary spine item", async () => {
  const star = await unpack(
    fixture(
      [
        line(125, "A term* in the running text."),
        line(117, "And the next line."),
        "BT /F 4 Tf 6 26 Td (* Editor's note.) Tj ET",
      ].join("\n"),
    ),
    { mode: "text" },
  );
  assert.match(
    read(star, "p1.xhtml"),
    /term<sup><a epub:type="noteref" id="call-1-1" href="notes.xhtml#note-1-1">\[1\]<\/a><\/sup>/,
  );
  assert.doesNotMatch(read(star, "p1.xhtml"), /Editor|<aside/);
  assert.match(
    read(star, "notes.xhtml"),
    /<aside epub:type="footnote" id="note-1-1">.*href="p1.xhtml#call-1-1".*Editor/,
  );
  assert.match(read(star, "book.opf"), /<itemref idref="notes" linear="no"/);
  const hanging = await unpack(
    fixture(
      [
        "BT /F 8 Tf 6 158 Td (A chapter*) Tj ET",
        line(136, "Some more text with a note**."),
        line(128, "An extra line of regular type."),
        line(120, "The last line before the notes."),
        "BT /F 4 Tf 6 36 Td (* First note.) Tj ET",
        "BT /F 4 Tf 6 30 Td (** A longer note) Tj ET",
        "BT /F 4 Tf 12 24 Td (70 years later.) Tj ET",
      ].join("\n"),
    ),
    { mode: "text" },
  );
  const linkedNotes = read(hanging, "p1.xhtml");
  assert.match(linkedNotes, /<h2[^>]*>A chapter<sup><a epub:type="noteref"/);
  assert.doesNotMatch(linkedNotes, /First note|longer note/);
  assert.match(read(hanging, "notes.xhtml"), /href="p1.xhtml#call-1-2".*A longer note 70 years later\./);
});
