// 只以曲名、歌手查詢。檔名原文、長度與音訊都不傳給服務。
const clean = s => s.replace(/https?:\/\/\S+|(?:www\.)?[\w-]+\.(?:com|net|org|tw|cn|io)\b/gi, ' ')
  .replace(/\.(?:mp3|wav|m4a|aac|mov|mp4|m4v)$/i, '')
  .replace(/[_]+/g, ' ').replace(/\b(?:official|music video|MV|HD|HQ|4K|\d{3,4}p|\d+kbps|lyrics?)\b/gi, ' ')
  .replace(/[（(【\[]\s*[\]】)）]/g, ' ').replace(/\s+/g, ' ').replace(/^[\s–—-]+|[\s–—-]+$/g, '');
const norm = s => String(s || '').normalize('NFKC').toLowerCase().replace(/[\s\p{P}]/gu, '');
const bilingual = s => s.replace(/^([\p{Script=Han}·]+)\s+[A-Za-z].*$/u, '$1');

export function songInfo(name) {
  const stem = clean(String(name || '').replace(/^\d{1,2}[.、]\s*/, ''));
  const quoted = stem.match(/^(.+?)\s*[【《「](.+?)[】》」]/);
  const pair = quoted || stem.match(/^(.+?)\s+[-–—]\s+(.+)$/) || stem.match(/^(.+?)[–—-](.+)$/);
  const artist = pair ? bilingual(clean(pair[1])) : '';
  const title = pair ? bilingual(clean(pair[2])) : stem;
  return { title, artist };
}

export function canLookup({ title, artist }) {
  return !/^(?:img|vid|rec|screenrecording|rpreplay|錄音|螢幕錄影|未命名|track)[\s_\d-]*$/i.test(artist) && !!title && title.length <= 100 && artist.length <= 80 &&
    !/[@\\/\\:?=&]|^(?:IMG|VID|REC|ScreenRecording|RPReplay|錄音|螢幕錄影|未命名|Track)\s*\d*$/i.test(title) &&
    !/[@\\/\\:?=&]/.test(artist) && /\p{L}/u.test(title);
}

export async function searchSongs(info, duration, signal) {
  const title = info.title.trim(), artist = info.artist.trim();
  if (!canLookup({ title, artist })) return [];
  const url = new URL('https://lrclib.net/api/search');
  url.searchParams.set('track_name', title);
  if (artist) url.searchParams.set('artist_name', artist);
  const res = await fetch(url, { signal, credentials: 'omit', referrerPolicy: 'no-referrer',
    headers: { 'Lrclib-Client': 'SongTrace v35 (https://github.com/stevenmusic/SongTrace)' } });
  if (!res.ok) throw new Error('歌詞服務暫時無法使用（' + res.status + '）');
  const rows = await res.json();
  return rows.filter(x => x && typeof x.trackName === 'string' && typeof x.artistName === 'string' && !x.instrumental && (x.syncedLyrics || x.plainLyrics) &&
    (x.syncedLyrics || x.plainLyrics).length <= 40000).map(x => ({
      id: x.id, title: x.trackName, artist: x.artistName, album: x.albumName,
      duration: x.duration, delta: duration ? Math.abs(x.duration - duration) : Infinity,
      exact: norm(x.trackName) === norm(title) && (!artist || norm(x.artistName) === norm(artist)),
      timed: !!x.syncedLyrics, text: x.syncedLyrics || x.plainLyrics,
    })).sort((a, b) => Number(b.exact) - Number(a.exact) || a.delta - b.delta || Number(b.timed) - Number(a.timed));
}

// 同名不同歌手、片段、翻唱與不同長度的版本留給使用者選。
export function bestSong(rows, info) {
  const exact = rows.filter(x => x.exact && x.delta <= (info.artist ? 5 : 2));
  if (new Set(exact.map(x => norm(x.artist))).size !== 1) return null;
  return exact.find(x => x.timed) || exact[0];
}
