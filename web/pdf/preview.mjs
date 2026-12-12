// Preview a local PDF without uploading it or keeping every page in memory.
import { getDocument, GlobalWorkerOptions, OPS, ImageKind } from "./pdf.min.mjs";
import { pdfMetadata } from "./local-metadata.mjs";

const assets = new URL("./",import.meta.url).href;
GlobalWorkerOptions.workerSrc = assets + "pdf.worker.min.mjs";

export async function openPdfPreview(file) {
  if (file.size > 192*1024*1024) throw new Error("PDF exceeds preview limit");
  const task=getDocument({data:new Uint8Array(await file.arrayBuffer()),cMapUrl:assets+"cmaps/",cMapPacked:true,
    standardFontDataUrl:assets+"standard_fonts/",wasmUrl:assets+"wasm/",iccUrl:assets+"iccs/",
    isEvalSupported:false,disableWorkerRendering:true,enableXfa:false});
  try {
    const pdf=await task.promise;
    if (pdf.numPages>1500 || pdf.isPureXfa) throw new Error("PDF cannot be previewed");
    return {
      count:pdf.numPages,
      metadata:await pdfMetadata(pdf).catch(()=>({})),
      render:(number,photo)=>renderPdfItem(pdf,number,photo),
      close:()=>task.destroy()
    };
  } catch (e) { await task.destroy(); throw e; }
}

// Use stable operator order, including repeated XObjects only once per page.
// Do not index by PDF.js internal object IDs, which can change between loads.
async function pictures(page) {
  const {fnArray,argsArray}=await page.getOperatorList();
  const refs=new Set();
  for (let i=0;i<fnArray.length;i++) {
    const op=fnArray[i];
    if (op===OPS.paintImageXObject || op===OPS.paintInlineImageXObject || op===OPS.paintImageXObjectRepeat) {
      refs.add(argsArray[i][0]);
    }
  }
  return Array.from(refs);
}

function paintPicture(canvas,page,ref,edge,angle) {
  let image=ref;
  if (typeof ref==="string") {
    const store=ref.startsWith("g_") ? page.commonObjs : page.objs;
    image=store.get(ref);
  }
  const {width:w,height:h,bitmap,kind,data}=image;
  if (!w || !h || w*h>20000000) throw new Error("Unsupported image dimensions");
  let source=bitmap;
  if (!source) {
    source=document.createElement("canvas");
    source.width=w; source.height=h;
    const ctx=source.getContext("2d"), pixels=ctx.createImageData(w,h);
    const rgba=pixels.data;
    if (kind===ImageKind.RGBA_32BPP) rgba.set(data);
    else if (kind===ImageKind.RGB_24BPP) {
      for (let i=0,j=0;i<rgba.length;i+=4) {
        rgba[i]=data[j++]; rgba[i+1]=data[j++]; rgba[i+2]=data[j++]; rgba[i+3]=255;
      }
    } else if (kind===ImageKind.GRAYSCALE_1BPP) {
      const stride=Math.ceil(w/8);
      for (let y=0,i=0;y<h;y++) for (let x=0;x<w;x++,i+=4) {
        rgba[i]=rgba[i+1]=rgba[i+2]=(data[y*stride+(x>>3)] & (128>>(x&7))) ? 255 : 0;
        rgba[i+3]=255;
      }
    } else throw new Error("Unsupported image encoding");
    ctx.putImageData(pixels,0,0);
  }
  const scale=Math.min(1,edge/Math.max(w,h));
  const width=Math.max(1,Math.round(w*scale)), height=Math.max(1,Math.round(h*scale));
  canvas.width=angle%180 ? height : width;
  canvas.height=angle%180 ? width : height;
  const ctx=canvas.getContext("2d");
  ctx.fillStyle="white"; ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.translate(canvas.width/2,canvas.height/2); ctx.rotate(angle*Math.PI/180);
  ctx.drawImage(source,-width/2,-height/2,width,height);
  if (!bitmap) source.width=source.height=0;
}

// Render the selected source again at cover resolution during conversion.
export async function renderPdfItem(pdf,number,photo=-1,edge=420,angle=0) {
  const page=await pdf.getPage(number);
  const canvas=document.createElement("canvas");
  try {
    const box=page.getViewport({scale:1});
    const scale=(photo<0 ? edge : 48)/Math.max(box.width,box.height);
    const viewport=page.getViewport({scale,rotation:(page.rotate+angle)%360});
    canvas.width=Math.max(1,Math.round(viewport.width));
    canvas.height=Math.max(1,Math.round(viewport.height));
    // Rendering resolves the asynchronous image references in page.objs.
    await page.render({canvas,canvasContext:canvas.getContext("2d"),viewport,background:"#fff"}).promise;
    const refs=await pictures(page);
    if (photo>=0) paintPicture(canvas,page,refs[photo],edge,angle);
    const thumb=await new Promise(resolve=>canvas.toBlob(resolve,"image/jpeg",edge>420 ? .94 : .85));
    if (!thumb) throw new Error("Cannot encode PDF preview");
    return {thumb,photos:refs.length};
  } finally {
    canvas.width=canvas.height=0;
    page.cleanup();
  }
}
