// Run with Node 22+ and @napi-rs/canvas. Uses the bundled PDF.js worker.
const assert=require("node:assert/strict");
const {readFileSync}=require("node:fs");
const {createCanvas, DOMMatrix, ImageData, Path2D, loadImage}=require("@napi-rs/canvas");
Object.assign(globalThis,{DOMMatrix,ImageData,Path2D});

// Two drawings of a single embedded RGB image and a different page aspect ratio.
function fixture(stream="q 120 0 0 80 0 0 cm /Art Do Q\nq 120 0 0 80 0 100 cm /Art Do Q",links=false,second="",outline=false) {
  const rows = ("\u00ff\0\0".repeat(120*40)+"\0\0\u00ff".repeat(120*40));
  const font=readFileSync(require.resolve("../web/pdf/standard_fonts/LiberationSans-Regular.ttf"),"latin1");
  const annotation=links ? "/Annots [<< /Type /Annot /Subtype /Link /Rect [6 152 40 160] /Border [0 0 0] /Dest [3 0 R /Fit] >>] " : "";
  const shading=stream.includes("/Shade sh") ? "/Shading << /Shade << /ShadingType 2 /ColorSpace /DeviceRGB /Coords [10 70 100 70] "+
    "/Function << /FunctionType 2 /Domain [0 1] /C0 [0 0 0] /C1 [0 0 1] /N 1 >> /Extend [true true] >> >> " : "";
  const objects=[
    "<< /Type /Catalog /Pages 2 0 R >>",
    second ? "<< /Type /Pages /Kids [3 0 R 10 0 R] /Count 2 >>" : "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 120 180] "+annotation+
      "/Resources << "+shading+"/Font << /F 7 0 R >> /XObject << /Art 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /XObject /Subtype /Image /Width 120 /Height 80 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length "+rows.length+" >>\nstream\n"+rows+"\nendstream",
    "<< /Length "+stream.length+" >>\nstream\n"+stream+"\nendstream",
    "<< /Title (Test PDF) >>",
    "<< /Type /Font /Subtype /TrueType /BaseFont /LiberationSans /Encoding /WinAnsiEncoding /FontDescriptor 8 0 R >>",
    "<< /Type /FontDescriptor /FontName /LiberationSans /Flags 32 /FontBBox [-544 -303 1301 980] /Ascent 905 /Descent -212 /CapHeight 688 /StemV 90 /ItalicAngle 0 /FontFile2 9 0 R >>",
    "<< /Length "+font.length+" /Length1 "+font.length+" >>\nstream\n"+font+"\nendstream"
  ];
  if (second) objects.push(objects[2].replace("/Contents 5 0 R","/Contents 11 0 R"),
    "<< /Length "+second.length+" >>\nstream\n"+second+"\nendstream");
  if (outline) {
    assert.ok(second);
    objects[0]="<< /Type /Catalog /Pages 2 0 R /Outlines 12 0 R >>";
    objects.push("<< /Type /Outlines /First 13 0 R /Last 13 0 R /Count 3 >>",
      "<< /Title (Chapter 1) /Parent 12 0 R /Dest [3 0 R /Fit] /First 14 0 R /Last 15 0 R /Count 2 >>",
      "<< /Title (1.1. The long title) /Parent 13 0 R /Dest [3 0 R /Fit] /Next 15 0 R >>",
      "<< /Title (1.2. This & that) /Parent 13 0 R /Dest [3 0 R /Fit] /Prev 14 0 R >>");
  }
  const size=objects.length+1;
  let body="%PDF-1.5\n",xref="xref\n0 "+size+"\n0000000000 65535 f \n";
  objects.forEach((object,i)=>{
    xref+=String(body.length).padStart(10,"0")+" 00000 n \n";
    body+=(i+1)+" 0 obj\n"+object+"\nendobj\n";
  });
  body+=xref+"trailer\n<< /Size "+size+" /Root 1 0 R /Info 6 0 R >>\nstartxref\n"+body.length+"\n%%EOF\n";
  return new File([Buffer.from(body,"latin1")],"book.pdf",{type:"application/pdf"});
}
async function dims(blob) {
  const image=await loadImage(Buffer.from(await blob.arrayBuffer()));
  return [image.width,image.height];
}
(async()=>{
  const {joinLines}=await import("../web/pdf/word-breaks.mjs");
  const spellings=new Set(["книга-справочник","networking"]);
  for (const [left,right,result] of [
    ["крупнейшей инженер-","ной системой","крупнейшей инженерной системой"],
    ["коммута‐","торов","коммутаторов"],["но-","утбуки","ноутбуки"],["на-","столько","настолько"],
    ["веб-","камеры","веб-камеры"],["когда-","либо","когда-либо"],["кое-","кто","кое-кто"],
    ["по-","русски","по-русски"],["книга-","справочник","книга-справочник"],
    ["TCP-соединени-","ем","TCP-соединением"],["сервер-","ном","серверном"],
    ["ящи-","ка","ящика"],["net-","working","networking"],["end-","to-end","end-to-end"],
    ["Wi-","Fi","Wi-Fi"],["TCP-","соединение","TCP-соединение"],
    ["одна —","другая","одна — другая"],["сло\u00ad","во","слово"]
  ]) assert.equal(joinLines(left,right,spellings),result);
  const {scanChapters}=await import("../web/pdf/scan-chapters.mjs");
  let scanText;
  const scans=scanChapters({writeChapter:(_,title,body)=>scanText=body,destinations:new Map(),chapterStarts:new Map(),escape:s=>s});
  scans.add(1,{paragraphs:["Разные компью-"]});
  scans.add(2,{paragraphs:["теры и веб-"]});
  scans.add(3,{paragraphs:["камеры."]});
  scans.flush();
  assert.equal(scanText.replace(/<[^>]*>/g,""),"Разные компьютеры и веб-камеры.");
  assert.match(scanText,/id="p2"/);
  // Keep a sentence intact across a misaligned chapter bookmark, and
  // retain notes, superscripts and images in the correct reading order.
  const destinations=new Map(), redirects=new Map(), sections=[];
  const flow=scanChapters({writeChapter:(n,title,html)=>sections.push({n,title,html}),
    destinations,redirects,chapterStarts:new Map([[2,"Chapter 2. Protocols"]]),escape:s=>s});
  flow.add(1,{paragraphs:["A first passage about","Note text"],trailingNoteCount:1});
  flow.addBlocks(2,[{text:"networks2.",html:"networks<sup>2</sup>."}]);
  flow.addBlocks(3,[{heading:"Chapter 2",html:"<h2>Chapter 2</h2>"},{text:"The diagram",html:"The diagram"}]);
  flow.addBlocks(4,[{html:"<figure>image</figure>"},{text:"caption",html:"caption"}]);
  flow.addBlocks(5,[{html:"<pre>code</pre>"}]);
  flow.flush();
  assert.deepEqual(sections.map(s=>s.n),[1,3]);
  assert.equal(redirects.get(2),3);
  assert.equal(destinations.get(3),"p3.xhtml");
  assert.equal(destinations.get(4),"p3.xhtml#p4");
  assert.match(sections[0].html,/about <span id="p2"><\/span>networks<sup>2<\/sup>\.<\/p>\s*<aside.*Note text/);
  assert.match(sections[1].html,/diagram<\/p>\s*<figure id="p4">image<\/figure>\s*<p dir="auto">caption<\/p>\s*<pre id="p5">code/);
  // Count UTF-8 bytes, preserve continuations and link directly to
  // chapters, even when the heading starts partway through a PDF page.
  const chapters=[], pageMap=new Map();
  const chunks=scanChapters({writeChapter:(n,title,html)=>chapters.push({n,html}),
    destinations:pageMap,chapterStarts:new Map(),escape:s=>s});
  const prose=text=>({text,html:text});
  const sub={id:7,depth:1}, inner={id:8,depth:2};
  chunks.addBlocks(1,[prose("Пример ".repeat(3400)+"завер-")]);
  chunks.addBlocks(2,[prose("шается."),prose("Следующий абзац.")]);
  chunks.addBlocks(3,[prose("Текст ".repeat(1600)+"конец."),
    {heading:"Раздел",section:sub,html:"<h2>Раздел</h2>"},prose("Введение.")]);
  chunks.addBlocks(4,[{heading:"Подраздел",section:inner,html:"<h3>Подраздел</h3>"},prose("Пример.")]);
  chunks.flush();
  assert.deepEqual(chapters.map(p=>p.n),[1,3,"3-1"]);
  assert.match(chapters[0].html,/завершается\./);
  assert.equal(pageMap.get(2),"p1.xhtml#p2");
  assert.equal(pageMap.get(3),"p3.xhtml");
  assert.equal(sub.href,"p3-1.xhtml");
  assert.equal(inner.href,"p3-1.xhtml#p4");
  assert.equal(inner.href,pageMap.get(4));
  assert.match(chapters[2].html,/<h3 id="p4">Подраздел<\/h3>/);
  chunks.addBlocks(5,[prose("Продолжение ".repeat(2300)+"начи-")]);
  chunks.addBlocks(6,[prose("нается здесь."),prose("Новая мысль.")]);
  chunks.flush();
  assert.deepEqual(chapters.slice(3).map(p=>p.n),[5,"6-1"]);
  assert.match(chapters[3].html,/начинается здесь\.<\/p>$/);
  assert.match(chapters[4].html,/Новая мысль\./);
  chunks.addBlocks(7,[prose("Сноска*."),prose("Материал ".repeat(3000)),
    prose("Заключение.")],{notes:["* Примечание."]});
  chunks.flush();
  assert.equal(chapters.length,6);
  assert.match(chapters.at(-1).html,/href="#note-7-1"[\s\S]*id="note-7-1"[\s\S]*href="#call-7-1"/);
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
  const pair=fixture(line(40,"A networking book about net-"),false,line(143,"working and communication."));
  const rejoined=await unpack(pair,{mode:"text"});
  const read=(zip,file)=>Buffer.from(zip["OEBPS/"+file]).toString();
  assert.equal(rejoined["OEBPS/p2.xhtml"],undefined);
  assert.match(read(rejoined,"p1.xhtml").replace(/<[^>]*>/g,""),/book about networking and communication/);
  assert.equal(read(rejoined,"book.opf").match(/<itemref /g).length,1);
  assert.match(read(rejoined,"nav.xhtml"),/href="p1.xhtml#p2"/);
  assert.match(read(rejoined,"p1.xhtml"),/id="p2"/);
  assert.match(read(rejoined,"toc.ncx"),/src="p1.xhtml#p2"/);
  // Three bookmarks point to the same wrong page. Match actual headings
  // and compare the printed contents with both reader navigation formats.
  const printed=[line(160,"Contents"),line(145,"Chapter 1 ............ 1"),
    line(136,"1.1. The long"),line(129,"title ........... 1"),line(120,"1.2. This & that . . . . 1")].join("\n");
  const headings=[line(160,"Chapter 1"),line(140,"1.1. The long title"),line(130,"First paragraph."),
    line(90,"1.2. This & that"),line(78,"Second paragraph.")].join("\n");
  const withOutline=await unpack(fixture(printed,false,headings,true),{mode:"text",title:"My & Your Book"});
  const nav=read(withOutline,"nav.xhtml"), ncx=read(withOutline,"toc.ncx"), front=read(withOutline,"p1.xhtml");
  const labels=["Chapter 1","1.1. The long title","1.2. This &amp; that"];
  const targets=["p2.xhtml","p2.xhtml#s2","p2.xhtml#s3"];
  for (const contents of [front,nav]) {
    assert.deepEqual(Array.from(contents.matchAll(/<a href="([^"]+)">([^<]+)<\/a>/g),m=>m.slice(1)),
      targets.map((href,i)=>[href,labels[i]]));
  }
  assert.doesNotMatch(front,/pf-contents-|\.\.\./);
  assert.match(nav,/Chapter 1<\/a><ol><li>/);
  assert.match(ncx,/<docTitle><text>My &amp; Your Book<\/text>/);
  assert.match(ncx,/name="dtb:depth" content="2"/);
  assert.deepEqual(Array.from(ncx.matchAll(/<content src="([^"]+)"/g),m=>m[1]),targets);
  assert.match(read(withOutline,"book.opf"),/<spine toc="ncx">/);
  const targetBody=read(withOutline,"p2.xhtml");
  assert.ok(targetBody.includes('<body><h1 dir="auto">Chapter 1</h1>'));
  for (const i of [1,2]) assert.ok(targetBody.includes('<h2 id="s'+(i+1)+'" dir="auto">'+labels[i]+'</h2>'));
  const twoParas=fixture(line(30,"What does a protocol do?"),false,line(153,"A human analogy."));
  for (const mode of ["text","auto"]) {
    const paragraphs=await unpack(twoParas,{mode});
    const chapter=read(paragraphs,"p1.xhtml");
    assert.match(chapter,/protocol do\?<\/p>\s*<p[^>]*>A human analogy\./);
    assert.doesNotMatch(chapter,/pagebreak|page-break|break-before/);
    assert.equal(paragraphs["OEBPS/p2.xhtml"],undefined);
  }
  const pictures=await unpack(twoParas,{mode:"images"});
  assert.match(read(pictures,"p2.xhtml"),/viewport/);
  assert.equal(read(pictures,"book.opf").match(/<itemref /g).length,2);
  const before=line(155,"Readable first paragraph with a link.");
  const after=line(24,"Another paragraph after the drawing.");
  // The printed folio and its long rule can precede the body in paint order.
  // Links force the same mixed-page path as a real illustrated textbook.
  const footer="q 0.4 w 6 12 m 114 12 l S Q";
  const header="q 0.4 w 6 166 m 114 166 l S Q";
  const folio=line(7,"1");
  for (const links of [false,true]) {
    const page=fixture([header,line(169,"Running head"),footer,folio,before,after].join("\n"),links);
    const cleaned=await unpack(page,{mode:"text"});
    const body=Buffer.from(cleaned["OEBPS/p1.xhtml"]).toString().split("<body>")[1];
    assert.match(body,/Readable first/);
    assert.match(body,/Another paragraph/);
    assert.doesNotMatch(body,/Running head|>1<|<img /);
  }
  const plate=fixture([footer,folio,before,"q 90 0 0 60 15 22 cm /Art Do Q"].join("\n"),true);
  const withArt=await unpack(plate,{mode:"text"});
  const html=Buffer.from(withArt["OEBPS/p1.xhtml"]).toString();
  assert.match(html,/Readable first/);
  const art=await loadImage(Buffer.from(withArt["OEBPS/"+html.match(/src="([^"]+)"/)[1]]));
  const ctx=createCanvas(art.width,art.height).getContext("2d");
  ctx.drawImage(art,0,0);
  const bottomInk=()=>ctx.getImageData(0,art.height-Math.round(art.width*15/120),art.width,Math.round(art.width*15/120)).data;
  assert.ok(!bottomInk().some(v=>v<230),"Footer leaked into the final figure");
  assert.ok(ctx.getImageData(art.width/2,art.height-art.width*35/120,1,1).data[0]<80,"Missing figure");
  const note=await unpack(fixture([before,after,"6 17 m 32 17 l S",line(9,"1 Footnote text.")].join("\n"),true),{mode:"text"});
  const noteText=Buffer.from(note["OEBPS/p1.xhtml"]).toString();
  assert.match(noteText,/1 Footnote text/);
  assert.match(noteText,/<img /);
  // A small reference painted above the baseline must not turn the
  // containing line into a figure, even between halves of a word.
  const reference=[line(150,"A networking book about net-"),line(143,"working with the Internet\\)"),
    "BT /F 3 Tf 61.86 144.5 Td (238) Tj ET", "BT /F 5 Tf 66.87 143 Td (. More text.) Tj ET",
    line(136,"The rest of the paragraph continues.")].join("\n");
  for (const links of [false,true]) {
    const pages=await unpack(fixture(reference,links),{mode:"text"});
    const text=Buffer.from(pages["OEBPS/p1.xhtml"]).toString();
    assert.match(text,/about networking with the Internet\)<sup>238<\/sup>\. More text\. The rest/);
    assert.doesNotMatch(text,/<img /);
  }
  // Resolve citations after spine merging. An ordinary numbered exercise
  // must not become a destination, even with an identical label.
  const list=[line(155,"References"),line(137,"237. Previous reference."),
    line(129,"238. Internet Engineering Task Force"),
    "BT /F 5 Tf 15 122 Td (www.ietf.org/query?id=7) Tj ET"].join("\n");
  const paired=await unpack(fixture(reference,false,list),{mode:"text"});
  const linked=read(paired,"p1.xhtml");
  assert.match(linked,/<sup><a id="cite-238-1" epub:type="biblioref" href="p1.xhtml#bib-2-238">238<\/a><\/sup>/);
  assert.match(linked,/<span id="bib-2-238">238\. Internet Engineering Task Force www.ietf.org\/query\?id=7<\/span> <a epub:type="backlink" href="p1.xhtml#cite-238-1">↩<\/a>/);
  // The raised group can be one PDF string or split across a line break.
  // Each printed number must have its own destination and return link.
  const sources=[line(155,"References"),line(137,"255. First published source."),line(129,"256. Second published source.")].join("\n");
  const raised=(x,y,s)=>"BT /F 3 Tf "+x+" "+y+" Td ("+s+") Tj ET";
  const lead=[line(150,"A networking book about net-"),line(143,"working with the Internet\\)")];
  for (const links of [false,true]) {
    for (const [runs,label] of [
      [[raised(61.86,144.5,"255\\226256")],"255–256"],
      [[raised(61.86,144.5,"255, 256")],"255, 256"],
      [[raised(61.86,144.5,"255;256")],"255;256"],
      [[raised(61.86,144.5,"255,"),raised(6,137.5,"256")],"255, 256"]
    ]) {
      const wrap=runs.length>1;
      const stream=[...lead,...runs,wrap ? "BT /F 5 Tf 11 136 Td (. More text.) Tj ET" :
        "BT /F 5 Tf "+(label.includes(";") ? 72.7 : 73.56)+" 143 Td (. More text.) Tj ET",line(wrap ? 129 : 136,"The rest of the paragraph continues.")].join("\n");
      const result=read(await unpack(fixture(stream,links,sources),{mode:"text"}),"p1.xhtml");
      assert.doesNotMatch(result,/<img /);
      assert.ok(result.replace(/<\/?a\b[^>]*>/g,"").includes("networking with the Internet)<sup>"+label+"</sup>. More text. The rest"),label+" "+result);
      for (const num of [255,256]) {
        assert.ok(result.includes('href="p1.xhtml#bib-2-'+num+'">'+num+'</a>'),label+" "+links+" "+result);
        assert.ok(result.includes('href="p1.xhtml#cite-'+num+'-1"'));
      }
    }
  }
  const exercise=await unpack(fixture(reference,false,list.replace("References","Exercises")),{mode:"text"});
  assert.doesNotMatch(read(exercise,"p1.xhtml"),/biblioref|backlink/);
  const withGradient=async clip=>read(await unpack(fixture([...lead,raised(61.86,144.5,"255, 256"),
    "q "+clip+" /Shade sh Q",after].join("\n"),false,sources),{mode:"text"}),"p1.xhtml");
  const clipped=await withGradient("10 60 100 45 re W n");
  assert.match(clipped,/bib-2-255.*bib-2-256.*<\/sup><\/p>\s*<figure.*<img /);
  assert.match(clipped,/Another paragraph after the drawing/);
  assert.doesNotMatch(await withGradient(""),/biblioref|networking/);
  const {bibliography,markEntries}=await import("../web/pdf/references.mjs");
  const rows=["1. Author. Title.","2000. www.example.org","2. Next author."].map((text,i)=>({text,x:i===1 ? 25 : 8,size:9}));
  assert.equal(markEntries(rows,"Список литературы"),3);
  assert.deepEqual(rows.map(r=>r.entry),[1,undefined,2]);
  for (const duplicate of [true,false]) {
    const book=bibliography(), files={};
    for (const [n,body] of [[1,"<sup>8</sup> and <sup>8</sup> and <sup>9</sup>"],
        [7,'<span id="bib-7-8">8. Example</span>'],[9,duplicate ? '<span id="bib-9-8">8. Another list</span>' : ""]]) {
      book.record(n,body);
      files["OEBPS/p"+n+".xhtml"]=Buffer.from(body);
    }
    book.link(files);
    assert.match(read(files,"p1.xhtml"),/<sup>9<\/sup>/);
    if (duplicate) assert.doesNotMatch(read(files,"p1.xhtml"),/biblioref/);
    else {
      assert.equal(read(files,"p1.xhtml").match(/href="p7.xhtml#bib-7-8"/g).length,2);
      assert.match(read(files,"p7.xhtml"),/href="p1.xhtml#cite-8-1".*href="p1.xhtml#cite-8-2"/);
    }
  }
  const star=await unpack(fixture([line(125,"A term* in the running text."),line(117,"And the next line."),
    "BT /F 4 Tf 6 26 Td (* Editor's note.) Tj ET"].join("\n")),{mode:"text"});
  assert.match(read(star,"p1.xhtml"),/term<sup><a epub:type="noteref" id="call-1-1" href="#note-1-1">\*<\/a><\/sup>/);
  assert.match(read(star,"p1.xhtml"),/<aside epub:type="footnote" id="note-1-1">.*href="#call-1-1"/);
  const power=fixture([before,line(82,"Keep the unit 10"),"BT /F 3 Tf 42.42 83.5 Td (2) Tj ET",after].join("\n"),true);
  const equation=Buffer.from((await unpack(power,{mode:"text"}))["OEBPS/p1.xhtml"]).toString();
  assert.match(equation,/<img /);
  assert.doesNotMatch(equation,/102|<sup>/);
  const fractional=fixture([before,line(82,"Keep the unit 10"),raised(42.42,83.5,"2,3"),after].join("\n"),true);
  assert.doesNotMatch(read(await unpack(fractional,{mode:"text"}),"p1.xhtml"),/<sup>/);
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
