// Run with Node 22+ and @napi-rs/canvas. Uses the bundled PDF.js worker.
const assert=require("node:assert/strict");
const {createCanvas, DOMMatrix, ImageData, Path2D, loadImage}=require("@napi-rs/canvas");
Object.assign(globalThis,{DOMMatrix,ImageData,Path2D});

// Two drawings of a single embedded RGB image and a different page aspect ratio.
function fixture() {
  const stream= "q 120 0 0 80 0 0 cm /Art Do Q\nq 120 0 0 80 0 100 cm /Art Do Q";
  const rows = ("\u00ff\0\0".repeat(120*40)+"\0\0\u00ff".repeat(120*40));
  const objects=[
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 120 180] /Resources << /XObject << /Art 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /XObject /Subtype /Image /Width 120 /Height 80 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length "+rows.length+" >>\nstream\n"+rows+"\nendstream",
    "<< /Length "+stream.length+" >>\nstream\n"+stream+"\nendstream",
    "<< /Title (Test PDF) >>"
  ];
  let body="%PDF-1.5\n",xref="xref\n0 7\n0000000000 65535 f \n";
  objects.forEach((object,i)=>{
    xref+=String(body.length).padStart(10,"0")+" 00000 n \n";
    body+=(i+1)+" 0 obj\n"+object+"\nendobj\n";
  });
  body+=xref+"trailer\n<< /Size 7 /Root 1 0 R /Info 6 0 R >>\nstartxref\n"+body.length+"\n%%EOF\n";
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
  console.log("Local PDF preview, image extraction and both rotated cover exports passed");
})().catch(e=>{console.error(e);process.exitCode=1;});
