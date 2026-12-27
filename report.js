// Отчёт рисуется на canvas и складывается в PDF картинками:
// так русский и иврит выглядят одинаково на любом телефоне.
import { STATUS, PROBLEM, FONT, drawMark, drawLabels, summary, ru } from './marks.js';
import { renderPage } from './viewer.js';

const INK = '#16202a', MUTED = '#5a6673', LINE = '#d5dbe1', K = 2, SHORT = 1240, LONG = 1754, M = 80;

function sheet(landscape) {
  const w = landscape ? LONG : SHORT, h = landscape ? SHORT : LONG, canvas = document.createElement('canvas');
  canvas.width = w * K; canvas.height = h * K;
  const ctx = canvas.getContext('2d'); ctx.scale(K, K); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
  return { canvas, ctx, w, h };
}
function text(ctx, s, x, y, size, { color = INK, weight = 400, align = 'left', max } = {}) {
  ctx.font = `${weight} ${size}px ${FONT}`; ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = 'alphabetic';
  s = String(s);
  if (max && ctx.measureText(s).width > max) { while (s && ctx.measureText(s + '…').width > max) s = s.slice(0, -1); s += '…'; }
  ctx.fillText(s, x, y);
}
function wrap(ctx, s, size, max) {
  ctx.font = `400 ${size}px ${FONT}`;
  const out = [];
  for (const para of s.split('\n')) {
    let line = '';
    for (let word of para.split(' ')) {
      if (line && ctx.measureText(line + ' ' + word).width > max) { out.push(line); line = ''; }
      while (ctx.measureText(word).width > max) { let n = word.length; while (n > 1 && ctx.measureText(word.slice(0, n)).width > max) n--; out.push(word.slice(0, n)); word = word.slice(n); }
      line = line ? line + ' ' + word : word;
    }
    out.push(line);
  }
  return out;
}
const loadImage = src => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });
const period = (from, to) => from === to ? ru(from) : `${ru(from)} – ${ru(to)}`;

export async function buildReport({ title, heading, parts, nets, photos, days, totals, from, to, onStep, open }) {
  const points = parts.flatMap(x => x.points), many = parts.length > 1, oneDay = from === to;   // за день: люди, примечание и проблемы; за период: сводка без проблем и примечания по датам
  const out = [], sum = summary(points, nets, from, to), netOf = id => nets.find(n => n.id === id);
  const add = async s => { const b = await new Promise(r => s.canvas.toBlob(r, 'image/jpeg', .88)); out.push({ data: new Uint8Array(await b.arrayBuffer()), pw: s.canvas.width, ph: s.canvas.height, land: s.w > s.h }); s.canvas.width = 0; };

  // 1. Сводка
  onStep('сводка');
  let s = sheet(false), { ctx } = s, y = 130;
  const R = s.w - M;
  text(ctx, 'Отчёт о работе', M, y, 54, { weight: 700 });
  text(ctx, heading, M, y + 56, 32, { max: R - M });
  text(ctx, `Период: ${period(from, to)}`, M, y + 102, 28, { color: MUTED });
  if (totals.length) text(ctx, `Работало людей: ${totals.length}`, M, y + 146, 28, { weight: 700 });
  y = totals.length ? 330 : 300;
  const cards = [['Сделано за период', sum.period, STATUS.done.color], ['Коннекторов за период', sum.connPeriod, STATUS.conn.color], ['Готово всего', `${sum.done} из ${sum.total}`, INK], ['С коннектором всего', `${sum.conn} из ${sum.total}`, INK], ['В работе', sum.work, STATUS.work.color], ...(oneDay ? [['Проблемы', sum.problem, PROBLEM]] : [])];
  const cw = (R - M - 40) / 3;
  cards.forEach(([name, val, color], i) => {
    if (i === 3) y += 160;
    const x = M + i % 3 * (cw + 20);
    ctx.fillStyle = '#f2f4f7'; ctx.beginPath(); ctx.roundRect(x, y, cw, 140, 12); ctx.fill();
    text(ctx, val, x + 22, y + 72, 46, { weight: 700, color, max: cw - 40 }); text(ctx, name, x + 22, y + 114, 22, { color: MUTED, max: cw - 40 });
  });
  y += 215;
  // Таблицы сводки за период должны поместиться на один лист: чем больше строк, тем они ниже. Примечания идут следом и могут занять ещё листы
  const half = Math.ceil(totals.length / 2), rows = (many ? parts.length : 0) + half;
  const rh = oneDay ? 66 : Math.max(30, Math.min(66, (s.h - 60 - y - (many ? 104 : 0) - (half ? 64 : 0)) / Math.max(1, rows))), fs = Math.min(28, rh * .66), dy = rh / 3;
  const cols = [R - 550, R - 365, R - 150, R];
  const head = first => { text(ctx, first, M, y, 24, { color: MUTED }); ['За период', 'Готово всего', 'С коннектором', 'На плане'].forEach((t, i) => text(ctx, t, cols[i], y, 24, { color: MUTED, align: 'right' })); rule(y + 18); y += 64; };
  const rule = yy => { ctx.fillStyle = LINE; ctx.fillRect(M, yy, R - M, 2); };
  const next = async (first, need = oneDay ? 160 : 60) => { if (y > s.h - need) { await add(s); s = sheet(false); ctx = s.ctx; y = 120; if (first) head(first); } };
  const row = (name, q) => { text(ctx, name, M, y, fs, { max: 390 }); [q.period, q.done, q.conn, q.total].forEach((v, i) => text(ctx, v, cols[i], y, fs, { align: 'right', weight: i ? 400 : 700 })); rule(y + dy); y += rh; };
  if (many) {
    await next('', oneDay ? 260 : 120); head('План');
    for (const x of parts) { await next('План'); row(x.plan.name, summary(x.points, nets, from, to)); }
    y += 40;
  }
  if (!oneDay && half) {   // кто работал и сколько дней, в две колонки
    const gap = 60, w = (R - M - gap) / 2, top = () => { for (const x of half < totals.length ? [M, M + w + gap] : [M]) { text(ctx, 'Работник', x, y, 24, { color: MUTED }); text(ctx, 'Дней', x + w, y, 24, { color: MUTED, align: 'right' }); } rule(y + 18); y += 64; };
    await next('', 120); top();
    for (let i = 0; i < half; i++) {
      if (y > s.h - 60) { await next('', s.h); top(); }
      [totals[i], totals[i + half]].forEach((t, c) => { if (!t) return; const x = M + c * (w + gap); text(ctx, t[0], x, y, fs, { max: w - 80 }); text(ctx, t[1], x + w, y, fs, { weight: 700, align: 'right' }); });
      rule(y + dy); y += rh;
    }
  }
  const notes = oneDay ? [] : days.filter(d => d.note?.trim());
  if (notes.length) {
    const top = () => { text(ctx, 'Дата', M, y, 24, { color: MUTED }); text(ctx, 'Примечание', M + 240, y, 24, { color: MUTED }); rule(y + 18); y += 64; };
    if (half) y += 40;
    await next('', 200); top();
    for (const d of notes) {
      const lines = wrap(ctx, d.note.trim(), 28, R - M - 240);
      if (y + Math.min(lines.length, 30) * 38 > s.h - 60) { await next('', s.h); top(); }
      text(ctx, `${ru(d.date)}, ${d.weekday}`, M, y, 28, { weight: 700 });
      for (const l of lines) { if (y > s.h - 60) { await next('', s.h); top(); } text(ctx, l, M + 240, y, 28); y += 38; }
      rule(y - 16); y += 28;
    }
  }
  if (oneDay && days.length) {
    const top = () => { text(ctx, 'Рабочий день проекта', M, y, 24, { color: MUTED }); text(ctx, 'Кто работал и что сделано', M + 330, y, 24, { color: MUTED }); rule(y + 18); y += 64; };
    await next('', 260); top();
    for (const d of days) {
      const who = d.workers.length ? wrap(ctx, d.workers.join(', '), 28, R - M - 330) : [], lines = [...who, ...(d.note?.trim() ? wrap(ctx, d.note.trim(), 28, R - M - 330) : [])];
      if (y + lines.length * 38 > s.h - 100) { await next('', s.h); top(); }
      text(ctx, `${ru(d.date)}, ${d.weekday}`, M, y, 28); text(ctx, d.workers.length || '', M + 290, y, 28, { weight: 700, align: 'right' });
      for (const [i, l] of lines.entries()) { if (y > s.h - 70) await next('', s.h); text(ctx, l, M + 330, y, 28, { color: i < who.length ? INK : MUTED }); y += 38; }
      rule(y - 16); y += 28;
    }
  }
  await add(s);
  if (!oneDay) return makePdf(out);

  // 2. План: только точки с проблемами, чтобы не загромождать чертёж
  const byPage = (a, b) => a.page - b.page || a.label.localeCompare(b.label, 'ru', { numeric: true });
  const groups = parts.map(x => ({ plan: x.plan, bad: x.points.filter(p => p.problem).sort(byPage) })).filter(g => g.bad.length);
  for (const { plan, bad } of groups) {
   const pdf = await open(plan);
   for (const n of new Set(bad.map(p => p.page))) {
    onStep(`план «${plan.name}»`);
    const img = await renderPage(await pdf.getPage(n), 3200);
    s = sheet(img.width > img.height); ctx = s.ctx;
    text(ctx, `Проблемы на плане: ${many ? plan.name : title}${pdf.numPages > 1 ? `, лист ${n}` : ''}`, 50, 62, 30, { weight: 700, max: s.w - 480 });
    text(ctx, period(from, to), s.w - 50, 62, 26, { color: MUTED, align: 'right' });
    const bw = s.w - 100, bh = s.h - 90 - 130, k = Math.min(bw / img.width, bh / img.height), w = img.width * k, h = img.height * k, x0 = (s.w - w) / 2, y0 = 90 + (bh - h) / 2;
    ctx.drawImage(img, x0, y0, w, h); img.width = 0;
    ctx.strokeStyle = LINE; ctx.lineWidth = 2; ctx.strokeRect(x0, y0, w, h);
    const mine = bad.filter(p => p.page === n);
    drawLabels(ctx, mine.map(p => ({ x: x0 + p.x * w, y: y0 + p.y * h, text: p.label, color: netOf(p.netId).color })), 16);
    for (const p of mine) drawMark(ctx, x0 + p.x * w, y0 + p.y * h, 16, netOf(p.netId), p.status, { problem: true });
    // Обозначения
    let lx = 62, ly = s.h - 88;
    for (const net of nets.filter(q => mine.some(p => p.netId === q.id))) {
      ctx.font = `400 21px ${FONT}`; const tw = ctx.measureText(net.name).width;
      if (lx + tw + 40 > s.w - 40) { lx = 62; ly += 34; }
      drawMark(ctx, lx, ly, 12, net, 'plan'); text(ctx, net.name, lx + 22, ly + 7, 21); lx += tw + 58;
    }
    await add(s);
   }
   pdf.loadingTask.destroy();
  }

  // 3. Список проблем
  if (groups.length) {
    onStep('список проблем');
    s = sheet(false); ctx = s.ctx; y = 130;
    text(ctx, 'Проблемы', M, y, 44, { weight: 700 }); y += 70;
    const room = async need => { if (y + need > s.h - 70) { await add(s); s = sheet(false); ctx = s.ctx; y = 110; } };
    for (const { plan, bad } of groups) for (const p of bad) {
      const net = netOf(p.netId), lines = wrap(ctx, `${STATUS[p.status].name}. ${p.comment || 'Без комментария'}`, 26, R - M - 60);
      const pics = photos.filter(f => p.photos.includes(f.id));
      await room(90 + Math.min(lines.length, 6) * 36 + (pics.length ? 340 : 0));
      drawMark(ctx, M + 22, y + 4, 19, net, p.status, { problem: true });
      text(ctx, `${p.label}, ${net.name}`, M + 60, y + 6, 30, { weight: 700, max: 500 });
      text(ctx, [many && plan.name, plan.pages > 1 && `лист ${p.page}`, ru(p.problemAt || p.statusAt)].filter(Boolean).join(', '), R, y + 6, 24, { color: MUTED, align: 'right', max: 500 });
      y += 50;
      for (const l of lines) { await room(36); text(ctx, l, M + 60, y, 26, { color: p.comment ? INK : MUTED }); y += 36; }
      let x = M + 60, any = false;
      for (const f of pics) {
        let im; try { im = await loadImage(f.data); } catch { continue; }
        const w = Math.min(500, im.width * 320 / im.height), h = im.height * w / im.width;
        if (any && x + w > R) { x = M + 60; y += 336; any = false; }
        if (!any) await room(330);
        ctx.drawImage(im, x, y, w, h); x += w + 16; any = true;
      }
      if (any) y += 336;
      ctx.fillStyle = LINE; ctx.fillRect(M, y, R - M, 2); y += 52;
    }
    await add(s);
  }
  return makePdf(out);
}

function makePdf(pages) {
  const enc = new TextEncoder(), parts = [], offs = []; let len = 0;
  const push = b => { if (typeof b === 'string') b = enc.encode(b); parts.push(b); len += b.length; };
  const obj = (n, ...body) => { offs[n] = len; push(`${n} 0 obj\n`); body.forEach(push); push('\nendobj\n'); };
  push('%PDF-1.4\n');
  obj(1, '<</Type/Catalog/Pages 2 0 R>>');
  obj(2, `<</Type/Pages/Count ${pages.length}/Kids[${pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}]>>`);
  pages.forEach((p, i) => {
    const n = 3 + i * 3, w = p.land ? 842 : 595, h = p.land ? 595 : 842, c = `q ${w} 0 0 ${h} 0 0 cm /I Do Q`;
    obj(n, `<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${w} ${h}]/Resources<</XObject<</I ${n + 1} 0 R>>>>/Contents ${n + 2} 0 R>>`);
    obj(n + 1, `<</Type/XObject/Subtype/Image/Width ${p.pw}/Height ${p.ph}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${p.data.length}>>\nstream\n`, p.data, '\nendstream');
    obj(n + 2, `<</Length ${c.length}>>\nstream\n${c}\nendstream`);
  });
  const x = len, size = 3 + pages.length * 3;
  push(`xref\n0 ${size}\n0000000000 65535 f \n`);
  for (let i = 1; i < size; i++) push(String(offs[i]).padStart(10, '0') + ' 00000 n \n');
  push(`trailer\n<</Size ${size}/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`);
  return new Blob(parts, { type: 'application/pdf' });
}
