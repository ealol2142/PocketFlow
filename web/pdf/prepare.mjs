// Runs on the uploading computer or phone. Each PDF page is processed once.
import { getDocument, GlobalWorkerOptions, AnnotationMode } from "./pdf.min.mjs";
import { bookContents, contentsBlock } from "./contents.mjs";
import { scanChapters } from "./scan-chapters.mjs";
import { readScanLayer } from "./scan-layer.mjs";
import { mixedPage } from "./mixed-page.mjs";
import { pageImage } from "./page-image.mjs";
import { codeBlocks } from "./code-lines.mjs";
import { joinLines } from "./word-breaks.mjs";
import { bibliography, citationGroup, citationSeparator, markEntries, noteStart } from "./references.mjs";
import { printMargins } from "./print-page.mjs";
import { canReflowPage } from "./text-page.mjs";
import { zipSync, strToU8 } from "./zip.mjs";

const assets = new URL("./", import.meta.url).href;
GlobalWorkerOptions.workerSrc = assets + "pdf.worker.min.mjs";
const maxBytes = 192 * 1024 * 1024;
const xml = value => String(value ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "").replace(/[&<>"']/g, c => ({"&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&apos;"})[c]);

// A raised reference sits immediately after prose. Keep the actual bounds
// for clipping and artwork checks. Powers, indices and stacked terms still
// use the original image when their geometry cannot be reflowed safely.
function inlineReference(line,item,previous) {
  if (!line) return false;
  const [a,b,c,d,x,y]=item.transform;
  const rise=y-line.y, gap=x-line.right;
  if (!(a>0 && !b && !c && d>0 && item.dir!=="rtl" &&
    rise>.14*line.size && rise<.75*line.size && Math.abs(gap)<.4*line.size)) return false;
  // Raised ordinal suffixes in publication titles can use a full-size font.
  if (d<=line.size*1.05 && /^(?:st|nd|rd|th)$/.test(item.str.trim()) && /\d$/.test(line.text)) return true;
  if (d>=.82*line.size) return false;
  const label=item.str.trim(), left=line.text.trimEnd();
  const group=label.replace(/[.,;‐‑‒–—-]$/u,"");
  const adjacent=line.refs && (line.refs.has(line.runs.at(-1)) ||
    (!line.runs.at(-1).str.trim() && line.refs.has(line.runs.at(-2))));
  if (adjacent && /\d$/u.test(left) && citationSeparator.test(label)) return true;
  if (!citationGroup.test(group) && !/^[*∗⁎†‡]+$/u.test(label)) return false;
  if (adjacent && citationSeparator.test(left.slice(-1))) return true;
  if (/\p{L}{2,}[\p{Pe}\p{Pf}"'.,:;!?…]*$/u.test(left)) return true;
  // Technical identifiers can end in digits. A bare number raised to a
  // power does not qualify, even when its exponent is a known source.
  if (/(?:\b(?:RFC|IEN)\s*\d+|\b(?:IEEE\s+)?\d{3}(?:\.\d+)+|\b[A-Z]{2,}[a-z]?\d+)$/u.test(left)) return true;
  return /^\d{3,5}$/u.test(left) && /\b(?:RFC|IEN)\s*$/u.test(previous?.text || "");
}

// A list can continue at the left margin in small raised type. Infer the
// new baseline from the following prose, keeping the original glyph boxes.
function continuedReference(last,item,next) {
  if (!last?.refs?.has(last.runs.at(-1)) || !citationSeparator.test(last.text.trimEnd().slice(-1)) ||
      !citationGroup.test(item.str.trim()) || !next?.str?.trim()) return;
  const [u,v,w,d,x,y]=item.transform, [a,b,c,size,start,base]=next.transform;
  if (!(u>0 && !v && !w && a>0 && !b && !c && size>0 && Math.abs(size-last.size)<.15*size &&
      d>0 && d<.82*size && y-base>.14*size && y-base<.75*size &&
      Math.abs(start-x-item.width)<.5*size && last.y-base>.75*size && last.y-base<1.65*size)) return;
  return {text:"",x,y:base,size,right:x,dir:item.dir,runs:[],continuedCitation:true};
}

function linesFrom(items) {
  const result = [];
  let line;
  let complex = false;
  for (const [i,item] of items.entries()) {
    if (typeof item.str !== "string") continue;
    const [a,b,c,d,x,y] = item.transform;
    const size = Math.max(1, Math.hypot(c,d) || Math.hypot(a,b));
    if ((Math.abs(b) > size * 0.15 || a <= 0 || d <= 0 || item.dir === "ttb") && item.str.trim()) complex = true;
    const continuation=!line && continuedReference(result.at(-1),item,items[i+1]);
    if (continuation) { line=continuation; result.push(line); }
    const reference=continuation || inlineReference(line,item,result.at(-2));
    if (!reference && (!line || Math.abs(y-line.y)>size*0.55)) {
      line = {text:"",x,y,size,right:x,dir:item.dir,runs:[]}; result.push(line);
    }
    if (line.text.trim() && !item.str.trim() && item.width > 3*size) complex = true;
    if (!reference && line.text.trim() && item.str.trim() && Math.abs(line.y-y) > .22*Math.min(line.size,size)) complex = true;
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
    if (reference) {
      line.refs ||= new Map();
      line.refs.set(item,line.text.length+item.str.length-item.str.trimStart().length);
    } else if (line.text && item.str.trim() && item.dir !== "rtl") {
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

function inlineText(text,refs) {
  let start=0, html="";
  for (const [from,to] of refs) {
    html+=xml(text.slice(start,from))+"<sup>"+xml(text.slice(from,to))+"</sup>";
    start=to;
  }
  return html+xml(text.slice(start));
}

function textBody(lines, words, page) {
  const sizes=lines.map(l=>l.size).sort((a,b)=>a-b);
  const normal=sizes[Math.floor(sizes.length/2)] || 12;
  const blocks=[];
  const refs=[];
  let text="",last,entry,note;
  function finish() {
    if(text) {
      const html=inlineText(text,refs);
      if (entry) blocks.push({html:'<p dir="auto"><span id="bib-'+page.pageNumber+'-'+entry+'">'+html+'</span></p>'});
      else blocks.push({text,html,note});
    }
    entry=note=undefined;
    refs.length=0;
    text="";
  }
  for (let i=0; i<lines.length; i++) {
    const l = lines[i];
    const block=contentsBlock(lines,i,xml);
    if (block) {
      finish();
      blocks.push(block);
      last=undefined;
      i+=block.length-1;
      continue;
    }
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
      blocks.push({html:'<pre style="white-space:pre-wrap;'+(hasMarkers?'padding-left:2em':'')+'"><code>'+code+'</code></pre>'});
      last=undefined;
      continue;
    }
    const value=l.text.trim();
    if (/\.{5,}\s*\d+$/u.test(value)) {
      finish(); blocks.push({html:'<p dir="auto">'+xml(value.replace(/\.{5,}/gu," … "))+'</p>'}); last=undefined; continue;
    }
    if(l.size>1.24*normal && value.length<160){
      finish(); blocks.push({heading:value,html:'<h2 dir="auto">'+xml(value)+'</h2>'});last=undefined;continue;
    }
    const startsNote=!l.continuedCitation && noteStart(l,normal,page.view);
    if(l.entry || startsNote || (last && !entry && !l.continuedCitation && (Math.abs(last.y-l.y)>1.65*Math.max(normal,last.size,l.size) ||
        l.x-last.x>normal*0.85 || /^([•◦▪]|\d{1,3}[.)])\s/.test(value)))) finish();
    if (l.entry) entry=l.entry;
    if (startsNote) note=true;
    text=joinLines(text,value,words);
    if (l.refs) {
      const offset=text.length-value.length-(l.text.length-l.text.trimStart().length);
      for (const [item,index] of l.refs) {
        const from=offset+index;
        const label=item.str.trim().replace(/[.,;‐‑‒–—-]$/u,"");
        if (!label) continue;
        const prev=refs.at(-1);
        if (prev && citationSeparator.test(text.slice(prev[1],from)) && /^\d/u.test(label) && /\d/u.test(text[prev[1]-1])) {
          prev[1]=from+label.length;
        } else refs.push([from,from+label.length]);
      }
    }
    last=l;
  }
  finish();
  return blocks;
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

export async function convert(file,{pages=false,mode=pages ? "images" : "text",title:customTitle,coverItem,onCover,pdfTurns={},onProgress=()=>{},onResult=()=>{}}={}) {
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
    const title=(customTitle || metaValue("dc:title") || info?.Title || name || "Книга").normalize("NFC");
    const author=(metaValue("dc:creator") || info?.Author || "").normalize("NFC");
    const language=metaValue("dc:language") || info?.Language || "und";
    const isbn=metaValue("prism:isbn") || metaValue("pdfx:isbn") || metaValue("dc:identifier");
    const zip={mimetype:[strToU8("application/epub+zip"),{level:0}],"META-INF/container.xml":strToU8(container)};
    const manifest=[], spine=[];
    const imagesSeen = new Map(), runningHeads = new Set(), words = new Set();
    const targetBytes = Math.max(24*1024, Math.min(112*1024, Math.ceil(file.size/pdf.numPages)));
    let total=0, imagePages=0, layerPages=0, ocrPages=0, illustratedPages=0, fragmentPages=0, fragmentCount=0;
    const chapterStarts=new Map(), destinations=new Map(), redirects=new Map();
    const contents=await bookContents(pdf,chapterStarts,xml);
    const references=bibliography();
    let nextEntry;
    function writeChapter(n, title, content, view="") {
      references.record(n,content);
      const body=strToU8(chapter(title,content,view));
      zip["OEBPS/p"+n+".xhtml"]=body;
      manifest.push('<item id="p'+n+'" href="p'+n+'.xhtml" media-type="application/xhtml+xml"/>');
      spine.push('<itemref idref="p'+n+'"/>');
      total+=body.length;
      checkSize();
    }
    function checkSize() {
      if (total<=maxBytes) return;
      const error = new Error("Для подготовки этого EPUB требуется больше 192 МиБ.");
      error.name = "EpubSizeLimit";
      throw error;
    }
    const continuous=scanChapters({writeChapter,destinations,chapterStarts,redirects,escape:xml,words});
    const edits=new Map();
    for (const [key,angle] of Object.entries(pdfTurns)) {
      const [number,photo]=key.split(":").map(Number);
      if (!Number.isInteger(number) || number<1 || number>pdf.numPages || !Number.isInteger(photo) || photo< -1 ||
          ![90,180,270].includes(angle)) throw new Error("Некорректный поворот в PDF.");
      if (!edits.has(number)) edits.set(number,new Map());
      edits.get(number).set(photo,angle);
    }
    for(let n=1;n<=pdf.numPages;n++){
      onProgress(n,pdf.numPages);
      const page=await pdf.getPage(n);
      try{
        const pageTitle="Страница "+n;
        let content,scan=null,print;
        const expected=nextEntry;
        nextEntry=undefined;
        // A manually corrected page must not be replaced by its old text layer.
        const turns=edits.get(n);
        if(mode!=="images" && !turns){
          const text=await page.getTextContent({includeMarkedContent:mode==="text"});
          const ops=await page.getOperatorList({annotationMode:AnnotationMode.ENABLE});
          print=printMargins(text.items,page,n,runningHeads,ops);
          const {lines,complex}=linesFrom(print ? print.items : text.items);
          contents.mark(n,lines,print?.ruled?.head?.str);
          // Learn spellings from intact words only, scoped to this conversion.
          for (const l of lines) {
            if (words.size>=60000) break;
            for (const [word] of l.text.matchAll(/\p{L}+(?:[-‐]\p{L}+)*/gu)) {
              if (word.length>=4 && word.length<=64) words.add(word.toLowerCase().replaceAll("‐","-"));
            }
          }
          const chars = lines.map(l=>l.text).join("").trim();
          if (chars && !chars.includes("�") && !complex) {
            const annotations = await page.getAnnotations({intent:"display"});
            if (annotations.length === 0) {
              if (codeBlocks(lines,text.styles,page) && canReflowPage(page,ops,lines,print)) {
                nextEntry=markEntries(lines,print?.ruled?.head?.str,expected);
                content = textBody(lines,words,page);
              }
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
            else if (!scan && chars && (await page.getAnnotations({intent:"display"})).every(a=>a.subtype==="Link" && !a.hasAppearance)) {
              const blocks=await mixedPage(page,ops,lines,text.styles,print);
              const count=blocks?.filter(b=>b.image).length;
              // Leave space in the reader's ZIP index for all remaining pages.
              if (blocks && fragmentCount+count<=8000) {
                if (!count) nextEntry=markEntries(blocks[0].lines,print?.ruled?.head?.str,expected);
                content=blocks.flatMap((block,i)=>{
                  if (block.lines) return textBody(block.lines,words,page);
                  const stored=registerImage(zip,manifest,imagesSeen,block.image,n+"-"+i);
                  total+=stored.added;
                  return {html:'<figure style="margin:0.35em 0"><img src="'+stored.name+'" style="width:100%;height:auto" alt="Фрагмент страницы '+n+'"/></figure>'};
                });
                if (count) fragmentPages++;
                fragmentCount+=count;
              }
            }
          }
        }
        const hasScanText = !!scan?.paragraphs?.length;
        let illustration="";
        if (!content && (!hasScanText || scan.illustrated || scan.uncertain)) {
          const img = await pageImage(page,{targetBytes,turns,ruled:print?.ruled});
          const stored = registerImage(zip,manifest,imagesSeen,img,n);
          total += stored.added;
          if (hasScanText) {
            illustratedPages++;
            illustration='<figure style="margin:1em 0"><img src="'+stored.name+'" style="width:100%;height:auto" alt="Оригинал страницы '+n+'"/><figcaption>Оригинал страницы '+n+'</figcaption></figure>';
          } else {
            imagePages++;
            const view='<meta name="viewport" content="width='+img.width+', height='+img.height+'"/><style type="text/css">html,body{margin:0;padding:0}img{display:block;width:100%;height:auto;max-width:100%}</style>';
            continuous.flush();
            writeChapter(n,pageTitle,'<div><img src="'+stored.name+'" alt="'+pageTitle+'"/></div>',view);
            destinations.set(n,"p"+n+".xhtml");
          }
        }
        if (hasScanText) continuous.add(n,scan,illustration);
        else if (content) continuous.addBlocks(n,content);
        checkSize();
      }finally{page.cleanup();}
    }
    continuous.flush();
    total+=references.link(zip);
    checkSize();
    // Independent imports may have different text, artwork and reading progress.
    // getRandomValues also works over local HTTP, where randomUUID may be absent.
    const bytes=crypto.getRandomValues(new Uint8Array(16));
    bytes[6]=(bytes[6]&15)|64;
    bytes[8]=(bytes[8]&63)|128;
    const hex=Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");
    const id="urn:uuid:"+[hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join("-");
    const {navigation,legacy,added}=contents.finish(zip,destinations,redirects,id,title);
    const nav=header+'<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Оглавление</title></head><body><nav epub:type="toc"><h1>Оглавление</h1>'+navigation+'</nav></body></html>';
    zip["OEBPS/nav.xhtml"]=strToU8(nav);
    zip["OEBPS/toc.ncx"]=strToU8(header+legacy);
    total+=added+zip["OEBPS/nav.xhtml"].length+zip["OEBPS/toc.ncx"].length;
    checkSize();
    zip["OEBPS/book.opf"]=strToU8(header+'<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">'+xml(id)+'</dc:identifier><dc:title>'+xml(title)+'</dc:title><dc:language>'+xml(language)+'</dc:language>'+(author?'<dc:creator>'+xml(author)+'</dc:creator>':'')+(isbn?'<dc:identifier>'+xml(isbn)+'</dc:identifier>':'')+'<meta property="dcterms:modified">'+new Date().toISOString().replace(/\.\d{3}Z$/,"Z")+'</meta>'+(imagePages===pdf.numPages?'<meta property="rendition:layout">pre-paginated</meta>':'')+'</metadata><manifest><item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>'+manifest.join("")+'</manifest><spine toc="ncx">'+spine.join("")+'</spine></package>');
    const packed=zipSync(zip,{level:6});
    onResult({totalPages:pdf.numPages, textPages:pdf.numPages-imagePages, layerPages,ocrPages,illustratedPages,fragmentPages,imagePages});
    return new File([packed],(name||"Книга")+".epub",{type:"application/epub+zip"});
  }catch(err){
    if(err?.name==="PasswordException") throw new Error("PDF требует пароль. Для подготовки выберите доступную копию или отправьте PDF без изменений.");
    throw err;
  }finally{try { await recognizer?.close(); } finally { await task.destroy(); }}
}
