// PDF.js 6.5 records both painted shapes and clipping paths as constructPath.
import { OPS, Util } from "./pdf.min.mjs";

const plain = new Set([
  OPS.dependency, OPS.setLineCap, OPS.setLineJoin, OPS.setMiterLimit, OPS.setDash,
  OPS.setRenderingIntent, OPS.setFlatness, OPS.beginText, OPS.endText, OPS.setCharSpacing,
  OPS.setWordSpacing, OPS.setLeading, OPS.moveText, OPS.setLeadingMoveText, OPS.setTextMatrix,
  OPS.nextLine, OPS.setStrokeRGBColor, OPS.endMarkedContent
]);

function contains(a, b) {
  return a[0] <= b[0] && a[1] <= b[1] && a[2] >= b[2] && a[3] >= b[3];
}

// The worker packs DrawOPS as moveTo=0, lineTo=1, closePath=4. A bounding
// box alone cannot distinguish a rectangular clip from a triangle or a hole.
function isRectangle(p) {
  if (p?.length !== 13 || p[0] !== 0 || p[3] !== 1 || p[6] !== 1 || p[9] !== 1 || p[12] !== 4) return false;
  return (p[2] === p[5] && p[4] === p[7] && p[8] === p[11] && p[10] === p[1]) ||
         (p[1] === p[4] && p[5] === p[8] && p[7] === p[10] && p[11] === p[2]);
}

function lineBounds(l) {
  return l.bounds || [l.x - l.size*.25, l.y - l.size*.35, l.right + l.size*.25, l.y + l.size*1.2];
}

function hasStackedTerms(lines, box, y) {
  let above, below;
  for (const l of lines) {
    const d = l.y - y;
    if (Math.abs(d) > 2.5*l.size || l.right < box[0] || l.x > box[2]) continue;
    if (d > 0 && (!above || l.y < above.y)) above = l;
    if (d < 0 && (!below || l.y > below.y)) below = l;
  }
  // A full-width bar can separate a numerator and denominator. Keep short
  // symbolic rows intact. Paragraphs and verified code can span dividers.
  return [above,below].every(l => l && l.code === undefined && !/\p{L}{3,}[\s,]+\p{L}{3,}/u.test(l.text));
}

function safeGState(key, value) {
  return ((key === "ca" || key === "CA") && value === 1) ||
    (key === "BM" && value === "source-over") || (key === "SMask" && !value) ||
    (key === "TR" && !value) || ["LC", "LJ", "ML", "D", "RI", "FL"].includes(key);
}

// An empty optional Form is sometimes attached to every page. Its local
// transforms cannot change the page. Never extract optional text or art.
function emptyOptionalForm(ops,start) {
  if (ops[start]!==OPS.paintFormXObjectBegin) return 0;
  let depth=0;
  for (let i=start+1;i<ops.length;i++) {
    if (ops[i]===OPS.save) depth++;
    else if (ops[i]===OPS.restore && depth) depth--;
    else if (ops[i]===OPS.paintFormXObjectEnd && !depth && ops[i+1]===OPS.endMarkedContent) return i+1;
    else if (ops[i]!==OPS.transform) break;
  }
  return 0;
}

export function canReflowPage(page, ops, lines, print, artwork = null) {
  const printPrefix=print?.prefix || [];
  const view = page.view;
  const width = view[2] - view[0], height = view[3] - view[1];
  const textBoxes = lines.map(lineBounds);
  if (!lines.length || !textBoxes.every(box => contains(view, box))) return false;
  if (!artwork && lines.some(l => l.code === undefined &&
      /[=∑∏∫√∮∂∇≠≈≤≥]/u.test(l.text.replace(/\b(?:www\.|https?:\/\/)\S+/giu,"")))) return false;
  const hasRunBounds = lines.every(l => l.bounds);
  const titleOnly = lines[0].sectionHeading?.length===lines.length &&
    lines.every(l=>l.sectionHeading===lines[0].sectionHeading);
  const hasProse = titleOnly || lines.some(l => l.text.trim().length >= 32);
  let state = {matrix:[1,0,0,1,0,0], lineWidth:1, luma:0};
  const stack = [];
  const forms = [];
  // A tinted box is a background only when the preceding paint consists
  // entirely of the identified margins, both outside the box.
  const prefixText=printPrefix.map(item=>item.str).join("").replace(/\s/gu,"");
  let paintedPrefix="", inPrefix=printPrefix.length>0;
  const rulePositions = [];
  let clipping = false, drewText = false, figureDepth=0;
  // Pale or clipped glyphs must stay in their original rendering. Match the
  // paint stream exactly to the extracted rows before trusting any positions.
  const compact=s=>s.normalize("NFKC").replace(/[\s\u00ad]/gu,"");
  const masked=[];
  let painted="";

  for (let i = 0; i < ops.fnArray.length; i++) {
    const op = ops.fnArray[i], args = ops.argsArray[i];
    if (figureDepth && op===OPS.endMarkedContent) figureDepth--;
    if (plain.has(op)) continue;
    switch (op) {
      // Repeated page furniture is often stored as a full-sheet Form
      // XObject. Inspect all its operations with their own graphics state.
      // A transformed or cropped form still needs the original rendering.
      case OPS.paintFormXObjectBegin: {
        const [matrix,bounds]=args;
        const identity=[1,0,0,1,0,0];
        if (clipping || !state.matrix.every((v,j)=>v===identity[j]) ||
            (matrix && !matrix.every((v,j)=>v===identity[j])) ||
            !bounds || !bounds.every((v,j)=>Math.abs(v-view[j])<.01)) return false;
        forms.push({state,depth:stack.length});
        state={...state};
        break;
      }
      case OPS.paintFormXObjectEnd: {
        const form=forms.pop();
        if (!form || clipping || stack.length!==form.depth) return false;
        state=form.state;
        break;
      }
      case OPS.save: stack.push({...state}); break;
      case OPS.restore:
        if (!stack.length) return false;
        state = stack.pop();
        break;
      case OPS.transform: state.matrix = Util.transform(state.matrix,args); break;
      case OPS.setLineWidth: state.lineWidth = args[0]; break;
      case OPS.setFillRGBColor: {
        const color = args[0];
        if (!/^#[\da-f]{6}$/i.test(color)) return false;
        const n = parseInt(color.slice(1),16);
        state.luma = .2126*(n >> 16) + .7152*((n >> 8) & 255) + .0722*(n & 255);
        break;
      }
      case OPS.setGState:
        for (const [key,value] of args[0]) {
          if (key === "LW") state.lineWidth = value;
          else if (!safeGState(key,value)) return false;
        }
        break;
      case OPS.setTextRenderingMode:
      case OPS.setTextRise:
        if (args[0] !== 0) return false;
        break;
      case OPS.setHScale:
        if (!(args[0] > 0)) return false;
        break;
      case OPS.setFont: {
        const fonts = page.commonObjs;
        if (fonts.has(args[0]) && fonts.get(args[0])?.isType3Font) return false;
        break;
      }
      case OPS.beginMarkedContent:
      case OPS.beginMarkedContentProps: {
        const tag=args[0]?.name ?? args[0];
        if (tag==="OC" && !clipping) {
          const end=emptyOptionalForm(ops.fnArray,i+1);
          if (end) { i=end; break; }
        }
        if (/^(OC|Table|TR|TD|TH|Formula)$/.test(tag)) return false;
        // A tagged image can share a page with prose. Preserve a figure
        // containing text as a whole rather than reflowing its labels.
        if (tag==="Figure" && !artwork) return false;
        if (figureDepth || tag==="Figure") figureDepth++;
        break;
      }
      case OPS.showText:
      case OPS.showSpacedText:
      case OPS.nextLineShowText:
      case OPS.nextLineSetSpacingShowText:
        if (clipping || figureDepth) return false;
        if (artwork) {
          const glyphs=args.at(-1);
          if (!Array.isArray(glyphs)) return false;
          const chunk=compact(glyphs.map(g=>g?.unicode||"").join(""));
          if (chunk && (state.luma>180 || state.clipped)) masked.push([painted.length,painted.length+chunk.length]);
          painted+=chunk;
        } else if (state.luma>180) return false;
        if (inPrefix) {
          const glyphs=args.at(-1);
          if (Array.isArray(glyphs)) paintedPrefix+=glyphs.map(g=>g?.unicode||"").join("").replace(/\s/gu,"");
          else inPrefix=false;
          inPrefix=inPrefix && prefixText.startsWith(paintedPrefix);
        }
        drewText = true;
        break;
      case OPS.clip:
      case OPS.eoClip: clipping = true; break;
      case OPS.shadingFill: {
        // A gradient paints the current clip, often just one part of a
        // diagram. Keep that whole band as artwork, including any labels.
        if (!artwork || clipping || !state.clipBand) return false;
        const [lo,hi]=state.clipBand;
        if (lo<hi) artwork.push([lo,hi]);
        break;
      }
      case OPS.paintImageXObject:
      case OPS.paintInlineImageXObject:
      case OPS.paintImageMaskXObject: {
        if (!artwork) return false;
        const box=[Infinity,Infinity,-Infinity,-Infinity];
        Util.axialAlignedBoundingBox([0,0,1,1],state.matrix,box);
        artwork.push([box[1],box[3]]);
        break;
      }
      case OPS.constructPath: {
        if (!clipping && (print?.ruled?.bottom?.i===i || print?.ruled?.top?.i===i)) break;
        const [paint,[path],bbox] = args;
        if (!clipping && paint === OPS.endPath) break;
        const matrix = state.matrix;
        if (!bbox) return false;
        if (matrix[1]!==0 || matrix[2]!==0) {
          // A tilted line or arrow belongs to the diagram. Its vertical
          // extent can be bounded without extracting anything from it.
          if (!artwork || clipping) return false;
          const ys=[];
          for (const x of [bbox[0],bbox[2]]) for (const y of [bbox[1],bbox[3]])
            ys.push(matrix[1]*x+matrix[3]*y+matrix[5]);
          const pad=Math.abs(state.lineWidth)*Math.hypot(matrix[1],matrix[3])+.5;
          if (!ys.every(Number.isFinite) || !Number.isFinite(pad)) return false;
          artwork.push([Math.min(...ys)-pad,Math.max(...ys)+pad]);
          break;
        }
        const box = [Infinity,Infinity,-Infinity,-Infinity];
        Util.axialAlignedBoundingBox(bbox,matrix,box);
        const rect = isRectangle(path);
        if (clipping) {
          if (paint !== OPS.endPath) return false;
          if (artwork) {
            if (!box.every(Number.isFinite)) return false;
            // Intersect in page coordinates before later transforms.
            // save/restore retain the previous band without mutating it.
            const [lo,hi]=state.clipBand || [view[1],view[3]];
            state.clipBand=[Math.max(lo,box[1]),Math.min(hi,box[3])];
          }
          if (!rect || (!contains(box,view) && !(hasRunBounds && textBoxes.every(b => contains(box,b))))) {
            if (!artwork) return false;
            // Graphic clips may be local to a diagram. Do not expose text
            // drawn within such a clip, even if the path is rectangular.
            state.clipped=true;
          }
          clipping = false;
          break;
        }
        const fill = paint === OPS.fill || paint === OPS.eoFill;
        if (rect && fill && !drewText && state.luma >= 232 && contains(box,view)) break;
        if (rect && fill && state.luma>=224 && inPrefix && prefixText===paintedPrefix &&
            printPrefix.every(item=>item.transform[5]-item.height>box[3] || item.transform[5]+item.height<box[1])) break;
        // In the mixed-page pass keep a snapshot and extract prose only from
        // horizontal bands entirely clear of graphical paint.
        if (artwork) {
          const pad=fill ? 0 : Math.abs(state.lineWidth*matrix[3])/2+.5;
          // A dotted rule may separate a chapter number from its title.
          // It is decoration only when both lines match one known heading.
          if (paint===OPS.stroke && (path?.length===6 || path?.length===12) && path[0]===0 && path[3]===1 &&
              box[1]===box[3] && box[2]-box[0]>.6*width && pad<4 &&
              lines.some((l,j)=>l.sectionHeading && lines[j+1]?.sectionHeading===l.sectionHeading &&
                l.y-.2*l.size>box[3]+pad && lines[j+1].y+lines[j+1].size<box[1]-pad)) break;
          artwork.push([box[1]-pad,box[3]+pad]);
          break;
        }
        const line = path?.[0] === 0 && path[3] === 1 && (path.length === 6 || (path.length === 7 && path[6] === 4));
        let thickness = box[3] - box[1];
        if (line && paint === OPS.stroke && thickness === 0) {
          thickness = Math.abs(state.lineWidth*matrix[3]);
          box[1] -= thickness/2;
          box[3] += thickness/2;
        } else if (!(rect && fill)) return false;
        const y = (box[1]+box[3])/2;
        const interior = y > view[1]+height*.15 && y < view[3]-height*.15;
        const noteRule = (printPrefix.length || print?.ruled?.bottom) && y<view[1]+height*.55 && thickness<=1 &&
          lines.some(l=>/^\s*[∗⁎*†‡]/u.test(l.text) && l.y<y && y-l.y<l.size*2.5 && Math.abs(l.x-box[0])<l.size*4);
        const minWidth = width * (noteRule ? .10 : interior ? .60 : .25);
        if (!hasProse || rulePositions.length >= 5 || thickness > 1.6 || box[2]-box[0] < minWidth) return false;
        // Rules may start beside a section title. Keep strokes crossing even
        // one word, closely ruled table rows and fraction bars in the image.
        // A rule above a verified part title may fall within the extra
        // ascent padding. Check the actual runs, including raised glyphs.
        const aboveTitle = titleOnly && lines.every(l=>l.runs.every(r=>
          !r.str.trim() || (r.transform[1]===0 && r.transform[5]+r.height<box[1])));
        if (!aboveTitle && textBoxes.some(b => b[0] <= box[2] && b[2] >= box[0] && b[1] <= box[3] && b[3] >= box[1])) return false;
        if (rulePositions.some(other => Math.abs(other-y) < height*.04)) return false;
        if (interior && hasStackedTerms(lines,box,y)) return false;
        rulePositions.push(y);
        break;
      }
      default: return false; // Images, gradients, annotations, masks, forms and other art.
    }
  }
  if (masked.length) {
    const before=compact(print?.before || ""), after=compact(print?.after || "");
    if (printPrefix.length || before+lines.map(l=>compact(l.text)).join("")+after!==painted) return false;
    let start=before.length, next=0;
    for (const line of lines) {
      const end=start+compact(line.text).length;
      while (next<masked.length && masked[next][1]<=start) next++;
      if (next<masked.length && masked[next][0]<end) {
        artwork.push([line.y-line.size*.22,line.y+line.size*.78]);
      }
      start=end;
    }
  }
  return drewText && !clipping && !figureDepth && !forms.length;
}
