// NODE_PATH=... node tests/instrument-persistence.cjs (Playwright Chromium)
const { chromium } = require('playwright');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const assert = require('node:assert/strict');

(async () => {
  const root = path.resolve(__dirname, '..');
  const server = http.createServer((req, res) => {
    const p = path.resolve(root, '.' + new URL(req.url, 'http://x').pathname.replace(/\/$/, '/index.html'));
    if (!p.startsWith(root + path.sep) || !fs.existsSync(p) || !fs.statSync(p).isFile()) return res.writeHead(404).end();
    const mime = {'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml'};
    res.setHeader('Content-Type', mime[path.extname(p)] || 'application/octet-stream');
    fs.createReadStream(p).pipe(res);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  let browser;
  try {
    const sp = process.env.SONGTRACE_CHROMIUM_MODULE ? require(process.env.SONGTRACE_CHROMIUM_MODULE) : null;
    browser = await chromium.launch(sp ? {executablePath: await sp.executablePath(), args: sp.args} : {});
    const page = await browser.newPage({viewport:{width:1440,height:850},acceptDownloads:true});
    page.setDefaultTimeout(20000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const sr=22050, n=sr*3, wave=Buffer.alloc(44+n*2);
    wave.write('RIFF'); wave.writeUInt32LE(36+n*2,4); wave.write('WAVEfmt ',8);
    wave.writeUInt32LE(16,16); wave.writeUInt16LE(1,20); wave.writeUInt16LE(1,22);
    wave.writeUInt32LE(sr,24); wave.writeUInt32LE(sr*2,28); wave.writeUInt16LE(2,32); wave.writeUInt16LE(16,34);
    wave.write('data',36); wave.writeUInt32LE(n*2,40);
    for (const at of [.24,.65,1.04,1.46,1.9,2.32]) for (let i=0;i<.15*sr;i++) {
      const t=i/sr,x=.9*Math.sin(2*Math.PI*(82*t-100*t*t))*Math.exp(-32*t);
      wave.writeInt16LE(Math.round(x*32767),44+2*(Math.round(at*sr)+i));
    }
    await page.goto(origin, {waitUntil:'domcontentloaded'});
    await page.locator('.hero').waitFor();
    await page.evaluate(async bytes => {
      const {store} = await import('/js/model/store.js');
      const {flow} = await import('/js/flow.js');
      const {setSetting} = await import('/js/settings.js');
      setSetting('view','chords'); setSetting('diagrams','off');
      const doc = {beats:[0,.5,1,1.5,2,2.5,3,3.5],bpm:120,beatsPerBar:4,bars:[0,4],
        chords:[{b:0,root:0,q:'maj'}],key:{tonic:'C',mode:'major'},
        sections:[{id:'s',group:'A',label:'Verse',startBar:0,endBar:2}],melody:[{s:0,d:4,p:72}]};
      for (const [id,name] of [['a','保存測試'],['b','另一個作品']]) {
        await store.putProject({id,name,doc,original:doc,updatedAt:Date.now(),audio:{duration:3}});
        await store.putAudio(id,new Blob([new Uint8Array(bytes)],{type:'audio/wav'}));
      }
      await store.putInstrumentTake('b','guitar',{events:[{t:.5,d:.25,p:69}],method:'dsp'});
      await flow.openProject('a');
    }, [...wave]);
    await page.locator('.editor-screen').waitFor();

    // Real DSP percussion worker. Pitched worker payloads are deterministic so
    // the test checks exact event/source preservation rather than model quality.
    const worker = '**/js/analysis/instrument-worker.js';
    let workerCalls=0;
    const stub = route => {
      workerCalls++;
      return route.fulfill({contentType:'text/javascript',body:`
        onmessage=({data:{mode}})=>postMessage({type:'done',method:'model',events:
          [{t:.4,d:.21,p:{piano:60,guitar:64,bass:40}[mode],velocity:.72}]});`});
    };
    await page.route(worker,stub);
    const dialog=page.getByRole('dialog');
    const open=()=>page.getByRole('button',{name:'樂器辨識',exact:true}).click();
    const close=()=>dialog.getByRole('button',{name:'關閉',exact:true}).click();
    const choose=m=>dialog.locator('#instrument-analysis-mode').selectOption(m);
    const detect=async()=>{await dialog.getByRole('button',{name:'辨識',exact:true}).click();
      await dialog.getByText(/已儲存辨識結果/).waitFor();};
    await open();
    for(const m of ['piano','guitar','bass']) {await choose(m);await detect();}
    await choose('piano');
    await dialog.locator('#instrument-analysis-source').setInputFiles({name:'另選軌.wav',mimeType:'audio/wav',buffer:wave});
    await detect();
    assert(await dialog.locator('#detected-piano-bpm').isVisible());
    await close();
    await page.unroute(worker,stub);
    await page.getByRole('button',{name:'鼓譜',exact:true}).click();
    await page.getByRole('button',{name:'辨識鼓組',exact:true}).click();
    await page.getByText(/已儲存 [1-9]\d* 次擊打（訊號分析）/).waitFor();

    await page.reload({waitUntil:'domcontentloaded'});
    await page.getByRole('button',{name:/保存測試/}).click();
    await page.getByText(/已儲存 [1-9]\d* 次擊打（訊號分析）/).waitFor();
    assert(await page.getByRole('button',{name:'MusicXML',exact:true}).isEnabled());
    await page.getByRole('button',{name:'Lead Sheet',exact:true}).click();
    await open();
    const saved=()=>dialog.getByText(/已讀取儲存的辨識結果/).waitFor();
    await saved();
    assert(await dialog.getByText('Basic Pitch · 作品原音',{exact:true}).isVisible());
    assert(await dialog.getByText('使用作品拍格（原音）').isVisible());
    await dialog.getByRole('button',{name:'開啟已儲存單軌',exact:true}).click();
    await saved();
    assert(await dialog.getByText('Basic Pitch · 另選軌.wav',{exact:true}).isVisible());
    assert(await dialog.locator('#detected-piano-bpm').isVisible());
    assert.equal(await dialog.getByRole('button',{name:'跟奏練習',exact:true}).count(),0);
    const download=page.waitForEvent('download');
    await dialog.getByRole('button',{name:'匯出辨識 MIDI',exact:true}).click();
    assert.equal(fs.readFileSync(await (await download).path()).subarray(0,4).toString(),'MThd');
    for (const m of ['guitar','bass','drums']) {await choose(m); await saved();}
    await dialog.getByRole('button',{name:'跟奏練習',exact:true}).click();
    await page.locator('.rp-source').getByText('原音辨識',{exact:true}).waitFor();
    await page.locator('.rp-nav').getByRole('button',{name:'鋼琴',exact:true}).click();
    assert(await page.locator('.rp-source').getByText('鋼琴獨奏',{exact:true}).isVisible());
    assert.equal(workerCalls,4);

    const persisted=await page.evaluate(async()=>{
      const {store}=await import('/js/model/store.js');
      const all=await store.getInstrumentTakes('a');
      const alternate=all.find(t=>t.mode==='piano'&&t.source==='alternate');
      const audio=await store.getInstrumentAudio('a','piano',alternate.revision);
      const saved=await store.getProject('a');
      await store.putProject({...saved,name:'已改名'});
      const survived=(await store.getInstrumentTakes('a')).length;
      await store.deleteProject('a');
      let rejectsOrphan=false;
      try {await store.putInstrumentTake('a','bass',{events:[],method:'dsp'});} catch {rejectsOrphan=true;}
      return {all,survived,audioSize:audio?.size,melody:saved.doc.melody,
        after:(await store.getInstrumentTakes('a')).length,
        orphanAudio:!!await store.getInstrumentAudio('a','piano',alternate.revision),rejectsOrphan,
        other:(await store.getInstrumentTakes('b'))[0].events[0].p};
    });
    assert.equal(persisted.all.length,5);
    assert.deepEqual(persisted.all.find(t=>t.mode==='bass').events,[{t:.4,d:.21,p:40,velocity:.72}]);
    assert.deepEqual(persisted.melody,[{s:0,d:4,p:72}]);
    assert.equal(persisted.audioSize,wave.length);
    assert.equal(persisted.survived,5);
    assert.equal(persisted.after,0);
    assert.equal(persisted.orphanAudio,false);
    assert.equal(persisted.rejectsOrphan,true);
    assert.equal(persisted.other,69);
    assert.deepEqual(errors,[]);
    console.log('PASS: 4 instrument modes, alternate audio/MIDI, reload, score, rehearsal, isolation and deletion');
  } finally {
    await browser?.close();
    server.close();
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
