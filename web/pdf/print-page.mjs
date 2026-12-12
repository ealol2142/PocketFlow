// Some print PDFs paint both running margins before they paint the body.
// Identify this order explicitly instead of sorting columns or moving body text.
export function printMargins(items, page, pageNumber, seen) {
  if (page.rotate !== 0) return null;
  const ink = items.filter(item => item.str?.trim());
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
  // Restore the baseline of superscript footnote markers immediately following ordinary
  // text. All other raised symbols retain their original geometry.
  const aligned=body.map((item,i)=>{
    if (!/^[*∗†‡]+$/u.test(item.str||'')) return item;
    const before=body[i-1];
    if (!before?.str?.trim()) return item;
    const [a,b,c,d,x,y]=item.transform, base=before.transform;
    if (b || c || base[1] || base[2] || d<=0 || d>=.8*base[3] || y<=base[5] ||
        y-base[5]>.75*base[3] ||
        Math.abs(x-before.width-base[4])>.45*base[3]) return item;
    return {...item,transform:[a,b,c,base[3],x,base[5]]};
  });
  return {items:aligned, prefix};
}
