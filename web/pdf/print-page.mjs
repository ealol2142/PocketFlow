import { OPS, Util } from "./pdf.min.mjs";

// Locate a printed folio paired with a long, thin rule. The page count can
// include a front cover. Do not treat a short footnote rule or an arbitrary
// number in a table as the edge of the text area.
function ruledMargins(ink, page, pageNumber, seen, ops) {
  const [x0,y0,x1,y1] = page.view, w=x1-x0, h=y1-y0;
  const folio = [ink[0],ink[1],ink.at(-1)].find(r=>{
    const [a,b,c,d,x,y]=r.transform;
    const mid=(x+r.width/2-x0)/w;
    return a>0 && d>0 && !b && !c && y>y0 && y<y0+.10*h &&
      (mid<.23 || mid>.77 || Math.abs(mid-.5)<.10) &&
      /^[1-9]\d{0,3}$/u.test(r.str.trim()) && [pageNumber,pageNumber-1].includes(Number(r.str));
  });
  const head=ink[0], [,,,size,,y]=head.transform;
  const key="ruled|"+head.str.trim()+"|"+Math.round(y)+"|"+Math.round(size);
  // A chapter's last page may have a running head but no page number.
  if (!ops || (!folio && !seen.has(key))) return;
  const paired=head!==folio && y>y1-.10*h && size>0 && (!folio || size<=folio.height*1.1) &&
    head.str.length<120 && !head.transform[1] && !head.transform[2];
  const stack=[];
  let matrix=[1,0,0,1,0,0], width=1, top, bottom;
  // Only plain horizontal strokes aligned with a margin label are candidates.
  for (const [i,op] of ops.fnArray.entries()) {
    const args=ops.argsArray[i];
    if (op===OPS.save) stack.push({matrix,width});
    else if (op===OPS.restore) {
      if (!stack.length) return;
      ({matrix,width}=stack.pop());
    } else if (op===OPS.transform) matrix=Util.transform(matrix,args);
    else if (op===OPS.setLineWidth) width=args[0];
    else if (op===OPS.setGState) {
      for (const [key,value] of args[0]) if (key==="LW") width=value;
    } else if (op===OPS.constructPath && args[0]===OPS.stroke && !matrix[1] && !matrix[2]) {
      const path=args[1][0];
      if (path?.length!==6 || path[0]!==0 || path[3]!==1 || path[2]!==path[5] ||
          Math.abs(width*matrix[3])>1.6) continue;
      const left=matrix[0]*path[1]+matrix[4], right=matrix[0]*path[4]+matrix[4];
      const pos=matrix[3]*path[2]+matrix[5];
      if (Math.abs(right-left)<.55*w) continue;
      const aligned=r=>Math.min(Math.abs(r.transform[4]-Math.min(left,right)),
        Math.abs(r.transform[4]+r.width-Math.max(left,right)),
        Math.abs(r.transform[4]+r.width/2-(left+right)/2))<r.height;
      const gap=folio && pos-folio.transform[5];
      if (folio && gap>.7*folio.height && gap<2*folio.height && pos<y0+.12*h && aligned(folio)) bottom={i,pos};
      if (paired && y-pos>.25*size && y-pos<1.6*size && pos>y1-.12*h && aligned(head)) top={i,pos};
      if ((!folio || bottom) && (top || !paired)) break;
    }
  }
  if (folio && (!bottom || ink.some(r=>r!==folio && r.transform[5]-.25*r.height<=bottom.pos))) return;
  if (top && ink.some(r=>r!==head && r.transform[5]+.8*r.height>=top.pos)) top=undefined;
  if (!bottom && !top) return;
  if (top) seen.add(key);
  return {folio,head:top && head,top,bottom};
}

// Some print PDFs paint both running margins before they paint the body.
// Identify this order explicitly instead of sorting columns or moving body text.
export function printMargins(items, page, pageNumber, seen, ops) {
  if (page.rotate !== 0) return null;
  const ink = items.filter(item => item.str?.trim());
  if (ink.length < 2) return null;
  const ruled=ruledMargins(ink,page,pageNumber,seen,ops);
  if (ruled) {
    const body=items.filter(item=>item!==ruled.folio && item!==ruled.head);
    // Retain paint offsets for exact matching of masked or clipped text.
    const first=ink.findIndex(r=>r!==ruled.folio && r!==ruled.head);
    if (first<0) return null;
    const before=ink.slice(0,first).map(r=>r.str).join("");
    const after=ink.at(-1)===ruled.folio ? ruled.folio.str : "";
    return {items:body,ruled,before,after};
  }
  if (ink.length < 3) return null;
  const [x0,y0,x1,y1] = page.view, w = x1-x0, h = y1-y0;
  const pageIndex = ink.slice(0,2).findIndex(item => {
    const [a,b,c,d,x,y] = item.transform;
    return a>0 && d>0 && !b && !c && item.str.trim()===String(pageNumber) &&
      y<y0+.13*h && Math.abs(x+item.width/2-(x0+w/2))<.18*w;
  });
  if (pageIndex<0 || ink[pageIndex+1].transform[5] < ink[pageIndex].transform[5]+h*.2) return null;
  const folio=ink[pageIndex], prefix=ink.slice(0,pageIndex+1);
  const omit=new Set([folio]);
  if (pageIndex===1) {
    const head=ink[0], top=(head.transform[5]-y0)/h;
    if (top<.86 || head.fontName!==folio.fontName || head.str.length>120) return null;
    const key=head.str.trim()+'|'+Math.round(top*100);
    if (seen.has(key)) omit.add(head);
    seen.add(key);
  }
  const body=items.filter(item=>!omit.has(item));
  return {items:body, prefix};
}
