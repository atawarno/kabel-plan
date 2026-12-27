// Всё хранится на самом устройстве, в IndexedDB.
const open = new Promise((ok, no) => {
  const r = indexedDB.open('kabel-plan', 2);
  r.onupgradeneeded = e => {   // только добавляем новое, старые данные не трогаем
    const d = r.result;
    if (e.oldVersion < 2) { d.createObjectStore('days', { keyPath: 'id' }); d.createObjectStore('workers', { keyPath: 'id' }); }
    if (e.oldVersion >= 1) return;
    d.createObjectStore('projects', { keyPath: 'id' });
    d.createObjectStore('files', { keyPath: 'id' });
    d.createObjectStore('nets', { keyPath: 'id' });
    d.createObjectStore('points', { keyPath: 'id' }).createIndex('p', 'projectId');
    d.createObjectStore('photos', { keyPath: 'id' }).createIndex('p', 'projectId');
  };
  r.onsuccess = () => { r.result.onversionchange = () => r.result.close(); ok(r.result); };
  r.onerror = () => no(r.error);
});
const wrap = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });

export const get = async (s, id) => wrap((await open).transaction(s).objectStore(s).get(id));
export const all = async s => wrap((await open).transaction(s).objectStore(s).getAll());
// До версии 24 проблема была состоянием, и докуда дошла работа, не записывалось: считаем такую точку начатой
export const fixPoint = q => q.status === 'problem' ? { ...q, status: 'work', problem: true, problemAt: q.statusAt } : q;
export const ofProject = async (s, pid) => { const l = await wrap((await open).transaction(s).objectStore(s).index('p').getAll(pid)); return s === 'points' ? l.map(fixPoint) : l; };

export const keys = async s => wrap((await open).transaction(s).objectStore(s).getAllKeys());

/* Для синхронизации: метка меняется при каждой правке на этом устройстве, gone помнит удалённые планы и сети */
let changed = () => {};
export const onChange = fn => { changed = fn; };
export const changeMark = () => localStorage.getItem('change') || '';
const touch = () => { localStorage.setItem('change', Date.now() + '-' + Math.random()); changed(); };
export const gone = () => JSON.parse(localStorage.getItem('gone') || '{}');
export const setGone = g => { const m = gone(); for (const [k, t] of Object.entries(g)) m[k] = Math.max(t, m[k] || 0); localStorage.setItem('gone', JSON.stringify(m)); };

const finish = tx => new Promise((ok, no) => { tx.oncomplete = ok; tx.onerror = tx.onabort = () => no(tx.error); });
/** Пишет всё одной транзакцией: writes = { points: [...], nets: [...] } */
export async function put(writes) {
  const names = Object.keys(writes), tx = (await open).transaction(names, 'readwrite'), done = finish(tx);
  for (const n of names) for (const v of writes[n]) tx.objectStore(n).put(v);
  await done; touch();
}
/** Записи с другого устройства: пишет только те, что новее здешних, и возвращает их. */
export async function merge(writes) {
  const names = Object.keys(writes), tx = (await open).transaction(names, 'readwrite'), done = finish(tx), got = {};
  for (const n of names) {
    got[n] = []; const store = tx.objectStore(n);
    for (const v of writes[n]) store.get(v.id).onsuccess = e => { const cur = e.target.result; if (!cur || v.updatedAt > cur.updatedAt) { store.put(v); got[n].push(v); } };
  }
  await done; return got;
}
/** at — время удаления на другом устройстве: если здесь план меняли позже, он остаётся. */
export async function removeProject(pid, at) {
  const tx = (await open).transaction(['projects', 'files', 'points', 'photos'], 'readwrite'), done = finish(tx);
  let removed = true;
  const wipe = () => {
    tx.objectStore('projects').delete(pid);
    tx.objectStore('files').delete(pid);
    for (const s of ['points', 'photos'])
      tx.objectStore(s).index('p').openCursor(pid).onsuccess = e => { const c = e.target.result; if (c) { c.delete(); c.continue(); } };
  };
  if (at) tx.objectStore('projects').get(pid).onsuccess = e => { const p = e.target.result;
    tx.objectStore('points').index('p').getAll(pid).onsuccess = e2 => { if (p && [p, ...e2.target.result].some(x => x.updatedAt > at)) removed = false; else wipe(); }; };
  else wipe();
  await done;
  if (!at) { setGone({ ['projects/' + pid]: Date.now() }); touch(); }
  return removed;
}
export async function removeNet(id, at) {
  await wrap((await open).transaction('nets', 'readwrite').objectStore('nets').delete(id));
  if (!at) { setGone({ ['nets/' + id]: Date.now() }); touch(); }
}
