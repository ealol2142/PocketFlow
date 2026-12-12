import { strFromU8, strToU8 } from "./zip.mjs";

const key=s=>s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu,"");
const number=s=>s.match(/^\s*(\d+(?:\.\d+)+)\.?\s/u)?.[1];
const contentsHeading=/^(?:оглавление|содержание|contents|table of contents)$/iu;
const leader=/(?:(?:\.\s*){3,}|…+\s*)(\d{1,5})\s*$/u;

// Keep the hierarchy until the final spine is known. PDF destinations
// refer to physical pages, while many chapters share one XHTML document.
async function readOutline(pdf) {
  const indices=new Map();
  let count=0;
  async function walk(items,depth) {
    if (depth>24) throw new Error("PDF outline too deep");
    const result=[];
    for (const item of items || []) {
      if (++count>5000) throw new Error("PDF outline too large");
      let index;
      try {
        const dest=typeof item.dest==="string" ? await pdf.getDestination(item.dest) : item.dest;
        const ref=Array.isArray(dest) ? dest[0] : null;
        if (ref && typeof ref==="object" && Number.isInteger(ref.num)) {
          const id=ref.num+"/"+ref.gen;
          if (!indices.has(id)) indices.set(id,await pdf.getPageIndex(ref));
          index=indices.get(id);
        } else index=ref;
      } catch { /* Skip a broken destination without losing its siblings. */ }
      const title=String(item.title || "").trim();
      const page=Number.isInteger(index) && index>=0 && index<pdf.numPages ? index+1 : 0;
      const children=await walk(item.items,depth+1);
      if (title && (page || children.length)) result.push({page,title,children});
      else result.push(...children);
    }
    return result;
  }
  try { return await walk(await pdf.getOutline(),0); }
  catch { return []; }
}

export async function bookContents(pdf,chapterStarts,escape) {
  const roots=await readOutline(pdf);
  const entries=[], byPage=new Map(), printedPages=new Set();
  function index(items,depth) {
    for (const e of items) {
      e.depth=depth;
      e.id=entries.push(e);
      e.key=key(e.title);
      if (e.page) {
        if (!depth) chapterStarts.set(e.page,e.title);
        if (!byPage.has(e.page)) byPage.set(e.page,[]);
        byPage.get(e.page).push(e);
      }
      index(e.children,depth+1);
    }
  }
  index(roots,0);

  function printedRows(page,lines,head) {
    if (!contentsHeading.test(head?.trim()) && !contentsHeading.test(lines[0]?.text.trim())) return false;
    // A printed entry may occupy several lines. Only consume a prefix
    // when the combined title agrees with a real bookmark.
    let start=0;
    for (const [i,line] of lines.entries()) {
      const end=line.text.match(leader);
      if (!end) continue;
      const folio=Number(end[1]);
      for (let first=i;first>=Math.max(start,i-4);first--) {
        const title=lines.slice(first,i+1).map(l=>l.text.trim()).join(" ").replace(leader,"").trim();
        if (!title) continue;
        const label=key(title), section=number(title);
        const exact=entries.filter(e=>e.page && e.key===label);
        const candidates=exact.length===1 ? exact : (byPage.get(folio) || []).filter(e=>
          e.key===label || (section && number(e.title)===section && first===start));
        if (candidates.length!==1) continue;
        const entry=candidates[0];
        entry.printed=title;
        entry.printKey=label;
        const row={entry,length:i-first+1};
        for (let j=first;j<=i;j++) lines[j].contentsRow=row;
        printedPages.add(page);
        break;
      }
      start=i+1;
    }
    return printedPages.has(page);
  }

  function mark(page,lines,head) {
    if (!entries.length || !lines.length || printedRows(page,lines,head)) return;
    // Match entire headings, including wrapped titles. Never link to a
    // mention inside a sentence. Check neighbours for shifted PDF outlines.
    const pending=new Map();
    for (const p of [page,page-1,page+1]) {
      for (const e of byPage.get(p) || []) {
        if (e.match) continue;
        for (const label of [e.key,e.printKey]) {
          if (label && label.length>=3 && !pending.has(label)) pending.set(label,e);
        }
      }
    }
    if (!pending.size) return;
    const names=lines.map(l=>key(l.text));
    for (let i=0;i<lines.length;i++) {
      let label="", match, last;
      for (let j=i;j<Math.min(lines.length,i+5);j++) {
        if (!names[j] || lines[j].refs || leader.test(lines[j].text)) break;
        label+=names[j];
        const e=pending.get(label);
        if (e && !e.match) { match=e; last=j; }
      }
      if (!match) continue;
      match.match=page;
      const heading={entry:match,length:last-i+1};
      for (let j=i;j<=last;j++) lines[j].sectionHeading=heading;
      i=last;
    }
  }

  function finish(zip,destinations,redirects,uid,title) {
    // Only extrapolate an offset to bitmap-only pages when many independent
    // text headings agree. Explicit matches always take precedence.
    const matched=entries.filter(e=>e.match);
    const delta=matched.length>=4 && matched.every(e=>e.match-e.page===matched[0].match-matched[0].page)
      ? matched[0].match-matched[0].page : 0;
    const href=e=>{
      if (!e.page) return href(e.children[0]);
      if (e.href) return e.href;
      const page=e.match || redirects.get(e.page) || e.page+delta;
      return destinations.get(page) || destinations.get(e.page);
    };
    let added=0;
    const files=new Set(Array.from(printedPages,p=>destinations.get(p).split("#")[0]));
    for (const file of files) {
      const path="OEBPS/"+file, bytes=zip[path];
      const body=strFromU8(bytes).replace(/href="pf-contents-(\d+)"/g,
        (_,id)=>'href="'+href(entries[id-1])+'"');
      zip[path]=strToU8(body);
      added+=zip[path].length-bytes.length;
    }
    const items=roots.length ? roots : Array.from(destinations.keys(),page=>({
      title:"Страница "+page,page,id:page,children:[]
    }));
    function html(list) {
      if (!list.length) return "";
      return "<ol>"+list.map(e=>{
        const label=escape(e.printed || e.title);
        const link=e.page ? '<a href="'+href(e)+'">'+label+'</a>' : '<span>'+label+'</span>';
        return "<li>"+link+html(e.children)+"</li>";
      }).join("")+"</ol>";
    }
    let order=0,lastTarget;
    function ncx(list) {
      return list.map(e=>{
        const target=href(e);
        if (target!==lastTarget) order++;
        lastTarget=target;
        return '<navPoint id="n'+e.id+'" playOrder="'+order+'"><navLabel><text>'+escape(e.printed || e.title)+
          '</text></navLabel><content src="'+target+'"/>'+ncx(e.children)+'</navPoint>';
      }).join("");
    }
    const depth=1+entries.reduce((max,e)=>Math.max(max,e.depth),0);
    const legacy='<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head>'+
      '<meta name="dtb:uid" content="'+escape(uid)+'"/><meta name="dtb:depth" content="'+depth+'"/>'+
      '<meta name="dtb:totalPageCount" content="0"/><meta name="dtb:maxPageNumber" content="0"/></head>'+
      '<docTitle><text>'+escape(title)+'</text></docTitle><navMap>'+ncx(items)+'</navMap></ncx>';
    return {navigation:html(items),legacy,added};
  }
  return {mark,finish};
}

// Do not merge partial titles cut by a figure or a code block.
export function contentsBlock(lines,i,escape) {
  const line=lines[i], row=line.contentsRow || line.sectionHeading;
  if (!row) return;
  const {entry,length}=row;
  const group=lines.slice(i,i+length);
  if (group.length!==length || group.some(l=>l.code!==undefined || (l.contentsRow || l.sectionHeading)!==row)) return;
  const depth=Math.min(entry.depth,3);
  if (line.contentsRow) {
    const style='margin:'+(depth ? '.3em' : '1em')+' 0 .3em '+depth+'em;text-indent:0;text-align:left;'+
      (depth ? '' : 'font-weight:bold;page-break-after:avoid');
    return {length,html:'<p dir="auto" style="'+style+'"><a href="pf-contents-'+entry.id+'">'+escape(entry.printed)+'</a></p>'};
  }
  const heading=group.map(l=>l.text.trim()).join(" ");
  const tag="h"+(depth+1);
  // The spine writer knows whether this heading opens a new file, shares
  // the page's first block, or needs a separate fragment within the file.
  return {length,heading,section:entry,html:'<'+tag+' dir="auto">'+escape(heading)+'</'+tag+'>'};
}
