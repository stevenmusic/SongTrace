// A passive view of the same events as the score. No independent play clock.
export function instrumentMap(mode){
  const node=(tag,attrs={},label='')=>{
    const x=document.createElementNS('http://www.w3.org/2000/svg',tag);
    for(const [k,v] of Object.entries(attrs))x.setAttribute(k,v);
    if(label)x.textContent=label;
    return x;
  };
  const drums=mode==='drums',tab=['bass','guitar'].includes(mode);
  const el=node('svg',{viewBox:'0 0 1000 156',role:'img','aria-label':drums?'鼓組':tab?'指板':'鋼琴鍵盤',class:'rp-map'});
  const add=(type,attr,label)=>{const item=node(type,attr,label);el.append(item);return item};
  const text=(x,y,label,size=14)=>add('text',{x,y,'text-anchor':'middle','font-size':size,fill:'#cbbda1'},label);
  const line=(x1,y1,x2,y2,stroke,width)=>add('line',{x1,y1,x2,y2,stroke,'stroke-width':width});
  const nodes=new Map();
  function bind(key,x){
    if(!nodes.has(key))nodes.set(key,[]);
    nodes.get(key).push(x);
  }
  let id='',last='';
  function page(notes){
    if(tab||drums)return;
    const ps=notes.map(n=>n.p);
    const low=Math.min(48,...ps),high=Math.max(83,...ps);
    const start=Math.max(12,12*Math.floor(low/12)),end=Math.min(127,12*Math.ceil((high+1)/12)-1);
    if(id===start+'-'+end)return;
    id=start+'-'+end;last='';nodes.clear();el.replaceChildren();
    const white=p=>![1,3,6,8,10].includes(p%12);
    const keys=Array.from({length:end-start+1},(_,i)=>i+start);
    const w=990/keys.filter(white).length;
    let x=5;
    const dark=[];
    for(const p of keys){
      if(!white(p)){dark.push([p,x]);continue}
      bind(p,add('rect',{x,y:6,width:w-2,height:142,rx:4,fill:'#e6dfd1'}));
      if(p%12===0)text(x+w/2,136,'C'+(p/12-1),12).setAttribute('fill','#473f30');
      x+=w;
    }
    for(const [p,x] of dark)bind(p,add('rect',{x:x-w*.31,y:6,width:w*.62,height:88,rx:3,fill:'#181613',stroke:'#100f0d','stroke-width':2}));
  }
  if(tab){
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
  }else if(drums){
    const drum=(x,y,r,type,label)=>{
      add('circle',{cx:x,cy:y,r:r+4,stroke:'#81745c','stroke-width':2,fill:'#161510'});
      bind(type,add('circle',{cx:x,cy:y,r,fill:'#47423b'}));
      text(x,y+5,label,14).setAttribute('class','rp-drum-name');
    };
    for(const [x,y] of [[235,55],[765,55]]){
      line(x,y,x,122,'#897b62',3);line(x-36,127,x,113,'#897b62',2);line(x+36,127,x,113,'#897b62',2);
      bind('cymbal',add('ellipse',{cx:x,cy:y,rx:76,ry:18,fill:'#907446',stroke:'#d5b26d'}));
      add('ellipse',{cx:x,cy:y-6,rx:15,ry:6,fill:'#43331a'});
    }
    text(235,23,'鈸／踩鈸');text(765,23,'鈸／踩鈸');
    drum(500,104,43,'kick','大鼓');drum(364,103,39,'snare','小鼓');
    drum(445,35,27,'tom','中鼓');drum(555,35,27,'tom','中鼓');drum(636,103,39,'tom','中鼓');
  }
  function highlight(notes){
    const active=new Set(notes.map(n=>tab?n.string+'/'+n.fret:drums?n.type:n.p));
    const signature=[...active].join(',');
    if(signature===last)return;
    last=signature;
    for(const [key,items]of nodes)for(const x of items)x.classList.toggle('lit',active.has(key));
  }
  return {el,page,highlight};
}
