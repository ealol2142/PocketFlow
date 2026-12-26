const { test } = require("node:test");
const assert = require("node:assert/strict");
const { fixture, dims, unpack } = require("./fixture.cjs");
const { createCanvas, loadImage } = require("@napi-rs/canvas");

test("Find the front panel of a dust jacket", async () => {
  const { frontCoverBox } = await import("../../web/pdf/preview.mjs");
  const jacket = [
    { str: "Unrelated back copy", transform: [12, 0, 0, 12, 20, 510] },
    { str: "A book title", transform: [0, -36, 36, 0, 481, 550], width: 320 },
    { str: "A book", transform: [48, 0, 0, 48, 610, 520] },
    { str: "title", transform: [48, 0, 0, 48, 610, 462] },
  ];
  const jacketBox = frontCoverBox([0, 0, 1000, 700], jacket);
  assert.ok(jacketBox[0] > 520 && jacketBox[0] < 600 && jacketBox[2] === 1000);
  assert.equal(frontCoverBox([0, 0, 1000, 700], jacket.slice(1, 3)), null);
  assert.equal(
    frontCoverBox(
      [0, 0, 1000, 700],
      jacket.filter((r) => !r.width),
    ),
    null,
  );
  assert.equal(frontCoverBox([0, 0, 500, 700], jacket), null);
  const copy = (size) => ({ str: "A book title", transform: [size, 0, 0, size, 18, 520] });
  assert.equal(frontCoverBox([0, 0, 1000, 700], [...jacket, copy(48)]), null);
  const leftCover = frontCoverBox([0, 0, 1000, 700], [...jacket, copy(80)]);
  assert.ok(leftCover[0] === 0 && Math.abs(leftCover[2] + jacketBox[0] - 1000) < 0.001);
});

test("Read glyphs without mistaking optional artwork for prose", async () => {
  const { restoreSoftHyphens } = await import("../../web/pdf/line-layout.mjs");
  {
    const { OPS } = await import("../../web/pdf/pdf.min.mjs");
    const { canReflowPage } = await import("../../web/pdf/text-page.mjs");
    const optionalForm = (ops) =>
      canReflowPage(
        { view: [0, 0, 120, 180] },
        {
          fnArray: [
            OPS.showText,
            OPS.beginMarkedContentProps,
            OPS.paintFormXObjectBegin,
            OPS.save,
            ...ops,
            OPS.restore,
            OPS.paintFormXObjectEnd,
            OPS.endMarkedContent,
          ],
          argsArray: [[[{ unicode: "Text" }]], ["OC"], [], [], ...ops.map(() => []), [], [], []],
        },
        [{ text: "Text", x: 5, y: 50, right: 25, size: 5 }],
      );
    assert.equal(optionalForm([OPS.transform]), true);
    for (const op of [OPS.showText, OPS.paintImageXObject, OPS.save, OPS.restore]) {
      assert.equal(optionalForm([op]), false);
    }
    const painted = (s) => ({
      fnArray: [OPS.showText],
      argsArray: [[[...s].map((unicode) => ({ unicode }))]],
    });
    const rows = ["Пере", "нос и сло", "во на", "строке"].map((text) => ({ text }));
    restoreSoftHyphens(rows, painted("12 Пере\u00adнос и сло\u00adво на строке"));
    assert.deepEqual(
      rows.map((l) => !!l.softHyphen),
      [true, true, false, false],
    );
    for (const source of ["Пере\u00adнос Перенос", "Пере\u00adвод", "Пе\u00adренос"]) {
      const rows = [{ text: "Пере" }, { text: "нос" }];
      restoreSoftHyphens(rows, painted(source));
      assert.ok(!rows.some((l) => l.softHyphen));
    }
  }
});

test("Preview, metadata and cover export share the same document limits", async () => {
  const { openPdfPreview } = await import("../../web/pdf/preview.mjs");
  const { convert } = await import("../../web/pdf/prepare.mjs");
  // All entry points must reject an oversized input before reading its bytes.
  const { readMetadata } = await import("../../web/pdf/local-metadata.mjs");
  const huge = {
    name: "Huge.pdf",
    size: 192 * 1024 * 1024 + 1,
    arrayBuffer() {
      assert.fail("oversized PDF was read");
    },
  };
  for (const open of [openPdfPreview, readMetadata, convert]) {
    await assert.rejects(open(huge), /192 МиБ/);
  }
  const file = fixture(),
    doc = await openPdfPreview(file);
  await assert.rejects(convert(file, { pdfTurns: { "1:0:1": 90 } }), /Некорректный поворот/);
  assert.deepEqual(await readMetadata(file), doc.metadata);
  try {
    assert.equal(doc.count, 1);
    assert.equal(doc.metadata.title, "Test PDF");
    const first = await doc.render(1, -1);
    assert.equal(first.photos, 1);
    assert.deepEqual(await dims(first.thumb), [280, 420]);
    assert.deepEqual(await dims((await doc.render(1, 0)).thumb), [120, 80]);
  } finally {
    await doc.close();
  }
  for (const [photo, expected] of [
    [0, [80, 120]],
    [-1, [1872, 1248]],
  ]) {
    let cover;
    const epub = await convert(file, {
      mode: "images",
      coverItem: { number: 1, photo, angle: 90 },
      onCover(f) {
        cover = f;
      },
    });
    assert.equal(cover.type, "image/jpeg");
    assert.deepEqual(await dims(cover), expected);
    assert.equal(epub.type, "application/epub+zip");
    assert.ok(epub.size > 500);
  }
});

test("Apply page and embedded image rotations to the actual EPUB", async () => {
  const file = fixture();
  for (const turn of [90, 180, 270]) {
    const saved = await unpack(file, { mode: "text", pdfTurns: { "1:0": turn } });
    const art = await loadImage(Buffer.from(saved["OEBPS/p1.png"] || saved["OEBPS/p1.jpg"]));
    const ctx = createCanvas(120, 180).getContext("2d");
    ctx.drawImage(art, 0, 0, 120, 180);
    for (const top of [0, 100]) {
      const [r, g, b] = ctx.getImageData(43, top + 20, 1, 1).data;
      assert.ok(turn === 270 ? r > b : b > r, "Rotation " + turn + " at " + top + " got " + [r, g, b]);
      if (turn !== 180) assert.ok(ctx.getImageData(6, top + 20, 1, 1).data[1] > 230);
    }
  }
  const sideways = await unpack(file, { mode: "images", pdfTurns: { "1:-1": 90 } });
  const page = await loadImage(Buffer.from(sideways["OEBPS/p1.png"] || sideways["OEBPS/p1.jpg"]));
  assert.ok(page.width > page.height);
});

test("Preserve clipped text and distinguish thin dividers from ink crossing words", async () => {
  const { OPS } = await import("../../web/pdf/pdf.min.mjs");
  const { canReflowPage } = await import("../../web/pdf/text-page.mjs");
  const text = "This paragraph extends well beyond a short heading.";
  const page = { view: [0, 0, 120, 180] };
  const lines = [{ x: 10, y: 80, right: 110, size: 6, text }];
  const rule = (y) => [OPS.stroke, [[0, 10, y, 1, 110, y]], [10, y, 110, y]];
  const checkRule = (y) =>
    canReflowPage(
      page,
      {
        fnArray: [OPS.showText, OPS.constructPath],
        argsArray: [[[{ unicode: text }]], rule(y)],
      },
      lines,
    );
  assert.equal(checkRule(70), true);
  assert.equal(checkRule(80), false);

  const clipped = {
    fnArray: [OPS.clip, OPS.constructPath, OPS.showText],
    argsArray: [
      [],
      [OPS.endPath, [[0, 5, 5, 1, 50, 5, 1, 50, 105, 1, 5, 105, 4]], [5, 5, 50, 105]],
      [[{ unicode: text }]],
    ],
  };
  assert.equal(canReflowPage(page, clipped, lines), false);
  const art = [];
  assert.equal(canReflowPage(page, clipped, lines, null, art), true);
  assert.equal(art.length, 1);
  assert.ok(art[0][0] < 80 && art[0][1] > 80);
  assert.equal(canReflowPage(page, clipped, [{ ...lines[0], text: "Mismatch" }], null, []), false);
});
