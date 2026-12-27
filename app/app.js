import * as db from './db.js';
import { STATUS, PROBLEM, REASONS, isDone, DEFAULT_NETS, PALETTE, summary, iso, today, ru } from './marks.js';
import { openPdf, Viewer } from './viewer.js';
import { buildReport } from './report.js';
import * as sync from './sync.js';

const VERSION = 26;   // менять вместе с номером в sw.js

const root = document.getElementById('app'), uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'style') e.style.cssText = v;
    else if (k in e && k !== 'list') e[k] = v;
    else if (v !== false && v != null) e.setAttribute(k, v);
  }
  e.append(...kids.flat().filter(x => x != null && x !== false));
  return e;
}
const later = x => Math.max(Date.now(), (x?.updatedAt || 0) + 1);   // часы на устройствах расходятся: правка всегда новее того, что правили
const btn = (label, onclick, cls = '') => h('button', { type: 'button', className: 'btn ' + cls, onclick }, label);
let toastTimer;
function toast(msg, action, fn) {
  const t = document.getElementById('toast');
  t.replaceChildren(h('span', {}, msg), ...(action ? [btn(action, () => { t.hidden = true; fn(); }, 'link')] : []));
  t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => t.hidden = true, action ? 5000 : 3500);
}
const fail = (what, e) => { console.error(e); toast(e?.name === 'QuotaExceededError' ? 'На устройстве не хватает места. Освободите память и повторите.' : what); };
const save = w => db.put(w).catch(e => { fail('Не удалось сохранить. Проверьте свободное место на устройстве.', e); throw e; });

function dialog(title, body, actions) {
  const d = h('dialog', { 'aria-label': title }, h('h2', {}, title), body, h('div', { className: 'actions' }, actions(() => d.close())));
  const shut = d.close.bind(d); d.close = () => { shut(); d.remove(); };
  d.addEventListener('close', () => d.remove()); document.body.append(d); d.showModal(); return d;
}
const ask = (title, text, yes, fn) => dialog(title, h('p', {}, text), close => [btn('Отмена', close), btn(yes, () => { close(); fn(); }, 'danger')]);
function download(blob, name) { const a = h('a', { href: URL.createObjectURL(blob), download: name }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); }
const fileName = s => s.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'план';
const plural = (n, a, b, c) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? a : n % 10 > 1 && n % 10 < 5 && (n % 100 < 10 || n % 100 > 20) ? b : c}`;

const GROUP_STEP = 48;   // расстояние на экране между точками, поставленными за одно нажатие: помещаются и подписи

/* ---------- Сети ---------- */
// Разовая замена прежних букв (И, Т, В…) на новые, вместе с названиями уже поставленных точек
async function newCodes(nets) {
  const old = { net: 'И', tel: 'Т', cam: 'В', intercom: 'Ин', access: 'Б' }, points = await db.all('points'), changed = [], moved = [];
  for (const n of nets) {
    if (!old[n.id] || n.code !== old[n.id]) continue;
    n.code = DEFAULT_NETS.find(d => d.id === n.id).code; n.updatedAt++; changed.push(n);
    for (const q of points) if (q.netId === n.id && q.label.startsWith(old[n.id] + '-')) { q.label = n.code + q.label.slice(old[n.id].length); q.updatedAt++; moved.push(q); }
  }
  if (changed.length) await save({ nets: changed, points: moved });
}
async function loadNets() {
  let n = await db.all('nets');
  if (!n.length) { await save({ nets: DEFAULT_NETS }); n = structuredClone(DEFAULT_NETS); }
  if (!localStorage.getItem('codes3')) { await newCodes(n); localStorage.setItem('codes3', '1'); }
  return n.sort((a, b) => a.order - b.order);
}
const codeFor = (name, nets) => { const l = [...name.replace(/[^\p{L}\p{N}]/gu, '')], used = new Set(nets.map(n => n.code)); const one = (l[0] || '?').toUpperCase(); return used.has(one) ? one + (l.slice(1).find(c => !used.has(one + c.toLowerCase())) || '').toLowerCase() : one; };
function netDialog(net, nets, onSave, onDelete) {
  let color = net?.color || PALETTE.find(c => !nets.some(n => n.color === c)) || PALETTE[0], codeTouched = !!net;
  const others = nets.filter(n => n !== net);
  const code = h('input', { id: 'nc', maxLength: 3, value: net?.code || '', autocomplete: 'off', oninput: () => codeTouched = true });
  const name = h('input', { id: 'nn', maxLength: 40, value: net?.name || '', autocomplete: 'off', oninput: () => { if (!codeTouched) code.value = name.value.trim() ? codeFor(name.value, others) : ''; } });
  const sw = h('div', { className: 'swatches', role: 'radiogroup', 'aria-label': 'Цвет' }, PALETTE.map((c, i) => h('label', { style: `--c:${c}` }, h('input', { type: 'radio', name: 'c', checked: c === color, 'aria-label': `Цвет ${i + 1}`, onchange: () => color = c }))));
  const submit = close => {
    const n = name.value.trim(); if (!n) { name.focus(); return; }
    close(); onSave({ ...(net || { id: uid(), order: Math.max(0, ...nets.map(x => x.order)) + 1 }), name: n, code: code.value.trim() || codeFor(n, others), color, updatedAt: Date.now() });
  };
  const d = dialog(net ? 'Изменить сеть' : 'Новая сеть', h('div', { className: 'form' },
    h('label', { htmlFor: 'nn' }, 'Название'), name, h('label', { htmlFor: 'nc' }, 'Буквы на отметке'), code, h('span', { className: 'lbl' }, 'Цвет'), sw),
  close => [onDelete && btn('Удалить', () => { close(); onDelete(); }, 'danger-link'), btn('Отмена', close), btn(net ? 'Сохранить' : 'Добавить', () => submit(close), 'primary')]);
  d.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); submit(() => d.close()); } });
}

/* ---------- Перенос между устройствами ---------- */
const toDataUrl = b => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => no(r.error); r.readAsDataURL(b); });
async function exportProject(p) {
  toast('Готовлю файл…');
  try {
    const [file, points, photos, nets] = await Promise.all([db.get('files', p.id), db.ofProject('points', p.id), db.ofProject('photos', p.id), loadNets()]);
    const days = p.folder ? (await db.all('days')).filter(d => d.folder === p.folder) : [];
    const pdf = (await toDataUrl(new Blob([file.data]))).split(',')[1];
    download(new Blob([JSON.stringify({ app: 'kabel-plan', v: 1, project: p, nets: nets.filter(n => points.some(q => q.netId === n.id)), points, photos, days, pdf })], { type: 'application/json' }), `${fileName(p.name)} ${today()}.json`);
    toast('Файл скачан. Отправьте его на другое устройство и откройте там кнопкой «Открыть файл».');
  } catch (e) { fail('Не удалось подготовить файл.', e); }
}
async function importProject(d) {
  if (d?.app !== 'kabel-plan' || !d.project?.id || !Array.isArray(d.points)) throw new Error('format');
  const newer = (inc, cur) => { const m = new Map(cur.map(x => [x.id, x])); return inc.filter(x => !m.has(x.id) || x.updatedAt > m.get(x.id).updatedAt); };
  const id = d.project.id, had = await db.get('projects', id), bin = Uint8Array.from(atob(d.pdf), c => c.charCodeAt(0));
  const points = newer(d.points, await db.ofProject('points', id));
  await save({ projects: newer([d.project], had ? [had] : []), files: had ? [] : [{ id, data: bin.buffer }], points, photos: d.photos, nets: newer(d.nets, await loadNets()), days: newer(d.days || [], await db.all('days')) });
  toast(had ? `План обновлён, изменений: ${points.length}` : 'План добавлен');
  return id;
}
async function openFile(f, folder) {
  try {
    const buf = await f.arrayBuffer(), head = new TextDecoder('latin1').decode(buf.slice(0, 1024));
    if (!head.includes('%PDF')) { const id = await importProject(JSON.parse(new TextDecoder().decode(buf))); route('#/p/' + id); return; }
    toast('Открываю план…');
    const pdf = await openPdf(buf), pages = pdf.numPages; pdf.loadingTask.destroy();
    const now = Date.now(), p = { id: uid(), name: f.name.replace(/\.pdf$/i, ''), folder, pages, createdAt: now, updatedAt: now };
    await save({ projects: [p], files: [{ id: p.id, data: buf }] });
    navigator.storage?.persist?.();
    document.getElementById('toast').hidden = true; route('#/p/' + p.id);
  } catch (e) { fail(e?.name === 'PasswordException' ? 'Этот PDF защищён паролем. Сохраните копию без пароля.' : 'Файл не открылся. Нужен план в PDF или файл, сохранённый из этого приложения.', e); }
}

/* ---------- Экраны ---------- */
let leave = () => {}, incoming = null;   // incoming: как открытый экран принимает изменения с другого устройства
const route = to => { if (location.hash === to) render(); else location.hash = to; };
let renderNo = 0;
async function render() {
  sessionStorage.setItem('screen', location.hash);
  const no = ++renderNo; leave(); leave = () => {}; incoming = null;
  document.querySelectorAll('dialog').forEach(d => d.close());
  const [, kind, id, sub] = location.hash.split('/'), current = () => no === renderNo;
  try {
    if (sub === 'report') return route('#/r/p/' + id);
    if (kind === 'r') { const nets = await loadNets(); return await reportScreen(id === 'f' ? decodeURIComponent(sub || '') : '', id === 'p' ? sub : '', nets, current); }
    if (kind === 'd' && id) return await daysScreen(decodeURIComponent(id), sub, current);
    if (kind === 'f' && id) return await folderScreen(decodeURIComponent(id), current);
    const p = id && await db.get('projects', id);
    const nets = await loadNets(); if (no !== renderNo) return;
    if (!p) return await home(current);
    const [file, points] = await Promise.all([db.get('files', id), db.ofProject('points', id)]);
    const pdf = await openPdf(file.data);
    if (no !== renderNo) { pdf.loadingTask.destroy(); return; }
    leave = () => pdf.loadingTask.destroy();
    await planScreen(p, pdf, points, nets);
  } catch (e) { fail('Не удалось открыть. Перезагрузите страницу.', e); }
}
addEventListener('hashchange', render);
/* ---------- Синхронизация ---------- */
const syncBox = h('div', { className: 'syncbox' });
function drawSync() {
  if (!sync.available) return;
  const at = sync.state.at(), time = at && new Date(at).toLocaleString('ru', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
  syncBox.replaceChildren(...(sync.connected() ? [
    h('p', { className: sync.state.error ? 'bad' : 'muted', role: 'status' }, sync.state.busy ? 'Синхронизирую…' : sync.state.error || (time ? `Dropbox: синхронизировано ${time}` : 'Dropbox подключён')),
    sync.state.error.includes('заново') ? btn('Войти в Dropbox', sync.connect, 'primary') : btn('Синхронизировать сейчас', sync.sync),
    btn('Отключить Dropbox', () => ask('Отключить Dropbox?', 'Данные останутся и здесь, и в Dropbox, но изменения перестанут переходить на другое устройство.', 'Отключить', () => { sync.disconnect(); drawSync(); }), 'link')]
  : [btn('Подключить Dropbox', sync.connect), h('p', { className: 'muted' }, 'Чтобы планы и отметки сами переходили между компьютером и телефоном.')]));
}
sync.on('state', drawSync);
// Экран плана и дней обновляют себя сами, остальные просто рисуем заново, если человек сейчас ничего не вводит
sync.on('data', got => {
  if (incoming) return incoming(got);
  if (!document.querySelector('dialog') && !document.activeElement?.matches('input, textarea, select')) render();
});

/* Проект — это имя в поле folder у плана. Пустые проекты помним отдельно, пока в них нет планов. */
const emptyFolders = () => JSON.parse(localStorage.getItem('folders') || '[]');
const setEmptyFolders = l => localStorage.setItem('folders', JSON.stringify([...new Set(l)]));
const folderNames = plans => [...new Set([...plans.map(p => p.folder).filter(Boolean), ...emptyFolders()])].sort((a, b) => a.localeCompare(b, 'ru', { numeric: true }));
const folderUrl = name => name ? '#/f/' + encodeURIComponent(name) : '#/';

const reportUrl = (folder, plan) => plan ? '#/r/p/' + plan.id : folder ? '#/r/f/' + encodeURIComponent(folder) : '#/r';

/* Шапка на всех экранах: кнопки «где я» (Проекты › Проект › План) и вкладки «содержимое / отчёт» */
function topBar(folder, plan, tab, action) {
  const crumb = (kind, name, href, last) => h('a', { href, className: 'crumb' + (last ? ' here' : ''), 'aria-current': last ? 'page' : null }, h('small', {}, kind), h('span', {}, name));
  const path = [crumb('Главная', 'Все проекты', '#/', !folder && !plan), folder ? crumb('Проект', folder, folderUrl(folder), !plan) : null, plan ? crumb('План', plan.name, '#/p/' + plan.id, true) : null].filter(Boolean);
  path[0].classList.add('home-crumb'); path[0].setAttribute('aria-label', 'Главная, все проекты');
  path[0].insertAdjacentHTML('afterbegin', '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M4 11.5 12 4.5l8 7M6.5 10v9.5h11V10" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>');
  const [label, href] = plan ? ['Чертёж', '#/p/' + plan.id] : folder ? ['Планы', folderUrl(folder)] : ['Проекты', '#/'];
  const link = (t, to, on) => h('a', { href: to, 'aria-current': on ? 'true' : null }, t);
  return h('header', { className: 'top' }, h('div', { className: 'crumbrow' }, h('nav', { className: 'crumbs' + (path.length > 2 ? ' deep' : ''), 'aria-label': 'Где вы находитесь' }, path.flatMap((c, i) => i ? [h('i', { 'aria-hidden': 'true' }, '›'), c] : [c])), action),
    h('nav', { className: 'tabs', 'aria-label': 'Разделы' }, link(label, href, !tab), folder && !plan ? link('Рабочие дни', '#/d/' + encodeURIComponent(folder), tab === 'days') : '', link(plan ? 'Отчёт по плану' : 'Отчёт', reportUrl(folder, plan), tab === 'report')));
}

async function planStats(plans) {
  const pts = (await Promise.all(plans.map(p => db.ofProject('points', p.id)))).flat().filter(x => !x.deleted);
  return { total: pts.length, done: pts.filter(isDone).length, bad: pts.filter(x => x.problem).length };
}
const card = (name, href, s, extra, menu) => h('li', { className: 'card' },
  h('a', { href }, h('strong', {}, name),
    h('span', { className: 'bar' }, h('i', { style: `width:${s.total ? s.done / s.total * 100 : 0}%` })),
    h('span', { className: 'muted' }, extra, s.total ? `Готово ${s.done} из ${s.total}` : 'Точек пока нет', s.bad ? h('b', { className: 'bad' }, ` · ${plural(s.bad, 'проблема', 'проблемы', 'проблем')}`) : null)),
  h('button', { type: 'button', className: 'icon', 'aria-label': `Действия: ${name}`, onclick: menu }, '⋯'));
const planCards = plans => Promise.all(plans.map(async p => card(p.name, '#/p/' + p.id, await planStats([p]), '', () => planMenu(p))));
function filePicker(folder) {
  const input = h('input', { type: 'file', hidden: true, onchange: () => { if (input.files[0]) openFile(input.files[0], folder); input.value = ''; } });
  return input;
}

async function home(current) {
  const plans = (await db.all('projects')).sort((a, b) => b.createdAt - a.createdAt), names = folderNames(plans), loose = plans.filter(p => !p.folder);
  const folders = await Promise.all(names.map(async n => { const inside = plans.filter(p => p.folder === n); return card(n, folderUrl(n), await planStats(inside), plural(inside.length, 'план', 'плана', 'планов') + ' · ', () => folderMenu(n)); }));
  const cards = await planCards(loose);
  if (!current()) return;
  const input = filePicker('');
  root.className = 'home';
  root.replaceChildren(topBar(), h('main', {}, ...[
    names.length ? h('h2', { className: 'sub' }, 'Проекты') : null,
    names.length ? h('ul', { className: 'cards' }, folders) : null,
    loose.length ? h('h2', { className: 'sub' }, 'Планы без проекта') : null,
    loose.length ? h('ul', { className: 'cards' }, cards) : null,
    loose.length ? h('p', { className: 'muted hint' }, 'Чтобы убрать план в проект, нажмите «⋯» рядом с ним.') : null,
    !names.length && !loose.length ? h('div', { className: 'empty' }, h('h2', {}, 'Создайте первый проект'), h('p', {}, 'Например, назовите его по объекту. Внутрь добавьте планы в PDF, расставьте на них точки и отмечайте, что сделано.')) : null,
    h('div', { className: 'bottom' }, btn('Новый проект', () => folderDialog('', names, n => { setEmptyFolders([...emptyFolders(), n]); route(folderUrl(n)); }), 'primary big'),
      btn('Открыть файл', () => input.click(), 'big'), h('p', { className: 'muted' }, 'Файл, перенесённый с другого устройства, или отдельный PDF'), syncBox, h('p', { className: 'muted', id: 'ver' }, 'Версия ' + VERSION), input)].filter(Boolean)));
}
async function folderScreen(name, current) {
  const plans = (await db.all('projects')).filter(p => p.folder === name).sort((a, b) => a.name.localeCompare(b.name, 'ru', { numeric: true })), cards = await planCards(plans);
  if (!current()) return;
  const input = filePicker(name);
  root.className = 'home';
  root.replaceChildren(topBar(name, null, '', h('button', { type: 'button', className: 'icon', 'aria-label': 'Действия с проектом', onclick: () => folderMenu(name) }, '⋯')), h('main', {},
    plans.length ? h('ul', { className: 'cards' }, cards) : h('div', { className: 'empty' }, h('h2', {}, 'В проекте пока нет планов'), h('p', {}, 'Добавьте первый чертёж в PDF.')),
    h('div', { className: 'bottom' }, btn('Добавить план', () => input.click(), 'primary big'), input)));
}
function folderDialog(old, taken, onSave) {
  const name = h('input', { id: 'fn', value: old, maxLength: 60, autocomplete: 'off', oninput: () => err.textContent = '' }), err = h('p', { className: 'bad', role: 'alert' });
  const submit = () => {
    const n = name.value.trim(); if (!n) return name.focus();
    if (n !== old && taken.some(t => t.toLowerCase() === n.toLowerCase())) { err.textContent = 'Проект с таким названием уже есть.'; return name.focus(); }
    d.close(); if (n !== old) onSave(n);
  };
  const d = dialog(old ? 'Переименовать проект' : 'Новый проект', h('div', { className: 'form' }, h('label', { htmlFor: 'fn' }, 'Название'), name, err), close => [btn('Отмена', close), btn(old ? 'Сохранить' : 'Создать', submit, 'primary')]);
  name.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
}
// Меняет проект у всех его планов: '' — планы остаются, но без проекта
async function moveFolder(from, to) {
  const now = Date.now(), plans = (await db.all('projects')).filter(p => p.folder === from);
  if (plans.length) await save({ projects: plans.map(p => ({ ...p, folder: to, updatedAt: now })) });
  if (to) {
    const days = await db.all('days'), mine = days.filter(d => d.folder === from), at = new Map(days.map(d => [d.id, d]));
    if (mine.length) await save({ days: [...mine.map(d => ({ ...d, id: dayId(to, d.date), folder: to, workers: [...new Set([...d.workers, ...(at.get(dayId(to, d.date))?.workers || [])])].sort(byName), note: [d.note, at.get(dayId(to, d.date))?.note].filter(Boolean).join('\n'), updatedAt: now })), ...mine.map(d => ({ ...d, workers: [], note: '', updatedAt: now }))] });
  }
  setEmptyFolders([...emptyFolders().filter(n => n !== from), ...(to ? [to] : [])]);
}
async function folderMenu(name) {
  const plans = await db.all('projects'), n = plans.filter(p => p.folder === name).length;
  const daysNote = (await folderDays(name)).length ? ' Рабочие дни скроются. Они вернутся, если снова создать проект с таким же названием.' : '';
  const d = dialog(name, h('div', { className: 'form' },
    btn('Переименовать', () => { d.close(); folderDialog(name, folderNames(plans), async to => { await moveFolder(name, to); location.hash.startsWith('#/f/') ? route(folderUrl(to)) : render(); }); }),
    btn('Удалить проект', () => { d.close(); ask('Удалить проект?', n ? `Удалится только проект «${name}». Его планы с точками и фото останутся на главном экране.${daysNote}` : `Планов в проекте «${name}» нет.${daysNote}`, 'Удалить', async () => { await moveFolder(name, ''); route('#/'); }); }, 'danger-link')),
  close => [btn('Закрыть', close)]);
}
async function planMenu(p) {
  const names = folderNames(await db.all('projects')), name = h('input', { id: 'pn', value: p.name, maxLength: 80 });
  const fresh = h('input', { value: '', maxLength: 60, placeholder: 'Название нового проекта', 'aria-label': 'Название нового проекта', hidden: true });
  const pick = h('select', { id: 'pf', onchange: () => { fresh.hidden = pick.value !== 'new'; if (!fresh.hidden) fresh.focus(); } },
    h('option', { value: '' }, 'Без проекта'), names.map((n, i) => h('option', { value: String(i), selected: n === p.folder }, n)), h('option', { value: 'new' }, '+ Новый проект'));
  const submit = async () => {
    const n = name.value.trim(); if (!n) return name.focus();
    let folder = pick.value === '' ? '' : names[pick.value];
    if (pick.value === 'new') { const t = fresh.value.trim(); if (!t) return fresh.focus(); folder = names.find(x => x.toLowerCase() === t.toLowerCase()) || t; }
    if (p.folder && p.folder !== folder) setEmptyFolders([...emptyFolders(), p.folder]);   // проект не исчезает, когда из него ушёл последний план
    await save({ projects: [{ ...p, name: n, folder, updatedAt: Date.now() }] }); d.close(); render();
  };
  const d = dialog('План', h('div', { className: 'form' }, h('label', { htmlFor: 'pn' }, 'Название'), name, h('label', { htmlFor: 'pf' }, 'Проект'), pick, fresh,
    btn('Скачать файл для переноса', () => { d.close(); exportProject(p); }),
    h('p', { className: 'muted' }, 'В файле план, точки, фото и рабочие дни проекта. Он же — резервная копия.'),
    btn('Удалить план', () => { d.close(); ask('Удалить план?', `«${p.name}» удалится ${sync.connected() ? 'на всех ваших устройствах' : 'с этого устройства'} вместе с точками и фото. Вернуть его можно будет только из файла для переноса.`, 'Удалить', async () => { if (p.folder) setEmptyFolders([...emptyFolders(), p.folder]); await db.removeProject(p.id); render(); }); }, 'danger-link')),
  close => [btn('Отмена', close), btn('Сохранить', submit, 'primary')]);
}

async function planScreen(p, pdf, points, nets) {
  let page = Math.min(+sessionStorage.getItem('page' + p.id) || 1, pdf.numPages), placing = false, netId = nets[0].id, sel = null, batch = +localStorage.getItem('batch') || 1;
  const live = () => points.filter(x => !x.deleted), netOf = id => nets.find(n => n.id === id);
  const stage = h('div', { className: 'stage', role: 'application', 'aria-label': 'План' }), tray = h('div', { className: 'tray' }), sheet = h('aside', { className: 'sheet', hidden: true }), pager = h('div', { className: 'pager' });
  const store = q => { q.updatedAt = later(q); return save({ points: [q] }); };
  root.className = 'plan';
  root.replaceChildren(
    topBar(p.folder, p),
    h('div', { className: 'work' }, h('div', { className: 'mapcol' }, h('div', { className: 'stagewrap' }, stage, h('div', { className: 'float' }, pager, btn('Весь план', () => viewer.fit()))), tray), sheet));

  const viewer = new Viewer(stage, {
    marks: () => live().filter(x => x.page === page && netOf(x.netId)).map(q => ({ p: q, net: netOf(q.netId) })),
    selected: () => sel?.id, placing: () => placing,
    onPlace: (x, y) => {
      // Группа встаёт вокруг места нажатия: две точки в ряд, четыре квадратом; у края сдвигается внутрь целиком
      const net = netOf(netId), cols = Math.min(batch, 2), rows = batch / cols, dx = GROUP_STEP / (viewer.W * viewer.view.s), dy = GROUP_STEP / (viewer.H * viewer.view.s);
      const start = (v, n, d) => Math.max(0, Math.min(1 - (n - 1) * d, v - (n - 1) * d / 2)), x0 = start(x, cols, dx), y0 = start(y, rows, dy), group = [];
      for (let i = 0; i < batch; i++) {
        const q = { id: uid(), projectId: p.id, page, x: Math.min(1, x0 + i % cols * dx), y: Math.min(1, y0 + Math.floor(i / cols) * dy), netId, label: nextLabel(net), status: 'plan', statusAt: today(), doneAt: '', comment: '', photos: [], updatedAt: 0 };
        points.push(q); group.push(q);
      }
      const storeAll = () => { for (const q of group) q.updatedAt = later(q); return save({ points: group }); };
      storeAll(); closeSheet(); refresh();
      const names = group.map(q => q.label);
      toast(`${batch > 2 ? `${names[0]} … ${names.at(-1)}` : names.join(' и ')} на плане`, 'Отменить', () => { for (const q of group) q.deleted = true; storeAll(); refresh(); });
    },
    onPick: q => q ? openSheet(q) : closeSheet(),
    onMoved: (q, from) => {
      const to = { x: q.x, y: q.y }, put = at => { Object.assign(q, at); store(q); refresh(); };
      const move = () => { put(to); toast(`${q.label} сдвинута`, 'Отменить', () => put(from)); };
      if (!isDone(q)) return move();
      Object.assign(q, from); refresh();   // готовая точка стоит на месте, пока перенос не подтверждён
      dialog('Сдвинуть готовую точку?', h('p', {}, `${q.label} отмечена ${q.status === 'conn' ? `с коннектором ${ru(q.connAt)}` : `готовой ${ru(q.doneAt)}`}. Если вы задели её случайно, оставьте на месте.`), close => [btn('Оставить на месте', close, 'primary'), btn('Сдвинуть', () => { close(); move(); })]);
    },
    selectedPoint: () => sel,
  });
  const old = leave; leave = () => { viewer.destroy(); old(); };
  const nextLabel = net => { const pre = net.code + '-'; return pre + (Math.max(0, ...live().filter(x => x.netId === net.id && x.label.startsWith(pre)).map(x => +x.label.slice(pre.length) || 0)) + 1); };
  const refresh = () => { viewer.redraw(); drawTray(); };
  incoming = got => {
    if (got.projects.some(x => x.id === p.id)) return render();   // план переименован, перенесён или удалён
    for (const n of got.nets) { const cur = netOf(n.id); if (cur) Object.assign(cur, n); else nets.push(n); }
    for (const q of got.points.map(db.fixPoint)) if (q.projectId === p.id) {
      const cur = points.find(x => x.id === q.id);
      if (!cur) points.push(q); else if (q.updatedAt > cur.updatedAt) Object.assign(cur, q); else continue;
      if (sel === cur) q.deleted ? closeSheet() : drawSheet();
    }
    refresh();
  };

  function drawPager() {
    pager.hidden = pdf.numPages < 2;
    const go = async d => { page += d; sessionStorage.setItem('page' + p.id, page); closeSheet(); drawPager(); viewer.setPage(await pdf.getPage(page)); };
    pager.replaceChildren(h('button', { type: 'button', className: 'icon', disabled: page === 1, 'aria-label': 'Предыдущий лист', onclick: () => go(-1) }, '‹'), h('span', {}, `Лист ${page} из ${pdf.numPages}`), h('button', { type: 'button', className: 'icon', disabled: page === pdf.numPages, 'aria-label': 'Следующий лист', onclick: () => go(1) }, '›'));
  }
  function drawTray() {
    const pts = live(), count = s => pts.filter(x => x.status === s).length;
    if (!placing) {
      tray.replaceChildren(h('p', {}, pts.length ? `Готово ${pts.filter(isDone).length} из ${pts.length}, с коннектором ${count('conn')}, в работе ${count('work')}, проблем ${pts.filter(x => x.problem).length}` : 'Точек пока нет'),
        btn('Поставить точки', () => { placing = true; closeSheet(); drawTray(); }, 'primary'));
      return;
    }
    const left = tray.querySelector('.chips')?.scrollLeft || 0;
    const chips = h('div', { className: 'chips' }, nets.map(n => h('button', { type: 'button', className: 'chip', 'aria-pressed': String(n.id === netId), style: `--c:${n.color}`, onclick: () => { netId = n.id; drawTray(); } }, h('i', {}, n.code), n.name, h('small', {}, String(pts.filter(x => x.netId === n.id).length)))),
      h('button', { type: 'button', className: 'chip add', onclick: () => netDialog(null, nets, async n => { await save({ nets: [n] }); nets.push(n); netId = n.id; drawTray(); tray.querySelector('.chips').scrollLeft = 1e5; }) }, '+ Своя сеть'));
    const seg = h('div', { className: 'seg batch', role: 'group', 'aria-label': 'Сколько точек ставить за одно нажатие' }, [1, 2, 4].map(n => h('button', { type: 'button', 'aria-pressed': String(n === batch), onclick: () => { batch = n; localStorage.setItem('batch', n); drawTray(); } }, String(n))));
    tray.replaceChildren(h('p', {}, 'Выберите сеть и нажимайте на план. Точек за одно нажатие:'), seg, chips,
      h('div', { className: 'row' }, btn('Изменить сеть', editNet), btn('Закончить', () => { placing = false; drawTray(); }, 'dark')));
    chips.scrollLeft = left;
  }
  async function editNet() {
    const net = netOf(netId), used = (await db.all('points')).some(x => x.netId === net.id && !x.deleted);
    netDialog(net, nets, async n => { await save({ nets: [n] }); Object.assign(net, n); refresh(); },
      nets.length > 1 ? () => used ? toast('Эту сеть нельзя удалить: на планах есть её точки.') : db.removeNet(net.id).then(() => { nets.splice(nets.indexOf(net), 1); netId = nets[0].id; refresh(); }) : null);
  }

  function closeSheet() { if (!sel) return; sel = null; sheet.hidden = true; viewer.redraw(); }
  function openSheet(q) { document.getElementById('toast').hidden = true; sel = q; sheet.hidden = false; drawSheet(); sheet.scrollTop = 0; viewer.redraw(); }
  async function drawSheet() {
    const q = sel, set = (k, v) => { q[k] = v; return store(q); };
    const apply = v => { Object.assign(q, v); store(q); refresh(); if (sel === q) drawSheet(); };
    const change = s => {
      const was = { status: q.status, statusAt: q.statusAt, doneAt: q.doneAt, connAt: q.connAt || '' };
      apply({ status: s, statusAt: today(), doneAt: isDone({ status: s }) ? q.doneAt || today() : '', connAt: s === 'conn' ? today() : '' });
      toast(`${q.label}: ${STATUS[s].name.toLowerCase()}`, 'Отменить', () => apply(was));
      if (q.problem && isDone(q)) dialog('Проблема решена?', h('p', {}, `На точке ${q.label} отмечена проблема${q.comment ? `: ${q.comment}` : ''}.`), close => [btn('Оставить', close), btn('Да, решена', () => { close(); setProblem(false); }, 'primary')]);
    };
    const setProblem = v => {
      const was = { problem: !!q.problem, problemAt: q.problemAt || '' };
      apply({ problem: v, problemAt: v ? today() : '' });
      toast(`${q.label}: ${v ? 'есть проблема' : 'проблема снята'}`, 'Отменить', () => apply(was));
    };
    // Готовая причина дописывается в комментарий, повторное нажатие убирает её
    const reason = r => apply({ comment: q.comment.includes(r) ? q.comment.replace(r, '').replace(/^[\s,]+|[\s,]+$/g, '').replace(/,\s*,/g, ',') : [q.comment.trim(), r].filter(Boolean).join(', ') });
    // Готовую точку нельзя изменить случайным нажатием
    const setStatus = s => isDone(q) && s !== 'conn'
      ? ask(q.status === 'conn' ? 'На точке уже стоит коннектор' : 'Точка уже готова', `${q.label} отмечена ${q.status === 'conn' ? `с коннектором ${ru(q.connAt)}` : `готовой ${ru(q.doneAt)}`}. Поменять статус на «${STATUS[s].name}»? ${s === 'done' ? 'Дата коннектора' : q.status === 'conn' ? 'Даты готовности и коннектора' : 'Дата готовности'} ${s !== 'done' && q.status === 'conn' ? 'сотрутся' : 'сотрётся'}.`, 'Поменять', () => change(s))
      : change(s);
    const remove = () => { q.deleted = true; store(q); closeSheet(); refresh(); toast(`${q.label} удалена`, 'Вернуть', () => { q.deleted = false; store(q); refresh(); }); };
    const photos = (await Promise.all(q.photos.map(id => db.get('photos', id)))).filter(Boolean);
    if (sel !== q) return;
    const showNotes = q.problem || q.comment || photos.length;
    const pick = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: () => addPhotos(q, [...pick.files]) });
    sheet.replaceChildren(...[
      h('div', { className: 'sheethead' }, h('input', { className: 'title', value: q.label, 'aria-label': 'Название точки', maxLength: 40, oninput: e => { set('label', e.target.value); viewer.redraw(); } }), h('button', { type: 'button', className: 'icon', 'aria-label': 'Закрыть', onclick: closeSheet }, '×')),
      h('div', { className: 'statuses', role: 'group', 'aria-label': 'Статус' }, Object.entries(STATUS).map(([k, s]) => h('button', { type: 'button', 'aria-pressed': String(q.status === k), style: `--c:${s.color}`, onclick: () => { if (q.status !== k) setStatus(k); } }, s.name))),
      h('div', { className: 'trouble', style: `--c:${PROBLEM}` }, h('button', { type: 'button', className: 'toggle', 'aria-pressed': String(!!q.problem), onclick: () => setProblem(!q.problem) }, 'Есть проблема'),
        q.problem ? h('div', { className: 'crew', role: 'group', 'aria-label': 'Причина' }, REASONS.map(r => h('button', { type: 'button', className: 'chip', 'aria-pressed': String(q.comment.includes(r)), onclick: () => reason(r) }, r))) : null),
      isDone(q) ? h('div', { className: 'form' }, h('label', { htmlFor: 'da' }, 'Дата готовности'), h('input', { id: 'da', type: 'date', value: q.doneAt, max: today(), onchange: e => { if (e.target.value) set('doneAt', e.target.value); else e.target.value = q.doneAt; } })) : null,
      q.status === 'conn' ? h('div', { className: 'form' }, h('label', { htmlFor: 'ca' }, 'Дата установки коннектора'), h('input', { id: 'ca', type: 'date', value: q.connAt, max: today(), onchange: e => { if (e.target.value) set('connAt', e.target.value); else e.target.value = q.connAt; } })) : null,
      showNotes ? h('div', { className: 'form' }, h('label', { htmlFor: 'cm' }, 'Комментарий'), h('textarea', { id: 'cm', rows: 3, value: q.comment, placeholder: 'Что случилось?', oninput: e => set('comment', e.target.value) }),
        h('div', { className: 'photos' }, photos.map(f => h('button', { type: 'button', 'aria-label': 'Открыть фото', onclick: () => dialog('Фото', h('img', { src: f.data, alt: '' }), close => [btn('Удалить фото', async () => { close(); await set('photos', q.photos.filter(i => i !== f.id)); if (sel === q) drawSheet(); }, 'danger-link'), btn('Закрыть', close)]) }, h('img', { src: f.data, alt: '' }))), btn('Добавить фото', () => pick.click()), pick)) : null,
      h('div', { className: 'form' }, h('label', { htmlFor: 'nt' }, 'Сеть'), h('select', { id: 'nt', onchange: e => { const was = netOf(q.netId), auto = q.label.startsWith(was.code + '-'), n = netOf(e.target.value); if (auto) q.label = nextLabel(n); set('netId', n.id); refresh(); drawSheet(); } }, nets.map(n => h('option', { value: n.id, selected: n.id === q.netId }, n.name))),
        btn('Удалить точку', () => isDone(q) ? ask('Удалить готовую точку?', `${q.label} отмечена готовой ${ru(q.doneAt)}. Она пропадёт с плана и из отчётов.`, 'Удалить', remove) : remove(), 'danger-link'))].filter(Boolean));
  }
  async function addPhotos(q, files) {
    for (const f of files) try {
      const bmp = await createImageBitmap(f), k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height)), c = h('canvas', { width: Math.round(bmp.width * k), height: Math.round(bmp.height * k) });
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      const ph = { id: uid(), projectId: p.id, data: c.toDataURL('image/jpeg', .8) };
      q.photos = [...q.photos, ph.id]; q.updatedAt = later(q); await save({ photos: [ph], points: [q] });
    } catch (e) { fail('Это фото не добавилось. Попробуйте другое.', e); }
    if (sel === q) drawSheet();
  }
  drawPager(); drawTray(); await viewer.setPage(await pdf.getPage(page));
}

/* ---------- Рабочие дни: кто работал в проекте в какой день ---------- */
const dayId = (folder, date) => folder + '|' + date;
const people = n => plural(n, 'человек', 'человека', 'человек');
const folderDays = async folder => (await db.all('days')).filter(d => d.folder === folder && (d.workers.length || d.note)).sort((a, b) => b.date.localeCompare(a.date));
const weekday = d => new Date(d + 'T12:00').toLocaleDateString('ru', { weekday: 'short' });
const byName = (a, b) => a.localeCompare(b, 'ru');
/** Сколько дней отработал каждый: [['Имя', 3], …] */
function dayTotals(days) {
  const m = new Map(); for (const d of days) for (const w of d.workers) m.set(w, (m.get(w) || 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1] || byName(a[0], b[0]));
}
// Список для выбора: сохранённые работники и все, кто встречается в днях, кроме убранных
async function workerNames() {
  const saved = await db.all('workers'), off = new Set(saved.filter(w => w.hidden).map(w => w.id));
  return [...new Set([...saved.map(w => w.id), ...(await db.all('days')).flatMap(d => d.workers)])].filter(n => !off.has(n)).sort(byName);
}
const dayText = d => [d.workers.length ? `${people(d.workers.length)}: ${d.workers.join(', ')}` : 'Люди не отмечены', d.note && h('span', { className: 'note' }, d.note)].filter(Boolean);
async function daysScreen(folder, start, current) {
  let date = start && start <= today() ? start : today(), days = await folderDays(folder), names = await workerNames();
  if (!current()) return;
  const body = h('main');
  root.className = 'home'; root.replaceChildren(topBar(folder, null, 'days'), body);
  const reload = async () => { days = await folderDays(folder); names = await workerNames(); if (current()) draw(); };
  // Сначала меняем запись в памяти, потом сохраняем: набранный текст и отметки людей не затирают друг друга
  const write = patch => {
    const was = days.find(d => d.date === date), rec = { workers: [], note: '', ...was, id: dayId(folder, date), folder, date, ...patch, updatedAt: later(was) };
    days = [...days.filter(d => d !== was), rec].filter(d => d.workers.length || d.note).sort((a, b) => b.date.localeCompare(a.date));
    return save({ days: [rec] });
  };
  const setDay = async workers => { await write({ workers: [...workers].sort(byName) }); await reload(); };
  const list = h('div');
  function addWorker() {
    const name = h('input', { id: 'wn', maxLength: 40, autocomplete: 'off' });
    const submit = async () => {
      const t = name.value.trim(); if (!t) return name.focus();
      const n = names.find(x => x.toLowerCase() === t.toLowerCase()) || t, on = days.find(d => d.date === date)?.workers || [];
      d.close(); await save({ workers: [{ id: n, hidden: false, updatedAt: Date.now() }] }); await setDay(new Set([...on, n]));
    };
    const d = dialog('Новый работник', h('div', { className: 'form' }, h('label', { htmlFor: 'wn' }, 'Имя'), name), close => [btn('Отмена', close), btn('Добавить', submit, 'primary')]);
    name.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
  }
  function editWorkers() {
    const rows = names.map(n => ({ n, gone: false, input: h('input', { value: n, maxLength: 40, 'aria-label': `Имя: ${n}` }) })), err = h('p', { className: 'bad', role: 'alert' });
    const submit = async () => {
      const left = rows.filter(r => !r.gone), next = left.map(r => r.input.value.trim());
      if (next.some(n => !n) || new Set(next.map(n => n.toLowerCase())).size !== next.length) { err.textContent = 'Имена не должны быть пустыми или повторяться.'; return; }
      const now = Date.now(), renamed = new Map(left.map((r, i) => [r.n, next[i]]).filter(([a, b]) => a !== b));
      const all = (await db.all('days')).filter(d => d.workers.some(w => renamed.has(w)));
      const people = new Map([...rows.filter(r => r.gone || renamed.has(r.n)).map(r => [r.n, true]), ...[...renamed.values()].map(n => [n, false])]);
      d.close();
      await save({ workers: [...people].map(([id, hidden]) => ({ id, hidden, updatedAt: now })), days: all.map(x => ({ ...x, workers: [...new Set(x.workers.map(w => renamed.get(w) || w))].sort(byName), updatedAt: now })) });
      await reload();
    };
    const d = dialog('Список работников', h('div', { className: 'form' }, rows.map(r => { const row = h('div', { className: 'wrow' }, r.input, btn('Убрать', () => { r.gone = true; row.remove(); }, 'danger-link')); return row; }),
      err, h('p', { className: 'muted' }, 'Новое имя появится и в прошлых днях. Убранный работник пропадёт из списка, но в прошлых днях останется.')), close => [btn('Отмена', close), btn('Сохранить', submit, 'primary')]);
  }
  function drawList() {
    list.replaceChildren(...(days.length ? [h('h2', { className: 'sub' }, 'Записанные дни'),
      h('ul', { className: 'cards' }, days.map(d => h('li', { className: 'card' }, h('button', { type: 'button', className: 'day', 'aria-pressed': String(d.date === date), onclick: () => { date = d.date; draw(); scrollTo(0, 0); } }, h('strong', {}, `${ru(d.date)}, ${weekday(d.date)}`), h('span', {}, dayText(d))))))]
      : [h('p', { className: 'muted hint' }, 'Нажмите на имя, чтобы отметить человека. Всё сохраняется сразу.')]));
  }
  function draw() {
    drawList();
    const day = days.find(d => d.date === date), on = new Set(day?.workers), last = days.find(d => d.date < date && d.workers.length), shown = [...new Set([...names, ...on])].sort(byName);
    body.replaceChildren(...[
      h('div', { className: 'form' }, h('label', { htmlFor: 'dd' }, 'День'), h('input', { id: 'dd', type: 'date', value: date, max: today(), onchange: e => { if (e.target.value) date = e.target.value; draw(); } })),
      h('h2', { className: 'sub' }, on.size ? `Работали: ${people(on.size)}` : 'Кто работал?'),
      h('div', { className: 'crew' }, shown.map(n => h('button', { type: 'button', className: 'chip', 'aria-pressed': String(on.has(n)), onclick: () => { on.has(n) ? on.delete(n) : on.add(n); setDay(on); } }, h('i', { 'aria-hidden': 'true' }, on.has(n) ? '✓' : ''), n)),
        h('button', { type: 'button', className: 'chip add', onclick: addWorker }, '+ Добавить работника')),
      h('div', { className: 'crewacts' }, !on.size && last ? btn(`Как ${ru(last.date)}: ${people(last.workers.length)}`, () => setDay(last.workers)) : null, names.length ? btn('Изменить список', editWorkers) : null),
      h('div', { className: 'form daynote' }, h('label', { htmlFor: 'dn' }, 'Примечание: что ещё сделали'),
        h('textarea', { id: 'dn', rows: 3, maxLength: 1000, value: day?.note || '', placeholder: 'Например: поставили коннекторы, смонтировали Wi-Fi', oninput: e => { write({ note: e.target.value }); drawList(); } }), h('p', { className: 'muted' }, 'Попадёт в отчёт по проекту за этот день.')),
      list,
    ].filter(Boolean));
  }
  draw();
  incoming = async got => {   // набираемый текст не трогаем: перерисуем, когда человек выйдет из поля
    if (!got.days.length && !got.workers.length) return;
    const el = document.activeElement;
    if (el?.id !== 'dn') return reload();
    days = await folderDays(folder); names = await workerNames(); el.addEventListener('blur', () => { if (current()) draw(); }, { once: true });
  };
}

let range;   // период сохраняется, когда переключают проект или план
async function reportScreen(folder, planId, nets, current) {
  const plans = (await db.all('projects')).sort((a, b) => a.name.localeCompare(b.name, 'ru', { numeric: true })), names = folderNames(plans), loose = plans.filter(p => !p.folder);
  let plan = plans.find(p => p.id === planId);
  if (!plan && !names.includes(folder)) { folder = names.find(n => plans.some(p => p.folder === n)) || ''; if (!folder) plan = loose[0]; }
  if (plan) folder = plan.folder || '';
  const chosen = plan ? [plan] : folder ? plans.filter(p => p.folder === folder) : [];
  const parts = await Promise.all(chosen.map(async p => ({ plan: p, points: (await db.ofProject('points', p.id)).filter(x => !x.deleted && nets.some(n => n.id === x.netId)) })));
  const allDays = folder ? await folderDays(folder) : [], daysIn = () => allDays.filter(d => d.date >= range.from && d.date <= range.to).reverse();
  if (!current()) return;
  const points = parts.flatMap(x => x.points), title = plan ? plan.name : folder, now = new Date(), ago = n => iso(new Date(now.getFullYear(), now.getMonth(), now.getDate() - n));
  const presets = [['Сегодня', today()], ['2 дня', ago(1)], ['7 дней', ago(6)], ['30 дней', ago(29)]];
  range ||= { from: today(), to: today() };
  let result = null, busy = false;
  const dayUrl = d => '#/d/' + encodeURIComponent(folder) + '/' + d;
  const head = h('div'), body = h('div'), acts = h('div', { className: 'bottom' });
  const change = (a, b) => { range = a <= b ? { from: a, to: b } : { from: b, to: a }; result = null; draw(); };
  root.className = 'home';
  root.replaceChildren(topBar(folder, plan, 'report'), h('main', {}, chosen.length || names.length ? head : null || '', chosen.length ? [body, acts] : h('div', { className: 'empty' }, h('h2', {}, 'Отчёт пока не из чего собрать'), h('p', {}, names.length ? 'В этом проекте нет планов. Добавьте план или выберите другой проект.' : 'Сначала создайте проект и добавьте в него план.'))));
  function drawHead() {
    const inside = folder ? plans.filter(p => p.folder === folder) : loose;
    head.replaceChildren(h('div', { className: 'form pick' },
      h('label', { htmlFor: 'rf' }, 'Проект'), h('select', { id: 'rf', disabled: busy, onchange: e => route(e.target.value === '-' ? reportUrl('', loose[0]) : reportUrl(names[e.target.value])) },
        names.map((n, i) => h('option', { value: String(i), selected: n === folder }, n)), loose.length ? h('option', { value: '-', selected: !folder }, 'Планы без проекта') : null),
      h('label', { htmlFor: 'rp' }, 'По чему отчёт'), h('select', { id: 'rp', disabled: busy, onchange: e => route(e.target.value ? reportUrl('', { id: e.target.value }) : reportUrl(folder)) },
        folder ? h('option', { value: '', selected: !plan }, `Весь проект (${plural(inside.length, 'план', 'плана', 'планов')})`) : null, inside.map(p => h('option', { value: p.id, selected: p === plan }, 'План: ' + p.name)))));
  }
  const table = (first, rows) => h('table', {}, h('thead', {}, h('tr', {}, [first, 'За период', 'Готово', 'С конн.', 'На плане'].map(t => h('th', { scope: 'col' }, t)))),
    h('tbody', {}, rows.map(([name, r]) => h('tr', {}, h('td', {}, name), h('td', {}, h('b', {}, String(r.period))), h('td', {}, String(r.done)), h('td', {}, String(r.conn)), h('td', {}, String(r.total))))));
  function draw() {
    const { from, to } = range, s = summary(points, nets, from, to);
    drawHead();
    body.replaceChildren(
      h('div', { className: 'seg' }, presets.map(([name, f]) => h('button', { type: 'button', disabled: busy, 'aria-pressed': String(from === f && to === today()), onclick: () => change(f, today()) }, name))),
      h('div', { className: 'dates' }, h('label', {}, 'С', h('input', { type: 'date', value: from, disabled: busy, onchange: e => e.target.value ? change(e.target.value, to) : draw() })), h('label', {}, 'По', h('input', { type: 'date', value: to, disabled: busy, onchange: e => e.target.value ? change(from, e.target.value) : draw() }))),
      h('p', { className: 'hero' }, h('b', {}, String(s.period)), ` ${plural(s.period, 'точка сделана', 'точки сделаны', 'точек сделано').replace(/^\d+ /, '')} за период`),
      h('p', { className: 'muted' }, points.length ? `Готово всего: ${s.done} из ${s.total}. Коннекторов за период: ${s.connPeriod}, всего: ${s.conn}.` : 'Точек ещё нет.'),
      parts.length > 1 ? table('План', parts.map(x => [x.plan.name, summary(x.points, nets, from, to)])) : '',
      h('p', { className: 'muted' }, `Сейчас в работе: ${s.work}. Проблем: ${s.problem}.${from !== to && s.problem ? ' Проблемы с картой и фото входят только в отчёт за один день.' : ''}`),
      folder ? h('h2', { className: 'sub' }, `Рабочих дней за период: ${daysIn().length}, людей: ${dayTotals(daysIn()).length}`) : '',
      folder && plan ? h('p', { className: 'muted' }, 'Люди и примечания записываются на весь проект, а не на отдельный план.') : '',
      daysIn().length ? h('ul', { className: 'cards daylist' }, daysIn().map(d => h('li', { className: 'card' }, h('a', { href: dayUrl(d.date) }, h('strong', {}, `${ru(d.date)}, ${weekday(d.date)}`), h('span', {}, dayText(d)))))) : '',
      folder ? h('a', { className: 'btn dayadd', href: dayUrl(to < today() ? to : today()) }, 'Отметить людей или добавить примечание') : '',
      from !== to && dayTotals(daysIn()).length ? h('table', {}, h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Работник'), h('th', { scope: 'col' }, 'Дней'))), h('tbody', {}, dayTotals(daysIn()).map(([n, c]) => h('tr', {}, h('td', {}, n), h('td', {}, String(c)))))) : '');
    drawActs();
  }
  function drawActs(step) {
    if (busy) return acts.replaceChildren(h('p', { role: 'status' }, `Собираю отчёт: ${step}…`));
    if (!result) return acts.replaceChildren(btn(plan ? 'Собрать PDF по плану' : 'Собрать PDF по проекту', make, 'primary big'));
    const canShare = !!navigator.canShare?.({ files: [result] });
    acts.replaceChildren(canShare ? btn('Отправить в WhatsApp', share, 'primary big') : '', btn('Скачать PDF', () => download(result, result.name), canShare ? 'big' : 'primary big'),
      h('p', { className: 'muted' }, canShare ? 'Откроется меню «Поделиться»: выберите WhatsApp и нужный чат.' : 'Скачайте файл и прикрепите его в WhatsApp как документ.'));
  }
  async function make() {
    const { from, to } = range;
    busy = true; draw(); drawActs('подготовка');
    try {
      const photos = (await Promise.all(chosen.map(p => db.ofProject('photos', p.id)))).flat();
      const blob = await buildReport({ title: plan && folder ? `${folder}, ${plan.name}` : title, heading: [folder && `Проект: ${folder}`, plan && `План: ${plan.name}`].filter(Boolean).join('. '), parts, nets, photos, days: daysIn().map(d => ({ ...d, weekday: weekday(d.date) })), totals: dayTotals(daysIn()), from, to, onStep: s => drawActs(s),
        open: async p => openPdf((await db.get('files', p.id)).data) });
      result = new File([blob], `${fileName(title)} ${from === to ? ru(from) : `${ru(from)}-${ru(to)}`}.pdf`, { type: 'application/pdf' });
    } catch (e) { fail('Отчёт не собрался. Попробуйте ещё раз.', e); }
    busy = false; if (current()) draw();
  }
  async function share() {
    try { await navigator.share({ files: [result], title: result.name }); }
    catch (e) { if (e.name !== 'AbortError') fail('Меню отправки не открылось. Скачайте PDF и прикрепите его в WhatsApp.', e); }
  }
  if (chosen.length) draw(); else drawHead();
}

if ('serviceWorker' in navigator) {
  const sw = navigator.serviceWorker;
  sw.register('sw.js', { updateViaCache: 'none' }).then(r => {
    const check = () => r.update().catch(() => {});   // без интернета просто остаёмся на текущей версии
    check(); addEventListener('focus', check);
  }).catch(e => console.error(e));
}
// Новую версию открывает sw.js: он сам перезагружает страницу с адресом ?v=…
// и возвращаемся на тот экран, который был открыт
const query = location.search;
if (query) history.replaceState(null, '', location.pathname + (sessionStorage.getItem('screen') || location.hash));
const seenVersion = localStorage.getItem('version'); localStorage.setItem('version', VERSION);
if (seenVersion && +seenVersion !== VERSION) toast('Приложение обновлено, версия ' + VERSION);
render();
drawSync();
sync.finishLogin(query).then(ok => { if (ok) toast('Dropbox подключён'); }, e => fail('Не получилось войти в Dropbox. Попробуйте ещё раз.', e)).finally(() => { drawSync(); sync.start(); });
