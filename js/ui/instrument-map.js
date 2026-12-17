import { scoreMap } from './score-map.js';
// A passive view of the same events as the score. No independent play clock.
export function instrumentMap(mode,notes){
  if(!['guitar','bass'].includes(mode))return scoreMap(mode,notes);
  const node=(tag,attrs={},label='')=>{
    const x=document.createElementNS('http://www.w3.org/2000/svg',tag);
    for(const [k,v] of Object.entries(attrs))x.setAttribute(k,v);
    if(label)x.textContent=label;
    return x;
  };
  
  const el=node('svg',{viewBox:'0 0 1000 156',role:'img','aria-label':'指板',class:'rp-map'});
  const add=(type,attr,label)=>{const item=node(type,attr,label);el.append(item);return item};
  const text=(x,y,label,size=14)=>add('text',{x,y,'text-anchor':'middle','font-size':size,fill:'#cbbda1'},label);
  const line=(x1,y1,x2,y2,stroke,width)=>add('line',{x1,y1,x2,y2,stroke,'stroke-width':width});
  const nodes=new Map();
  function bind(key,x){
    if(!nodes.has(key))nodes.set(key,[]);
    nodes.get(key).push(x);
  }
  let last='';
  function page(){}
  {
    const strings=mode==='bass'?'GDAE':'eBGDAE';
    const w=932/24;
    add('rect',{x:52,y:28,width:932,height:118,rx:4,fill:'#2a221b'});
    for(let f=0;f<=24;f++){
      const x=52+f*w;
      line(x,28,x,146,f?'#756956':'#eee2c2',f?1:4);
      if([1,3,5,7,9,12,15,17,19,21,24].includes(f)){
        text(x-w/2,18,String(f),13);
        for(const y of (f%12?[87]:[62,112]))add('circle',{cx:x-w/2,cy:y,r:4,fill:'#766b59'});
      }
    }
    [...strings].forEach((s,i)=>{
      const y=38+i*98/(strings.length-1);
      text(10,y+4,s,12);line(28,y,984,y,'#a29379',1+i*.35);
      for(let f=0;f<=24;f++){
        const dot=add('circle',{cx:f?52+(f-.5)*w:32,cy:y,r:9,class:'rp-dot'});
        bind((i+1)+'/'+f,dot);
      }
    });
  }
  function highlight(notes){
    const active=new Set(notes.map(n=>n.string+'/'+n.fret));
    const signature=[...active].join(',');
    if(signature===last)return;
    last=signature;
    for(const [key,items]of nodes)for(const x of items)x.classList.toggle('lit',active.has(key));
  }
  return {el,page,highlight};
}
