// 小型 DOM 工具：不依賴任何框架
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style' && typeof v === 'object') {
        for (const [sk, sv] of Object.entries(v)) {
          if (sk.startsWith('--')) el.style.setProperty(sk, sv);
          else el.style[sk] = sv;
        }
      }
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k === 'html') el.innerHTML = v;
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, v);
    }
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children) {
    if (c == null || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

let toastTimer;
/** 錯誤物件可能是 null 或不是 Error（Safari 常見），一律轉成看得懂的文字 */
export function errMsg(e, fallback = '未知錯誤') {
  if (e == null) return fallback;
  if (typeof e === 'string') return e || fallback;
  return e.message || e.name || String(e) || fallback;
}

export function toast(msg, ms = 2200) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

/** 從底部滑出的面板。回傳 close() */
export function openPanel(build, { onClose, cls = '' } = {}) {
  const layer = document.getElementById('sheet-layer');
  const backdrop = h('div', { class: 'backdrop' + (cls ? ' ' + cls : '') });
  const panel = h('div', { class: 'panel' + (cls ? ' ' + cls : ''), role: 'dialog', 'aria-modal': 'true' }, h('div', { class: 'grip' }));
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    backdrop.remove();
    panel.remove();
    onClose && onClose();
  };
  backdrop.addEventListener('click', close);
  const content = typeof build === 'function' ? build(close) : build;
  panel.append(content);
  layer.append(backdrop, panel);
  return close;
}

export function confirmDialog(message, { ok = '確定', cancel = '取消', danger = false } = {}) {
  return new Promise(resolve => {
    let result = false;
    openPanel(close => h('div', null,
      h('h3', null, message),
      h('div', { class: 'row end', style: { marginTop: '20px' } },
        h('button', { class: 'btn', onclick: close }, cancel),
        h('button', { class: 'btn ' + (danger ? 'danger' : 'primary'), onclick: () => { result = true; close(); } }, ok),
      ),
    ), { onClose: () => resolve(result) });
  });
}

export function fmtTime(sec) {
  if (!isFinite(sec)) sec = 0;
  const m = Math.floor(sec / 60), s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function fmtDate(ts) {
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
