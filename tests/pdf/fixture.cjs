const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { createCanvas, DOMMatrix, ImageData, Path2D, loadImage } = require("@napi-rs/canvas");
Object.assign(globalThis, { DOMMatrix, ImageData, Path2D });

// Two drawings of a single embedded RGB image and a different page aspect ratio.
function fixture(
  stream = "q 120 0 0 80 0 0 cm /Art Do Q\nq 120 0 0 80 0 100 cm /Art Do Q",
  links = false,
  second = "",
  outline = false,
) {
  const rows = "\u00ff\0\0".repeat(120 * 40) + "\0\0\u00ff".repeat(120 * 40);
  const font = readFileSync(
    require.resolve("../../web/pdf/standard_fonts/LiberationSans-Regular.ttf"),
    "latin1",
  );
  const annotation = links
    ? "/Annots [<< /Type /Annot /Subtype /Link /Rect [6 152 40 160] /Border [0 0 0] /Dest [3 0 R /Fit] >>] "
    : "";
  const shading = stream.includes("/Shade sh")
    ? "/Shading << /Shade << /ShadingType 2 /ColorSpace /DeviceRGB /Coords [10 70 100 70] " +
      "/Function << /FunctionType 2 /Domain [0 1] /C0 [0 0 0] /C1 [0 0 1] /N 1 >> /Extend [true true] >> >> "
    : "";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    second ? "<< /Type /Pages /Kids [3 0 R 10 0 R] /Count 2 >>" : "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 120 180] " +
      annotation +
      "/Resources << " +
      shading +
      "/Font << /F 7 0 R >> /XObject << /Art 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /XObject /Subtype /Image /Width 120 /Height 80 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length " +
      rows.length +
      " >>\nstream\n" +
      rows +
      "\nendstream",
    "<< /Length " + stream.length + " >>\nstream\n" + stream + "\nendstream",
    "<< /Title (Test PDF) >>",
    "<< /Type /Font /Subtype /TrueType /BaseFont /LiberationSans /Encoding /WinAnsiEncoding /FontDescriptor 8 0 R >>",
    "<< /Type /FontDescriptor /FontName /LiberationSans /Flags 32 /FontBBox [-544 -303 1301 980] /Ascent 905 /Descent -212 /CapHeight 688 /StemV 90 /ItalicAngle 0 /FontFile2 9 0 R >>",
    "<< /Length " + font.length + " /Length1 " + font.length + " >>\nstream\n" + font + "\nendstream",
  ];
  if (second)
    objects.push(
      objects[2].replace("/Contents 5 0 R", "/Contents 11 0 R"),
      "<< /Length " + second.length + " >>\nstream\n" + second + "\nendstream",
    );
  if (outline) {
    assert.ok(second);
    objects[0] = "<< /Type /Catalog /Pages 2 0 R /Outlines 12 0 R >>";
    objects.push(
      "<< /Type /Outlines /First 13 0 R /Last 13 0 R /Count 3 >>",
      "<< /Title (Chapter 1) /Parent 12 0 R /Dest [3 0 R /Fit] /First 14 0 R /Last 15 0 R /Count 2 >>",
      "<< /Title (1.1. The long title) /Parent 13 0 R /Dest [3 0 R /Fit] /Next 15 0 R >>",
      "<< /Title (1.2. This & that) /Parent 13 0 R /Dest [3 0 R /Fit] /Prev 14 0 R >>",
    );
  }
  if (stream.includes("/Rule Do")) {
    const form = "q 0.4 w 6 166 m 114 166 l S Q";
    objects[2] = objects[2].replace("/Art 4 0 R", "/Art 4 0 R /Rule " + (objects.length + 1) + " 0 R");
    objects.push(
      "<< /Type /XObject /Subtype /Form /BBox [0 0 120 180] /Matrix [1 0 0 1 0 0] /Length " +
        form.length +
        " >>\nstream\n" +
        form +
        "\nendstream",
    );
  }
  const size = objects.length + 1;
  let body = "%PDF-1.5\n",
    xref = "xref\n0 " + size + "\n0000000000 65535 f \n";
  objects.forEach((object, i) => {
    xref += String(body.length).padStart(10, "0") + " 00000 n \n";
    body += i + 1 + " 0 obj\n" + object + "\nendobj\n";
  });
  body +=
    xref +
    "trailer\n<< /Size " +
    size +
    " /Root 1 0 R /Info 6 0 R >>\nstartxref\n" +
    body.length +
    "\n%%EOF\n";
  return new File([Buffer.from(body, "latin1")], "book.pdf", { type: "application/pdf" });
}
async function dims(blob) {
  const image = await loadImage(Buffer.from(await blob.arrayBuffer()));
  return [image.width, image.height];
}

globalThis.document = {
  createElement(tag) {
    assert.equal(tag, "canvas");
    const c = createCanvas(8, 8);
    c.toBlob = (cb, mime, q) =>
      cb(
        new Blob([mime === "image/png" ? c.encodeSync("png") : c.encodeSync("jpeg", Math.round(q * 100))], {
          type: mime,
        }),
      );
    return c;
  },
};

async function unpack(file, opts) {
  const { convert } = await import("../../web/pdf/prepare.mjs");
  const { unzipSync } = await import("../../web/pdf/zip.mjs");
  const epub = await convert(file, opts);
  return unzipSync(new Uint8Array(await epub.arrayBuffer()));
}
const line = (y, text) => "BT /F 5 Tf 6 " + y + " Td (" + text + ") Tj ET";
const read = (zip, file) => Buffer.from(zip["OEBPS/" + file]).toString();
const before = line(155, "Readable first paragraph with a link.");
const after = line(24, "Another paragraph after the drawing.");
const raised = (x, y, s) => "BT /F 3 Tf " + x + " " + y + " Td (" + s + ") Tj ET";

module.exports = { fixture, dims, unpack, line, read, raised, before, after };
