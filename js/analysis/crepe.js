// CREPE tiny. Center each 64 ms frame on its timestamp and normalize only
// after measuring its level. A normalized silent frame is not pitch evidence.
import {resample} from './resample.js';
const SR=16000, WINDOW=1024, HOP=512, BATCH=48;
const modelURL=new URL('../../models/crepe-tiny.onnx',import.meta.url);
export async function crepeTrack(audio,sr,progress=()=>{},{module,bytes}={}){
  const ort=module||await import('../../vendor/ort/ort.wasm.bundle.min.mjs');
  ort.env.wasm.numThreads=1;
  ort.env.wasm.wasmPaths=new URL('../../vendor/ort/',import.meta.url).href;
  const x=resample(audio,sr,SR),length=Math.ceil(x.length/HOP);
  const pitch=new Float32Array(length),confidence=pitch.slice();
  const session=await ort.InferenceSession.create(bytes||modelURL.href,{executionProviders:['wasm']});
  try{
    const buffer=new Float32Array(BATCH*WINDOW),indices=new Int32Array(BATCH);
    for(let k=0;k<length;k+=BATCH){
      let count=0;
      for(let i=k;i<Math.min(length,k+BATCH);i++){
        const start=i*HOP-WINDOW/2,offset=count*WINDOW;
        let sum=0,squares=0;
        for(let j=0;j<WINDOW;j++){
          const y=x[start+j]||0;
          buffer[offset+j]=y;sum+=y;squares+=y*y;
        }
        const mean=sum/WINDOW,sd=Math.sqrt(Math.max(0,squares/WINDOW-mean*mean));
        if(sd<.0015)continue;
        for(let j=offset;j<offset+WINDOW;j++)buffer[j]=(buffer[j]-mean)/sd;
        indices[count++]=i;
      }
      if(count){
        const frames=new ort.Tensor('float32',buffer.subarray(0,count*WINDOW),[count,WINDOW]);
        const {probabilities}=await session.run({frames});
        for(let row=0;row<count;row++){
          const p=probabilities.data.subarray(row*360,(row+1)*360);
          let peak=0;
          for(let j=1;j<360;j++)if(p[j]>p[peak])peak=j;
          if(p[peak]<.45)continue;
          let sum=0,total=0;
          for(let j=Math.max(0,peak-4);j<=Math.min(359,peak+4);j++){
            sum+=j*p[j];total+=p[j];
          }
          const midi=69+12*Math.log2(10/440)+(1997.379408+20*sum/total)/100;
          if(midi>=39.5&&midi<86.5){
            pitch[indices[row]]=midi;confidence[indices[row]]=p[peak];
          }
        }
      }
      progress(Math.min(1,(k+BATCH)/length));
    }
    return {pitch,confidence,rate:SR/HOP};
  }finally{await session.release()}
}
