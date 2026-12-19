// Run with Playwright installed, optionally SONGTRACE_CHROMIUM_MODULE pointing
// to a Chromium package providing executablePath and args.
const {chromium}=require('playwright');
const fs=require('node:fs'), path=require('node:path'), http=require('node:http');
const assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
const mime={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.wasm':'application/wasm'};
(async()=>{
  const server=http.createServer((req,res)=>{
    const q=new URL(req.url,'http://localhost');
    const p=path.resolve(root,decodeURIComponent(q.pathname).replace(/^\/+/, '')||'index.html');
    if(!p.startsWith(root+path.sep)||!fs.existsSync(p)||!fs.statSync(p).isFile()){res.writeHead(404);res.end();return;}
    res.setHeader('Content-Type',mime[path.extname(p)]||'application/octet-stream');fs.createReadStream(p).pipe(res);
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  let browser;
  try{
    const special=process.env.SONGTRACE_CHROMIUM_MODULE;
    const lib=special?(await import(special)).default:null;
    browser=await chromium.launch(lib?{executablePath:await lib.executablePath(),args:lib.args}:{});
    const page=await browser.newPage({viewport:{width:1440,height:840},acceptDownloads:true});
    page.setDefaultTimeout(15000);
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto('http://127.0.0.1:'+server.address().port);
    await page.waitForSelector('.hero');
    await page.evaluate(async()=>{
      const {store}=await import('/js/model/store.js'), {flow}=await import('/js/flow.js');
      const {setSetting}=await import('/js/settings.js');
      setSetting('pianoSound',false);setSetting('view','piano');setSetting('pianoLevel','hard');
      const doc={beats:Array.from({length:16},(_,i)=>i*.5),bpm:120,beatsPerBar:4,bars:[0,4,8,12],
        chords:[{b:0,root:0,q:'maj',bass:null},{b:4,root:7,q:'maj',bass:11},{b:8,root:9,q:'min',bass:null},{b:12,root:5,q:'maj',bass:null}],
        key:{tonic:'C',mode:'major'},sections:[{id:'s',label:'Verse',group:'A',startBar:0,endBar:4}],
        melody:Array.from({length:16},(_,i)=>({s:i*4,d:4,p:[67,71,64,72][i%4]}))};
      const fixture={id:'piano-range',name:'Piano range',doc,original:structuredClone(doc),audio:{duration:8},updatedAt:Date.now()};
      // Short silent audio avoids external playback/asset dependencies.
      const n=8*8000,b=new ArrayBuffer(44+n*2),v=new DataView(b);
      for(const [o,s] of [[0,'RIFF'],[8,'WAVEfmt '],[36,'data']])for(let i=0;i<s.length;i++)v.setUint8(o+i,s.charCodeAt(i));
      for(const [o,w] of [[4,36+n*2],[16,16],[24,8000],[28,16000],[40,n*2]])v.setUint32(o,w,true);
      for(const [o,w] of [[20,1],[22,1],[32,2],[34,16]])v.setUint16(o,w,true);
      await store.putProject(fixture);await store.putAudio(fixture.id,new Blob([b],{type:'audio/wav'}));
      await flow.openProject(fixture.id);
    });
    const exportXml=async()=>{
      const pending=page.waitForEvent('download');
      await page.getByRole('button',{name:'MusicXML',exact:true}).click();
      return fs.readFileSync(await (await pending).path(),'utf8');
    };
    const section=page.locator('.piano-left-range');
    await page.waitForSelector('.piano-view svg');
    const base=await exportXml();
    assert.match(base,/<staves>2<\/staves>/);
    const open=()=>section.locator('summary').click();
    await open();
    await page.getByLabel('簡化起始小節').selectOption('2');
    await page.getByRole('button',{name:'預覽單音左手'}).click();
    await section.getByText('預覽中', {exact:false}).waitFor();
    assert.equal(await exportXml(),base,'Preview must not silently alter export');
    await page.getByRole('button',{name:'比較已儲存版本'}).click();
    await page.getByRole('button',{name:'預覽單音左手'}).waitFor();
    await page.getByRole('button',{name:'套用左手簡化'}).click();
    await section.getByText(/已簡化：左手 1、右手 0 小節/).waitFor();
    const changed=await exportXml();
    assert.notEqual(changed,base);
    await page.getByRole('button',{name:'復原',exact:true}).click();
    assert.equal(await exportXml(),base);
    await page.getByRole('button',{name:'取消復原',exact:true}).click();
    assert.equal(await exportXml(),changed);
    await page.getByLabel('要簡化的手').selectOption('right');
    await page.getByRole('button',{name:'預覽右手單音旋律'}).click();
    await section.getByText(/右手 .* → .* 音/).waitFor();
    assert.equal(await exportXml(),changed,'Right preview cannot affect saved output');
    await page.getByRole('button',{name:'套用右手簡化'}).click();
    await section.getByText(/已簡化：左手 1、右手 1 小節/).waitFor();
    const changedBoth=await exportXml();
    assert.notEqual(changedBoth,changed);
    await page.getByRole('button',{name:'還原選段右手'}).click();
    assert.equal(await exportXml(),changed,'Restoring right does not restore left');
    await page.getByRole('button',{name:'復原',exact:true}).click();
    assert.equal(await exportXml(),changedBoth);

    await page.getByRole('button',{name:'返回',exact:true}).click(); // normal navigation flushes pending edits
    await page.waitForSelector('.hero');
    const saved=await page.evaluate(async()=>{
      const {store}=await import('/js/model/store.js');
      return (await store.getProject('piano-range'))?.doc?.arrangements;
    });
    assert.deepEqual(saved,{leftSimpleBars:['4:8'],rightSimpleBars:['4:8']});
    await page.reload();
    await page.waitForSelector('.hero');
    await page.evaluate(async()=>{const {flow}=await import('/js/flow.js');await flow.openProject('piano-range');});
    await section.waitFor();
    assert.equal(await exportXml(),changedBoth,'Reopen preserves both adjustments');
    await page.setViewportSize({width:390,height:800});
    await open();
    assert.equal(await page.getByRole('button',{name:'還原選段左手'}).isVisible(),true);
    assert.deepEqual(errors,[]);
    console.log('Piano range UI: separate left/right controls, preview/export isolation, restore one hand, undo/redo, reopen and phone-width controls passed.');
  }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
