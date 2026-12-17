// Optional desktop browser regression. npm install playwright in a separate
// environment, then run node tests/desktop-ui.cjs; Playwright Chromium required.
// Set SONGTRACE_CHROMIUM_MODULE for a compatible Chromium package (CI), optional.
const { chromium } = require('playwright');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const fs = require('node:fs');
const assert = require('node:assert/strict');
(async () => {
 const base = path.resolve(__dirname, '..');
 const mime = {'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.wasm':'application/wasm','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.webmanifest':'application/manifest+json'};
 const server = http.createServer((req,res) => {
  const relative = decodeURIComponent(new URL(req.url, 'http://localhost').pathname).replace(/^\/+/, '') || 'index.html';
  const file = path.resolve(base, relative);
  if (!file.startsWith(base + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); res.end(); return; }
  res.setHeader('Content-Type', mime[path.extname(file)] || 'application/octet-stream');
  fs.createReadStream(file).pipe(res);
 });
 await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
 const origin = 'http://127.0.0.1:' + server.address().port;
 const outputs = fs.mkdtempSync(path.join(os.tmpdir(), 'songtrace-desktop-test-'));
 const sp = process.env.SONGTRACE_CHROMIUM_MODULE ? require(process.env.SONGTRACE_CHROMIUM_MODULE) : null;
 const browser = await chromium.launch(sp ? {executablePath:await sp.executablePath(),args:sp.args} : {});
 const page = await browser.newPage({viewport:{width:1440,height:650},acceptDownloads:true});
 await page.addInitScript(()=>Object.defineProperty(navigator,'deviceMemory',{value:8,configurable:true}));
 page.setDefaultTimeout(180000);const errors=[];page.on('pageerror', e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error') console.log('browser:',m.text().slice(0,300));});
 page.on('console',m=>{if(m.type()==='error'&&/attribute .*NaN/.test(m.text()))errors.push(m.text())});
 page.on('response',r=>{if(r.status()===404&&r.url().startsWith(origin+'/'))errors.push('Missing '+r.url())});
 await page.goto(origin);
 await page.waitForSelector('.hero');
 await page.evaluate(async()=>{
  const {store}=await import('/js/model/store.js');const {flow}=await import('/js/flow.js');const {setSetting}=await import('/js/settings.js');
  setSetting('pianoSound',false);setSetting('diagrams','off');setSetting('view','chords');
  const beats=Array.from({length:128},(_,i)=>i*.5);
  const doc={beats,bpm:120,meter:{needsReview:true},beatsPerBar:4,bars:Array.from({length:32},(_,i)=>i*4),chords:Array.from({length:32},(_,i)=>({b:i*4,root:[0,7,9,5][i%4],q:i%4===2?'min':'maj',bass:null,conf:.9})),key:{tonic:'C',mode:'major'},sections:Array.from({length:4},(_,i)=>({id:'s'+i,label:['Verse','Chorus','Bridge','Outro'][i%4],group:'G'+i,startBar:i*8,endBar:(i+1)*8,key:null})),melody:Array.from({length:128},(_,i)=>({s:i*4,d:4,p:[60,62,64,67,69,67,64,62][i%8],l:'測試'}))};
  const p={id:'test',name:'測試 SongTrace',doc,original:JSON.parse(JSON.stringify(doc)),updatedAt:Date.now(),audio:{duration:128}};
  // Generated silent WAV with known length for testing the audio seek control.
  const sr=8000, n=sr*10;
  const buf=new ArrayBuffer(44+n*2), v=new DataView(buf);
  const tag=(off,str)=>[...str].forEach((c,i)=>v.setUint8(off+i,c.charCodeAt(0)));
  tag(0,'RIFF');v.setUint32(4,36+n*2,true);tag(8,'WAVE');tag(12,'fmt ');v.setUint32(16,16,true);
  v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,sr,true);v.setUint32(28,sr*2,true);
  v.setUint16(32,2,true);v.setUint16(34,16,true);tag(36,'data');v.setUint32(40,n*2,true);
  await store.putProject(p);await store.putAudio('test',new Blob([buf],{type:'audio/wav'}));await flow.openProject('test');
 });
 await page.waitForSelector('.editor-screen .sheet-main .mbar');
 assert(await page.getByRole('button',{name:'MusicXML',exact:true}).isVisible());
 assert(await page.getByRole('button',{name:'PDF',exact:true}).isVisible());
 assert(await page.getByRole('button',{name:'4/4（第一拍待確認）',exact:true}).isVisible());
 assert.equal(await page.locator('.editor-section-link').count(),4);
 assert(await page.locator('.desktop-tools').isVisible());
 assert(await page.getByRole('button',{name:'樂器辨識',exact:true}).isVisible());
 await page.waitForFunction(()=>!document.querySelector('.desktop-timeline').disabled);
 await page.locator('.desktop-timeline').fill('3');
 await page.waitForFunction(()=>document.querySelector('.time').textContent==='0:03');
 await page.getByRole('button',{name:'升半音'}).click();
 assert((await page.locator('.song-head .info').textContent()).includes('已轉調 +1'));
 await page.keyboard.press('Control+z');
 assert(!(await page.locator('.song-head .info').textContent()).includes('已轉調 +1'));
 await page.screenshot({path:path.join(outputs,'desktop.png')});
 await page.locator('.editor-section-link').nth(3).click();
 await page.waitForTimeout(800);
 assert((await page.evaluate(()=>window.scrollY))>50);
 const dl=page.waitForEvent('download');await page.getByRole('button',{name:'MusicXML',exact:true}).click();const d=await dl;await d.saveAs(path.join(outputs,'lead.musicxml'));
 const leadXML=fs.readFileSync(path.join(outputs,'lead.musicxml'),'utf8');
 assert(leadXML.includes('<harmony>') && leadXML.includes('第一拍待確認'));
 await page.evaluate(()=>{window.print=()=>window.__printed=true;window.__printed=false;});
 await page.getByRole('button',{name:'PDF',exact:true}).click();await page.waitForFunction(()=>window.__printed===true);
 assert.equal(await page.locator('#print-score .mbar').count(),32);
 await page.pdf({path:path.join(outputs,'chords.pdf'),preferCSSPageSize:true,printBackground:true});
 await page.evaluate(()=>window.dispatchEvent(new Event('afterprint')));
 assert.equal(await page.locator('#print-score').count(),0);
 await page.getByRole('button',{name:'簡譜',exact:true}).click();
 await page.waitForSelector('.jp-sheet');
 await page.evaluate(()=>window.__printed=false);
 await page.getByRole('button',{name:'PDF',exact:true}).click();await page.waitForFunction(()=>window.__printed===true);
 assert.equal(await page.locator('#print-score .jp-bar:not(.jp-pad)').count(),32);
 await page.pdf({path:path.join(outputs,'jianpu.pdf'),preferCSSPageSize:true,printBackground:true});
 await page.evaluate(()=>window.dispatchEvent(new Event('afterprint')));
 await page.getByRole('button',{name:'五線',exact:true}).click();
 await page.waitForSelector('.staff-box svg',{timeout:180000});
 await page.evaluate(()=>window.__printed=false);
 await page.getByRole('button',{name:'PDF',exact:true}).click();await page.waitForFunction(()=>window.__printed===true,{timeout:180000});
 const svgs=await page.locator('#print-score svg').count();console.log('staff PDF SVG pages',svgs);
 console.log(await page.locator('#print-score .print-staff-box').evaluate(el=>Array.from(el.children).map(x=>({tag:x.tagName,style:x.getAttribute('style'),size:[x.clientWidth,x.clientHeight],svgs:x.querySelectorAll('svg').length}))));
 assert(svgs>1);
 await page.pdf({path:path.join(outputs,'staff.pdf'),preferCSSPageSize:true,printBackground:true});
 await page.evaluate(()=>window.dispatchEvent(new Event('afterprint')));
 await page.getByRole('button',{name:'鋼琴',exact:true}).click();
 await page.waitForSelector('.piano-view svg',{timeout:180000});
 console.log('staff exported'); const dl2=page.waitForEvent('download');await page.getByRole('button',{name:'MusicXML',exact:true}).click();const d2=await dl2;await d2.saveAs(path.join(outputs,'piano.musicxml'));
 assert(fs.readFileSync(path.join(outputs,'piano.musicxml'),'utf8').includes('<staves>2</staves>'));
 await page.evaluate(()=>window.__printed=false);
 await page.getByRole('button',{name:'PDF',exact:true}).click();await page.waitForFunction(()=>window.__printed===true,{timeout:180000});
 assert(await page.locator('#print-score svg').count()>1);
 await page.pdf({path:path.join(outputs,'piano.pdf'),preferCSSPageSize:true,printBackground:true});
 await page.evaluate(()=>window.dispatchEvent(new Event('afterprint')));
 // Real Worker run on an alternate WAV; manual grid must not inherit project time.
 await page.getByRole('button',{name:'樂器辨識',exact:true}).click();
 assert.equal(await page.getByRole('dialog').locator('select').count(),1);
 assert.equal(await page.getByRole('dialog').locator('input[type=checkbox]').count(),0);
 const modelURL='https://huggingface.co/TuesdayCrowd/transkun-onnx/resolve/**';
 let transkunAttempts=0;
 await page.route(modelURL,route=>{transkunAttempts++;return route.abort();});
 const sr=22050, samples=sr*2, wav=Buffer.alloc(44+samples*2);
 wav.write('RIFF',0);wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);
 wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);
 wav.writeUInt32LE(sr,24);wav.writeUInt32LE(sr*2,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);
 wav.write('data',36);wav.writeUInt32LE(samples*2,40);
 const sound=new Float32Array(samples);
 for(const [p,t,d,amp] of [[48,.24,.37,.28],[60,.24,.37,.2],[64,.24,.37,.2],[67,.24,.37,.2],[72,.72,.29,.33],[72,1.05,.39,.3]]){
   const f=440*2**((p-69)/12);
   for(let i=0;i<d*sr;i++){const x=i/sr,env=Math.min(x/.006,1,(d-x)/.025)*Math.exp(-2*x);
     sound[Math.round(t*sr)+i]+=amp*env*(Math.sin(2*Math.PI*f*x)+.33*Math.sin(4*Math.PI*f*x)+.16*Math.sin(6*Math.PI*f*x)+.07*Math.sin(8*Math.PI*f*x));}
 }
 sound.forEach((x,i)=>wav.writeInt16LE(Math.round(Math.max(-1,Math.min(1,x))*32767),44+2*i));
 await page.locator('#instrument-analysis-source').setInputFiles({name:'piano.wav',mimeType:'audio/wav',buffer:wav});
 await page.getByRole('button',{name:'辨識',exact:true}).click();
 await page.getByRole('button',{name:'辨識 MusicXML',exact:true}).waitFor();
 assert(transkunAttempts>0);
 assert(await page.getByText(/Transkun V2 無法使用，已改用 Basic Pitch。/).isVisible());
 assert(await page.getByText('Basic Pitch · piano.wav',{exact:true}).isVisible());
 assert(await page.locator('#detected-piano-bpm').isVisible());
 assert.equal(await page.locator('#detected-piano-bpm').inputValue(),'');
 await page.locator('#detected-piano-bpm').fill('75');
 await page.locator('#detected-piano-meter').fill('3');
 await page.locator('#detected-piano-pickup').fill('1');
 const detDownload=page.waitForEvent('download');
 await page.getByRole('button',{name:'辨識 MusicXML',exact:true}).click();
 await (await detDownload).saveAs(path.join(outputs,'detected.musicxml'));
 const detected=fs.readFileSync(path.join(outputs,'detected.musicxml'),'utf8');
 assert(detected.includes('<staves>2</staves>')&&detected.includes('<beats>3</beats>')&&detected.includes('<per-minute>75</per-minute>')&&detected.includes('<pitch>'));
 assert(!detected.includes('<harmony>'));
 await page.evaluate(()=>window.__printed=false);
 await page.getByRole('button',{name:'辨識 PDF',exact:true}).click();
 await page.waitForFunction(()=>window.__printed===true);
 assert(await page.locator('#print-score svg').count()>0);
 await page.pdf({path:path.join(outputs,'detected.pdf'),preferCSSPageSize:true,printBackground:true});
 await page.evaluate(()=>window.dispatchEvent(new Event('afterprint')));
 // Check original audio uses the project's beat grid, without changing the source selector behavior.
 await page.evaluate(async bytes=>{
  const {store}=await import('/js/model/store.js');
  await store.putAudio('test',new Blob([new Uint8Array(bytes)],{type:'audio/wav'}));
 },Array.from(wav));
 await page.getByRole('button',{name:'改用作品原音',exact:true}).click();
 await page.getByRole('button',{name:'辨識',exact:true}).click();
 await page.getByRole('button',{name:'辨識 MusicXML',exact:true}).waitFor();
 assert(await page.getByText('使用作品拍格（原音）',{exact:true}).isVisible());
 assert(!(await page.locator('#detected-piano-bpm').isVisible()));
 const originalGridDl=page.waitForEvent('download');
 await page.getByRole('button',{name:'辨識 MusicXML',exact:true}).click();
 await (await originalGridDl).saveAs(path.join(outputs,'detected-original.musicxml'));
 const originalGrid=fs.readFileSync(path.join(outputs,'detected-original.musicxml'),'utf8');
 assert(originalGrid.includes('<beats>4</beats>')&&originalGrid.includes('<per-minute>120</per-minute>')&&originalGrid.includes('第一拍待確認'));
 await page.unroute(modelURL);
 if(process.env.SONGTRACE_TK_WAV && process.env.SONGTRACE_TK_ASSETS){
   await page.route(modelURL, route=>{
     const name=path.basename(new URL(route.request().url()).pathname);
     return route.fulfill({path:path.join(process.env.SONGTRACE_TK_ASSETS,name),
       contentType:'application/octet-stream',headers:{'access-control-allow-origin':'*'}});
   });
   await page.locator('#instrument-analysis-source').setInputFiles(process.env.SONGTRACE_TK_WAV);
   await page.getByRole('button',{name:'辨識',exact:true}).click();
   await page.getByText(/Transkun V2 · /).waitFor({timeout:360000});
   await page.locator('#detected-piano-bpm').fill('120');
   const event=page.waitForEvent('download');
   await page.getByRole('button',{name:'辨識 MusicXML',exact:true}).click();
   await (await event).saveAs(path.join(outputs,'transkun.musicxml'));
   assert(fs.readFileSync(path.join(outputs,'transkun.musicxml'),'utf8').includes('<pitch>'));
   await page.unroute(modelURL);
   console.log('Transkun browser Worker to nonempty MusicXML passed');
 }
 await page.getByRole('button',{name:'關閉',exact:true}).click();
 console.log('Detected piano Worker, original/standalone grids, XML and PDF passed');
 // Real Worker -> on-screen percussion score -> current-tab export.
 const percussion=Buffer.from(wav);
 for(let i=44;i<percussion.length;i++)percussion[i]=0;
 for(const t0 of [.24,.65,1.04,1.46])for(let i=0;i<sr*.15;i++){
   const t=i/sr,x=.9*Math.sin(2*Math.PI*(82*t-100*t*t))*Math.exp(-32*t);
   percussion.writeInt16LE(Math.round(x*32767),44+2*(Math.round(t0*sr)+i));
 }
 await page.evaluate(async b=>{const {store}=await import('/js/model/store.js');await store.putAudio('test',new Blob([new Uint8Array(b)],{type:'audio/wav'}));},Array.from(percussion));
 await page.getByRole('button',{name:'鼓譜',exact:true}).click();
 assert.equal(await page.getByRole('button',{name:/高精度分軌辨識/}).count(),0);
 assert(await page.getByRole('button',{name:'MusicXML',exact:true}).isDisabled());
 await page.getByRole('button',{name:'辨識鼓組',exact:true}).click();
 await page.getByText(/已儲存 .* 次擊打（訊號分析）/).waitFor();
 if(process.env.SONGTRACE_DRUM_ASSETS){
   await page.locator('.desktop-timeline').fill('0');
   await page.waitForFunction(()=>document.querySelector('.time').textContent==='0:00');
   await page.route('https://stevenmusic.github.io/ScrollScore/drums/**',async route=>{
     const filename=path.basename(new URL(route.request().url()).pathname);
     await route.fulfill({path:path.join(process.env.SONGTRACE_DRUM_ASSETS,filename),headers:{'access-control-allow-origin':'*'}});
   });
   await page.evaluate(()=>{
     const start=AudioBufferSourceNode.prototype.start;
     window.drumSampleStarts=0;
     AudioBufferSourceNode.prototype.start=function(...args){window.drumSampleStarts++;return start.apply(this,args);};
   });
   await page.getByRole('button',{name:'試聽／停止鼓譜',exact:true}).click();
   await page.waitForFunction(()=>window.drumSampleStarts>0);
   await page.getByRole('button',{name:'試聽／停止鼓譜',exact:true}).click();
   console.log('Real ScrollScore FLAC decoded and scheduled by Web Audio');
 }
 await page.locator('.score-workspace .staff-box svg').first().waitFor();
 const drumDl=page.waitForEvent('download');
 await page.getByRole('button',{name:'MusicXML',exact:true}).click();
 await (await drumDl).saveAs(path.join(outputs,'drums.musicxml'));
 const dx=fs.readFileSync(path.join(outputs,'drums.musicxml'),'utf8');
 assert(dx.includes('<sign>percussion</sign>')&&dx.includes('<unpitched>'));
 await page.evaluate(()=>window.__printed=false);
 await page.getByRole('button',{name:'PDF',exact:true}).click();
 await page.waitForFunction(()=>window.__printed);
 await page.pdf({path:path.join(outputs,'drums.pdf'),preferCSSPageSize:true});
 await page.evaluate(()=>window.dispatchEvent(new Event('afterprint')));
 await page.getByRole('button',{name:'Lead Sheet',exact:true}).click();
 await page.getByRole('button',{name:'鼓譜',exact:true}).click();
 assert(await page.getByRole('button',{name:'重新辨識鼓組',exact:true}).isVisible());
  await page.evaluate(async()=>{
  const {store}=await import('/js/model/store.js');const {flow}=await import('/js/flow.js');
  const beats=Array.from({length:12},(_,i)=>i*.6);
  const doc={beats,bpm:100,beatsPerBar:3,bars:[1,4,7,10],chords:[{b:0,root:null,q:null,bass:null,conf:1}],key:{tonic:'C',mode:'major'},
   sections:[{id:'tab',label:'試彈',group:'A',startBar:0,endBar:4,key:null}],
   melody:[{s:0,d:1,p:64},{s:1,d:1,p:66},{s:2,d:1,p:64},{s:8,d:2,p:80},{s:10,d:2,p:84},{s:14,d:6,p:67}]};
  await store.putProject({id:'guitar-tab-fixture',name:'吉他試彈',doc,original:structuredClone(doc),updatedAt:Date.now()});
  await flow.openProject('guitar-tab-fixture');
 });
 await page.getByRole('button',{name:'吉他',exact:true}).click();
 await page.getByRole('heading',{name:'吉他 · 單音旋律'}).waitFor();
 await page.getByRole('button',{name:'跟奏練習',exact:true}).click();
 await page.locator('.gp-fret').first().waitFor({timeout:5000});
 await page.locator('.gp-fret').first().click();
 if(await page.locator('.gp-harmony,.gp-current,.gp-next').count())throw Error('Duplicate harmony panel');
 if(await page.locator('.gp-facts .gp-fact').count()!==4)throw Error('Missing TAB hints');
 await page.getByRole('button',{name:'返回全譜',exact:true}).click();
 console.log('Guitar practice navigation passed');
 assert(await page.getByRole('button',{name:'MusicXML',exact:true}).isDisabled());
 await page.getByLabel('最高品').selectOption('20');
 const tabDl=page.waitForEvent('download');
 await page.getByRole('button',{name:'MusicXML',exact:true}).click();
 await (await tabDl).saveAs(path.join(outputs,'guitar-tab.musicxml'));
 const tabXml=fs.readFileSync(path.join(outputs,'guitar-tab.musicxml'),'utf8');
 assert(tabXml.includes('<staves>2</staves>')&&tabXml.includes('<sign>TAB</sign>')&&tabXml.includes('<sign>G</sign>'));
 for(const technique of ['hammer-on','pull-off','slide'])assert(tabXml.includes('<'+technique+' number="1" type="start">'));
 await page.evaluate(()=>window.__printed=false);
 await page.getByRole('button',{name:'PDF',exact:true}).click();
 await page.waitForFunction(()=>window.__printed===true);
 assert(await page.locator('#print-score svg').count()>0);
 await page.pdf({path:path.join(outputs,'guitar-tab.pdf'),preferCSSPageSize:true,printBackground:true});
 await page.evaluate(()=>window.dispatchEvent(new Event('afterprint')));
 console.log('Four score families; drum Worker to MusicXML/PDF and paired guitar TAB passed');
 await page.setViewportSize({width:390,height:844});await page.waitForTimeout(1000);
 assert(!(await page.getByRole('button',{name:'MusicXML',exact:true}).isVisible()));
 assert(await page.getByRole('button',{name:'匯出',exact:true}).isVisible());
 await page.getByRole('button',{name:'更多',exact:true}).click();
 assert(await page.getByRole('button',{name:'🎼 匯出 MusicXML'}).isVisible());
 console.log('page errors',errors);assert.equal(errors.length,0);
 console.log('PASSED desktop/mobile navigation, XML downloads, four PDF layouts');
 console.log('Artifacts:',outputs);
 await browser.close();
 server.close();
})().catch(e=>{console.error(e);process.exit(1)});
