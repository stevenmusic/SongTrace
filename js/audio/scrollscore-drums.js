// Same recorded Naked Drums samples as ScrollScore (Wilkinson Audio, CC BY 4.0).
// The four-class transcription has no detailed kit articulations or velocity.
const BASE='https://stevenmusic.github.io/ScrollScore/drums/';
const PIECES={kick:'kick',snare:'snare',tom:'tom3',cymbal:'hhClosed'};
const RANGES={1:[127],2:[85,127],3:[43,85,127],5:[27,52,77,102,127]};
export class ScrollScoreDrums {
  constructor(ac,destination=ac.destination){this.ac=ac;this.destination=destination;this.cache=new Map();this.active=new Set();}
  async manifest(){this.loading??=fetch(BASE+'manifest.json').then(r=>{if(!r.ok)throw Error('ScrollScore drum manifest HTTP '+r.status);return r.json();}).catch(e=>{this.loading=null;throw e;});return this.loading;}
  voice(e,man){
    const name=PIECES[e.type], p=man.pieces[name];if(!p)return null;
    const v=Math.max(1,Math.min(127,Math.round((Number.isFinite(e.velocity)?e.velocity:.72)*127)));
    const lim=RANGES[p.layers.length]||p.layers.map((_,i)=>Math.round((i+1)*127/p.layers.length));
    const layer=lim.findIndex(x=>v<=x);return {name,layer,p,gain:2.3*(.01+.99*(v/127)**2)};
  }
  file(x,rr){return x.p.prefix+'-L'+(x.layer+1)+'.'+String(rr).padStart(2,'0')+'.flac';}
  async prepare(events){
    const man=this.man=await this.manifest(),names=new Set();
    for(const e of events){const x=this.voice(e,man);if(x)for(let i=1;i<=Math.min(2,x.p.layers[x.layer].rr);i++)names.add(this.file(x,i));}
    await Promise.all([...names].map(async f=>{
      if(!this.cache.has(f)){
        const r=await fetch(BASE+f);if(!r.ok)throw Error('ScrollScore drum sample HTTP '+r.status);
        this.cache.set(f,await this.ac.decodeAudioData(await r.arrayBuffer()));
      }
    }));
  }
  play(e,when=this.ac.currentTime){
    const x=this.man&&this.voice(e,this.man);if(!x)return false;
    this.round??={};const key=x.name+':'+x.layer;const n=this.round[key]??0;this.round[key]=n+1;
    const rr=1+n%Math.min(2,x.p.layers[x.layer].rr);
    const b=this.cache.get(this.file(x,rr))||this.cache.get(this.file(x,1));if(!b)return false;
    const src=this.ac.createBufferSource(),g=this.ac.createGain();
    src.buffer=b;g.gain.value=x.gain;src.connect(g);g.connect(this.destination);
    this.active.add(src);src.onended=()=>{this.active.delete(src);src.disconnect();g.disconnect();};src.start(when);return true;
  }
  stop(){for(const src of this.active)try{src.stop();}catch{}this.active.clear();}
}
