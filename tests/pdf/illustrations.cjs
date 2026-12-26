const { test } = require("node:test");
const assert = require("node:assert/strict");
const { fixture, unpack, line, read, before, after, raised } = require("./fixture.cjs");
const { createCanvas, loadImage } = require("@napi-rs/canvas");

test("Remove printed footers while retaining captions and illustrations", async () => {
  // The printed folio and its long rule can precede the body in paint order.
  // Links force the same mixed-page path as a real illustrated textbook.
  const footer = "q 0.4 w 6 12 m 114 12 l S Q";
  const header = "q 0.4 w 6 166 m 114 166 l S Q";
  const folio = line(7, "1");
  const headOnly = header + "\n" + line(169, "Running head");
  const centered = "BT /F 5 Tf 59 7 Td (1) Tj ET";
  // Mirrored folios and running heads can share a baseline BELOW a rule.
  // A page turn in the middle of a word must survive removal of the header.
  const topRule = "q 0.5 w 6 174 m 114 174 l S Q";
  const topLeft = line(168, "1") + "\nBT /F 5 Tf 22 168 Td (Chapter one) Tj ET";
  const topRight = "BT /F 5 Tf 55 168 Td (A running head) Tj ET\nBT /F 5 Tf 110 168 Td (2) Tj ET";
  const headers = await unpack(
    fixture(
      [topRule, topLeft, line(150, "Learn about networking and net-")].join("\n"),
      false,
      [topRule, topRight, line(150, "working examples.")].join("\n"),
    ),
    { mode: "text" },
  );
  assert.doesNotMatch(read(headers, "p1.xhtml"), /Chapter one|running head|<img /);
  assert.match(read(headers, "p1.xhtml").replace(/<[^>]+>/g, ""), /networking and networking examples/);
  const noRule = await unpack(fixture([topLeft, before].join("\n")), { mode: "text" });
  assert.match(read(noRule, "p1.xhtml"), /Chapter one/);
  const formRule = await unpack(fixture([topLeft, "/Rule Do", before, after].join("\n")), { mode: "text" });
  assert.match(read(formRule, "p1.xhtml"), /Readable first/);
  assert.doesNotMatch(read(formRule, "p1.xhtml"), /Chapter one|<img /);
  // A verified title may have a decorative stroke in the extra ascent
  // padding, but a stroke through the text must still be retained.
  const divider = async (y) =>
    unpack(
      fixture(
        "q 0.4 w 6 " + y + " m 114 " + y + " l S Q\nBT /F 10 Tf 15 80 Td (Chapter 1) Tj ET",
        false,
        after,
        true,
      ),
      { mode: "text" },
    );
  assert.match(read(await divider(91), "p1.xhtml"), /<h[12][^>]*>Chapter 1</);
  assert.match(read(await divider(85), "p1.xhtml"), /<img /);
  // A tagged illustration without text can be isolated. Do not separate
  // text embedded in a tagged figure from its graphical context.
  const markedArt = "q 84 0 0 48 16 62 cm /Art Do Q";
  const taggedArt = await unpack(
    fixture([topRule, topLeft, before, "/Figure BMC", markedArt, "EMC", after].join("\n")),
    { mode: "text" },
  );
  assert.match(read(taggedArt, "p1.xhtml"), /Readable first[^]*<figure[^]*Another paragraph/);
  assert.doesNotMatch(read(taggedArt, "p1.xhtml"), /Chapter one/);
  const labelled = await unpack(
    fixture([before, "/Figure BMC", markedArt, line(99, "Figure label"), "EMC", after].join("\n")),
    { mode: "text" },
  );
  assert.doesNotMatch(read(labelled, "p1.xhtml"), /Figure label/);
  const upperOnly = await unpack(
    fixture([headOnly, centered, before, after].join("\n"), false, [headOnly, before, after].join("\n")),
    { mode: "text" },
  );
  assert.doesNotMatch(read(upperOnly, "p1.xhtml"), /Running head|>1<|<img /);
  assert.equal(read(upperOnly, "p1.xhtml").match(/Readable first/g).length, 2);
  for (const links of [false, true]) {
    const page = fixture([header, line(169, "Running head"), footer, folio, before, after].join("\n"), links);
    const cleaned = await unpack(page, { mode: "text" });
    const body = Buffer.from(cleaned["OEBPS/p1.xhtml"]).toString().split("<body>")[1];
    assert.match(body, /Readable first/);
    assert.match(body, /Another paragraph/);
    assert.doesNotMatch(body, /Running head|>1<|<img /);
  }
  const plate = fixture([footer, folio, before, "q 90 0 0 60 15 22 cm /Art Do Q"].join("\n"), true);
  const withArt = await unpack(plate, { mode: "text" });
  const html = Buffer.from(withArt["OEBPS/p1.xhtml"]).toString();
  assert.match(html, /Readable first/);
  const art = await loadImage(Buffer.from(withArt["OEBPS/" + html.match(/src="([^"]+)"/)[1]]));
  const ctx = createCanvas(art.width, art.height).getContext("2d");
  ctx.drawImage(art, 0, 0);
  const bottomInk = () =>
    ctx.getImageData(
      0,
      art.height - Math.round((art.width * 15) / 120),
      art.width,
      Math.round((art.width * 15) / 120),
    ).data;
  assert.ok(!bottomInk().some((v) => v < 230), "Footer leaked into the final figure");
  assert.ok(
    ctx.getImageData(art.width / 2, art.height - (art.width * 35) / 120, 1, 1).data[0] < 80,
    "Missing figure",
  );
  const note = await unpack(
    fixture([before, after, "6 17 m 32 17 l S", line(9, "1 Footnote text.")].join("\n"), true),
    { mode: "text" },
  );
  const noteText = Buffer.from(note["OEBPS/p1.xhtml"]).toString();
  assert.match(noteText, /1 Footnote text/);
  assert.match(noteText, /<img /);
});

test("Preserve mathematics, diagrams and clipping without exposing hidden text", async () => {
  const power = fixture(
    [before, line(82, "Keep the unit 10"), "BT /F 3 Tf 42.42 83.5 Td (2) Tj ET", after].join("\n"),
    true,
  );
  const equation = Buffer.from((await unpack(power, { mode: "text" }))["OEBPS/p1.xhtml"]).toString();
  assert.match(equation, /<img /);
  assert.doesNotMatch(equation, /102|<sup>/);
  const fractional = fixture(
    [before, line(82, "Keep the unit 10"), raised(42.42, 83.5, "2,3"), after].join("\n"),
    true,
  );
  assert.doesNotMatch(read(await unpack(fractional, { mode: "text" }), "p1.xhtml"), /<sup>/);
  const mixed = fixture(
    [before, "q 10 66 90 60 re W n 12 72 80 44 re S Q", line(93, "x = 2"), after].join("\n"),
    true,
  );
  let stats;
  const parts = await unpack(mixed, { mode: "text", onResult: (s) => (stats = s) });
  assert.equal(stats.fragmentPages, 1);
  assert.equal(stats.textPages, 1);
  assert.equal(stats.ocrPages + stats.imagePages + stats.illustratedPages, 0);
  const chapter = Buffer.from(parts["OEBPS/p1.xhtml"]).toString();
  assert.match(chapter, /Readable first[^<]*<\/p>\s*<figure.*<\/figure>\s*<p[^>]*>Another paragraph/);
  assert.doesNotMatch(chapter, /x = 2/);
  assert.equal(chapter.match(/<img /g).length, 1);
  const src = chapter.match(/src="([^"]+)"/)[1];
  const fragment = await loadImage(Buffer.from(parts["OEBPS/" + src]));
  assert.ok(fragment.height < fragment.width, "A fragment should not repeat the whole page");
  for (const hidden of [
    "q 1 g " + line(80, "Masked words") + " Q",
    "q 0 0 20 20 re W n " + line(80, "Clipped words") + " Q",
    "BT /F 5 Tf 3 Tr 6 80 Td (Hidden words) Tj ET",
  ]) {
    const book = await unpack(fixture([before, hidden, after].join("\n"), true), { mode: "text" });
    assert.doesNotMatch(Buffer.from(book["OEBPS/p1.xhtml"]).toString(), /Masked|Clipped|Hidden/);
  }
  const untouched = await unpack(mixed, { mode: "images" });
  assert.doesNotMatch(Buffer.from(untouched["OEBPS/p1.xhtml"]).toString(), /Readable first/);
  const linkOnly = await unpack(fixture([before, after].join("\n"), true), { mode: "text" });
  assert.doesNotMatch(Buffer.from(linkOnly["OEBPS/p1.xhtml"]).toString(), /<img /);
});
