// 把檔案交給 iOS 分享選單（可「儲存到檔案」或用 MuseScore 開啟）；不支援時改用下載
export async function shareFile(blob, filename, { preferDownload = false } = {}) {
  const file = new File([blob], filename, { type: blob.type });
  if (!preferDownload && navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: filename }); return 'shared'; }
    catch (e) { if (e.name === 'AbortError') return 'cancelled'; }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return 'downloaded';
}

export const safeName = s => (s || 'SongTrace').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 80);
