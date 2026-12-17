// Shared by the instrument panel and the drum workspace. Model selection is
// based on the declared source and device, not a guess from a filename.
import { decodeToMono } from '../audio/decode.js';
import { localStem, analyzeLocalDrums, isLocalDrumSite, localDrumStatus } from './local-drums.js';

const WORKER_URL = new URL('./instrument-worker.js', import.meta.url);
const ENGINE_NAMES = {
  transkun: 'Transkun V2',
  model: 'Basic Pitch',
  dsp: '訊號分析',
  'adt-str': 'ADT_STR',
  'htdemucs-adt-str': 'HTDemucs＋ADT_STR',
};
const LOCAL_MAX_BYTES = 192 * 1024 * 1024;
export const instrumentEngineName = method => ENGINE_NAMES[method] || ENGINE_NAMES.dsp;

export function instrumentDevice(info = {}, { wasm = true, secure = true } = {}) {
  const ua = info.userAgent || '';
  const mobile = /Android|iPhone|iPad|iPod/i.test(ua) ||
    ((info.maxTouchPoints || 0) > 1 && /Mac/i.test(ua));
  const lowMemory = Number.isFinite(info.deviceMemory) && info.deviceMemory <= 4;
  return { model: wasm, desktop: !mobile && !lowMemory && secure };
}

export function chooseInstrumentMethod(mode, {
  singleTrack = false, device = {}, local = null, playableSeconds = Infinity, bytes = 0,
} = {}) {
  if (mode === 'piano' && device.model) return device.desktop ? 'transkun' : 'model';
  if (mode === 'guitar' && singleTrack && device.model) return 'model';
  if (mode === 'drums' && local?.drums && Number.isFinite(local.limit) &&
      playableSeconds > 0 && playableSeconds <= local.limit && bytes > 0 && bytes <= LOCAL_MAX_BYTES) {
    return local.separate && !singleTrack ? 'htdemucs-adt-str' : 'adt-str';
  }
  return 'dsp';
}

const abortError = () => new DOMException('已取消辨識', 'AbortError');
function assertActive(signal) {
  if (signal?.aborted) throw abortError();
}

function runWorker(audio, mode, method, signal, progress) {
  assertActive(signal);
  return new Promise((resolve, reject) => {
    const worker = new Worker(WORKER_URL, { type: 'module' });
    let timeout;
    const cleanup = () => {
      clearTimeout(timeout);
      worker.terminate();
      signal?.removeEventListener('abort', abort);
    };
    const fail = error => { cleanup(); reject(error); };
    const abort = () => fail(abortError());
    const watchdog = () => {
      clearTimeout(timeout);
      timeout = setTimeout(() => fail(new Error('辨識逾時')), 300000);
    };
    signal?.addEventListener('abort', abort, { once: true });
    watchdog();
    worker.onerror = e => fail(new Error(e.message || '無法啟動辨識'));
    worker.onmessageerror = () => fail(new Error('無法讀取辨識結果'));
    worker.onmessage = ({ data }) => {
      if (data.type === 'progress') {
        watchdog();
        progress(`${data.stage || '辨識中'}… ${Math.round(data.p * 100)}%`);
      } else if (data.type === 'error') fail(new Error(data.message));
      else if (data.type === 'done') { cleanup(); resolve(data); }
    };
    try {
      worker.postMessage({ signal: audio.signal, sampleRate: audio.sampleRate, mode, method }, [audio.signal.buffer]);
    } catch (error) { fail(error); }
  });
}

export async function recognizeInstrument(blob, {
  mode, singleTrack = false, duration, maxSeconds = Infinity, signal, progress = () => {},
} = {}) {
  assertActive(signal);
  const device = instrumentDevice(globalThis.navigator, {
    wasm: typeof WebAssembly !== 'undefined', secure: Boolean(globalThis.crypto?.subtle),
  });
  let local = null, decoded = null, localNotice = '';
  let separated=false;
  if(!singleTrack && (mode==='bass'||mode==='guitar') && isLocalDrumSite()){
    const ping=new AbortController(),timeout=setTimeout(()=>ping.abort(),4000);
    try{
      const status=await localDrumStatus({signal:ping.signal});
      assertActive(signal);
      if(status?.stems?.includes(mode)){
        if(Math.min(duration??0,maxSeconds)>480)throw Error('分軌長度限制');
        const audio=await decodeToMono(blob,{maxSeconds,stereo:true});
        assertActive(signal);
        decoded=audio;
        if(audio.stereo[0].length>44100*480)throw Error('分軌長度限制');
        progress('正在這台電腦分離'+(mode==='guitar'?'吉他':'貝斯')+'…');
        decoded=await localStem(audio.stereo,mode,signal);
        separated=true;
        singleTrack=true;
      }
    }catch{
      assertActive(signal);
      localNotice='本機分軌未完成，改用原音估計。';
    }finally{clearTimeout(timeout)}
  }
  if (mode === 'drums' && isLocalDrumSite()) {
    const ping = new AbortController();
    const stop = () => ping.abort();
    signal?.addEventListener('abort', stop, { once: true });
    const deadline = setTimeout(stop, 4000);
    try { local = await localDrumStatus({ signal: ping.signal }); }
    catch { assertActive(signal); localNotice = '本機鼓模型無法連線，已改用訊號分析。'; }
    finally { clearTimeout(deadline); signal?.removeEventListener('abort', stop); }
    if (local?.drums && !Number.isFinite(duration) && blob.size <= LOCAL_MAX_BYTES) {
      // An alternate file has no project duration. Decode once to avoid sending
      // a long track into the 180-second backend and silently scoring an excerpt.
      decoded = await decodeToMono(blob, { maxSeconds });
      duration = decoded.duration;
    }
    assertActive(signal);
  }
  const chosen = chooseInstrumentMethod(mode, {
    singleTrack, device, local, playableSeconds: Math.min(duration ?? Infinity, maxSeconds), bytes: blob.size,
  });
  if (mode === 'drums' && local?.drums && chosen === 'dsp' && !localNotice) {
    localNotice = '錄音超出本機高精度模型的長度或大小上限，已改用訊號分析。';
  }

  if (chosen === 'htdemucs-adt-str' || chosen === 'adt-str') {
    progress(chosen === 'htdemucs-adt-str' ? '正在本機分軌並辨識鼓點…' : '正在本機辨識鼓點…');
    try {
      const r = await analyzeLocalDrums(blob, { split: chosen === 'htdemucs-adt-str', maxSeconds, signal });
      assertActive(signal);
      return { ...r, notice: r.unsupported ? `${r.unsupported} 個額外鼓件未納入四類鼓譜。` : '' };
    } catch {
      assertActive(signal);
      // Don't hand a failed split mix to the single-track specialist. The
      // existing browser DSP can still process the whole original recording.
      localNotice = '本機鼓模型未完成，已改用訊號分析。';
      progress('本機鼓模型未完成，改用訊號分析…');
    }
  }

  const initial = localNotice ? 'dsp' : chosen;
  const attempts = initial === 'transkun' ? ['transkun', 'model', 'dsp'] :
    initial === 'model' ? ['model', 'dsp'] : ['dsp'];
  let failure;
  for (const method of attempts) {
    assertActive(signal);
    try {
      if (!decoded || !decoded.signal.byteLength) {
        progress(`正在準備 ${instrumentEngineName(method)}…`);
        decoded = await decodeToMono(blob, { maxSeconds, monoRate: method === 'transkun' ? 44100 : undefined });
      }
      const result = await runWorker(decoded, mode, method, signal, progress);
      assertActive(signal);
      const notice = localNotice || (result.method !== initial
        ? `${instrumentEngineName(initial)} 無法使用，已改用 ${instrumentEngineName(result.method)}。` : '');
      return { ...result, notice: separated ? '已用 HTDemucs 分軌。'+notice : notice, separated };
    } catch (e) {
      assertActive(signal);
      if (separated) { separated=false; localNotice="分軌辨識未完成，已改用原音。"; }
      decoded = null; // A terminated worker owns the transferred buffer.
      failure = e;
    }
  }
  throw failure;
}
