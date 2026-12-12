// Runs on the uploading computer or phone. Each PDF page is processed once.
import { getDocument, GlobalWorkerOptions, AnnotationMode } from "./pdf.min.mjs";
import { scanChapters } from "./scan-chapters.mjs";
import { readScanLayer } from "./scan-layer.mjs";
import { pageImage } from "./page-image.mjs";
import { codeBlocks } from "./code-lines.mjs";
import { printMargins } from "./print-page.mjs";
import { canReflowPage } from "./text-page.mjs";
import { zipSync, strToU8 } from "./zip.mjs";

const assets = new URL("./", import.meta.url).href;
GlobalWorkerOptions.workerSrc = assets + "pdf.worker.min.mjs";
const maxBytes = 192 * 1024 * 1024;
const xml = value => String(value ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "").replace(/[&<>"']/g, c => ({"&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&apos;"})[c]);

function linesFrom(items) {
  const result = [];
  let line;
  let complex = false;
  for (const item of items) {
    if (typeof item.str !== "string") continue;
    const [a,b,c,d,x,y] = item.transform;
    const size = Math.max(1, Math.hypot(c,d) || Math.hypot(a,b));
    if ((Math.abs(b) > size * 0.15 || a <= 0 || d <= 0 || item.dir === "ttb") && item.str.trim()) complex = true;
    if (!line || Math.abs(y-line.y)>size*0.55) {
      line = {text:"",x,y,size,right:x,dir:item.dir,runs:[]}; result.push(line);
    }
    if (line.text.trim() && !item.str.trim() && item.width > 3*size) complex = true;
    if (line.text.trim() && item.str.trim() && Math.abs(line.y-y) > .22*Math.min(line.size,size)) complex = true;
    line.runs.push(item);
    if (item.str.trim()) {
      const left = (item.dir === "rtl" ? x-item.width : x) - size*0.25;
      const right = x + item.width + size*0.25;
      if (!line.bounds) line.bounds = [left,y-size*0.35,right,y+size*1.2];
      else {
        line.bounds[0]=Math.min(line.bounds[0],left); line.bounds[1]=Math.min(line.bounds[1],y-size*0.35);
        line.bounds[2]=Math.max(line.bounds[2],right); line.bounds[3]=Math.max(line.bounds[3],y+size*1.2);
      }
    }
    if (line.text && item.str.trim() && item.dir !== "rtl") {
      const gap = x-line.right;
      if (gap > 3*size) complex = true;
      if (gap > size*0.16 && !/\s$/.test(line.text) && !/^\s/.test(item.str)) line.text += " ";
    }
    line.text += item.str;
    line.right=x+item.width;
    if(item.hasEOL) line = null;
  }
  const lines=result.filter(l=>l.text.trim());
  // Re-entering a previous vertical region is common in separately drawn columns.
  for(let i=1;i<lines.length;i++){
    const prev=lines[i-1],cur=lines[i];
    if(cur.y-prev.y>2*cur.size && Math.abs(cur.x-prev.x)>3*cur.size) complex=true;
  }
  return {lines,complex};
}

function printedProse(page, ops, lines, styles, prefix) {
  // Tables, chart labels, formulae and code keep their original appearance
  // in the accompanying snapshot. Only continuous prose gets a second form.
  const prose = lines.filter(l => {
    const words = l.text.match(/\p{L}{2,}/gu) || [];
    if (words.length < 2 || !l.bounds || l.dir === "rtl" || /[�\p{Co}]/u.test(l.text)) return false;
    let right = l.x;
    return l.runs.filter(r=>r.str.trim()).every(r=>{
      const [a,b,c,d,x,y]=r.transform;
      const ordinary=a>0 && d>0 && !b && !c && r.dir!=="ttb" && Math.abs(y-l.y)<.45*l.size &&
        x-right<2*l.size && x>=right-.5*l.size;
      right=x+r.width;
      return ordinary;
    });
  });
  if (!prose.some(l=>l.text.length>=40) || !codeBlocks(prose,styles,page) || prose.some(l=>l.code!==undefined)) return "";
  const artwork=[];
  if (!canReflowPage(page,ops,prose,prefix,artwork)) return "";
  const bands=[];
  for (const interval of artwork.sort((a,b)=>a[0]-b[0])) {
    const last=bands.at(-1);
    if (last && interval[0]<=last[1]) last[1]=Math.max(last[1],interval[1]);
    else bands.push(interval);
  }
  const safe=new Set(prose.filter(l=>bands.every(([low,high])=>l.bounds[3]<low || high<l.bounds[1])));
  if (![...safe].some(l=>l.text.length>=40)) return "";
  const sections=[];
  let section=[];
  for (const line of lines) {
    if (safe.has(line)) section.push(line);
    else if (section.length) { sections.push(textBody(section)); section=[]; }
  }
  if (section.length) sections.push(textBody(section));
  return sections.join("\n");
}

function textBody(lines) {
  const sizes=lines.map(l=>l.size).sort((a,b)=>a-b);
  const normal=sizes[Math.floor(sizes.length/2)] || 12;
  const blocks=[];
  let text="",last;
  function finish() {
    if(text) blocks.push('<p dir="auto">'+xml(text)+'</p>');
    text="";
  }
  for (let i=0; i<lines.length; i++) {
    const l = lines[i];
    if (l.code !== undefined) {
      finish();
      const listing = [l];
      while (i+1<lines.length && lines[i+1].code !== undefined) listing.push(lines[++i]);
      const hasMarkers = listing.some(line => line.codeMarker);
      const code = listing.map((line,j) => {
        const marker = line.codeMarker
          ? '<span class="code-marker" style="position:absolute;left:-2em;width:1.75em;text-align:right">'+xml(line.codeMarker)+'</span>' : "";
        const run = marker ? '<span style="position:relative">'+marker+xml(line.code)+'</span>' : xml(line.code);
        return (j && line.codeBlankBefore ? "\n" : "") + run;
      }).join("\n");
      blocks.push('<pre style="white-space:pre-wrap;'+(hasMarkers?'padding-left:2em':'')+'"><code>'+code+'</code></pre>');
      last=undefined;
      continue;
    }
    const value=l.text.trim();
    if(l.size>1.24*normal && value.length<160){
      finish(); blocks.push('<h2 dir="auto">'+xml(value)+'</h2>');last=undefined;continue;
    }
    if(last && (Math.abs(last.y-l.y)>1.65*Math.max(normal,last.size,l.size) || l.x-last.x>normal*0.85 ||
        /^([•◦▪]|\d{1,3}[.)])\s/.test(value))) finish();
    if (text.endsWith("\u00ad")) text=text.slice(0,-1)+value;
    else if (last && /\p{L}[-‐]$/u.test(text) && /^\p{Ll}/u.test(value)) text+=value;
    else text+=(text?" ":"")+value;
    last=l;
  }
  finish();
  return blocks.join("\n");
}

// Store identical rendered pages only once, e.g. repeated blank separator pages.
function registerImage(zip, manifest, seen, img, pageNumber) {
  let hash = 2166136261;
  for (const byte of img.data) hash = Math.imul(hash ^ byte,16777619);
  const key = img.ext + "/" + img.data.length + "/" + hash;
  const matches = seen.get(key) || [];
  for (const name of matches) {
    const other = zip["OEBPS/" + name][0];
    if (img.data.every((value,i) => value === other[i])) return {name,added:0};
  }
  const name = "p" + pageNumber + "." + img.ext;
  zip["OEBPS/" + name] = [img.data,{level:0}];
  manifest.push('<item id="i'+pageNumber+'" href="'+name+'" media-type="'+img.media+'"/>');
  matches.push(name); seen.set(key,matches);
  return {name,added:img.data.length};
}

const header='<?xml version="1.0" encoding="utf-8"?>';
const container=header+'<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>';
function chapter(title,body,view=""){
  return header+'<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>'+xml(title)+'</title>'+view+'</head><body>'+body+'</body></html>';
}

// Preserve the PDF's chapter navigation when its destinations can be resolved.
async function chapterLinks(pdf, chapterStarts) {
  let count = 0;
  const indices = new Map();
  async function build(entries, depth) {
    if (depth > 24) throw new Error("PDF outline too deep");
    const links = [];
    for (const entry of entries) {
      if (++count > 5000) throw new Error("PDF outline too large");
      const dest = typeof entry.dest === "string" ? await pdf.getDestination(entry.dest) : entry.dest;
      const ref = Array.isArray(dest) ? dest[0] : null;
      let pageIndex = ref;
      if (ref && typeof ref === "object" && Number.isInteger(ref.num)) {
        const key = ref.num+"/"+ref.gen;
        if (!indices.has(key)) indices.set(key,await pdf.getPageIndex(ref));
        pageIndex = indices.get(key);
      }
      const title = xml(entry.title);
      const child = entry.items?.length ? await build(entry.items,depth+1) : "";
      if (Number.isInteger(pageIndex) && pageIndex>=0 && pageIndex<pdf.numPages) {
        if (depth === 0 && entry.title) chapterStarts.set(pageIndex + 1, entry.title);
        links.push('<li><a href="p'+(pageIndex+1)+'.xhtml">'+title+'</a>'+child+'</li>');
      } else if (child) links.push('<li><span>'+title+'</span>'+child+'</li>');
    }
    return links.length ? "<ol>"+links.join("")+"</ol>" : "";
  }
  try { return await build(await pdf.getOutline() || [],0); }
  catch { return ""; } // Broken bookmark data must not prevent conversion.
}

export async function convert(file,{pages=false,mode=pages ? "images" : "text",coverItem,onCover,onProgress=()=>{},onResult=()=>{}}={}) {
  if(file.size>maxBytes) throw new Error("Для обработки в браузере выберите PDF до 192 МиБ.");
  const task=getDocument({data:new Uint8Array(await file.arrayBuffer()),cMapUrl:assets+"cmaps/",cMapPacked:true,
    standardFontDataUrl:assets+"standard_fonts/",wasmUrl:assets+"wasm/",iccUrl:assets+"iccs/",
    isEvalSupported:false,fontExtraProperties:true,disableWorkerRendering:true,enableXfa:false});
  let recognizer;
  try {
    const pdf=await task.promise;
    if(pdf.numPages>1500) throw new Error("Для обработки разделите PDF на части до 1500 страниц.");
    if(pdf.isPureXfa) throw new Error("PDF с интерактивной формой XFA можно загрузить без изменений.");
    if (coverItem) {
      const {renderPdfItem}=await import("./preview.mjs");
      const {number,photo,angle}=coverItem;
      const {thumb}=await renderPdfItem(pdf,number,photo,1872,angle);
      onCover(new File([thumb],"cover.jpg",{type:"image/jpeg"}));
    }
    const {info,metadata}=await pdf.getMetadata();
    const name=file.name.replace(/\.pdf$/i,"");
    const metaValue=k=>{const v=metadata?.get(k);return (Array.isArray(v)?v.join(", "):typeof v==="string"?v:"").trim();};
    const title=(metaValue("dc:title") || info?.Title || name || "Книга").normalize("NFC");
    const author=(metaValue("dc:creator") || info?.Author || "").normalize("NFC");
    const language=metaValue("dc:language") || info?.Language || "und";
    const isbn=metaValue("prism:isbn") || metaValue("pdfx:isbn") || metaValue("dc:identifier");
    const zip={mimetype:[strToU8("application/epub+zip"),{level:0}],"META-INF/container.xml":strToU8(container)};
    const manifest=[], spine=[], toc=[];
    const imagesSeen = new Map(), runningHeads = new Set();
    const targetBytes = Math.max(24*1024, Math.min(112*1024, Math.ceil(file.size/pdf.numPages)));
    let total=0, imagePages=0, layerPages=0, ocrPages=0, illustratedPages=0;
    const chapterStarts=new Map(), destinations=new Map();
    const outline = await chapterLinks(pdf, chapterStarts);
    function writeChapter(n, title, content, view="") {
      const body=strToU8(chapter(title,content,view));
      zip["OEBPS/p"+n+".xhtml"]=body;
      manifest.push('<item id="p'+n+'" href="p'+n+'.xhtml" media-type="application/xhtml+xml"/>');
      spine.push('<itemref idref="p'+n+'"/>');
      return body.length;
    }
    const continuous=scanChapters({writeChapter, destinations, chapterStarts, escape:xml});
    for(let n=1;n<=pdf.numPages;n++){
      onProgress(n,pdf.numPages);
      const page=await pdf.getPage(n);
      try{
        const pageTitle="Страница "+n;
        let content="",view="",scan=null,printedExcerpt="";
        if(mode!=="images"){
          const text=await page.getTextContent({includeMarkedContent:mode==="text"});
          const print=mode==="text" && printMargins(text.items,page,n,runningHeads);
          const {lines,complex}=linesFrom(print ? print.items : text.items);
          const chars = lines.map(l=>l.text).join("").trim();
          let ops;
          if (chars && !chars.includes("�") && !complex) {
            const annotations = await page.getAnnotations({intent:"display"});
            if (annotations.length === 0) {
              ops = await page.getOperatorList({annotationMode:AnnotationMode.ENABLE});
              if (codeBlocks(lines,text.styles,page) && canReflowPage(page,ops,lines,print?.prefix)) content = textBody(lines);
            }
          }
          if (!content && mode==="text") {
            scan = await readScanLayer(page,text,ops);
            if (scan?.needsOCR || (!scan && (!chars || chars.includes("�")))) {
              onProgress(n,pdf.numPages,"ocr");
              if (!recognizer) {
                const {createPageRecognizer}=await import("./ocr-engine.mjs");
                recognizer=await createPageRecognizer();
              }
              scan = await recognizer.recognize(page);
              if (scan.paragraphs.length) ocrPages++;
            } else if (scan?.paragraphs?.length) layerPages++;
            else if (!scan && chars && !(await page.getAnnotations({intent:"display"})).length) {
              ops ||= await page.getOperatorList({annotationMode:AnnotationMode.ENABLE});
              printedExcerpt=printedProse(page,ops,lines,text.styles,print?.prefix);
            }
          }
        }
        const hasScanText = !!scan?.paragraphs?.length;
        let illustration="";
        if (!content && (!hasScanText || scan.illustrated || scan.uncertain)) {
          const img = await pageImage(page,{targetBytes});
          const stored = registerImage(zip,manifest,imagesSeen,img,n);
          total += stored.added;
          if (hasScanText || printedExcerpt) {
            illustratedPages++;
            illustration='<figure style="margin:1em 0"><img src="'+stored.name+'" style="width:100%;height:auto" alt="Оригинал страницы '+n+'"/><figcaption>Оригинал страницы '+n+'</figcaption></figure>';
            if (printedExcerpt) content=printedExcerpt+illustration;
          } else {
            imagePages++;
            view='<meta name="viewport" content="width='+img.width+', height='+img.height+'"/><style type="text/css">html,body{margin:0;padding:0}img{display:block;width:100%;height:auto;max-width:100%}</style>';
            content='<div><img src="'+stored.name+'" alt="'+pageTitle+'"/></div>';
          }
        }
        if (hasScanText) {
          continuous.add(n,scan,illustration);
          total+=strToU8(scan.paragraphs.join(" ")).length+illustration.length;
        } else {
          continuous.flush();
          total+=writeChapter(n,pageTitle,content,view);
          destinations.set(n,"p"+n+".xhtml");
        }
        if (total > maxBytes) {
          const error = new Error("Для подготовки этого EPUB требуется больше 192 МиБ.");
          error.name = "EpubSizeLimit";
          throw error;
        }
        toc.push('<li><a href="p'+n+'.xhtml">'+pageTitle+'</a></li>');
      }finally{page.cleanup();}
    }
    continuous.flush();
    const navigation = (outline || '<ol>'+toc.join("")+'</ol>').replace(/href="p(\d+)\.xhtml"/g,
      (_,n) => 'href="'+destinations.get(Number(n))+'"');
    const nav=header+'<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Оглавление</title></head><body><nav epub:type="toc"><h1>Оглавление</h1>'+navigation+'</nav></body></html>';
    zip["OEBPS/nav.xhtml"]=strToU8(nav);
    // Independent imports may have different text, artwork and reading progress.
    // getRandomValues also works over local HTTP, where randomUUID may be absent.
    const bytes=crypto.getRandomValues(new Uint8Array(16));
    bytes[6]=(bytes[6]&15)|64;
    bytes[8]=(bytes[8]&63)|128;
    const hex=Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");
    const id="urn:uuid:"+[hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join("-");
    zip["OEBPS/book.opf"]=strToU8(header+'<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">'+xml(id)+'</dc:identifier><dc:title>'+xml(title)+'</dc:title><dc:language>'+xml(language)+'</dc:language>'+(author?'<dc:creator>'+xml(author)+'</dc:creator>':'')+(isbn?'<dc:identifier>'+xml(isbn)+'</dc:identifier>':'')+'<meta property="dcterms:modified">'+new Date().toISOString().replace(/\.\d{3}Z$/,"Z")+'</meta>'+(imagePages===pdf.numPages?'<meta property="rendition:layout">pre-paginated</meta>':'')+'</metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>'+manifest.join("")+'</manifest><spine>'+spine.join("")+'</spine></package>');
    const packed=zipSync(zip,{level:6});
    onResult({totalPages:pdf.numPages, textPages:pdf.numPages-imagePages, layerPages,ocrPages,illustratedPages,imagePages});
    return new File([packed],(name||"Книга")+".epub",{type:"application/epub+zip"});
  }catch(err){
    if(err?.name==="PasswordException") throw new Error("PDF требует пароль. Для подготовки выберите доступную копию или отправьте PDF без изменений.");
    throw err;
  }finally{try { await recognizer?.close(); } finally { await task.destroy(); }}
}
