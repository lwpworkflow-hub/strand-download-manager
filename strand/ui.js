import { fmtBytes, fmtTime } from './shared.js';
export const $ = (s, el = document) => el.querySelector(s);
export function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) k in n ? n[k] = v : n.setAttribute(k, v);
  n.append(...kids.filter(k => k != null)); return n;
}
export const STATUS = { queued: 'Waiting', downloading: 'Downloading', paused: 'Paused', later: 'Scheduled', saving: 'Saving', complete: 'Complete', error: 'Stopped' };
export const percent = j => j.status === 'complete' ? 100 : j.hls ? (j.hls.total ? j.hls.next / j.hls.total * 100 : 0) : j.size > 0 ? j.received / j.size * 100 : 0;
export const timeLeft = j => {
  if (j.status !== 'downloading' || j.speed < 1) return '';
  if (j.hls) return j.hls.next ? fmtTime((j.received / j.hls.next * j.hls.total - j.received) / j.speed) : '';
  return j.size > 0 ? fmtTime((j.size - j.received) / j.speed) : '';
};
export const sizeText = j => j.status === 'complete' ? fmtBytes(j.size) : j.hls ? `${fmtBytes(j.received)}${j.hls.total ? `, piece ${j.hls.next} of ${j.hls.total}` : ''}` : j.received ? `${fmtBytes(j.received)} of ${fmtBytes(j.size).toLowerCase() === 'unknown' ? 'unknown size' : fmtBytes(j.size)}` : j.size < 0 ? '' : fmtBytes(j.size);

// The bar shows where in the file each part really is, not just one percentage.
export function drawStrand(cv, j) {
  const w = cv.clientWidth, h = cv.clientHeight, dpr = devicePixelRatio || 1; if (!w) return;
  if (cv.width !== Math.round(w * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
  const c = cv.getContext('2d'), css = getComputedStyle(document.documentElement), col = n => css.getPropertyValue(n);
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.fillStyle = col('--track'); c.fillRect(0, 0, w, h);
  c.fillStyle = j.status === 'complete' || j.status === 'saving' ? col('--done') : j.status === 'downloading' ? col('--run') : col('--soft');
  if (j.status === 'complete' || j.status === 'saving') return c.fillRect(0, 0, w, h);
  if (j.kind === 'hls' || !(j.size > 0)) return c.fillRect(0, 0, w * percent(j) / 100, h);
  for (const [s, p] of j.segments) if (p > s) c.fillRect(s / j.size * w, 0, Math.max(1, (p - s) / j.size * w), h);
  c.fillStyle = col('--panel');
  for (const [s] of j.segments) if (s) c.fillRect(s / j.size * w - .5, 0, 1, h);
}
