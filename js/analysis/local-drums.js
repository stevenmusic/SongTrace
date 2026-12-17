// The local companion serves the entire app at this exact loopback origin.
// Never probe a user's LAN or send audio to GitHub Pages or any remote server.
const ROOT = '/__songtrace/';
const HEADER = { 'X-SongTrace-Local': 'v1' };
const TYPES = new Set(['kick', 'snare', 'tom', 'cymbal']);
export const LOCAL_DRUMS_DOC = 'https://github.com/stevenmusic/SongTrace/blob/main/docs/high-accuracy.md#鼓';

export function isLocalDrumSite(location = globalThis.location) {
  return location?.origin === 'http://127.0.0.1:8765';
}

export async function localDrumStatus({ signal } = {}) {
  if (!isLocalDrumSite()) return null;
  const res = await fetch(ROOT + 'status', { signal, headers: HEADER, cache: 'no-store', redirect: 'error' });
  if (!res.ok) throw new Error('無法連線到本機鼓辨識器');
  return res.json();
}

export function localDrumEvents(result, split) {
  const expected = split ? 'htdemucs-adt-str' : 'adt-str';
  if (result?.method !== expected || !Number.isFinite(result.duration) || result.duration <= 0 ||
      result.duration > 180.01 || !Number.isInteger(result.unsupported) || result.unsupported < 0 ||
      !Array.isArray(result.events) || result.events.some(e => !e || !TYPES.has(e.type) ||
        !Number.isFinite(e.t) || e.t < 0 || !Number.isFinite(e.d) || e.d <= 0 ||
        e.t + e.d > result.duration + 1e-7 || !Number.isInteger(e.p) || e.p < 35 || e.p > 59)) {
    throw new Error('本機鼓模型回傳的結果不正確');
  }
  return result;
}

export async function analyzeLocalDrums(blob, { split, maxSeconds = 180, signal } = {}) {
  if (!isLocalDrumSite()) throw new Error('請從本機版 SongTrace 開啟此模型');
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  const random = crypto.getRandomValues(new Uint8Array(16));
  const id = [...random].map(n => n.toString(16).padStart(2, '0')).join('');
  const stop = () => { fetch(ROOT + 'jobs/' + id, { method: 'DELETE', headers: HEADER,
    keepalive: true, redirect: 'error' }).catch(() => {}); };
  signal?.addEventListener('abort', stop, { once: true });
  try {
    const res = await fetch(ROOT + 'drums' + (split ? '?split=1' : ''), {
      signal, method: 'POST', body: blob, cache: 'no-store', redirect: 'error',
      headers: { ...HEADER, 'Content-Type': 'application/octet-stream',
        'X-SongTrace-Job': id, 'X-SongTrace-Seconds': String(Math.min(180, Math.max(1, Math.floor(maxSeconds)))) },
    });
    const result = await res.json().catch(() => null);
    if (!res.ok) throw new Error(result?.error || '本機鼓模型未完成');
    return localDrumEvents(result, split);
  } finally {
    signal?.removeEventListener('abort', stop);
  }
}

export async function localStem(stereo, mode, signal) {
  if (!isLocalDrumSite() || !['guitar','bass'].includes(mode)) throw Error('未啟用本機分軌');
  const id=Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
  const stop=()=>fetch(ROOT+'jobs/'+id,{method:'DELETE',headers:HEADER,redirect:'error'}).catch(()=>{});
  signal?.addEventListener('abort',stop,{once:true});
  try {
    const res=await fetch(ROOT+'stem/'+mode,{
      signal,method:'POST',body:new Blob(stereo,{type:'application/octet-stream'}),
      headers:{...HEADER,'X-SongTrace-Job':id},cache:'no-store',redirect:'error'
    });
    if(!res.ok)throw Error('本機分軌未完成');
    const samples=new Float32Array(await res.arrayBuffer());
    if(samples.length!==Math.ceil(stereo[0].length/2)||!samples.every(Number.isFinite))throw Error('分軌長度錯誤');
    return {signal:samples,sampleRate:22050};
  }finally{signal?.removeEventListener('abort',stop)}
}
