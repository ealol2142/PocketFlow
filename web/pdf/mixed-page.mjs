// A page can contain ordinary paragraphs, drawings and typeset equations.
// Keep overlapping rows together, then alternate text and raster regions.
import { canReflowPage } from "./text-page.mjs";
import { codeBlocks } from "./code-lines.mjs";
import { pageFragments } from "./page-image.mjs";

function ordinary(line, codeOK, page, styles) {
  if (line.dir==="rtl" || /[�\p{Co}]/u.test(line.text)) return false;
  const code=codeOK && line.code!==undefined;
  if (!code && !/\p{L}{2}/u.test(line.text) && !/\.{5,}\s*\d+$/u.test(line.text)) return false;
  if (!code && /[=∑∏∫√∮∂∇≠≈≤≥]/u.test(line.text) &&
      (line.text.match(/\p{L}{3,}/gu)||[]).length<3) return false;
  let right=line.x;
  const runs=line.runs.filter(r=>r.str.trim());
  if (!codeOK) {
    const probe={...line};
    delete probe.code;
    if (!codeBlocks([probe],styles,page) || probe.code!==undefined) return false;
  }
  return runs.every(r=>{
    const [a,b,c,d,x,y]=r.transform;
    const ok=a>0 && d>0 && !b && !c && r.dir!=="ttb" &&
      (line.refs?.has(r) || Math.abs(y-line.y)<.22*line.size) &&
      (code || (x-right<2*line.size && x>=right-.5*line.size));
    right=x+r.width;
    return ok;
  });
}

export async function mixedPage(page,ops,lines,styles,print) {
  if (page.rotate || !lines.length || lines.length>2000) return;
  const artwork=[];
  if (!canReflowPage(page,ops,lines,print,artwork)) return;
  // A margin printed before the body can share a line with the chapter
  // title. Keep it out of the middle of the prose and out of the text count.
  const [x0,y0,x1,y1]=page.view;
  const footer=lines[0];
  const folio=footer.runs.filter(r=>r.str.trim()).find(r=>{
    const x=(r.transform[4]+r.width/2-x0)/(x1-x0);
    return (x<.15 || x>.85) && /^\d+$/.test(r.str.trim()) &&
      [page.pageNumber,page.pageNumber-1].includes(Number(r.str));
  });
  const skip=folio && footer.y<y0+.08*(y1-y0) && footer.text.length<80 && lines[1]?.y>footer.y+(y1-y0)*.5;
  const ordered=lines.slice(skip ? 1 : 0).map(l=>({...l})).sort((a,b)=>b.y-a.y || a.x-b.x);
  const codeOK=codeBlocks(ordered,styles,page);
  const regions=artwork.map(([lo,hi])=>({lo,hi}));
  for (const line of ordered) {
    const row={lo:Infinity,hi:-Infinity};
    for (const r of line.runs) {
      if (!r.str.trim()) continue;
      const [a,b,c,d,,y]=r.transform;
      if (b || c || a<=0 || d<=0) {
        // Rotated diagram labels must stay in the figure. Bound both
        // endpoints of the glyph run and its ascent in page coordinates.
        const scale=Math.hypot(a,b), pad=1.2*Math.hypot(c,d);
        if (!scale || !pad || r.dir==="ttb" || !Number.isFinite(r.width)) return;
        const end=y+b*r.width/scale;
        row.lo=Math.min(row.lo,y-pad,end-pad);
        row.hi=Math.max(row.hi,y+pad,end+pad);
        continue;
      }
      row.lo=Math.min(row.lo,y-.22*d);
      row.hi=Math.max(row.hi,y+.78*d);
    }
    if (ordinary(line,codeOK,page,styles)) row.lines=[line];
    regions.push(row);
  }
  // Multiple baselines in the same band (columns, indices, fractions)
  // cannot be joined without changing their meaning.
  const rows=[];
  for (const r of regions.sort((a,b)=>b.hi-a.hi)) {
    const last=rows.at(-1);
    if (last && r.hi>last.lo) {
      last.lo=Math.min(last.lo,r.lo);
      // Closely set lines in a verified multiline title may overlap.
      // Any other overlap (including artwork) still requires a snapshot.
      const heading=r.lines?.[0].sectionHeading;
      if (heading && heading===last.lines?.[0].sectionHeading) last.lines.push(...r.lines);
      else delete last.lines;
    } else rows.push(r);
  }
  const blocks=[];
  for (const r of rows) {
    let block=blocks.at(-1);
    if (!block || !!block.lines!==!!r.lines) {
      block={hi:r.hi,lines:r.lines ? [] : null};
      blocks.push(block);
    }
    if (r.lines) block.lines.push(...r.lines);
    block.lo=r.lo;
  }
  // A folio or caption alone does not justify slicing up a page.
  if (!blocks.some(b=>b.lines?.some(l=>l.text.trim().length>=24))) return;
  const cuts=blocks.filter(b=>!b.lines);
  if (cuts.length>20) return;
  if (cuts.length && !await pageFragments(page,blocks,print?.ruled)) return;
  return blocks;
}
