// Start the loopback companion with --research-drums first.
// Usage: node tests/local-drums-browser.cjs /path/to/a/mixed/recording.wav
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { chromium } = require('playwright');

(async () => {
  const source = process.argv[2];
  assert(source, 'Provide a licensed mix with clear drum hits in its first 4 seconds');
  const sp = process.env.SONGTRACE_CHROMIUM_MODULE ? require(process.env.SONGTRACE_CHROMIUM_MODULE) : null;
  const browser = await chromium.launch(sp ? {
    executablePath: await sp.executablePath(),
    args: sp.args.filter(arg => arg !== '--disable-web-security'),
  } : {});
  try {
    const page = await browser.newPage();
    await page.goto('http://127.0.0.1:8765/');
    const r = await page.evaluate(async bytes => {
      const { recognizeInstrument } = await import('/js/analysis/auto-instrument.js');
      const audio = new Blob([Uint8Array.from(atob(bytes), c => c.charCodeAt(0))], { type: 'audio/wav' });
      const result = await recognizeInstrument(audio, { mode: 'drums', maxSeconds: 4 });
      return [result.method, result.events.length, result.duration, result.notice];
    }, fs.readFileSync(source).toString('base64'));
    assert.equal(r[0], 'htdemucs-adt-str');
    assert(r[1] > 0 && r[2] <= 4.01);
    console.log('Browser loopback to real drum model:', r);
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
