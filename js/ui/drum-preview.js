import { sheetHooks } from './sheet-hooks.js';
import { toast } from './dom.js';
import { tickTime } from '../analysis/melody.js';
import { quantizedDrums } from '../export/drum-xml.js';
import { ScrollScoreDrums } from '../audio/scrollscore-drums.js';

sheetHooks.previewDrums = async (ctx, hits) => {
  if (ctx.drumAudition?.active) { ctx.stopDrumPreview?.();return; }
  try {
    const Audio=window.AudioContext||window.webkitAudioContext;
    if(!Audio)throw new Error('此瀏覽器無法播放鼓取樣');
    const a=ctx.drumAudition??={ac:new Audio(),active:null};
    a.kit??=new ScrollScoreDrums(a.ac);
    const token=a.active={};
    ctx.stopDrumPreview=()=>{a.active=null;clearTimeout(a.timer);a.kit.stop();};
    ctx.closeDrumPreview=()=>{ctx.stopDrumPreview();a.ac.close().catch(()=>{});};
    const resumed=a.ac.resume();
    ctx.player?.pause();
    const doc=ctx.ed.doc, from=ctx.player?.currentTime||0;
    const notes=[...quantizedDrums(doc,hits)].flatMap(([k,set])=>[...set].map(type=>({type,t:Math.max(0,tickTime(doc.beats,k))})));
    const playing=notes.filter(n=>n.t>=from-.002&&n.t<from+20);
    if(!playing.length)throw new Error('目前位置後 20 秒內沒有鼓點，請往前移動播放進度');
    await resumed;
    toast('載入 ScrollScore 鼓音色…');
    await a.kit.prepare(playing);
    if(a.active!==token)return;
    const start=a.ac.currentTime+.05;
    for(const n of playing)a.kit.play(n,start+Math.max(0,n.t-from));
    a.timer=setTimeout(ctx.stopDrumPreview,1500+1000*(Math.max(...playing.map(n=>n.t))-from));
    toast('播放目前位置起最多 20 秒；再按一次可停止');
  }catch(e){ctx.stopDrumPreview?.();toast('無法試聽鼓譜：'+(e.message||e),4500);}
};
