// A4 pages. Store each rendered score page as an independent JPEG stream.
export function scorePDF(pages) {
  if (!pages.length) throw Error('沒有可匯出的頁面');
  const parts=[], offsets=[0], encoder=new TextEncoder();
  let size=0;
  function write(data){
    const bytes=typeof data==='string'?encoder.encode(data):data;
    parts.push(bytes);size+=bytes.byteLength;
  }
  function object(id,body,stream){
    offsets[id]=size;
    write(id+' 0 obj\n'+body+'\n');
    if(stream){write('stream\n');write(stream);write('\nendstream\n')}
    write('endobj\n');
  }
  write('%PDF-1.4\n%âãÏÓ\n');
  object(1,'<< /Type /Catalog /Pages 2 0 R >>');
  object(2,'<< /Type /Pages /Count '+pages.length+' /Kids ['+pages.map((_,i)=>(3+3*i)+' 0 R').join(' ')+'] >>');
  pages.forEach(({bytes,width,height},i)=>{
    const id=3+3*i;
    object(id,'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /XObject << /Img '+(id+1)+' 0 R >> >> /Contents '+(id+2)+' 0 R >>');
    object(id+1,'<< /Type /XObject /Subtype /Image /Width '+width+' /Height '+height+' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length '+bytes.length+' >>',bytes);
    const op='q 595.28 0 0 841.89 0 0 cm /Img Do Q';
    object(id+2,'<< /Length '+op.length+' >>',op);
  });
  const xref=size;
  write('xref\n0 '+offsets.length+'\n0000000000 65535 f \n');
  for (const offset of offsets.slice(1)) write(String(offset).padStart(10,'0')+' 00000 n \n');
  write('trailer\n<< /Size '+offsets.length+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n');
  return new Blob(parts,{type:'application/pdf'});
}

async function raster(svg, page, count, title) {
  const canvas=document.createElement('canvas');
  const width=canvas.width=2480, height=canvas.height=3508;
  const ctx=canvas.getContext('2d',{alpha:false});
  ctx.fillStyle='#fff';ctx.fillRect(0,0,width,height);
  const img=new Image();
  const url=URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)],{type:'image/svg+xml;charset=utf-8'}));
  try{
    img.src=url;
    await img.decode();
    const scale=Math.min((width-116)/img.naturalWidth,(height-280)/img.naturalHeight);
    const w=scale*img.naturalWidth;
    ctx.drawImage(img,(width-w)/2,174,w,scale*img.naturalHeight);
  }finally{URL.revokeObjectURL(url)}
  ctx.fillStyle='#142633';ctx.textAlign='center';
  ctx.font=page===1?'bold 76px sans-serif':'bold 48px sans-serif';
  ctx.fillText(title,width/2,146,width-340);
  ctx.font='34px sans-serif';ctx.fillStyle='#43525b';
  ctx.textAlign='left';ctx.fillText('SongTrace',155,height-87);
  ctx.textAlign='right';ctx.fillText(page+'  /  '+count,width-155,height-87);
  const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.96));
  if(!blob)throw Error('瀏覽器無法轉換譜面');
  canvas.width=canvas.height=1;
  return {width,height,bytes:new Uint8Array(await blob.arrayBuffer()),blob};
}

// Use a separate white layout, independent of the zoom, scroll position or theme of the editor.
export async function renderPages(xml,title,progress=()=>{},cancelled=()=>false,zoom=1) {
  const box=document.createElement('div');
  box.style.cssText='position:fixed;left:-5000px;top:0;width:1160px;background:white;color:black;color-scheme:light;pointer-events:none';
  document.body.append(box);
  try {
    const [lib,E]=await Promise.all([loadOSMD(),import('../ui/engrave.js')]);
    if(cancelled())return [];
    const osmd=new lib.OpenSheetMusicDisplay(box,{backend:'svg',pageFormat:'A4_P',
      autoResize:false,drawTitle:false,drawComposer:false,drawSubtitle:false,drawLyricist:false,
      drawPartNames:false,drawMeasureNumbers:true,autoBeam:false,newSystemFromXML:true});
    E.engraveSetup(osmd);
    osmd.EngravingRules.MinSkyBottomDistBetweenSystems=7;
    const score=E.engraveXML(xml);
    await osmd.load(score);
    if(cancelled())return [];
    E.engraveAfterLoad(osmd,score);
    osmd.zoom=zoom;
    E.engraveRender(osmd);E.engraveSVG(osmd,box);
    const sheets=[...box.querySelectorAll('svg')].filter(s=>!s.ownerSVGElement);
    if(!sheets.length)throw Error('無法取得五線譜');
    const pages=[];
    for(const [i,svg] of sheets.entries()){
      if(cancelled())return [];
      progress(i+1,sheets.length);
      pages.push(await raster(svg,i+1,sheets.length,title));
    }
    return pages;
  }finally{box.remove()}
}
import { loadOSMD } from '../ui/staff.js';

