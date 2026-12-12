// Rendering and compression run on the computer or phone preparing the EPUB.
import { OPS, Util } from "./pdf.min.mjs";
import { zlibSync } from "./zip.mjs";

const shortEdge = 1404, longEdge = 1872;
const nonPainting = new Set([
  OPS.beginText, OPS.endText, OPS.setFont, OPS.setLeading,
  OPS.dependency, OPS.beginMarkedContent, OPS.beginMarkedContentProps, OPS.endMarkedContent,
  OPS.markPoint, OPS.markPointProps, OPS.beginCompat, OPS.endCompat
]);

// Only a single, axis-aligned, page-filling image has a known native resolution.
// A caption, path, annotation, second image or unusual transform keeps device resolution.
export async function nativeImageScale(page, box) {
  const {fnArray, argsArray} = await page.getOperatorList();
  const stack = [];
  let matrix = box.transform, density;
  for (let i = 0; i < fnArray.length; i++) {
    const op = fnArray[i], args = argsArray[i];
    if (op === OPS.save) stack.push(matrix);
    else if (op === OPS.restore) matrix = stack.pop() || box.transform;
    else if (op === OPS.transform) matrix = Util.transform(matrix, args);
    else if (op === OPS.paintImageXObject || op === OPS.paintInlineImageXObject) {
      if (density !== undefined) return Infinity;
      const [a,b,c,d,x,y] = matrix;
      if ((Math.abs(a)>0.01 && Math.abs(b)>0.01) || (Math.abs(c)>0.01 && Math.abs(d)>0.01)) return Infinity;
      const left = x + Math.min(0,a) + Math.min(0,c), top = y + Math.min(0,b) + Math.min(0,d);
      const w = Math.abs(a)+Math.abs(c), h = Math.abs(b)+Math.abs(d);
      if (Math.abs(left)>1 || Math.abs(top)>1 || Math.abs(w-box.width)>1 || Math.abs(h-box.height)>1) return Infinity;
      const pixelW = op === OPS.paintImageXObject ? args[1] : args[0].width;
      const pixelH = op === OPS.paintImageXObject ? args[2] : args[0].height;
      density = Math.max(pixelW/Math.hypot(a,b), pixelH/Math.hypot(c,d));
    } else if (!nonPainting.has(op)) return Infinity;
  }
  return Number.isFinite(density) && density > 0 ? density : Infinity;
}

const crcTable = Uint32Array.from({length:256}, (_,n) => {
  for (let i=0; i<8; i++) n = (n>>>1) ^ ((n&1) ? 0xedb88320 : 0);
  return n;
});

function pngChunk(name, payload) {
  const bytes = new Uint8Array(12 + payload.length);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, payload.length);
  for (let i=0; i<4; i++) bytes[4+i] = name.charCodeAt(i);
  bytes.set(payload,8);
  let crc = 0xffffffff;
  for (let i=4; i<bytes.length-4; i++) crc = (crc>>>8) ^ crcTable[(crc^bytes[i])&255];
  view.setUint32(bytes.length-4, ~crc);
  return bytes;
}

function palettePng(indices, palette, width, height) {
  const depth = palette.size<=2 ? 1 : palette.size<=4 ? 2 : palette.size<=16 ? 4 : 8;
  const stride = 1 + Math.ceil(width*depth/8);
  const rows = new Uint8Array(height*stride);
  // Each PNG row begins with its filter byte. Unused low bits are left zero.
  for (let y=0; y<height; y++) {
    const start = y*stride + 1, first = y*width;
    if (depth===8) rows.set(indices.subarray(first, first+width), start);
    else for (let x=0; x<width; x++) {
      const bit = x*depth;
      rows[start+(bit>>>3)] |= indices[first+x] << (8-depth-(bit&7));
    }
  }
  const colors = new Uint8Array(palette.size*3);
  for (const [rgb,index] of palette) {
    colors[3*index] = rgb>>>16;
    colors[3*index+1] = rgb>>>8;
    colors[3*index+2] = rgb;
  }
  const header = new Uint8Array(13), view = new DataView(header.buffer);
  view.setUint32(0,width); view.setUint32(4,height); header[8]=depth; header[9]=3;
  const chunks = [new Uint8Array([137,80,78,71,13,10,26,10]), pngChunk("IHDR",header),
    pngChunk("PLTE",colors), pngChunk("IDAT",zlibSync(rows,{level:6})), pngChunk("IEND",new Uint8Array())];
  const bytes = new Uint8Array(chunks.reduce((n,chunk)=>n+chunk.length,0));
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk,offset); offset+=chunk.length; }
  return bytes;
}

const rounded = Uint8Array.from({length:256}, (_,i)=>Math.round(i/17)*17);

// A fixed quantization boundary can turn tiny fluctuations in the scan paper
// into two noisy colors. Give a dominant light neutral background its own shade.
// Each affected gray pixel moves at most eight levels.
function paperShade(histogram, pixelCount) {
  let peak=0, start=0, sum=0;
  for (let value=224; value<256; value++) {
    sum+=histogram[value];
    if (value>=241) sum-=histogram[value-17];
    if (sum>peak) { peak=sum; start=Math.max(224,value-16); }
  }
  if (peak<pixelCount/2) return null;
  let weighted=0;
  for (let value=start; value<start+17; value++) weighted+=value*histogram[value];
  return Math.round(weighted/peak);
}

function documentPixels(pixels, width, height) {
  const count = width*height;
  const histogram = new Uint32Array(256);
  let exact = new Map(), neutral = 0, paper = 0;
  for (let i=0; i<pixels.length; i+=4) {
    const r=pixels[i], g=pixels[i+1], b=pixels[i+2];
    if (Math.max(r,g,b)-Math.min(r,g,b)<=4) {
      neutral++;
      histogram[(r+2*g+b+2)>>>2]++;
    }
    if (Math.min(r,g,b)>=232 || Math.max(r,g,b)<=24) paper++;
    if (exact) {
      const rgb=(r<<16)|(g<<8)|b;
      if (!exact.has(rgb)) {
        if (exact.size===256) exact=null;
        else exact.set(rgb,exact.size);
      }
    }
  }
  const document = paper>count*0.70;
  // Reserve coarse gray levels for antialiased text while retaining local color in
  // highlights and diagrams. Continuous-tone photos keep their original RGB for JPEG.
  const quantize = document && neutral>count*0.95 && (!exact || exact.size>16);
  if (!exact && !quantize) return {document};
  const background=quantize ? paperShade(histogram,count) : null;
  const palette = quantize ? new Map() : exact;
  const indices = new Uint8Array(count);
  for (let j=0, i=0; j<count; j++,i+=4) {
    let r=pixels[i], g=pixels[i+1], b=pixels[i+2];
    if (quantize) {
      if (Math.max(r,g,b)-Math.min(r,g,b)<=4) {
        const gray=(r+2*g+b+2)>>>2;
        r=g=b=background!==null && Math.abs(gray-background)<=8 ? background : rounded[gray];
      }
      else { r=rounded[r]; g=rounded[g]; b=rounded[b]; }
    }
    const key=(r<<16)|(g<<8)|b;
    let index=palette.get(key);
    if (index===undefined) {
      if (palette.size===256) return {document};
      index=palette.size; palette.set(key,index);
    }
    indices[j]=index;
  }
  return {document, png:palettePng(indices,palette,width,height)};
}

async function jpeg(canvas, quality) {
  const blob = await new Promise((resolve,reject) => {
    canvas.toBlob(value => value ? resolve(value) : reject(new Error("Не удалось сохранить изображение страницы.")),
      "image/jpeg",quality);
  });
  return {data:new Uint8Array(await blob.arrayBuffer()), width:canvas.width, height:canvas.height,
    ext:"jpg", media:"image/jpeg"};
}

export async function pageImage(page, {targetBytes=72*1024}={}) {
  const box=page.getViewport({scale:1});
  const screenScale=Math.min(shortEdge/Math.min(box.width,box.height), longEdge/Math.max(box.width,box.height));
  let scale=Math.min(screenScale, await nativeImageScale(page,box));
  // Very small illustrations can be intentionally stretched to fit a page.
  // Integer dimensions must still preserve the page proportions in the EPUB.
  const aspect=Math.max(1,Math.round(box.width*scale))/Math.max(1,Math.round(box.height*scale));
  if (Math.abs(aspect*box.height/box.width-1)>0.01) {
    scale=Math.min(screenScale,Math.max(scale,128/Math.min(box.width,box.height)));
  }
  const viewport=page.getViewport({scale});
  const canvas=document.createElement("canvas");
  canvas.width=Math.max(1,Math.round(viewport.width));
  canvas.height=Math.max(1,Math.round(viewport.height));
  let reduced;
  try {
    const ctx=canvas.getContext("2d",{alpha:false,willReadFrequently:true});
    await page.render({canvas,canvasContext:ctx,viewport,background:"#ffffff"}).promise;
    const width=canvas.width, height=canvas.height;
    const analysis=documentPixels(ctx.getImageData(0,0,width,height).data,width,height);
    const png=analysis.png && {data:analysis.png,width,height,ext:"png",media:"image/png"};
    let best=await jpeg(canvas,0.78);
    if (png && png.data.length<best.data.length) best=png;
    const budget=Math.max(24*1024, targetBytes || 72*1024);
    if (best.data.length<=budget) return best;
    const lighter=await jpeg(canvas,analysis.document ? 0.67 : 0.59);
    if (lighter.data.length<best.data.length) best=lighter;
    // Keep fine type at full resolution. For a large photo, allow one modest
    // resize; intricate pages may exceed the soft target to retain detail.
    const resize=Math.max(0.80,1440/Math.max(width,height));
    if (!analysis.document && best.data.length>1.5*budget && resize<0.96) {
      reduced=document.createElement("canvas");
      reduced.width=Math.max(1,Math.round(width*resize));
      reduced.height=Math.max(1,Math.round(height*resize));
      const small=reduced.getContext("2d",{alpha:false});
      small.imageSmoothingQuality="high";
      small.drawImage(canvas,0,0,reduced.width,reduced.height);
      const smaller=await jpeg(reduced,0.64);
      if (smaller.data.length<best.data.length) best=smaller;
    }
    return best;
  } finally {
    canvas.width=canvas.height=0;
    if (reduced) reduced.width=reduced.height=0;
  }
}
