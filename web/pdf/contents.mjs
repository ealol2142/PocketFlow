import { strFromU8, strToU8 } from "./zip.mjs";

const key=s=>s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu,"");
const number=s=>s.match(/^\s*(\d+(?:\.\d+)+)\.?\s/u)?.[1];
const contentsHeading=/^(?:(?:краткое|подробное)\s+)?(?:оглавление|содержание|contents|table of contents)$/iu;
const chapterLabel=/^(?:глава|chapter)\s+\d+\.?$/iu;
const shortTitle=s=>s.match(/^(?:chapter|part|appendix|глава|часть|приложение)\s+((?:\d+|[IVXLCDM]+|[A-ZА-Я])[\s.:–—-]+.+)$/iu)?.[1];
const leader=/(?:(?:\.\s*){3,}|…+\s*)(\d{1,5}|[IVXLCDM]{1,8})\s*$/u;
// A long title may leave room for just two dots. Require a real PDF
// bookmark before accepting such a short leader.
const bookmarkLeader=/(?:(?:\.\s*){2,}|…+\s*)(\d{1,5}|[IVXLCDM]{1,8})\s*$/u;

function samePrintedTitle(a,b) {
  if (a.length<20 || Math.abs(a.length-b.length)>3) return false;
  let left=0,right=0;
  while (left<a.length && a[left]===b[left]) left++;
  while (right<a.length-left && a.at(-1-right)===b.at(-1-right)) right++;
  return Math.min(left,right)>=6 && left+right>=.8*Math.max(a.length,b.length);
}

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
      const title=String(item.title || "").replace(/\0/g,"").replace(/\s+/gu," ").trim();
      const page=Number.isInteger(index) && index>=0 && index<pdf.numPages ? index+1 : 0;
      const children=await walk(item.items,depth+1);
      if (title && (page || children.length)) result.push({page,title,children});
      else result.push(...children);
    }
    // Some publishers make the chapter number and its title separate
    // sibling bookmarks. Require a repeated pattern on the same pages.
    const pair=(e,i)=>e.page && !e.children.length && chapterLabel.test(e.title) &&
      result[i+1]?.page===e.page && !chapterLabel.test(result[i+1].title);
    if (result.filter(pair).length<2) return result;
    const combined=[];
    for (let i=0;i<result.length;i++) {
      const e=result[i];
      if (!pair(e,i)) combined.push(e);
      else {
        const title=result[++i];
        title.title=e.title.replace(/\.$/u,"")+". "+title.title;
        combined.push(title);
      }
    }
    return combined;
  }
  try {
    const roots=await walk(await pdf.getOutline(),0);
    // Some PDF assemblers create bookmarks for the input filenames.
    // Promote the actual outline only if the other roots contribute
    // nothing except the cover and duplicates of those destinations.
    const body=roots.find(e=>e.page<=2 && /\.pdf$/iu.test(e.title) && e.children.length>=3);
    if (body) {
      const ids=new Set();
      function collect(e) {
        if (e.page) ids.add(e.page+":"+key(e.title));
        e.children.forEach(collect);
      }
      function duplicate(e) {
        return (!e.page || ids.has(e.page+":"+key(e.title))) && e.children.every(duplicate);
      }
      body.children.forEach(collect);
      if (roots.every(e=>e===body || (e.page===1 && !e.children.length) || duplicate(e))) return body.children;
    }
    return roots;
  }
  catch { return []; }
}

export async function bookContents(pdf,chapterStarts,escape) {
  const roots=await readOutline(pdf);
  const infer=!roots.length;
  const entries=[], byPage=new Map(), printedPages=new Set();
  function index(items,depth) {
    for (const e of items) {
      e.depth=depth;
      e.id=entries.push(e);
      e.key=key(e.title);
      if (e.page) {
        if (!infer && !depth) chapterStarts.set(e.page,e.title);
        if (!byPage.has(e.page)) byPage.set(e.page,[]);
        byPage.get(e.page).push(e);
      }
      index(e.children,depth+1);
    }
  }
  index(roots,0);

  // A typeset contents page is a list of candidates, not destinations.
  // Keep the original text until the spine writer confirms a real heading.
  function inferRows(page,lines,first) {
    const rows=[];
    let start=first, previous=entries.at(-1)?.page || 0;
    for (let i=first;i<lines.length;i++) {
      const end=lines[i].text.match(leader);
      if (!end) continue;
      const folio=Number(end[1]);
      if (!Number.isInteger(folio)) { start=i+1; continue; }
      if (folio<previous || !folio || folio>pdf.numPages) return false;
      const group=lines.slice(start,i+1);
      const original=group.map(l=>l.text.trim()).join(" ");
      const title=original.replace(leader,"").trim();
      if (group.length<=5 && title.length<=300 && key(title).length>=3) {
        rows.push({group,entry:{page:folio,title,printed:title,original,children:[]}});
      }
      start=i+1;
      previous=folio;
    }
    if (rows.length<2 || entries.length+rows.length>5000) return false;
    for (const {group,entry} of rows) {
      index([entry],0);
      const row={entry,length:group.length};
      for (const line of group) line.contentsRow=row;
    }
    printedPages.add(page);
    return true;
  }

  // Front matter can shift printed page numbers. Learn the offset from
  // unique titles before resolving titles that recur in several chapters.
  let shift, agreements=0, printedIndex=0, carry;
  function printedRows(page,lines,head) {
    const heading=contentsHeading.test(lines[0].text.trim());
    if (!heading && !contentsHeading.test(head?.trim()) && !printedPages.has(page-1)) return false;
    if (infer) return inferRows(page,lines,heading ? 1 : 0);
    // Only join across a page boundary when the previous fragment was
    // actually emitted and both pieces together match the exact bookmark.
    if (carry?.emitted && carry.page===page-1 && lines.length>1 && !heading) {
      const {entry,prefix}=carry;
      const end=lines[0].text.match(bookmarkLeader);
      if (end && key(prefix+lines[0].text.slice(0,end.index))===entry.key &&
          (agreements<3 || Number(end[1])+shift===entry.page)) {
        entry.printedIndex ??= ++printedIndex;
        carry.joined=true;
        lines.shift();
        printedPages.add(page);
      }
    }
    carry=undefined;
    // A printed entry may occupy several lines. Only consume a prefix
    // when the combined title agrees with a real bookmark.
    const groups=new Map();
    let start=heading ? 1 : 0;
    for (const [i,line] of lines.entries()) {
      const end=line.text.match(bookmarkLeader);
      if (!end) {
        // Part headings are often the only rows without a page number.
        const label=key(line.text);
        const parts=entries.filter(e=>e.page && !e.depth && e.key===label);
        if (i>=start && parts.length===1 && lines.some(l=>bookmarkLeader.test(l.text))) {
          const entry=parts[0];
          entry.printed=entry.title;
          entry.printedIndex ??= ++printedIndex;
          line.contentsRow={entry,length:1};
          printedPages.add(page);
          start=i+1;
        }
        continue;
      }
      const folio=Number(end[1]);
      const physical=agreements>=3 ? folio+shift : folio;
      if (Number.isInteger(physical)) {
        if (!groups.has(physical)) groups.set(physical,[]);
        groups.get(physical).push(lines.slice(start,i+1));
      }
      for (let first=i;first>=Math.max(start,i-4);first--) {
        const title=lines.slice(first,i+1).map(l=>l.text.trim()).join(" ").replace(bookmarkLeader,"")
          .replace(/\.{3,}[\s.*-]*$/u,"").replace(/\s+\.(?=\s)/gu,".").trim();
        if (!title) continue;
        const label=key(title), section=number(title);
        const exact=entries.filter(e=>e.page && e.key===label);
        const candidates=exact.length===1 ? exact : (byPage.get(physical) || []).filter(e=>
          e.key===label || key(shortTitle(e.title) || "")===label ||
          (section && number(e.title)===section && first===start) ||
          // Allow an isolated OCR error inside a long title only on a
          // verified page and with both ends of the title intact.
          (agreements>=3 && first===start && samePrintedTitle(label,e.key)));
        // Repeated labels such as chapter summaries can have a bookmark
        // on the facing page. Require a unique neighbouring exact match.
        if (!candidates.length && exact.length>1 && Number.isInteger(physical)) {
          const near=exact.filter(e=>Math.abs(e.page-physical)===1);
          if (near.length===1) candidates.push(near[0]);
        }
        if (candidates.length!==1) continue;
        const entry=candidates[0];
        entry.printedIndex ??= ++printedIndex;
        if (exact.length===1 && Number.isInteger(folio)) {
          const offset=entry.page-folio;
          agreements=shift===offset ? agreements+1 : 1;
          shift=offset;
        }
        // Dot leaders can occupy every space in a bold heading.
        entry.printed=(entry.key===label || section) && !/^(?:глава|chapter)\.\d/iu.test(title) ? title : entry.title;
        entry.printKey=label;
        const row={entry,length:i-first+1};
        for (let j=first;j<=i;j++) lines[j].contentsRow=row;
        printedPages.add(page);
        break;
      }
      start=i+1;
    }
    // A translated edition can retain older bookmark wording. Compare
    // row counts or use a known adjacent entry to infer the position.
    // Restore the original row unless the body confirms the new wording.
    for (const [physical,rows] of groups) {
      const targets=byPage.get(physical) || [];
      const offsets=new Set();
      for (const [i,r] of rows.entries()) {
        const known=r.at(-1).contentsRow?.entry;
        if (known) offsets.add(known.id-1-i);
      }
      if (offsets.size>1 || (!offsets.size && rows.length!==targets.length)) continue;
      const [base]=offsets;
      for (const [i,group] of rows.entries()) {
        const entry=base===undefined ? targets[i] : entries[base+i];
        if (!entry?.page || Math.abs(entry.page-physical)>1 || entry.printed || entry.candidate ||
            group.length>4 || !group.length) continue;
        const original=group.map(l=>l.text.trim()).join(" ");
        // A duplicated word in the printed contents is only removed if
        // the resulting title is verified against the body below.
        const title=original.replace(bookmarkLeader,"").trim()
          .replace(/(^|\s)(\p{L}{5,})\s+\2(?=\s|$)/gu,"$1$2");
        if (key(title).length<4 || title.length>240) continue;
        const row={entry,length:group.length,original,title};
        entry.candidate=row;
        for (const l of group) l.contentsRow=row;
        printedPages.add(page);
      }
    }
    if (printedPages.has(page) && start===lines.length-1) {
      const prefix=lines.at(-1).text.trim(), section=number(prefix), label=key(prefix);
      const matches=section && label.length>=12 && entries.filter(e=>
        e.page && number(e.title)===section && e.key.length>label.length && e.key.startsWith(label));
      if (matches?.length===1) {
        const entry=matches[0];
        carry={entry,page,prefix,length:1};
        entry.partial=lines.at(-1).contentsRow=carry;
      }
    }
    return printedPages.has(page);
  }

  function mark(page,lines,head,scanned=false) {
    if (!lines.length || printedRows(page,lines,head) || !entries.length) return;
    // Match entire headings, including wrapped titles. Never link to a
    // mention inside a sentence. Check neighbours for shifted PDF outlines.
    const pending=new Map(), abbreviated=new Map();
    for (const p of [page,page-1,page+1]) {
      for (const e of byPage.get(p) || []) {
        if (e.match) continue;
        const candidate=e.candidate && key(e.candidate.title);
        for (const label of [e.key,e.printKey,candidate]) {
          if (label && label.length>=3 && !pending.has(label)) pending.set(label,e);
        }
        // Only omit the type prefix on the exact destination page, with
        // the number/letter and the entire remaining title still present.
        const short=shortTitle(e.candidate?.title || e.title);
        if (p===page && short && key(short).length>=4) abbreviated.set(key(short),e);
      }
    }
    if (!pending.size && !byPage.has(page)) return;
    // OCR can combine an uppercase heading with the next table cell,
    // or the bookmark can omit the final letter. Keep the source text.
    if (scanned && !infer) {
      for (const e of byPage.get(page) || []) {
        if (e.match || e.key.length<18) continue;
        const upper=e.title.toUpperCase();
        const full=lines.find(l=>l.text.startsWith(upper) && /^\p{Lu}$/u.test(l.text.slice(upper.length)));
        if (full && !pending.has(key(full.text))) pending.set(key(full.text),e);
        const i=lines.findIndex(l=>l.text.startsWith(upper+" "));
        if (i>=0) {
          const rest=lines[i].text.slice(upper.length).trim();
          lines.splice(i,1,{text:upper},{text:rest});
        }
      }
    }
    // A superscript can belong to a footnote on the heading itself.
    // Ignore it for matching only when the same page has the note, and
    // keep the marker in the resulting heading for pageNotes to resolve.
    const notes=new Set(lines.filter(l=>l.noteMarker).map(l=>l.noteMarker.str.trim()));
    const suffixes=lines.map(l=>{
      if (l.refs?.size!==1 || !notes.size) return;
      const [[run,index]]=l.refs, mark=run.str.trim();
      if (notes.has(mark) && l.text.slice(index).trim()===mark) return mark;
    });
    const names=lines.map((l,i)=>key(suffixes[i] ? l.text.trimEnd().slice(0,-suffixes[i].length) : l.text));
    const sizes=lines.filter(l=>l.size && l.text.length>=25).map(l=>l.size).sort((a,b)=>a-b);
    const normal=sizes[sizes.length>>1];
    for (const e of byPage.get(page) || []) {
      if (!e.match && e.key.length===2 && lines.some((l,i)=>l.size>normal && names[i]===e.key)) pending.set(e.key,e);
    }
    for (let i=0;i<lines.length;i++) {
      let label="", match, last;
      for (let j=i;j<Math.min(lines.length,i+5);j++) {
        const refs=lines[j].refs;
        if (!names[j] || (j>i && suffixes[j-1]) ||
            (refs && !suffixes[j] && ![...refs.keys()].every(r=>/^[*∗⁎†‡]+$/u.test(r.str.trim()))) ||
            leader.test(lines[j].text)) break;
        label+=names[j];
        const e=pending.get(label) || (i===0 && abbreviated.get(label));
        if (!e || e.match) continue;
        // A command name in a listing can precede a larger heading with
        // exactly the same spelling. Prefer the heading on its own page.
        if (i===j && normal && lines[i].size<=normal && (e.page===page+1 ||
            lines.some((l,k)=>k>i && names[k]===label && l.size>lines[i].size*1.1))) continue;
        match=e; last=j;
      }
      if (!match) continue;
      match.match=page;
      const matchedKey=names.slice(i,last+1).join("");
      if (match.candidate && (key(match.candidate.title)===matchedKey ||
          (abbreviated.get(matchedKey)===match && key(shortTitle(match.candidate.title) || "")===matchedKey))) {
        match.printed=match.candidate.title;
        match.candidate.confirmed=true;
      }
      if (infer && i===0) chapterStarts.set(page,match.title);
      const heading={entry:match,length:last-i+1,first:lines[i].text,note:suffixes[last]};
      if (abbreviated.get(names.slice(i,last+1).join(""))===match) heading.title=match.printed || match.title;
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
      const body=strFromU8(bytes).replace(/<a href="pf-contents-(\d+)">([^<]*)<\/a>/g,(_,id,label)=>{
        const entry=entries[id-1];
        if (entry.candidate && label===escape(entry.candidate.title) && !entry.candidate.confirmed)
          return escape(entry.candidate.original);
        if (entry.partial && label===escape(entry.partial.prefix)) {
          if (!entry.partial.joined) return label;
          label=escape(entry.title);
        }
        if (infer && !entry.href) return escape(entry.original);
        return '<a href="'+href(entry)+'">'+label+'</a>';
      });
      zip[path]=strToU8(body);
      added+=zip[path].length-bytes.length;
    }
    const verified=infer ? entries.filter(e=>e.href) : roots;
    const items=verified.length ? verified : Array.from(destinations.keys(),page=>({
      title:"Страница "+page,page,id:page,children:[]
    }));
    // Some editors append late bookmarks out of reading order. Only
    // reorder siblings with complete, physically consistent evidence.
    function orderSiblings(list) {
      for (const e of list) orderSiblings(e.children);
      if (list.length<2 || !list.every(e=>e.printedIndex && e.page)) return;
      const ordered=list.slice().sort((a,b)=>a.printedIndex-b.printedIndex);
      if (ordered.every((e,i)=>!i || (e.match || e.page)>=(ordered[i-1].match || ordered[i-1].page))) {
        list.splice(0,list.length,...ordered);
      }
    }
    if (!infer) orderSiblings(items);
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
  return {mark,finish,hasDestination:page=>byPage.has(page)};
}

// Do not merge partial titles cut by a figure or a code block.
export function contentsBlock(lines,i,escape) {
  const line=lines[i], row=line.contentsRow || line.sectionHeading;
  if (!row) return;
  const {entry}=row;
  // A figure can overlap the end of a wrapped heading. Anchor its
  // first line without duplicating the continuation inside the picture.
  const length=line.sectionHeading && row.first===line.text
    ? Math.min(row.length,lines.length-i) : row.length;
  const group=lines.slice(i,i+length);
  // A display font containing only chapter numbers can look monospace.
  // Trust the number only as part of a verified, complete chapter title.
  const chapterNumber=row.title && length===row.length && length>1 &&
    /^\d+\.?$/u.test(line.text.trim()) && line.size>1.35*group[1]?.size;
  if (group.length!==length || group.some((l,j)=>(l.code!==undefined && !(j===0 && chapterNumber)) ||
      (l.contentsRow || l.sectionHeading)!==row)) return;
  const depth=Math.min(entry.depth,3);
  if (line.contentsRow) {
    row.emitted=true;
    const style='margin:'+(depth ? '.3em' : '1em')+' 0 .3em '+depth+'em;text-indent:0;text-align:left;'+
      (depth ? '' : 'font-weight:bold;page-break-after:avoid');
    return {length,html:'<p dir="auto" style="'+style+'"><a href="pf-contents-'+entry.id+'">'+escape(row.prefix || row.title || entry.printed)+'</a></p>'};
  }
  const note=length===row.length && row.note;
  const title=group.map(l=>l.text.trim()).join(" ");
  const heading=(length===row.length && row.title) || (note ? title.slice(0,-note.length).trimEnd() : title);
  const suffix=note ? "<sup>"+escape(note)+"</sup>" : "";
  const tag="h"+(depth+1);
  // The spine writer knows whether this heading opens a new file, shares
  // the page's first block, or needs a separate fragment within the file.
  return {length,heading,section:entry,html:'<'+tag+' dir="auto">'+escape(heading)+suffix+'</'+tag+'>'};
}
