// 付費牆與授權狀態畫面
import { h, openPanel, toast, confirmDialog } from './dom.js';
import { lic, licenseState } from '../license-glue.js';
import { LICENSE_CONFIG } from '../license-config.js';
import { FREE_SECONDS } from '../entitlement.js';

const fmtDay = ts => { const d = new Date(ts); return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`; };

export function openPaywall() {
  const input = h('input', {
    class: 'text', placeholder: 'XXXXXXXX-XXXXXXXX-XXXXXXXX-XXXXXXXX', autocapitalize: 'characters',
    autocomplete: 'off', autocorrect: 'off', spellcheck: 'false', inputmode: 'text', style: { fontFamily: 'ui-monospace, Menlo, monospace', fontSize: '16px' },
  });
  const err = h('div', { class: 'err' });
  const devices = h('div');
  const btn = h('button', { class: 'btn primary block' }, '啟用');
  btn.onclick = async () => {
    err.textContent = ''; devices.replaceChildren();
    btn.disabled = true; btn.textContent = '驗證中…';
    const r = await lic.activate(input.value);
    btn.disabled = false; btn.textContent = '啟用';
    if (r.ok) {
      close();
      toast('啟用成功！已開放完整功能');
      setTimeout(() => location.reload(), 900);
      return;
    }
    err.textContent = r.message || '啟用失敗';
    if (r.devices?.length) {
      devices.append(h('p', { class: 'small muted', style: { margin: '6px 0 2px' } }, '目前使用中的裝置：'),
        ...r.devices.map(d => h('div', { class: 'small' }, `・${d.name}（最後使用 ${fmtDay(d.last)}）`)));
    }
  };
  const notReady = !lic.configured;
  const close = openPanel(h('div', null,
    h('h3', null, '升級 SongTrace 完整版'),
    h('p', { class: 'sub' }, 'Gumroad 月費會員，一個授權碼最多 3 台裝置。'),
    h('div', { class: 'plans' },
      h('div', { class: 'card' }, h('b', null, '免費版'), h('ul', { class: 'small' },
        h('li', null, `只分析前 ${FREE_SECONDS} 秒`), h('li', null, '只有和弦'), h('li', null, '不能匯出'))),
      h('div', { class: 'card', style: { borderColor: 'var(--accent)', borderWidth: '2px' } }, h('b', null, '完整版'), h('ul', { class: 'small' },
        h('li', null, '分析整首歌'), h('li', null, '人聲旋律：簡譜、五線譜'), h('li', null, '鋼琴伴奏（初級／中級／進階，可播放、匯出 MIDI）'), h('li', null, '歌詞、和弦圖、移調夾建議'),
        h('li', null, '匯出 MusicXML、PDF'), h('li', null, '之後的新功能'))),
    ),
    LICENSE_CONFIG.gumroadUrl ? h('a', { class: 'btn block', style: { marginTop: '14px', textDecoration: 'none' }, href: LICENSE_CONFIG.gumroadUrl, target: '_blank', rel: 'noopener' }, '前往 Gumroad 訂閱') : null,
    h('label', { class: 'field' }, '已經訂閱了？輸入授權碼'),
    h('p', { class: 'small muted', style: { margin: '0 0 6px' } }, '授權碼在 Gumroad 的購買確認信裡，也可以在 Gumroad「Library」找到。'),
    input, err, devices,
    notReady ? h('p', { class: 'err' }, licenseState.status?.reason === 'leaked_key' ? licenseState.status.message : '授權伺服器尚未設定（請參考 docs/設定教學.md）。') : null,
    h('div', { class: 'row' }, btn),
    h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: () => close() }, '關閉')),
  ));
  setTimeout(() => input.focus(), 100);
}

/** 設定面板裡的「會員」區塊 */
export function licenseSection(closeSettings) {
  const s = licenseState.status || { paid: false };
  if (!s.paid) {
    return h('div', null,
      h('h4', null, '會員'),
      // 「尚未設定授權伺服器」是給開發者看的，不顯示給使用者
      h('p', { class: 'set-hint', style: { margin: '0 0 10px' } }, '目前是免費版，只分析前 60 秒。',
        s.message && s.reason !== 'not_configured' ? h('span', { class: 'err' }, ' ' + s.message) : null),
      h('button', { class: 'btn primary block', onclick: () => { closeSettings(); openPaywall(); } }, '升級完整版／輸入授權碼'));
  }
  return h('div', null,
    h('h4', null, '會員'),
    h('p', { style: { margin: '0 0 4px' } }, `完整版（${s.plan === 'lifetime' ? '永久' : '月費會員'}）${s.email ? ' · ' + s.email : ''}`),
    h('p', { class: 'small muted', style: { margin: '0 0 8px' } },
      `授權碼 ${lic.maskedKey}`, h('br'),
      `已使用 ${s.devicesUsed ?? '?'} / ${s.maxDevices ?? 3} 台裝置 · 通行證到 ${fmtDay(s.exp)}（有網路時自動續期）`),
    h('button', { class: 'btn danger block', onclick: async () => {
      if (!await confirmDialog('登出這台裝置？名額會釋出給其他裝置使用。', { ok: '登出', danger: true })) return;
      const r = await lic.deactivate();
      toast(r.warning || '已登出這台裝置', 3500);
      setTimeout(() => location.reload(), 900);
    } }, '登出此裝置'));
}
