// Run with Node 22+ and @napi-rs/canvas. Uses the bundled PDF.js worker.
const assert=require("node:assert/strict");
const {readFileSync}=require("node:fs");
const {createCanvas, DOMMatrix, ImageData, Path2D, loadImage}=require("@napi-rs/canvas");
Object.assign(globalThis,{DOMMatrix,ImageData,Path2D});

// Two drawings of a single embedded RGB image and a different page aspect ratio.
function fixture(stream="q 120 0 0 80 0 0 cm /Art Do Q\nq 120 0 0 80 0 100 cm /Art Do Q",links=false) {
  const rows = ("\u00ff\0\0".repeat(120*40)+"\0\0\u00ff".repeat(120*40));
  const font=readFileSync(require.resolve("../web/pdf/standard_fonts/LiberationSans-Regular.ttf"),"latin1");
  const annotation=links ? "/Annots [<< /Type /Annot /Subtype /Link /Rect [6 152 40 160] /Border [0 0 0] /Dest [3 0 R /Fit] >>] " : "";
  const objects=[
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 120 180] "+annotation+
      "/Resources << /Font << /F 7 0 R >> /XObject << /Art 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /XObject /Subtype /Image /Width 120 /Height 80 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length "+rows.length+" >>\nstream\n"+rows+"\nendstream",
    "<< /Length "+stream.length+" >>\nstream\n"+stream+"\nendstream",
    "<< /Title (Test PDF) >>",
    "<< /Type /Font /Subtype /TrueType /BaseFont /LiberationSans /Encoding /WinAnsiEncoding /FontDescriptor 8 0 R >>",
    "<< /Type /FontDescriptor /FontName /LiberationSans /Flags 32 /FontBBox [-544 -303 1301 980] /Ascent 905 /Descent -212 /CapHeight 688 /StemV 90 /ItalicAngle 0 /FontFile2 9 0 R >>",
    "<< /Length "+font.length+" /Length1 "+font.length+" >>\nstream\n"+font+"\nendstream"
  ];
  let body="%PDF-1.5\n",xref="xref\n0 10\n0000000000 65535 f \n";
  objects.forEach((object,i)=>{
    xref+=String(body.length).padStart(10,"0")+" 00000 n \n";
    body+=(i+1)+" 0 obj\n"+object+"\nendobj\n";
  });
  body+=xref+"trailer\n<< /Size 10 /Root 1 0 R /Info 6 0 R >>\nstartxref\n"+body.length+"\n%%EOF\n";
  return new File([Buffer.from(body,"latin1")],"book.pdf",{type:"application/pdf"});
}
async function dims(blob) {
  const image=await loadImage(Buffer.from(await blob.arrayBuffer()));
  return [image.width,image.height];
}
(async()=>{
  const {openPdfPreview}=await import("../web/pdf/preview.mjs");
  const {convert}=await import("../web/pdf/prepare.mjs");
  globalThis.document={createElement(tag){
    assert.equal(tag,"canvas");
    const c=createCanvas(8,8);
    c.toBlob=(cb,mime,q)=>cb(new Blob([mime==="image/png"?c.encodeSync("png"):c.encodeSync("jpeg",Math.round(q*100))],{type:mime}));
    return c;
  }};
  const file=fixture(), doc=await openPdfPreview(file);
  try {
    assert.equal(doc.count,1);
    assert.equal(doc.metadata.title,"Test PDF");
    const first=await doc.render(1,-1);
    assert.equal(first.photos,1);
    assert.deepEqual(await dims(first.thumb),[280,420]);
    assert.deepEqual(await dims((await doc.render(1,0)).thumb),[120,80]);
  } finally { await doc.close(); }
  for (const [photo,expected] of [[0,[80,120]],[-1,[1872,1248]]]) {
    let cover;
    const epub=await convert(file,{mode:"images",coverItem:{number:1,photo,angle:90},onCover(f){cover=f;}});
    assert.equal(cover.type,"image/jpeg");
    assert.deepEqual(await dims(cover),expected);
    assert.equal(epub.type,"application/epub+zip");
    assert.ok(epub.size>500);
  }
  const {unzipSync}=await import("../web/pdf/zip.mjs");
  async function unpack(file,opts) {
    const epub=await convert(file,opts);
    return unzipSync(new Uint8Array(await epub.arrayBuffer()));
  }
  for (const turn of [90,180,270]) {
    const saved=await unpack(file,{mode:"text",pdfTurns:{"1:0":turn}});
    const art=await loadImage(Buffer.from(saved["OEBPS/p1.png"]||saved["OEBPS/p1.jpg"]));
    const ctx=createCanvas(120,180).getContext("2d");
    ctx.drawImage(art,0,0,120,180);
    for (const top of [0,100]) {
      const [r,g,b]=ctx.getImageData(43,top+20,1,1).data;
      assert.ok(turn===270 ? r>b : b>r,"Rotation "+turn+" at "+top+" got "+[r,g,b]);
      if (turn!==180) assert.ok(ctx.getImageData(6,top+20,1,1).data[1]>230);
    }
  }
  const sideways=await unpack(file,{mode:"images",pdfTurns:{"1:-1":90}});
  const page=await loadImage(Buffer.from(sideways["OEBPS/p1.png"]||sideways["OEBPS/p1.jpg"]));
  assert.ok(page.width>page.height);
  const line=(y,text)=>'BT /F 5 Tf 6 '+y+' Td ('+text+') Tj ET';
  const before=line(155,"Readable first paragraph with a link.");
  const after=line(24,"Another paragraph after the drawing.");
  const mixed=fixture([before,"q 10 66 90 60 re W n 12 72 80 44 re S Q",line(93,"x = 2"),after].join("\n"),true);
  let stats;
  const parts=await unpack(mixed,{mode:"text",onResult:s=>stats=s});
  assert.equal(stats.fragmentPages,1);
  assert.equal(stats.textPages,1);
  assert.equal(stats.ocrPages+stats.imagePages+stats.illustratedPages,0);
  const chapter=Buffer.from(parts["OEBPS/p1.xhtml"]).toString();
  assert.match(chapter,/Readable first[^<]*<\/p>\s*<figure.*<\/figure>\s*<p[^>]*>Another paragraph/);
  assert.doesNotMatch(chapter,/x = 2/);
  assert.equal(chapter.match(/<img /g).length,1);
  const src=chapter.match(/src="([^"]+)"/)[1];
  const fragment=await loadImage(Buffer.from(parts["OEBPS/"+src]));
  assert.ok(fragment.height<fragment.width,"A fragment should not repeat the whole page");
  for (const hidden of ["q 1 g "+line(80,"Masked words")+" Q","q 0 0 20 20 re W n "+line(80,"Clipped words")+" Q",
      "BT /F 5 Tf 3 Tr 6 80 Td (Hidden words) Tj ET"]) {
    const book=await unpack(fixture([before,hidden,after].join("\n"),true),{mode:"text"});
    assert.doesNotMatch(Buffer.from(book["OEBPS/p1.xhtml"]).toString(),/Masked|Clipped|Hidden/);
  }
  const untouched=await unpack(mixed,{mode:"images"});
  assert.doesNotMatch(Buffer.from(untouched["OEBPS/p1.xhtml"]).toString(),/Readable first/);
  const linkOnly=await unpack(fixture([before,after].join("\n"),true),{mode:"text"});
  assert.doesNotMatch(Buffer.from(linkOnly["OEBPS/p1.xhtml"]).toString(),/<img /);
  console.log("PDF previews, cover and content rotations, reflow, image regions and hidden text passed");
})().catch(e=>{console.error(e);process.exitCode=1;});
