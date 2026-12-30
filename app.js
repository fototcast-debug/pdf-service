import * as pdfjsLib from './lib/pdf.min.mjs';
import { APP_NAME, VERSION, LEVELS, DEFAULT_LEVEL, RECENTS_LIMIT, ABOUT, CHANGELOG } from './content.js';
import { createAudioTool } from './audio.js';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('./lib/pdf.worker.min.mjs', import.meta.url).href;
const { PDFDocument } = window.PDFLib;

/* ---------- Вспомогательное ---------- */
const $ = (sel, root = document) => root.querySelector(sel);
class CancelError extends Error {}
class UserError extends Error {}

function h(tag, attrs, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v == null) continue;
    if (k === 'class') e.className = v;
    else if (k === 'html') e.innerHTML = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v === true) e.setAttribute(k, '');
    else e.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    e.append(c.nodeType ? c : document.createTextNode(c));
  }
  return e;
}

const ICONS = {
  home: '<path d="M4 11.5 12 5l8 6.5V19a1 1 0 0 1-1 1h-4v-5H9v5H5a1 1 0 0 1-1-1z"/>',
  recent: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M18.4 5.6l-1.8 1.8M7.4 16.6l-1.8 1.8"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  up: '<path d="M6 14l6-6 6 6"/>',
  down: '<path d="M6 10l6 6 6-6"/>',
  photo: '<rect x="3.5" y="5.5" width="17" height="13" rx="2.5"/><circle cx="9" cy="10.5" r="1.5"/><path d="M4 17l5-4.5 3.5 3L15 13l5 4.5"/>',
  camera: '<path d="M4 8.5A1.5 1.5 0 0 1 5.5 7H8l1.5-2h5L16 7h2.5A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5z"/><circle cx="12" cy="13" r="3.5"/>',
  compress: '<path d="M7 3.5h7l4 4V20a.5.5 0 0 1-.5.5h-10A.5.5 0 0 1 7 20z"/><path d="M14 3.5V8h4M9.5 12.5l2.5 2 2.5-2M9.5 17l2.5-2 2.5 2" />',
  file: '<path d="M7 3.5h7l4 4V20a.5.5 0 0 1-.5.5h-10A.5.5 0 0 1 7 20z"/><path d="M14 3.5V8h4"/>',
  share: '<circle cx="6.5" cy="12" r="2"/><circle cx="17" cy="6.5" r="2"/><circle cx="17" cy="17.5" r="2"/><path d="M8.3 11l7-3.6M8.3 13l7 3.6"/>',
  download: '<path d="M12 4v11M7.5 11 12 15.5 16.5 11M5 19.5h14"/>',
  edit: '<path d="M5 19l1-4L16.5 4.5a1.8 1.8 0 0 1 2.5 0l.5.5a1.8 1.8 0 0 1 0 2.5L9 18z"/>',
  trash: '<path d="M5 7h14M10 7V4.5h4V7M7 7l1 12.5h8L17 7"/>',
  retry: '<path d="M4.5 12a7.5 7.5 0 1 0 2.4-5.5M4.5 4.5v4h4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5M12 8h.01"/>',
  audio: '<path d="M4 10v4M8 7v10M12 4v16M16 8v8M20 11v2"/>',
  chevron: '<path d="M9 5l7 7-7 7"/>',
};
function icon(name, size = 24) {
  return h('span', {
    class: 'ic', 'aria-hidden': 'true',
    html: `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICONS[name] || ''}</svg>`,
  });
}
function iconBtn(name, label, onclick, extra = {}) {
  return h('button', { class: 'iconbtn', 'aria-label': label, title: label, onclick, ...extra }, icon(name));
}

function fmtSize(b) {
  if (b >= 1048576) return (b / 1048576).toFixed(1).replace('.', ',') + ' МБ';
  return Math.max(1, Math.round(b / 1024)) + ' КБ';
}
const fmtPct = (x) => x.toFixed(1).replace('.', ',') + '%';
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const tick = () => new Promise((r) => setTimeout(r, 0));
function safeName(s) {
  return String(s || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/\.pdf$/i, '').trim().slice(0, 120);
}
function stripExt(n) { return n.replace(/\.[^.]+$/, ''); }
function fmtDate(ts) {
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
function defaultPhotoName() {
  const d = new Date(); const p = (n) => String(n).padStart(2, '0');
  return `Фото_${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`;
}

let toastTimer;
function toast(text) {
  const t = $('#toast'); t.replaceChildren(h('div', {}, text));
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.replaceChildren(), 3500);
}

function dialog(build) {
  return new Promise((resolve) => {
    const d = $('#dlg'); d.replaceChildren();
    let done = false;
    const close = (v) => { if (done) return; done = true; if (d.open) d.close(); resolve(v); };
    d.oncancel = () => close(null);
    build(d, close);
    d.showModal();
  });
}
const confirmDlg = (text, okLabel = 'Да') => dialog((d, close) => d.append(
  h('p', {}, text),
  h('div', { class: 'btnrow' },
    h('button', { class: 'btn ghost', onclick: () => close(false) }, 'Отмена'),
    h('button', { class: 'btn', onclick: () => close(true) }, okLabel))));
const messageDlg = (title, text) => dialog((d, close) => d.append(
  h('h2', {}, title), h('p', {}, text),
  h('div', { class: 'btnrow' }, h('button', { class: 'btn', onclick: () => close(true) }, 'Понятно'))));
const askText = (title, value) => dialog((d, close) => {
  const input = h('input', { type: 'text', value });
  d.append(h('h2', {}, title), input, h('div', { class: 'btnrow' },
    h('button', { class: 'btn ghost', onclick: () => close(null) }, 'Отмена'),
    h('button', { class: 'btn', onclick: () => close(input.value) }, 'Готово')));
  setTimeout(() => { input.focus(); input.select(); }, 50);
});

/* ---------- Хранилище настроек и «Недавнее» ---------- */
const store = {
  get(k, d) { try { const v = localStorage.getItem('pdfs.' + k); return v == null ? d : v; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('pdfs.' + k, v); } catch { /* ничего */ } },
};

const DB = {
  db: null,
  open() {
    return new Promise((res, rej) => {
      const r = indexedDB.open('pdfservice', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('recents', { keyPath: 'id', autoIncrement: true });
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  },
  async run(mode, fn) {
    if (!this.db) this.db = await this.open();
    return new Promise((res, rej) => {
      const t = this.db.transaction('recents', mode);
      const req = fn(t.objectStore('recents'));
      t.oncomplete = () => res(req && 'result' in req ? req.result : undefined);
      t.onerror = t.onabort = () => rej(t.error);
    });
  },
  add(rec) { return this.run('readwrite', (s) => s.add(rec)); },
  put(rec) { return this.run('readwrite', (s) => s.put(rec)); },
  del(id) { return this.run('readwrite', (s) => s.delete(id)); },
  clear() { return this.run('readwrite', (s) => s.clear()); },
  async all() { const a = await this.run('readonly', (s) => s.getAll()); return (a || []).sort((x, y) => y.date - x.date); },
};

async function keepResult(item) {
  try {
    const id = await DB.add({ name: item.name, blob: item.blob, before: item.before, after: item.after, date: Date.now(), kind: item.kind, pages: item.pages });
    item.recId = id;
    const list = await DB.all();
    for (const old of list.slice(RECENTS_LIMIT)) await DB.del(old.id);
    try { navigator.storage?.persist?.(); } catch { /* ничего */ }
  } catch (e) { console.warn('Недавнее недоступно', e); }
}

/* ---------- Состояние и навигация ---------- */
const S = {
  view: 'home',
  photo: { files: [], level: DEFAULT_LEVEL, gray: false, format: 'a4', orient: 'auto', margin: 'small', name: '' },
  comp: { files: [], level: DEFAULT_LEVEL, gray: false },
  results: null,
  busy: false, cancel: false,
  installEvt: null,
};

const TABS = [['home', 'Домой', 'home'], ['recents', 'Недавнее', 'recent'], ['settings', 'Настройки', 'settings']];

function go(view, { replace = false } = {}) {
  S.view = view;
  if (replace) history.replaceState({ view }, ''); else history.pushState({ view }, '');
  render();
}
window.addEventListener('popstate', (e) => {
  if (S.busy) { history.pushState({ view: S.view }, ''); toast('Идёт обработка. Нажмите «Отмена», чтобы остановить.'); return; }
  S.view = (e.state && e.state.view) || 'home';
  render();
});

let audioTool = null; // живёт между переходами, чтобы не терять правки
function viewAudio(root) {
  audioTool ||= createAudioTool();
  root.append(topbar('Аудио MP3'), audioTool.el);
  audioTool.show();
}

function render() {
  if (S.view !== 'audio') audioTool?.leave();
  const scr = $('#screen'); scr.replaceChildren();
  const tabs = ['home', 'recents', 'settings'].includes(S.view);
  const bar = $('#tabbar'); bar.hidden = !tabs;
  bar.replaceChildren(...TABS.map(([v, label, ic]) =>
    h('button', { 'aria-current': S.view === v ? 'page' : false, onclick: () => { if (S.view !== v) go(v, { replace: true }); } }, icon(ic), label)));
  VIEWS[S.view](scr);
  window.scrollTo(0, 0);
}

function topbar(title) {
  return h('div', { class: 'topbar' }, iconBtn('back', 'Назад', () => history.back()), h('h1', {}, title));
}

/* ---------- Экран занятости ---------- */
let wakeLock = null;
async function lockScreen() { try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* ничего */ } }
function unlockScreen() { try { wakeLock?.release(); } catch { /* ничего */ } wakeLock = null; }
document.addEventListener('visibilitychange', () => { if (S.busy && document.visibilityState === 'visible') lockScreen(); });

function beginBusy(title) {
  S.busy = true; S.cancel = false; lockScreen();
  const ov = $('#overlay'); ov.hidden = false;
  const fill = h('div', { class: 'fill' });
  const msg = h('div', {}); const sub = h('div', { class: 'muted' });
  const btn = h('button', { class: 'btn secondary', onclick: () => { S.cancel = true; btn.disabled = true; btn.textContent = 'Останавливаю…'; } }, 'Отмена');
  ov.replaceChildren(h('div', { class: 'busy-card' },
    h('div', { class: 'spinner' }), h('h2', {}, title), msg, h('div', { class: 'bar' }, fill), sub, btn,
    h('p', { class: 'hint' }, 'Не закрывайте приложение до конца операции. Экран будет оставаться включённым.')));
  return {
    update(text, frac, subtext) {
      msg.textContent = text; fill.style.width = Math.round(Math.min(1, Math.max(0, frac)) * 100) + '%';
      if (subtext != null) sub.textContent = subtext;
    },
    close() { ov.hidden = true; ov.replaceChildren(); S.busy = false; unlockScreen(); },
  };
}

function showError(e) {
  console.error(e);
  const text = e instanceof UserError ? e.message
    : 'Не удалось выполнить операцию. Возможно, не хватило памяти или места. Попробуйте меньше файлов или более высокий уровень сжатия.';
  return messageDlg('Ошибка', text);
}

/* ---------- Работа с изображениями и PDF ---------- */
const FORMATS = { a4: [595.28, 841.89], letter: [612, 792] };
const makeCanvas = (w, hh) => { const c = document.createElement('canvas'); c.width = w; c.height = hh; return c; };
const toJpeg = (canvas, q) => new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('Не удалось закодировать JPEG'))), 'image/jpeg', q));
function desaturate(ctx, w, hh) {
  ctx.save(); ctx.globalCompositeOperation = 'saturation'; ctx.fillStyle = '#808080'; ctx.fillRect(0, 0, w, hh); ctx.restore();
}
function finishPdf(pdf, title) {
  pdf.setTitle(title); pdf.setProducer(`${APP_NAME} ${VERSION}`); pdf.setCreator(APP_NAME); pdf.setCreationDate(new Date());
  return pdf.save({ useObjectStreams: true }).then((bytes) => new Blob([bytes], { type: 'application/pdf' }));
}

async function buildPhotoPdf(entries, o, onProgress, title) {
  const lv = LEVELS[o.level - 1];
  const pdf = await PDFDocument.create();
  for (let i = 0; i < entries.length; i++) {
    if (S.cancel) throw new CancelError();
    onProgress(i, entries.length);
    let bmp;
    try { bmp = await createImageBitmap(entries[i].file); }
    catch { throw new UserError(`Не удалось прочитать «${entries[i].file.name}». Возможно, формат изображения не поддерживается.`); }
    const w = bmp.width, hh = bmp.height;
    let pw, ph, m = 0;
    if (o.format === 'photo') {
      const long = 841.89;
      if (w >= hh) { pw = long; ph = long * hh / w; } else { ph = long; pw = long * w / hh; }
    } else {
      const [bw, bh] = FORMATS[o.format];
      const land = o.orient === 'auto' ? w > hh : o.orient === 'landscape';
      pw = land ? bh : bw; ph = land ? bw : bh;
      m = o.margin === 'small' ? 28.35 : 0;
    }
    const sc = Math.min((pw - 2 * m) / w, (ph - 2 * m) / hh);
    const dw = w * sc, dh = hh * sc;
    let tw = Math.round(dw * lv.dpi / 72), th = Math.round(dh * lv.dpi / 72);
    if (tw > w) { tw = w; th = hh; } // не увеличиваем исходное фото
    tw = Math.max(1, tw); th = Math.max(1, th);
    const canvas = makeCanvas(tw, th); const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, tw, th);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bmp, 0, 0, tw, th); bmp.close();
    if (o.gray) desaturate(ctx, tw, th);
    const blob = await toJpeg(canvas, lv.q); canvas.width = canvas.height = 0;
    const jpg = await pdf.embedJpg(new Uint8Array(await blob.arrayBuffer()));
    pdf.addPage([pw, ph]).drawImage(jpg, { x: (pw - dw) / 2, y: (ph - dh) / 2, width: dw, height: dh });
    await tick();
  }
  return finishPdf(pdf, title);
}

async function compressPdf(file, o, onPage) {
  const lv = LEVELS[o.level - 1];
  let doc;
  try {
    const data = new Uint8Array(await file.arrayBuffer());
    doc = await pdfjsLib.getDocument({ data, isEvalSupported: false }).promise;
  } catch (e) {
    if (e && e.name === 'PasswordException') throw new UserError('Файл защищён паролем. В версии v.01 такие файлы не поддерживаются.');
    throw new UserError('Не удалось открыть файл: он повреждён или это не PDF.');
  }
  try {
    const out = await PDFDocument.create();
    let hasText = false;
    for (let p = 1; p <= doc.numPages; p++) {
      if (S.cancel) throw new CancelError();
      onPage(p, doc.numPages);
      const page = await doc.getPage(p);
      const base = page.getViewport({ scale: 1 });
      if (p <= 3 && !hasText) {
        try {
          const tc = await page.getTextContent();
          if (tc.items.reduce((a, it) => a + (it.str || '').trim().length, 0) > 20) hasText = true;
        } catch { /* ничего */ }
      }
      let scale = lv.dpi / 72;
      const px = base.width * base.height * scale * scale;
      if (px > 24e6) scale *= Math.sqrt(24e6 / px); // защита от нехватки памяти
      const vp = page.getViewport({ scale });
      const cw = Math.max(1, Math.round(vp.width)), ch = Math.max(1, Math.round(vp.height));
      const canvas = makeCanvas(cw, ch); const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cw, ch);
      await page.render({ canvasContext: ctx, canvas, viewport: vp, background: '#fff' }).promise;
      page.cleanup();
      if (o.gray) desaturate(ctx, cw, ch);
      const blob = await toJpeg(canvas, lv.q); canvas.width = canvas.height = 0;
      const jpg = await out.embedJpg(new Uint8Array(await blob.arrayBuffer()));
      out.addPage([base.width, base.height]).drawImage(jpg, { x: 0, y: 0, width: base.width, height: base.height });
      await tick();
    }
    const blob = await finishPdf(out, stripExt(file.name));
    return { blob, pages: doc.numPages, hasText };
  } finally { try { await doc.destroy(); } catch { /* ничего */ } }
}

async function makeThumb(file) {
  try {
    const bmp = await createImageBitmap(file, { resizeWidth: 160, resizeQuality: 'medium' });
    const c = makeCanvas(bmp.width, bmp.height); c.getContext('2d').drawImage(bmp, 0, 0); bmp.close();
    return URL.createObjectURL(await toJpeg(c, 0.7));
  } catch { return null; }
}

/* ---------- Отправка и сохранение ---------- */
function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: name.endsWith('.pdf') ? name : name + '.pdf' });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
async function saveMany(items) {
  for (const it of items) { saveBlob(it.blob, it.name); await new Promise((r) => setTimeout(r, 500)); }
  toast('Файлы сохранены в папку «Загрузки».');
}
async function shareItems(items) {
  const files = items.map((i) => new File([i.blob], i.name.endsWith('.pdf') ? i.name : i.name + '.pdf', { type: 'application/pdf' }));
  if (navigator.canShare && navigator.canShare({ files })) {
    try { await navigator.share({ files, title: APP_NAME }); }
    catch (e) { if (e.name !== 'AbortError') toast('Не удалось открыть меню «Поделиться». Используйте «Сохранить».'); }
  } else toast('На этом устройстве «Поделиться» недоступно. Используйте «Сохранить».');
}

/* ---------- Общие элементы настроек ---------- */
function levelControl(P) {
  const name = h('span', { class: 'lv-name' }); const desc = h('div', { class: 'lv-desc' });
  const input = h('input', { type: 'range', min: 1, max: 7, step: 1, value: P.level, 'aria-label': 'Степень сжатия' });
  const upd = () => { const l = LEVELS[P.level - 1]; name.textContent = `${l.n}. ${l.name}`; desc.textContent = l.desc; };
  input.addEventListener('input', () => { P.level = +input.value; upd(); });
  upd();
  return h('div', { class: 'card' },
    h('div', { class: 'row between' }, h('strong', {}, 'Степень сжатия'), name),
    input, h('div', { class: 'ticks' }, [1, 2, 3, 4, 5, 6, 7].map((n) => h('span', {}, n))), desc,
    h('div', { class: 'hint' }, 'Для загрузки в ИИ обычно подходят уровни 4–5. Размер результата заранее не гарантируется.'));
}
function grayControl(P) {
  const cb = h('input', { type: 'checkbox', checked: P.gray });
  cb.addEventListener('change', () => { P.gray = cb.checked; });
  return h('div', { class: 'card' }, h('label', { class: 'switch' }, cb,
    h('div', { class: 'grow' }, h('strong', {}, 'Чёрно-белый режим'),
      h('div', { class: 'hint', style: 'margin-top:2px' }, 'Оттенки серого вместо цветов. Размер файла уменьшается лишь немного, но документ выглядит ровнее.'))));
}
function segControl(options, get, set) {
  const wrap = h('div', { class: 'seg', role: 'group' });
  const draw = () => wrap.replaceChildren(...options.map(([v, label]) =>
    h('button', { 'aria-pressed': String(get() === v), onclick: () => { set(v); draw(); } }, label)));
  draw(); return wrap;
}

/* ---------- Экраны ---------- */
function toolCard(ic, title, text, onclick) {
  return h('button', { class: 'card tool', onclick }, h('span', { class: 'ico' }, icon(ic, 28)),
    h('span', { class: 'grow' }, h('strong', {}, title), h('span', { class: 'd' }, text)), icon('chevron'));
}

function viewHome(root) {
  root.append(
    h('h1', {}, APP_NAME),
    h('p', { class: 'sub' }, 'Работает на вашем телефоне. Файлы никуда не отправляются.'),
    toolCard('photo', 'Фото в PDF', 'Из снимков документов, чеков и страниц. Сразу со сжатием.', () => go('photo')),
    toolCard('compress', 'Сжать PDF', 'Уменьшить размер, чтобы загрузить в ИИ или отправить.', () => go('compress')),
    toolCard('audio', 'Аудио MP3', 'Вырезать лишнее из записи и склеить файлы.', () => go('audio')));
}

function viewPhoto(root) {
  const P = S.photo;
  if (!P.name) P.name = defaultPhotoName();
  const list = h('div', { class: 'card' });
  const go1 = h('button', { class: 'btn block', onclick: runPhoto }, 'Создать PDF');
  const countEl = h('h3', {});

  function drawList() {
    countEl.textContent = P.files.length ? `Страницы (${P.files.length})` : 'Страницы';
    go1.disabled = !P.files.length;
    list.replaceChildren();
    if (!P.files.length) { list.append(h('div', { class: 'empty' }, 'Добавьте фотографии. Порядок страниц можно изменить стрелками.')); return; }
    P.files.forEach((e, i) => {
      list.append(h('div', { class: 'item' },
        h('span', { class: 'num' }, i + 1),
        e.thumb ? h('img', { class: 'thumb', src: e.thumb, alt: '' }) : h('span', { class: 'thumb' }, icon('photo')),
        h('div', { class: 'grow' }, h('div', { class: 'ellipsis' }, e.file.name), h('div', { class: 'hint', style: 'margin:0' }, fmtSize(e.file.size))),
        iconBtn('up', 'Выше', () => { [P.files[i - 1], P.files[i]] = [P.files[i], P.files[i - 1]]; drawList(); }, { disabled: i === 0 }),
        iconBtn('down', 'Ниже', () => { [P.files[i + 1], P.files[i]] = [P.files[i], P.files[i + 1]]; drawList(); }, { disabled: i === P.files.length - 1 }),
        iconBtn('close', 'Убрать', () => { if (e.thumb) URL.revokeObjectURL(e.thumb); P.files.splice(i, 1); drawList(); })));
    });
  }

  async function addFiles(fileList) {
    const files = [...fileList].filter((f) => f.type.startsWith('image/') || /\.(jpe?g|png|webp|heic|heif|bmp|gif)$/i.test(f.name));
    if (!files.length) { toast('Выберите изображения.'); return; }
    for (const f of files) { const entry = { id: uid(), file: f, thumb: null }; P.files.push(entry); }
    drawList();
    for (const entry of P.files) if (!entry.thumb && !entry.tried) { entry.tried = true; entry.thumb = await makeThumb(entry.file); if (S.view === 'photo') drawList(); }
  }
  const pick = (capture) => {
    const inp = h('input', { type: 'file', accept: 'image/*', multiple: !capture, capture: capture ? 'environment' : false });
    inp.addEventListener('change', () => { addFiles(inp.files); });
    inp.click();
  };

  const orientSeg = segControl([['auto', 'Авто'], ['portrait', 'Книжная'], ['landscape', 'Альбомная']], () => P.orient, (v) => { P.orient = v; });
  const marginSeg = segControl([['none', 'Без полей'], ['small', 'Небольшие']], () => P.margin, (v) => { P.margin = v; });
  const fmtSel = h('select', {}, [['a4', 'A4'], ['letter', 'Letter'], ['photo', 'По размеру фото']].map(([v, l]) => h('option', { value: v, selected: P.format === v }, l)));
  const layoutOpts = h('div', {}, h('label', { class: 'field' }, h('span', {}, 'Ориентация'), orientSeg), h('label', { class: 'field' }, h('span', {}, 'Поля'), marginSeg));
  const syncFmt = () => { layoutOpts.hidden = P.format === 'photo'; };
  fmtSel.addEventListener('change', () => { P.format = fmtSel.value; syncFmt(); });
  syncFmt();
  const nameIn = h('input', { type: 'text', value: P.name, 'aria-label': 'Имя файла' });
  nameIn.addEventListener('input', () => { P.name = nameIn.value; });

  root.append(topbar('Фото в PDF'),
    h('div', { class: 'btnrow' },
      h('button', { class: 'btn secondary', onclick: () => pick(false) }, icon('photo'), 'Из галереи'),
      h('button', { class: 'btn secondary', onclick: () => pick(true) }, icon('camera'), 'Снять фото')),
    countEl, list,
    h('h3', {}, 'Страница'),
    h('div', { class: 'card' }, h('label', { class: 'field' }, h('span', {}, 'Формат'), fmtSel), layoutOpts,
      h('label', { class: 'field', style: 'margin:0' }, h('span', {}, 'Имя файла'), nameIn)),
    h('h3', {}, 'Сжатие'), levelControl(P), grayControl(P),
    h('div', { class: 'actionbar' }, h('div', { class: 'inner' }, go1)));
  drawList();
}

function viewCompress(root) {
  const P = S.comp;
  const list = h('div', { class: 'card' });
  const go1 = h('button', { class: 'btn block', onclick: runCompress }, 'Сжать');
  const countEl = h('h3', {});
  const clearBtn = h('button', { class: 'btn ghost small', onclick: () => { P.files = []; drawList(); } }, 'Очистить список');

  function drawList() {
    countEl.textContent = P.files.length ? `Файлы (${P.files.length})` : 'Файлы';
    go1.disabled = !P.files.length; clearBtn.hidden = P.files.length < 2;
    list.replaceChildren();
    if (!P.files.length) { list.append(h('div', { class: 'empty' }, 'Выберите один или несколько PDF.')); return; }
    P.files.forEach((e, i) => list.append(h('div', { class: 'item' },
      h('span', { class: 'thumb' }, icon('file')),
      h('div', { class: 'grow' }, h('div', { class: 'ellipsis' }, e.file.name), h('div', { class: 'hint', style: 'margin:0' }, fmtSize(e.file.size))),
      iconBtn('close', 'Убрать', () => { P.files.splice(i, 1); drawList(); }))));
  }
  const pick = () => {
    const inp = h('input', { type: 'file', accept: 'application/pdf,.pdf', multiple: true });
    inp.addEventListener('change', () => {
      const files = [...inp.files].filter((f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
      if (files.length < inp.files.length) toast('Часть файлов пропущена: это не PDF.');
      for (const f of files) P.files.push({ id: uid(), file: f });
      drawList();
    });
    inp.click();
  };

  root.append(topbar('Сжать PDF'),
    h('button', { class: 'btn secondary block', onclick: pick }, icon('plus'), 'Добавить PDF'),
    h('div', { class: 'row between' }, countEl, clearBtn), list,
    h('div', { class: 'hint' }, 'Оригиналы не меняются: результат сохраняется отдельным файлом.'),
    h('h3', {}, 'Сжатие'), levelControl(P), grayControl(P),
    h('div', { class: 'actionbar' }, h('div', { class: 'inner' }, go1)));
  drawList();
}

async function runPhoto() {
  const P = S.photo;
  const base = safeName(P.name) || defaultPhotoName();
  const name = base + '.pdf';
  const b = beginBusy('Создание PDF');
  try {
    const blob = await buildPhotoPdf(P.files, P, (i, n) => b.update(`Страница ${i + 1} из ${n}`, i / n), base);
    const item = { id: uid(), kind: 'photo', name, blob, before: P.files.reduce((a, f) => a + f.file.size, 0), after: blob.size, pages: P.files.length, status: 'ok' };
    await keepResult(item);
    b.close();
    S.results = { kind: 'photo', items: [item] };
    go('results');
  } catch (e) {
    b.close();
    if (e instanceof CancelError) toast('Операция отменена.'); else await showError(e);
  }
}

async function runCompress() {
  const P = S.comp; const files = [...P.files];
  const b = beginBusy('Сжатие PDF');
  const items = []; let cancelled = false;
  for (let i = 0; i < files.length; i++) {
    const f = files[i].file;
    const label = `Файл ${i + 1} из ${files.length}`;
    const item = { id: uid(), kind: 'compress', name: safeName(stripExt(f.name)) + '_сжато.pdf', before: f.size, srcName: f.name };
    try {
      b.update(f.name, i / files.length, label);
      const r = await compressPdf(f, P, (p, n) => b.update(f.name, (i + (p - 1) / n) / files.length, `${label}, страница ${p} из ${n}`));
      item.blob = r.blob; item.after = r.blob.size; item.pages = r.pages;
      if (item.after >= item.before) { item.status = 'nogain'; item.blob = null; }
      else { item.status = 'ok'; if (r.hasText) item.note = 'В файле был текст. После сжатия страницы стали картинками, и текст не выделяется.'; await keepResult(item); }
    } catch (e) {
      if (e instanceof CancelError) { cancelled = true; break; }
      console.error(e);
      item.status = 'error';
      item.error = e instanceof UserError ? e.message : 'Не удалось обработать файл (возможно, не хватило памяти).';
    }
    items.push(item);
  }
  b.close();
  if (cancelled) toast('Операция отменена.');
  if (!items.length) return;
  S.results = { kind: 'compress', items, cancelled };
  go('results');
}

function resultCard(it, onChange) {
  const okItem = it.status === 'ok';
  const nameEl = h('strong', { class: 'ellipsis' }, okItem ? it.name : (it.srcName || it.name));
  const card = h('div', { class: 'card' });
  card.append(h('div', { class: 'row' }, icon('file'), h('div', { class: 'grow' }, nameEl,
    okItem && it.srcName ? h('div', { class: 'hint', style: 'margin:0' }, 'Из файла: ' + it.srcName) : null)));
  if (it.status === 'ok') {
    if (it.kind === 'compress') {
      const saved = it.before - it.after;
      card.append(h('div', { class: 'stat' },
        h('span', {}, 'Исходный размер'), h('b', {}, fmtSize(it.before)),
        h('span', {}, 'Итоговый размер'), h('b', {}, fmtSize(it.after)),
        h('span', {}, 'Экономия'), h('b', {}, `${fmtSize(saved)} (${fmtPct(saved / it.before * 100)})`)));
    } else {
      card.append(h('div', { class: 'stat' },
        h('span', {}, 'Страниц'), h('b', {}, it.pages),
        h('span', {}, 'Размер фото'), h('b', {}, fmtSize(it.before)),
        h('span', {}, 'Размер PDF'), h('b', {}, fmtSize(it.after))));
    }
    card.append(h('div', { class: 'status ok' }, 'Готово'));
    if (it.note) card.append(h('div', { class: 'note' }, it.note));
    card.append(h('div', { class: 'btnrow', style: 'margin-top:12px' },
      h('button', { class: 'btn small', onclick: () => shareItems([it]) }, icon('share', 20), 'Поделиться'),
      h('button', { class: 'btn small secondary', onclick: () => { saveBlob(it.blob, it.name); toast('Файл сохранён в папку «Загрузки».'); } }, icon('download', 20), 'Сохранить'),
      h('button', { class: 'btn small ghost', onclick: async () => {
        const v = await askText('Новое имя файла', stripExt(it.name));
        const nn = safeName(v); if (!nn) return;
        it.name = nn + '.pdf'; nameEl.textContent = it.name;
        if (it.recId != null) { try { const all = await DB.all(); const rec = all.find((r) => r.id === it.recId); if (rec) { rec.name = it.name; await DB.put(rec); } } catch { /* ничего */ } }
        onChange && onChange();
      } }, icon('edit', 20), 'Переименовать')));
  } else if (it.status === 'nogain') {
    card.append(h('div', { class: 'stat' }, h('span', {}, 'Размер'), h('b', {}, fmtSize(it.before))),
      h('div', { class: 'status warn' }, 'Уменьшить не удалось'),
      h('div', { class: 'note' }, 'Файл уже хорошо сжат: после обработки он не стал меньше, поэтому результат не создан. Попробуйте более высокий уровень сжатия.'));
  } else {
    card.append(h('div', { class: 'status err' }, 'Ошибка'), h('div', { class: 'note' }, it.error));
  }
  return card;
}

function viewResults(root) {
  const R = S.results;
  if (!R) { go('home', { replace: true }); return; }
  const ok = R.items.filter((i) => i.status === 'ok');
  let head;
  if (R.kind === 'photo') head = 'PDF создан';
  else head = `Готово: ${ok.length} из ${R.items.length}`;
  const totalSaved = ok.reduce((a, i) => a + (i.before - i.after), 0);
  const totalBefore = ok.reduce((a, i) => a + i.before, 0);
  root.append(topbar('Результат'), h('div', { class: 'big' }, head),
    R.kind === 'compress' && ok.length > 1 ? h('p', { class: 'sub' }, `Всего сэкономлено: ${fmtSize(totalSaved)} (${fmtPct(totalSaved / totalBefore * 100)})`) : h('p', { class: 'sub' }, R.cancelled ? 'Операция отменена, показаны уже готовые файлы.' : ''));
  R.items.forEach((it) => root.append(resultCard(it)));
  const bar = h('div', { class: 'btnrow' });
  if (ok.length > 1) bar.append(
    h('button', { class: 'btn', onclick: () => shareItems(ok) }, icon('share', 20), 'Поделиться всеми'),
    h('button', { class: 'btn secondary', onclick: () => saveMany(ok) }, icon('download', 20), 'Сохранить все'));
  bar.append(h('button', { class: 'btn secondary', onclick: () => history.back() }, icon('retry', 20), 'Повторить с другими настройками'),
    h('button', { class: 'btn ghost', onclick: () => go('home', { replace: true }) }, 'На главную'));
  root.append(bar);
}

async function viewRecents(root) {
  root.append(h('h1', {}, 'Недавнее'), h('p', { class: 'sub' }, 'Копии последних результатов хранятся внутри приложения.'));
  const box = h('div', {}); root.append(box);
  let all = [];
  try { all = await DB.all(); } catch { /* ничего */ }
  if (S.view !== 'recents') return;
  if (!all.length) { box.append(h('div', { class: 'card empty' }, 'Пока пусто. Созданные файлы появятся здесь.')); return; }
  for (const r of all) {
    const it = { name: r.name, blob: r.blob };
    const card = h('div', { class: 'card' },
      h('div', { class: 'row' }, icon('file'), h('div', { class: 'grow' }, h('strong', { class: 'ellipsis', style: 'display:block' }, r.name),
        h('div', { class: 'hint', style: 'margin:0' }, `${fmtDate(r.date)} · ${fmtSize(r.after)}${r.kind === 'compress' ? ` (было ${fmtSize(r.before)})` : ''}`))),
      h('div', { class: 'btnrow', style: 'margin-top:12px' },
        h('button', { class: 'btn small', onclick: () => shareItems([it]) }, icon('share', 20), 'Поделиться'),
        h('button', { class: 'btn small secondary', onclick: () => { saveBlob(r.blob, r.name); toast('Файл сохранён в папку «Загрузки».'); } }, icon('download', 20), 'Сохранить'),
        h('button', { class: 'btn small danger', onclick: async () => { if (await confirmDlg('Удалить этот файл из «Недавнего»?', 'Удалить')) { await DB.del(r.id); render(); } } }, icon('trash', 20), 'Удалить')));
    box.append(card);
  }
}

function applyTheme() {
  const t = store.get('theme', 'system');
  if (t === 'system') document.documentElement.removeAttribute('data-theme'); else document.documentElement.dataset.theme = t;
  requestAnimationFrame(() => {
    const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
    $('meta[name="theme-color"]').setAttribute('content', bg || '#f5f6f8');
  });
}

function viewSettings(root) {
  const seg = segControl([['system', 'Системная'], ['light', 'Светлая'], ['dark', 'Тёмная']], () => store.get('theme', 'system'), (v) => { store.set('theme', v); applyTheme(); });
  root.append(h('h1', {}, 'Настройки'),
    h('h3', {}, 'Отображение'), h('div', { class: 'card' }, h('div', { class: 'hint', style: 'margin:0 0 8px' }, 'Тема приложения'), seg),
    h('h3', {}, 'Данные'),
    h('div', { class: 'card' },
      h('button', { class: 'setting', onclick: async () => { if (await confirmDlg('Удалить все копии из «Недавнего»? Файлы в «Загрузках» не изменятся.', 'Удалить')) { try { await DB.clear(); } catch { /* ничего */ } toast('Недавнее очищено.'); } } },
        icon('trash'), h('span', { class: 'grow' }, 'Очистить «Недавнее»'))),
    h('h3', {}, 'Справка'),
    h('div', { class: 'card' },
      S.installEvt ? h('button', { class: 'setting', onclick: async () => { S.installEvt.prompt(); await S.installEvt.userChoice; S.installEvt = null; render(); } }, icon('plus'), h('span', { class: 'grow' }, 'Установить на главный экран')) : null,
      h('button', { class: 'setting', onclick: () => go('about') }, icon('info'), h('span', { class: 'grow' }, 'О приложении'), icon('chevron'))),
    h('div', { class: 'version' }, `Версия: ${VERSION}`));
}

function viewAbout(root) {
  root.append(topbar('О приложении'),
    h('div', { class: 'card' }, h('h2', {}, `${APP_NAME} ${VERSION}`), h('p', {}, ABOUT.description)),
    h('h3', {}, 'Инструкция'),
    h('div', { class: 'card' }, ABOUT.howto.map((s) => h('details', {}, h('summary', {}, s.title), h('ol', {}, s.steps.map((t) => h('li', {}, t)))))),
    h('h3', {}, 'Частые вопросы'),
    h('div', { class: 'card' }, ABOUT.faq.map(([q, a]) => h('details', {}, h('summary', {}, q), h('p', {}, a)))),
    h('h3', {}, 'История изменений'),
    h('div', { class: 'card' }, CHANGELOG.map((c) => h('div', {}, h('strong', {}, c.version), h('ul', {}, c.items.map((t) => h('li', {}, t)))))),
    h('p', { class: 'hint' }, ABOUT.libs),
    h('div', { class: 'version' }, `Версия: ${VERSION}`));
}

const VIEWS = { home: viewHome, photo: viewPhoto, compress: viewCompress, results: viewResults, audio: viewAudio, recents: viewRecents, settings: viewSettings, about: viewAbout };

/* ---------- Запуск ---------- */
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); S.installEvt = e; if (S.view === 'settings') render(); });
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
applyTheme();
history.replaceState({ view: 'home' }, '');
render();
window.__app = { S, LEVELS }; // для автоматических проверок
