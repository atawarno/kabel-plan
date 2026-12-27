export const STATUS = {
  plan:    { name: 'Не начато', color: '#6b7785' },
  work:    { name: 'В работе',  color: '#d98200' },
  done:    { name: 'Готово',    color: '#12803c' },
  conn:    { name: 'С коннектором', color: '#0b4fb3' },   // кабель готов и стоит коннектор: тоже считается готовой
};
// Проблема — не состояние, а отметка поверх любого: видно и докуда дошли, и что мешает
export const PROBLEM = '#d11f2f', REASONS = ['Нет таштита', 'Нет прохода', 'Не хватает кабеля'];
export const isDone = q => q.status === 'done' || q.status === 'conn';
export const DEFAULT_NETS = [
  ['net', 'Интернет', 'PC', '#1f5fd6'],
  ['tel', 'Телефон', 'T', '#0b7f86'],
  ['cam', 'Видеонаблюдение', 'CAM', '#7a36c9'],
  ['wifi', 'Wi-Fi', 'W', '#c2520a'],
  ['intercom', 'Интерком', 'I', '#4a5a22'],
  ['access', 'Контроль доступа (бакара)', 'B', '#b3267e'],
].map(([id, name, code, color], order) => ({ id, name, code, color, order, updatedAt: 0 }));
export const PALETTE = ['#1f5fd6', '#0b7f86', '#7a36c9', '#c2520a', '#4a5a22', '#b3267e', '#6b4a2b', '#23323f', '#2f86c9', '#8a7400', '#5b63b7', '#9c4f5f'];

export const FONT = 'system-ui, "Segoe UI", Roboto, Arial, sans-serif';

/** Одна и та же отметка на экране и в отчёте. Цвет = сеть, значок = статус. */
export function drawMark(ctx, x, y, r, net, status, { alpha = 1, selected = false, problem = false } = {}) {
  const solid = isDone({ status });
  ctx.save();
  ctx.globalAlpha = alpha;
  if (selected) { ctx.beginPath(); ctx.arc(x, y, r * 1.6, 0, 7); ctx.fillStyle = 'rgba(255,179,0,.55)'; ctx.fill(); }
  ctx.beginPath(); ctx.arc(x, y, r + r * .14, 0, 7); ctx.fillStyle = '#fff'; ctx.fill();
  ctx.beginPath(); ctx.arc(x, y, r * .9, 0, 7);
  ctx.fillStyle = solid ? net.color : '#fff'; ctx.fill();
  ctx.lineWidth = r * .2; ctx.strokeStyle = net.color; ctx.stroke();
  ctx.fillStyle = solid ? '#fff' : net.color;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.direction = 'ltr';
  ctx.font = `700 ${r * ([1.1, 1.1, .85, .66][net.code.length] || .66)}px ${FONT}`;
  ctx.fillText(net.code, x, y + r * .06);
  const off = r * (problem ? 1.02 : .82), by = y - off, b = r * .56;   // два значка раздвигаем, чтобы не закрывали буквы
  if (status !== 'plan') {
    const bx = x + off;
    ctx.beginPath(); ctx.arc(bx, by, b * 1.2, 0, 7); ctx.fillStyle = '#fff'; ctx.fill();
    ctx.beginPath(); ctx.arc(bx, by, b, 0, 7); ctx.fillStyle = STATUS[status].color; ctx.fill();
    ctx.strokeStyle = ctx.fillStyle = '#fff'; ctx.lineWidth = b * .34; ctx.lineCap = ctx.lineJoin = 'round';
    ctx.beginPath();
    if (status === 'done') { ctx.moveTo(bx - b * .48, by + b * .02); ctx.lineTo(bx - b * .1, by + b * .4); ctx.lineTo(bx + b * .5, by - b * .36); ctx.stroke(); }
    if (status === 'conn') for (const d of [-.3, .22]) { const cx = bx + b * d; ctx.beginPath(); ctx.moveTo(cx - b * .34, by + b * .02); ctx.lineTo(cx - b * .06, by + b * .36); ctx.lineTo(cx + b * .4, by - b * .36); ctx.lineWidth = b * .26; ctx.stroke(); }
    if (status === 'work') for (const d of [-.5, 0, .5]) { ctx.beginPath(); ctx.arc(bx + b * d, by, b * .18, 0, 7); ctx.fill(); }
  }
  if (problem) {
    const bx = x - off;
    ctx.beginPath(); ctx.arc(bx, by, b * 1.2, 0, 7); ctx.fillStyle = '#fff'; ctx.fill();
    ctx.beginPath(); ctx.arc(bx, by, b, 0, 7); ctx.fillStyle = PROBLEM; ctx.fill();
    ctx.strokeStyle = ctx.fillStyle = '#fff'; ctx.lineWidth = b * .34; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(bx, by - b * .55); ctx.lineTo(bx, by + b * .08); ctx.stroke(); ctx.beginPath(); ctx.arc(bx, by + b * .52, b * .19, 0, 7); ctx.fill();
  }
  ctx.restore();
}

/** Подписи точек (PC-4, W-10). Ищет свободное место снизу, сверху и по бокам.
 *  Если места нет, подпись пропускается: на экране она появится при увеличении. */
export function drawLabels(ctx, items, r) {
  const size = r * .95, h = size * 1.3, gap = r * 1.2, hit = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
  const busy = items.map(i => [i.x - r, i.y - r, i.x + r, i.y + r]);
  ctx.save(); ctx.font = `700 ${size}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (const i of items) {
    const t = i.text.length > 16 ? i.text.slice(0, 15) + '…' : i.text; if (!t) continue;
    const w = ctx.measureText(t).width + size * .6, side = gap + w / 2 + r * .25;
    const spots = [[0, gap + h / 2], [0, -gap - h / 2 - r * .3], [side, 0], [-side, 0]].map(([dx, dy]) => [i.x + dx - w / 2, i.y + dy - h / 2, i.x + dx + w / 2, i.y + dy + h / 2]);
    const box = spots.find(b => !busy.some(o => hit(b, o))) || (i.always ? spots[0] : null);
    if (!box) continue;
    busy.push(box);
    ctx.globalAlpha = i.alpha ?? 1;
    ctx.beginPath(); ctx.roundRect(box[0], box[1], w, h, h * .25); ctx.fillStyle = 'rgba(255,255,255,.92)'; ctx.fill();
    ctx.fillStyle = i.color; ctx.fillText(t, (box[0] + box[2]) / 2, (box[1] + box[3]) / 2 + size * .05);
  }
  ctx.restore();
}

const pad = n => String(n).padStart(2, '0');
export const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const today = () => iso(new Date());
export const ru = s => s ? s.split('-').reverse().join('.') : '';
export const inRange = (d, from, to) => !!d && d >= from && d <= to;

export function summary(points, nets, from, to) {
  const rows = nets.map(net => {
    const p = points.filter(x => x.netId === net.id);
    return { net, total: p.length, done: p.filter(isDone).length, period: p.filter(x => isDone(x) && inRange(x.doneAt, from, to)).length };
  }).filter(r => r.total);
  const count = s => points.filter(p => p.status === s).length;
  return { rows, total: points.length, done: points.filter(isDone).length, conn: count('conn'), connPeriod: points.filter(p => p.status === 'conn' && inRange(p.connAt, from, to)).length, work: count('work'), problem: points.filter(p => p.problem).length, period: rows.reduce((a, r) => a + r.period, 0) };
}
