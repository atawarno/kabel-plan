// Синхронизация через Dropbox пользователя. В папке приложения лежат:
//   data.json            всё, кроме чертежей и фото; при встрече двух версий побеждает более новая запись
//   files/<план>.pdf     чертежи, photos/<фото>.jpg — фото; они не меняются, поэтому только добавляются
import * as db from './db.js';

const KEY = '6kqwqjt4sn44i2i';   // App key из консоли Dropbox. Это не пароль, его можно хранить открыто
const WWW = 'https://www.dropbox.com', API = 'https://api.dropboxapi.com', CONTENT = 'https://content.dropboxapi.com';
const KINDS = ['projects', 'nets', 'points', 'days', 'workers'];

const read = k => JSON.parse(localStorage.getItem('sync-' + k) || 'null');
const write = (k, v) => v == null ? localStorage.removeItem('sync-' + k) : localStorage.setItem('sync-' + k, JSON.stringify(v));
export const available = !!KEY, connected = () => !!KEY && !!read('auth');
export const state = { busy: false, error: '', at: () => read('at') };
const listeners = { state: () => {}, data: () => {} };
export const on = (name, fn) => { listeners[name] = fn; };
const say = patch => { Object.assign(state, patch); listeners.state(); };

/* ---------- Вход ---------- */
const b64 = u8 => btoa(String.fromCharCode(...u8)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const here = () => location.origin + location.pathname.replace(/index\.html$/, '');
async function token(params) {
  const r = await fetch(API + '/oauth2/token', { method: 'POST', body: new URLSearchParams({ client_id: KEY, ...params }) });
  if (r.status === 400 || r.status === 401) throw Object.assign(new Error(await r.text()), { login: true });
  if (!r.ok) throw new Error('token ' + r.status);
  const t = await r.json();
  return { access: t.access_token, until: Date.now() + (t.expires_in - 300) * 1000, ...(t.refresh_token ? { refresh: t.refresh_token } : {}) };
}
export async function connect() {
  const verifier = b64(crypto.getRandomValues(new Uint8Array(48))), st = b64(crypto.getRandomValues(new Uint8Array(12)));
  const challenge = b64(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  write('login', { verifier, st });
  location.assign(WWW + '/oauth2/authorize?' + new URLSearchParams({ client_id: KEY, response_type: 'code', token_access_type: 'offline', code_challenge_method: 'S256', code_challenge: challenge, state: st, redirect_uri: here() }));
}
/** Вызывается при запуске: заканчивает вход, если страницу открыл Dropbox. */
export async function finishLogin(query) {
  const q = new URLSearchParams(query), l = read('login');
  if (!KEY || !l || q.get('state') !== l.st) return false;
  write('login', null);
  if (!q.get('code')) return false;
  write('auth', await token({ grant_type: 'authorization_code', code: q.get('code'), code_verifier: l.verifier, redirect_uri: here() }));
  write('rev', null);
  return true;
}
export function disconnect() { for (const k of ['auth', 'rev', 'at', 'login']) write(k, null); say({ error: '' }); }

/* ---------- Запросы ---------- */
async function call(url, headers, body, again = true) {
  let a = read('auth'); if (!a) throw Object.assign(new Error('no auth'), { login: true });
  if (a.until < Date.now()) { a = { ...a, ...await token({ grant_type: 'refresh_token', refresh_token: a.refresh }) }; if (!read('auth')) throw new Error('disconnected'); write('auth', a); }
  const r = await fetch(url, { method: 'POST', headers: { Authorization: 'Bearer ' + a.access, ...headers }, body });
  if (r.status === 401 && again) { write('auth', { ...a, until: 0 }); return call(url, headers, body, false); }
  if (r.ok) return r;
  const text = await r.text();
  throw Object.assign(new Error(r.status + ' ' + text), { status: r.status, login: r.status === 401, full: text.includes('insufficient_space'), conflict: r.status === 409 && text.includes('conflict') });
}
const rpc = async (path, arg) => (await call(API + '/2/' + path, { 'Content-Type': 'application/json' }, JSON.stringify(arg))).json();
async function list() {
  const m = new Map(); let p = await rpc('files/list_folder', { path: '', recursive: true, limit: 2000 });
  for (;;) { for (const e of p.entries) if (e['.tag'] === 'file') m.set(e.path_lower, e.rev); if (!p.has_more) return m; p = await rpc('files/list_folder/continue', { cursor: p.cursor }); }
}
const get = path => call(CONTENT + '/2/files/download', { 'Dropbox-API-Arg': JSON.stringify({ path }) });
const put = async (path, body, rev) => (await call(CONTENT + '/2/files/upload', { 'Content-Type': 'application/octet-stream', 'Dropbox-API-Arg': JSON.stringify({ path, mode: rev ? { '.tag': 'update', update: rev } : 'add', mute: true }) }, body)).json();

/* ---------- Слияние ---------- */
/** Соединяет две версии данных. gone — отметки об удалённых планах и сетях: { 'projects/id': время }. */
export function merge(a, b) {
  const out = { v: 1, gone: { ...a.gone } };
  for (const [k, t] of Object.entries(b.gone || {})) out.gone[k] = Math.max(t, out.gone[k] || 0);
  for (const kind of KINDS) {
    const m = new Map((a[kind] || []).map(x => [x.id, x]));
    for (const x of b[kind] || []) if (!m.has(x.id) || x.updatedAt > m.get(x.id).updatedAt) m.set(x.id, x);
    out[kind] = [...m.values()].sort((x, y) => x.id < y.id ? -1 : 1);
  }
  // План удалён, только если после удаления его и его точки нигде не меняли: сделанная работа важнее
  const last = new Map(out.projects.map(p => [p.id, p.updatedAt]));
  for (const q of out.points) if (last.has(q.projectId)) last.set(q.projectId, Math.max(last.get(q.projectId), q.updatedAt));
  const dead = new Set(out.projects.filter(p => out.gone['projects/' + p.id] >= last.get(p.id)).map(p => p.id));
  out.projects = out.projects.filter(p => !dead.has(p.id));
  out.points = out.points.filter(q => !dead.has(q.projectId));
  const used = new Set(out.points.filter(q => !q.deleted).map(q => q.netId));
  out.nets = out.nets.filter(n => used.has(n.id) || !(out.gone['nets/' + n.id] >= n.updatedAt));
  return out;
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
async function local() {
  const out = { v: 1, gone: db.gone() };
  for (const k of KINDS) out[k] = await db.all(k);
  return out;
}
const photoBytes = s => Uint8Array.from(atob(s.split(',')[1]), c => c.charCodeAt(0));
const photoUrl = blob => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => no(r.error); r.readAsDataURL(new Blob([blob], { type: 'image/jpeg' })); });

async function once() {
  const mark = db.changeMark(), files = await list(), rev = files.get('/data.json');
  if (rev && rev === read('rev') && mark === read('mark')) return;   // ни здесь, ни там ничего нового
  const remote = rev ? await (await get('/data.json')).json() : null;
  if (remote && remote.v !== 1) throw new Error('version');
  const mine = await local(), all = merge(remote || { v: 1, gone: {} }, mine);

  // 1. Чертежи и фото отсюда уходят раньше данных, чтобы другое устройство не увидело план без чертежа
  const hasFile = new Set(await db.keys('files')), hasPhoto = new Set(await db.keys('photos'));
  const alive = new Set(all.projects.map(p => p.id)), photos = new Map();
  for (const q of all.points) if (!q.deleted && alive.has(q.projectId)) for (const id of q.photos || []) photos.set(id, q.projectId);
  const send = async (path, body) => { try { await put(path, body); } catch (e) { if (!e.conflict) throw e; } };   // уже лежит там — и хорошо
  for (const id of alive) if (hasFile.has(id) && !files.has(`/files/${id}.pdf`)) await send(`/files/${id}.pdf`, (await db.get('files', id)).data);
  for (const id of photos.keys()) if (hasPhoto.has(id) && !files.has(`/photos/${id}.jpg`)) await send(`/photos/${id}.jpg`, photoBytes((await db.get('photos', id)).data));

  // 2. Общие данные. Если их успело поменять другое устройство, Dropbox откажет и мы начнём сначала
  let saved = rev;
  if (!remote || !same(remote, all)) saved = (await put('/data.json', new TextEncoder().encode(JSON.stringify(all)), rev)).rev;

  // 3. Чужое сохраняем здесь; план появляется только вместе с чертежом
  let whole = true;
  for (const p of all.projects) if (!hasFile.has(p.id)) {
    if (!files.has(`/files/${p.id}.pdf`)) { whole = false; continue; }
    const data = await (await get(`/files/${p.id}.pdf`)).arrayBuffer();
    await db.merge({ files: [{ id: p.id, data }] }); hasFile.add(p.id);
  }
  const got = await db.merge({ ...Object.fromEntries(KINDS.map(k => [k, all[k]])), projects: all.projects.filter(p => hasFile.has(p.id)) });
  for (const p of mine.projects) if (!alive.has(p.id) && await db.removeProject(p.id, all.gone['projects/' + p.id])) got.projects.push(p);
  for (const n of mine.nets) if (!all.nets.some(x => x.id === n.id)) { await db.removeNet(n.id, all.gone['nets/' + n.id]); got.nets.push(n); }
  db.setGone(all.gone);
  if (KINDS.some(k => got[k].length)) listeners.data(got);
  for (const [id, projectId] of photos) if (!hasPhoto.has(id)) {
    if (!files.has(`/photos/${id}.jpg`)) { whole = false; continue; }
    await db.merge({ photos: [{ id, projectId, data: await photoUrl(await (await get(`/photos/${id}.jpg`)).blob()) }] });
  }
  if (whole) { write('rev', saved); write('mark', mark); }
}

let again = false;
export async function sync() {
  if (!connected()) return;
  if (state.busy) { again = true; return; }
  say({ busy: true });
  try {
    await navigator.locks.request('kabel-sync', async () => {
      for (let i = 0; ; i++) try { await once(); break; } catch (e) { if (!e.conflict || i > 3) throw e; }
    });
    if (connected()) write('at', Date.now());
    say({ busy: false, error: '' });
  } catch (e) {
    console.error(e);
    say({ busy: false, error: e.login ? 'Dropbox просит войти заново.' : e.full ? 'В Dropbox закончилось место.' : !navigator.onLine || e instanceof TypeError ? 'Нет связи. Отправлю, когда появится интернет.' : 'Синхронизация не удалась, скоро попробую ещё раз.' });
  }
  if (again) { again = false; later(1000); }
}
let timer;
const later = ms => { clearTimeout(timer); timer = setTimeout(sync, ms); };
export function start() {
  if (!KEY) return;
  db.onChange(() => later(4000));
  addEventListener('online', () => later(500));
  document.addEventListener('visibilitychange', () => { if (document.hidden) { if (read('mark') !== db.changeMark()) sync(); } else later(300); });
  setInterval(() => { if (!document.hidden) sync(); }, 60000);
  later(300);
}
