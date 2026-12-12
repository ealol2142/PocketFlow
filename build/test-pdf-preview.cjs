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
  if (stream.includes("/Rule Do")) {
    const form="q 0.4 w 6 166 m 114 166 l S Q";
    objects[2]=objects[2].replace("/Art 4 0 R","/Art 4 0 R /Rule "+(objects.length+1)+" 0 R");
    objects.push("<< /Type /XObject /Subtype /Form /BBox [0 0 120 180] /Matrix [1 0 0 1 0 0] /Length "+form.length+" >>\nstream\n"+form+"\nendstream");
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
  assert.match(chapters.at(-1).html,/href="notes.xhtml#note-7-1">\[1\]/);
  assert.doesNotMatch(chapters.at(-1).html,/Примечание\.|<aside/);
  assert.match(chunks.noteFiles[0].blocks.join(""),/id="note-7-1".*href="p7.xhtml#call-7-1".*Примечание\./);
  chunks.add(8,{paragraphs:["Доходность 5% *. Риск **. Следующее предложение.",
    "* Первая.", "** Вторая."],trailingNoteCount:2});
  chunks.flush();
  assert.match(chapters.at(-1).html,/5%<sup>.*\[2\].*Риск<sup>.*\[3\]/);
  assert.doesNotMatch(chapters.at(-1).html,/Первая|Вторая/);
  assert.match(chunks.noteFiles[0].blocks.join(""),/p8.xhtml#call-8-2/);
  // A second star within a word broken by OCR must not consume a note.
  chunks.add(9,{paragraphs:["Об* наружен факт*.","* Подробнее."],trailingNoteCount:1});
  chunks.add(10,{paragraphs:["Lost marker.","* Комментарий. — Примеч. ред."],trailingNoteCount:1});
  chunks.add(11,{paragraphs:["Chart.","* Period covered."],trailingNoteCount:1});
  chunks.flush();
  assert.match(chapters.at(-1).html,/факт<sup>.*#note-9-1/);
  assert.match(chapters.at(-1).html,/Lost marker\. <sup>.*#note-10-1/);
  assert.match(chapters.at(-1).html,/<aside.*Period covered\./);
  assert.doesNotMatch(chapters.at(-1).html,/note-11-1/);
  assert.match(chunks.noteFiles[0].blocks.join(""),/p9.xhtml#call-10-1/);
  // Split long sets of endnotes without changing the numbering or the
  // chapter used by the return link, even across a page continuation.
  chunks.add(12,{paragraphs:["A word* and","* "+"note ".repeat(6000)],trailingNoteCount:1});
  chunks.add(13,{paragraphs:["another word*.","* "+"more ".repeat(3000)],trailingNoteCount:1});
  chunks.flush();
  assert.match(chapters.at(-1).html,/href="notes2.xhtml#note-13-1">\[7\]/);
  assert.match(chunks.noteFiles[1].blocks[0],/href="p12.xhtml#call-13-1"/);
  // Tagged scans use semantic paragraphs, not the underlying OCR glyphs.
  // A second page of contents and two headings on the same page must work.
  const {bookContents}=await import("../web/pdf/contents.mjs");
  {
    const {contentsBlock}=await import("../web/pdf/contents.mjs");
    const menu=await bookContents({numPages:8,getOutline:async()=>[
      {title:"Chapter 5. Storage",dest:[1]}, {title:"File systems",dest:[2]},
      {title:"Summary",dest:[3]},{title:"Summary",dest:[7]}
    ]},new Map(),s=>s);
    const printed=[{text:"Contents"},{text:"Summary ... 5"},{text:"Summary ... 6"}];
    menu.mark(1,printed);
    assert.equal(printed[1].contentsRow.entry.page,4);
    assert.equal(printed[2].contentsRow,undefined);
    const heading=[{text:"5",size:70,code:"5"},{text:"Storage",size:22}];
    menu.mark(2,heading);
    assert.equal(contentsBlock(heading,0,s=>s).heading,"Chapter 5. Storage");
    heading[0].size=12;
    assert.equal(contentsBlock(heading,0,s=>s),undefined);
    const call={text:"File systems1",refs:new Map([[{str:"1"},12]])};
    const lines=[call,{text:"Body text"},{text:"1 More detail",noteMarker:{str:"1"}}];
    menu.mark(3,lines.slice(0,2));
    assert.equal(call.sectionHeading,undefined);
    menu.mark(3,lines);
    const block=contentsBlock(lines,0,s=>s);
    assert.equal(block.heading,"File systems");
    assert.match(block.html,/File systems<sup>1<\/sup>/);
  }
  {
    const starts=new Map(), files={}, targets=new Map();
    const menu=await bookContents({numPages:4,getOutline:async()=>[
      {title:"Chapter 1",dest:[1]},{title:"First steps",dest:[1]},
      {title:"Chapter 2",dest:[2]},{title:"Examples",dest:[2]},
      {title:"Original title",dest:[3]}
    ]},starts,s=>s);
    assert.deepEqual([...starts].slice(0,2),[[2,"Chapter 1. First steps"],[3,"Chapter 2. Examples"]]);
    const flow=scanChapters({contents:menu,chapterStarts:starts,destinations:targets,escape:s=>s,
      writeChapter:(n,t,html)=>files["OEBPS/p"+n+".xhtml"]=Buffer.from(html)});
    flow.add(1,{paragraphs:["Contents","Chapter 1. First steps ... 2","Chapter 2. Examples ... 3",
      "Updated Updated edition ... 4"]});
    flow.add(2,{paragraphs:["Chapter 1. First steps","Text."]});
    flow.add(3,{paragraphs:["Chapter 2. Examples","Text."]});
    flow.add(4,{paragraphs:["Updated edition","More text."]});
    flow.flush();
    menu.finish(files,targets,new Map(),"test","Title");
    const printed=Buffer.from(files["OEBPS/p1.xhtml"]).toString();
    assert.equal(printed.match(/<a href=/g)?.length,3);
    assert.match(printed,/>Updated edition<\/a>/);
  }
  {
    const {pageNotes}=await import("../web/pdf/references.mjs");
    const blocks=[{text:"Paragraph1",html:"Paragraph<sup>1</sup>"},
      ...["1 First note","2 Second note"].map(text=>({text,html:text,note:true,raisedNote:true}))];
    const unpaired=pageNotes(8,blocks,[],s=>s,id=>"["+id+"]");
    assert.equal(blocks[0].html,"Paragraph[8-1]");
    assert.equal(unpaired.length,1);
    assert.match(unpaired[0],/<aside .*2 Second note/);
  }
  // A PDF assembled from files may have a duplicate bookmark folder,
  // a cover placeholder and the entire book under a production filename.
  const assembled=new Map();
  await bookContents({numPages:7,getOutline:async()=>[
    {title:"Personal",items:[{title:"Examples",dest:[4]}]},
    {title:"Artwork",dest:[0]},
    {title:"inside_v2.pdf",dest:[1],items:[{title:"Intro",dest:[2]},
      {title:"Examples",dest:[4]},{title:"Index",dest:[6]}]}
  ]},assembled,s=>s);
  assert.deepEqual([...assembled],[[3,"Intro"],[5,"Examples"],[7,"Index"]]);
  const wrappedStarts=new Map(), wrappedFiles={}, wrappedDests=new Map();
  const wrappedMenu=await bookContents({numPages:5,getOutline:async()=>[
    {title:"1.1 Starting here",dest:[2]},{title:"1.2 A title which crosses the page",dest:[3]},
    {title:"1.3 Final section",dest:[4]}]},wrappedStarts,s=>s);
  const across=scanChapters({contents:wrappedMenu,chapterStarts:wrappedStarts,destinations:wrappedDests,escape:s=>s,
    writeChapter:(n,t,html)=>wrappedFiles["OEBPS/p"+n+".xhtml"]=Buffer.from(html)});
  across.add(1,{paragraphs:["Contents","1.1 Starting here .. 3","1.2 A title which crosses"]});
  across.add(2,{paragraphs:["the page ... 4","1.3 Final section ... 5"]});
  for (const [i,s] of ["1.1 Starting here","1.2 A title which crosses the page","1.3 Final section"].entries())
    across.add(i+3,{paragraphs:[s,"More text."]});
  across.flush();
  wrappedMenu.finish(wrappedFiles,wrappedDests,new Map(),"test","Title");
  const printedAcross=Buffer.from(wrappedFiles["OEBPS/p1.xhtml"]).toString();
  assert.equal(printedAcross.match(/<a href=/g)?.length,3);
  assert.match(printedAcross,/>1\.2 A title which crosses the page<\/a>/);
  assert.equal(printedAcross.match(/the page/g).length,1);
  const starts=new Map(), scanTargets=new Map(), scanParts={};
  const toc=await bookContents({numPages:4,getOutline:async()=>[
    {title:"Introduction",dest:[2]}, {title:"Examples",dest:[3],items:[{title:"Details",dest:[3]}]}
  ]},starts,s=>s);
  const tagged=scanChapters({contents:toc,chapterStarts:starts,destinations:scanTargets,escape:s=>s,
    writeChapter:(n,title,html)=>scanParts["OEBPS/p"+n+".xhtml"]=Buffer.from(html)});
  tagged.add(1,{paragraphs:["Contents","Introduction ... III"]});
  tagged.add(2,{paragraphs:["Examples ... 1","Details ... 1"]});
  tagged.add(3,{paragraphs:["Introduction","Start here."]});
  tagged.add(4,{paragraphs:["Examples","This example*.","Details","End.","* A note."],trailingNoteCount:1});
  tagged.flush();
  const menu=toc.finish(scanParts,scanTargets,new Map(),"test","Test");
  const scanPrinted=Buffer.from(scanParts["OEBPS/p1.xhtml"]).toString();
  for (const link of ['href="p3.xhtml">Introduction','href="p4.xhtml">Examples','href="p4.xhtml#s3">Details']) {
    assert.ok(scanPrinted.includes(link) && menu.navigation.includes(link),link);
  }
  assert.match(scanParts["OEBPS/p4.xhtml"].toString(),/<h2 id="s3"[^>]*>Details/);
  assert.match(tagged.noteFiles[0].blocks[0],/p4.xhtml#call-4-1/);
  // The bookmark can include "Chapter" while the typeset page shows
  // only a large numeral and a wrapped title. Follow the printed order
  // when both the resolved pages and the printed contents confirm it.
  const bookStarts=new Map(), bookTargets=new Map(), bookParts={};
  const outline=await bookContents({numPages:4,getOutline:async()=>[
    {title:"Part One",dest:[1],items:[{title:"Chapter 2. Examples",dest:[3]},
      {title:"Chapter 1. First steps\0\0",dest:[2]}]}
  ]},bookStarts,s=>s);
  const typeset=scanChapters({chapterStarts:bookStarts,destinations:bookTargets,escape:s=>s,contents:outline,
    writeChapter:(n,title,html)=>bookParts["OEBPS/p"+n+".xhtml"]=Buffer.from(html)});
  typeset.add(1,{paragraphs:["Contents","Part One ... 2","Chapter 1 . First steps ... 3","Chapter 2 . Examples ... 4"]});
  typeset.add(2,{paragraphs:["Part One"]});
  typeset.add(3,{paragraphs:["1","First","steps","Text."]});
  typeset.add(4,{paragraphs:["2 Examples","More text."]});
  typeset.flush();
  const orderedMenu=outline.finish(bookParts,bookTargets,new Map(),"test","Title");
  assert.match(orderedMenu.navigation,/Chapter 1\. First steps.*Chapter 2\. Examples/);
  assert.doesNotMatch(orderedMenu.legacy,/\0|1 \./);
  assert.match(bookParts["OEBPS/p2.xhtml"].toString(),/<h2 [^>]*>Chapter 1\. First steps<\/h2>/);
  // An ambiguous first column on a continuation page must not force
  // independent, unambiguous listings later on the page into images.
  const {codeBlocks}=await import("../web/pdf/code-lines.mjs");
  const fixedLine=(x,y,text,fontName="fixed")=>({text,x,y,size:10,
    runs:[{str:text,transform:[10,0,0,10,x,y],fontName,width:5*text.length}]});
  const samples=[fixedLine(40,160,"partial()"),
    fixedLine(10,135,"Some normal prose between two examples.","normal"),
    fixedLine(10,110,"if condition:"),fixedLine(30,98,"test()")];
  assert.equal(codeBlocks(samples,{fixed:{fontFamily:"monospace"}},{}),false);
  assert.equal(samples[0].code,undefined);
  assert.equal(samples[3].code,"    test()");
  // Mirrored pages have different physical margins. The continuation
  // starts six cells from the rule, two for the gutter and four for code.
  const mono={fixed:{fontFamily:"monospace"}};
  const end=[fixedLine(20,40,"for item in data:")];
  const start=[fixedLine(45,160,"print(item)"),fixedLine(15,135,"Some normal prose following the example.","normal")];
  assert.ok(codeBlocks(end,mono,{},{ruled:{top:{left:10}}}));
  const next={ruled:{top:{left:15}},previousGrid:end[0].codeGrid};
  assert.ok(codeBlocks(start,mono,{},next));
  assert.equal(start[0].code,"    print(item)");
  assert.equal(codeBlocks(start,mono,{},{...next,previousGrid:{pitch:8,offset:2}}),false);
  assert.equal(start[0].code,undefined);
  const example=[fixedLine(31,160,"var = 12"),fixedLine(31,148,"print(var)"),start[1]];
  assert.equal(codeBlocks(example,mono,{},{}),false);
  assert.ok(codeBlocks(example,mono,{},{introducesCode:true}));
  assert.equal(example[0].code,"var = 12");
  assert.equal(codeBlocks([fixedLine(10,170,"if bad:","normal"),...samples],mono,{}),false);
  assert.equal(samples[3].code,undefined);
  const {keepListingsTogether}=await import("../web/pdf/mixed-page.mjs");
  const yaml=["metadata:","  name: demo","spec:","  replicas: 1"].map((code,i)=>({code,text:code,y:120-12*i,size:10}));
  const shell=[{text:"$ tool --file",size:10,y:50},{text:"➥ config.yaml",size:10,y:38}];
  const apart=[{lines:[yaml[0]]},{lines:[yaml[1]]},{},{lines:[yaml[3]]},{lines:[shell[0]]},{}];
  keepListingsTogether([...yaml,...shell],apart);
  assert.ok(apart.every(r=>!r.lines));
  const whole=yaml.map(l=>({lines:[l]}));
  keepListingsTogether(yaml,whole);
  assert.ok(whole.every(r=>r.lines));
  const {openPdfPreview,frontCoverBox}=await import("../web/pdf/preview.mjs");
  const jacket=[{str:"Unrelated back copy",transform:[12,0,0,12,20,510]},
    {str:"A book title",transform:[0,-36,36,0,481,550],width:320},
    {str:"A book",transform:[48,0,0,48,610,520]},
    {str:"title",transform:[48,0,0,48,610,462]}];
  const jacketBox=frontCoverBox([0,0,1000,700],jacket);
  assert.ok(jacketBox[0]>520 && jacketBox[0]<600 && jacketBox[2]===1000);
  assert.equal(frontCoverBox([0,0,1000,700],jacket.slice(1,3)),null);
  assert.equal(frontCoverBox([0,0,1000,700],jacket.filter(r=>!r.width)),null);
  assert.equal(frontCoverBox([0,0,500,700],jacket),null);
  const copy=size=>({str:"A book title",transform:[size,0,0,size,18,520]});
  assert.equal(frontCoverBox([0,0,1000,700],[...jacket,copy(48)]),null);
  const leftCover=frontCoverBox([0,0,1000,700],[...jacket,copy(80)]);
  assert.ok(leftCover[0]===0 && Math.abs(leftCover[2]+jacketBox[0]-1000)<.001);
  const {convert,restoreSoftHyphens}=await import("../web/pdf/prepare.mjs");
  {
    const {OPS}=await import("../web/pdf/pdf.min.mjs");
    const {canReflowPage}=await import("../web/pdf/text-page.mjs");
    const optionalForm=ops=>canReflowPage({view:[0,0,120,180]},{
      fnArray:[OPS.showText,OPS.beginMarkedContentProps,OPS.paintFormXObjectBegin,
        OPS.save,...ops,OPS.restore,OPS.paintFormXObjectEnd,OPS.endMarkedContent],
      argsArray:[[[{unicode:"Text"}]],["OC"],[],[],...ops.map(()=>[]),[],[],[]]
    },[{text:"Text",x:5,y:50,right:25,size:5}]);
    assert.equal(optionalForm([OPS.transform]),true);
    for (const op of [OPS.showText,OPS.paintImageXObject,OPS.save,OPS.restore]) {
      assert.equal(optionalForm([op]),false);
    }
    const painted=s=>({fnArray:[OPS.showText],argsArray:[[[...s].map(unicode=>({unicode}))]]});
    const rows=["Пере","нос и сло","во на","строке"].map(text=>({text}));
    restoreSoftHyphens(rows,painted("12 Пере\u00adнос и сло\u00adво на строке"));
    assert.deepEqual(rows.map(l=>!!l.softHyphen),[true,true,false,false]);
    for (const source of ["Пере\u00adнос Перенос","Пере\u00adвод","Пе\u00adренос"]) {
      const rows=[{text:"Пере"},{text:"нос"}];
      restoreSoftHyphens(rows,painted(source));
      assert.ok(!rows.some(l=>l.softHyphen));
    }
  }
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
  const read=(zip,file)=>Buffer.from(zip["OEBPS/"+file]).toString();
  const emptyLeaf=await unpack(fixture("",false,line(134,"The real first line.")),{mode:"text"});
  assert.equal(emptyLeaf["OEBPS/p1.xhtml"],undefined);
  assert.match(read(emptyLeaf,"p2.xhtml"),/The real first line/);
  let separateCover;
  const withCover=await unpack(fixture("q 120 0 0 180 0 0 cm /Art Do Q",false,line(134,"Title page.")),
    {mode:"text",coverItem:{number:1,photo:-1,angle:0},onCover(f){separateCover=f;}});
  assert.ok(separateCover.size);
  assert.equal(withCover["OEBPS/p1.xhtml"],undefined);
  assert.match(read(withCover,"nav.xhtml"),/href="p2.xhtml"/);
  const pair=fixture(line(40,"A networking book about net-"),false,line(143,"working and communication."));
  const rejoined=await unpack(pair,{mode:"text"});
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
  // No PDF outline. Verify wrapped titles against the book before making
  // them clickable, and keep unmatched entries legible with their folios.
  const paper=printed.replaceAll(" 1\n"," 2\n").replace(/ 1$/," 2")+"\n"+line(105,"Missing ............ 2");
  const inferred=await unpack(fixture(paper,false,headings),{mode:"text"});
  for (const file of ["p1.xhtml","nav.xhtml","toc.ncx"]) {
    const body=read(inferred,file);
    assert.deepEqual(Array.from(body.matchAll(/<(?:a href|content src)="([^"]+)"/g),m=>m[1]),targets);
    assert.doesNotMatch(body,/pf-contents-/);
    assert.match(body,/1\.1\. The long title/);
  }
  assert.match(read(inferred,"p1.xhtml"),/Missing\s+.*2<\/p>/);
  assert.doesNotMatch(read(inferred,"nav.xhtml"),/Missing/);
  const unrelated=await unpack(fixture(paper,false,line(125,"The wrong destination.")),{mode:"text"});
  assert.match(read(unrelated,"nav.xhtml"),/Страница 2/);
  assert.doesNotMatch(read(unrelated,"p1.xhtml"),/pf-contents-|<a href=/);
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
  const headOnly=header+"\n"+line(169,"Running head");
  const centered="BT /F 5 Tf 59 7 Td (1) Tj ET";
  // Mirrored folios and running heads can share a baseline BELOW a rule.
  // A page turn in the middle of a word must survive removal of the header.
  const topRule="q 0.5 w 6 174 m 114 174 l S Q";
  const topLeft=line(168,"1")+"\nBT /F 5 Tf 22 168 Td (Chapter one) Tj ET";
  const topRight="BT /F 5 Tf 55 168 Td (A running head) Tj ET\nBT /F 5 Tf 110 168 Td (2) Tj ET";
  const headers=await unpack(fixture([topRule,topLeft,line(150,"Learn about networking and net-")].join("\n"),
    false,[topRule,topRight,line(150,"working examples.")].join("\n")),{mode:"text"});
  assert.doesNotMatch(read(headers,"p1.xhtml"),/Chapter one|running head|<img /);
  assert.match(read(headers,"p1.xhtml").replace(/<[^>]+>/g,""),/networking and networking examples/);
  const noRule=await unpack(fixture([topLeft,before].join("\n")),{mode:"text"});
  assert.match(read(noRule,"p1.xhtml"),/Chapter one/);
  const formRule=await unpack(fixture([topLeft,"/Rule Do",before,after].join("\n")),{mode:"text"});
  assert.match(read(formRule,"p1.xhtml"),/Readable first/);
  assert.doesNotMatch(read(formRule,"p1.xhtml"),/Chapter one|<img /);
  // A verified title may have a decorative stroke in the extra ascent
  // padding, but a stroke through the text must still be retained.
  const divider=async y=>unpack(fixture("q 0.4 w 6 "+y+" m 114 "+y+" l S Q\nBT /F 10 Tf 15 80 Td (Chapter 1) Tj ET",false,after,true),{mode:"text"});
  assert.match(read(await divider(91),"p1.xhtml"),/<h[12][^>]*>Chapter 1</);
  assert.match(read(await divider(85),"p1.xhtml"),/<img /);
  // A tagged illustration without text can be isolated. Do not separate
  // text embedded in a tagged figure from its graphical context.
  const markedArt="q 84 0 0 48 16 62 cm /Art Do Q";
  const taggedArt=await unpack(fixture([topRule,topLeft,before,"/Figure BMC",markedArt,"EMC",after].join("\n")),{mode:"text"});
  assert.match(read(taggedArt,"p1.xhtml"),/Readable first[^]*<figure[^]*Another paragraph/);
  assert.doesNotMatch(read(taggedArt,"p1.xhtml"),/Chapter one/);
  const labelled=await unpack(fixture([before,"/Figure BMC",markedArt,line(99,"Figure label"),"EMC",after].join("\n")),{mode:"text"});
  assert.doesNotMatch(read(labelled,"p1.xhtml"),/Figure label/);
  const upperOnly=await unpack(fixture([headOnly,centered,before,after].join("\n"),false,
    [headOnly,before,after].join("\n")),{mode:"text"});
  assert.doesNotMatch(read(upperOnly,"p1.xhtml"),/Running head|>1<|<img /);
  assert.equal(read(upperOnly,"p1.xhtml").match(/Readable first/g).length,2);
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
  assert.match(read(star,"p1.xhtml"),/term<sup><a epub:type="noteref" id="call-1-1" href="notes.xhtml#note-1-1">\[1\]<\/a><\/sup>/);
  assert.doesNotMatch(read(star,"p1.xhtml"),/Editor|<aside/);
  assert.match(read(star,"notes.xhtml"),/<aside epub:type="footnote" id="note-1-1">.*href="p1.xhtml#call-1-1".*Editor/);
  assert.match(read(star,"book.opf"),/<itemref idref="notes" linear="no"/);
  const hanging=await unpack(fixture(["BT /F 8 Tf 6 158 Td (A chapter*) Tj ET",
    line(136,"Some more text with a note**."),line(128,"An extra line of regular type."),
    line(120,"The last line before the notes."),
    "BT /F 4 Tf 6 36 Td (* First note.) Tj ET",
    "BT /F 4 Tf 6 30 Td (** A longer note) Tj ET",
    "BT /F 4 Tf 12 24 Td (70 years later.) Tj ET"].join("\n")),{mode:"text"});
  const linkedNotes=read(hanging,"p1.xhtml");
  assert.match(linkedNotes,/<h2[^>]*>A chapter<sup><a epub:type="noteref"/);
  assert.doesNotMatch(linkedNotes,/First note|longer note/);
  assert.match(read(hanging,"notes.xhtml"),/href="p1.xhtml#call-1-2".*A longer note 70 years later\./);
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
