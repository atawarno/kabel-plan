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
export const ofProject = async (s, pid) => wrap((await open).transaction(s).objectStore(s).index('p').getAll(pid));

/** Пишет всё одной транзакцией: writes = { points: [...], nets: [...] } */
export async function put(writes) {
  const names = Object.keys(writes);
  const tx = (await open).transaction(names, 'readwrite');
  const done = new Promise((ok, no) => { tx.oncomplete = ok; tx.onerror = tx.onabort = () => no(tx.error); });
  for (const n of names) for (const v of writes[n]) tx.objectStore(n).put(v);
  return done;
}
export async function removeProject(pid) {
  const tx = (await open).transaction(['projects', 'files', 'points', 'photos'], 'readwrite');
  const done = new Promise((ok, no) => { tx.oncomplete = ok; tx.onerror = tx.onabort = () => no(tx.error); });
  tx.objectStore('projects').delete(pid);
  tx.objectStore('files').delete(pid);
  for (const s of ['points', 'photos'])
    tx.objectStore(s).index('p').openCursor(pid).onsuccess = e => { const c = e.target.result; if (c) { c.delete(); c.continue(); } };
  return done;
}
export async function removeNet(id) {
  return wrap((await open).transaction('nets', 'readwrite').objectStore('nets').delete(id));
}
