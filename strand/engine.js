// The download engine. Runs in a dedicated worker so that it can write straight to disk
// (private browser storage) at any position, and keep going while no window is open.
import { mergeSettings, guessName, cleanName, cleanFolder, categoryFor, extOf, hostOf, isHttp, parseHls } from './shared.js';

const MIN_SPLIT = 256 * 1024, STALL_MS = 30000;
// Chrome opens at most 6 connections to a server, but counts requests with and without cookies separately.
// So a file that needs no login can use both sets.
const LANE = 6, WAIT_MS = 8000;
const jobs = new Map();       // id -> job (saved in IndexedDB)
const live = new Map();       // id -> runtime of a running job
const channel = new BroadcastChannel('strand');
let settings = mergeSettings(), db, dir, queueStopped = false;

// ---------- plumbing ----------
const hostWait = new Map(); let hid = 0;
const host = (name, args) => new Promise(ok => { hostWait.set(++hid, ok); postMessage({ host: name, args, hid }); });
const fail = (message, extra) => Object.assign(new Error(message), extra);
const sleep = (ms, signal) => new Promise((ok, no) => {
  if (signal?.aborted) return no(signal.reason);
  const stop = () => { clearTimeout(t); no(signal.reason); };
  const t = setTimeout(() => { signal?.removeEventListener('abort', stop); ok(); }, ms);
  signal?.addEventListener('abort', stop, { once: true });
});
const req = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const store = mode => db.transaction('jobs', mode).objectStore('jobs');
function persist(job) {
  const { speed, ...rest } = job;
  store('readwrite').put({ ...rest, segments: job.segments.map(({ s, p, e }) => ({ s, p, e })) });
}
const dirty = new Set(), removed = new Set(); let sendTimer;
function touch(job) { dirty.add(job.id); sendTimer ??= setTimeout(flushUi, 60); }
function flushUi() {
  sendTimer = null;
  channel.postMessage({ jobs: [...dirty].map(id => jobs.get(id)).filter(Boolean).map(view), removed: [...removed], queueStopped });
  dirty.clear(); removed.clear();
}
const received = j => j.kind === 'hls' ? j.hls.pos : j.segments.reduce((n, g) => n + g.p - g.s, 0);
function view(j) {
  const r = live.get(j.id);
  return {
    id: j.id, url: j.url, pageUrl: j.pageUrl, name: j.name, category: j.category, folder: j.folder, size: j.size, resumable: j.resumable, kind: j.kind,
    status: j.status, error: j.error, created: j.created, finished: j.finished, dlId: j.dlId, path: j.path, connections: j.connections,
    received: received(j), speed: r ? r.speed : 0, active: r ? r.active : 0, seconds: j.seconds || 0,
    segments: j.segments.map(g => [g.s, g.p, g.e, g.busy ? 1 : 0]), hls: j.hls && { next: j.hls.next, total: j.hls.total }
  };
}
let lastActive = -1;
setInterval(() => {
  for (const [id, r] of live) {
    const j = jobs.get(id); if (!j) continue;
    r.speed = r.speed * 0.6 + r.bytes * 2 * 0.4; r.bytes = 0; j.seconds = (j.seconds || 0) + 0.5;
    r.ticks++;
    if (r.grow && performance.now() > r.growAt) r.grow();
    if (r.ticks % 8 === 0 && r.handle) { try { r.handle.flush(); persist(j); } catch { /* closing */ } }
    touch(j);
  }
  if (live.size !== lastActive) { lastActive = live.size; host('active', { n: lastActive }); }
}, 500);

// ---------- speed limit, shared by all downloads ----------
let nextFree = 0;
async function limiter(n, signal) {
  if (!settings.limitOn || !(settings.limitKB > 0)) return;
  const now = performance.now();
  nextFree = Math.max(nextFree, now) + n / (settings.limitKB * 1024) * 1000;
  if (nextFree - now > 5) await sleep(nextFree - now, signal);
}

// ---------- network ----------
async function request(url, { from, to, signal, stall = STALL_MS, anon = false } = {}) {
  const headers = from === undefined ? {} : { Range: `bytes=${from}-${to ?? ''}` };
  const ctl = new AbortController(), off = () => ctl.abort(signal.reason);
  if (signal?.aborted) throw signal.reason;
  signal?.addEventListener('abort', off, { once: true });
  const t = setTimeout(() => ctl.abort(fail('The server took too long to answer.', { slow: true })), stall);
  try {
    const res = await fetch(url, { headers, cache: 'no-store', credentials: anon ? 'omit' : 'include', signal: ctl.signal });
    return { res, ctl, done: () => { signal?.removeEventListener('abort', off); ctl.abort(); } };
  } catch (e) {
    signal?.removeEventListener('abort', off);
    if (signal?.aborted) throw signal.reason;
    throw ctl.signal.aborted ? ctl.signal.reason : fail('Could not reach the server.');
  } finally { clearTimeout(t); }
}
// Read a body chunk by chunk, giving up if nothing arrives for a while.
async function readAll(c, onChunk) {
  const rd = c.res.body.getReader();
  for (;;) {
    const t = setTimeout(() => c.ctl.abort(fail('The connection stalled.')), STALL_MS);
    let x; try { x = await rd.read(); } catch (e) { throw c.ctl.signal.aborted ? c.ctl.signal.reason : fail('The connection was lost.'); } finally { clearTimeout(t); }
    if (x.done) return;
    if (await onChunk(x.value) === false) return;
  }
}
function httpError(status, res) {
  const wait = Math.min(+(res?.headers.get('retry-after')) || 0, 120) * 1000;
  if ([401, 403, 404, 410].includes(status)) return fail(status === 404 || status === 410 ? `The file is no longer at this address (${status}).` : `The server refused this link (${status}). It may have expired: use Refresh link.`, { refused: true, throttle: status === 403 });
  if ([429, 503, 509].includes(status)) return fail(`The server is busy (${status}).`, { throttle: true, wait });
  return fail(`The server answered with an error (${status}).`, { fatal: status < 500 && status !== 408 });
}
async function setReferrer(urls, referrer) {
  if (!isHttp(referrer)) return;
  const hosts = [...new Set(urls.map(hostOf))].filter(Boolean);
  if (hosts.length) await host('referrer', { hosts, referrer });
}
async function probe(url, referrer, signal, stall = 15000) {
  if (!isHttp(url)) throw fail('Only http and https addresses can be downloaded.');
  await setReferrer([url], referrer);
  let c = await request(url, { from: 0, to: 0, signal, stall });
  if (c.res.status === 416 || c.res.status === 501) { c.done(); c = await request(url, { signal, stall }); }
  const { res } = c, h = res.headers;
  c.done();
  if (!res.ok) throw httpError(res.status, res);
  const total = /\/(\d+)\s*$/.exec(h.get('content-range') || '');
  const resumable = res.status === 206 && !!total && +total[1] > 0;
  const len = h.get('content-length');
  const mime = (h.get('content-type') || '').split(';')[0].trim().toLowerCase();
  return {
    url, finalUrl: res.url || url, resumable, mime,
    size: resumable ? +total[1] : (len !== null && !h.get('content-encoding') && res.status === 200 ? +len : -1),
    name: guessName(res.url || url, h.get('content-disposition'), mime), etag: h.get('etag') || '', modified: h.get('last-modified') || ''
  };
}
async function loadPlaylist(url, referrer, signal) {
  await setReferrer([url], referrer);
  const c = await request(url, { signal });
  if (!c.res.ok) throw httpError(c.res.status, c.res);
  const text = await c.res.text(), base = c.res.url || url; c.done();
  return parseHls(text, base);
}

// ---------- a running job ----------
const tempName = id => id + '.part';
async function openTemp(id) {
  const f = await dir.getFileHandle(tempName(id), { create: true });
  for (let i = 0; ; i++) { try { return await f.createSyncAccessHandle(); } catch (e) { if (i > 10) throw fail('The partial file is in use. Restart Chrome and try again.'); await sleep(100); } }
}
const dropTemp = id => dir.removeEntry(tempName(id)).catch(() => {});
function write(r, data, at) {
  try { if (r.handle.write(data, { at }) !== data.byteLength) throw 0; } catch { throw fail('There is not enough free disk space.', { fatal: true }); }
}
const account = (r, n) => { r.bytes += n; };

function start(job) {
  const r = { ctl: new AbortController(), bytes: 0, speed: 0, ticks: 0, active: 0, handle: null, stop: null, lanes: [0, 0], anonOk: true, max: job.connections, growAt: 0, grow: null, conns: [] };
  live.set(job.id, r); job.status = 'downloading'; job.error = ''; touch(job);
  r.done = run(job, r);
}
async function run(job, r) {
  try {
    if (job.kind === 'hls') await runHls(job, r); else await runFile(job, r);
    r.ctl.signal.throwIfAborted();
    r.handle.flush(); r.handle.close(); r.handle = null;
    job.status = 'saving'; persist(job); save(job);
  } catch (e) {
    r.ctl.abort(e);
    r.grow = null; await Promise.allSettled(r.conns);
    if (r.stop) job.status = r.stop;
    else { job.status = 'error'; job.error = e?.message || String(e); host('failed', { name: job.name, error: job.error }); }
  } finally {
    try { r.handle?.flush(); r.handle?.close(); } catch { /* already closed */ }
    live.delete(job.id);
    if (jobs.has(job.id)) { persist(job); touch(job); }
    pump();
  }
}

async function runFile(job, r) {
  const signal = r.ctl.signal;
  await setReferrer([job.url, job.finalUrl], job.referrer);
  if (!job.probed) {
    for (let i = 0; ; i++) {
      try { applyProbe(job, await probe(job.url, job.referrer, signal)); break; }
      catch (e) { if (signal.aborted || e.fatal || e.refused || i >= 3) throw e; await sleep(1000 * 2 ** i, signal); }
    }
    persist(job); touch(job);
  }
  r.handle = await openTemp(job.id);
  if (!job.resumable) return runSingle(job, r);
  if (job.segments.length && r.handle.getSize() !== job.size) job.segments = []; // partial file is gone: start again
  if (!job.segments.length) {
    const est = await navigator.storage.estimate();
    if (est.quota - est.usage < job.size) throw fail('There is not enough free disk space for this file.');
    try { r.handle.truncate(job.size); } catch { throw fail('There is not enough free disk space for this file.'); }
    const n = Math.max(1, Math.min(job.connections, Math.floor(job.size / MIN_SPLIT))), step = Math.ceil(job.size / n);
    for (let s = 0; s < job.size; s += step) job.segments.push({ s, p: s, e: Math.min(s + step, job.size) - 1 });
  }
  await new Promise((ok, no) => {
    // Open connections up to the limit, and open more later if some had to give up and there is work left.
    r.grow = () => {
      r.growAt = performance.now() + 5000;
      const room = Math.ceil((job.size - received(job)) / MIN_SPLIT), n = Math.min(r.max, Math.max(1, room));
      while (r.active < n) {
        const lane = r.lanes[0] < LANE || !r.anonOk ? 0 : r.lanes[1] < LANE ? 1 : 0;
        r.active++; r.lanes[lane]++;
        let here = true;
        const leave = () => { if (here) { here = false; r.active--; r.lanes[lane]--; } }; // counted at once, so the last one always stays
        const c = connection(job, r, lane, leave).finally(() => { leave(); r.conns.splice(r.conns.indexOf(c), 1); });
        r.conns.push(c); c.then(() => { if (!r.active) ok(); }, no);
      }
    };
    r.grow();
  });
  r.grow = null;
  if (received(job) !== job.size) throw fail('Some parts are missing. Resume to fetch them.');
}

// Hand out unfinished work: first parts nobody is on, then half of the largest part still running.
function claim(job) {
  const left = g => g.e - g.p + 1;
  let best = null;
  for (const g of job.segments) if (!g.busy && left(g) > 0 && (!best || left(g) > left(best))) best = g;
  if (!best) {
    let big = null;
    for (const g of job.segments) if (g.busy && left(g) >= 2 * MIN_SPLIT && (!big || left(g) > left(big))) big = g;
    if (!big) return null;
    const mid = big.p + Math.floor(left(big) / 2);
    best = { s: mid, p: mid, e: big.e }; big.e = mid - 1;
    job.segments.splice(job.segments.indexOf(big) + 1, 0, best);
  }
  best.busy = true; return best;
}
// Is another download using the same server? Then a late answer only means waiting for a free connection.
const sharesHost = job => [...live].some(([id, r]) => id !== job.id && r.speed > 0 && hostOf(jobs.get(id)?.finalUrl) === hostOf(job.finalUrl));
async function connection(job, r, lane, leave) {
  const signal = r.ctl.signal; let fails = 0;
  for (;;) {
    signal.throwIfAborted();
    const seg = claim(job);
    if (!seg) return;
    const before = seg.p;
    try { await pull(job, r, seg, lane); fails = 0; }
    catch (e) {
      signal.throwIfAborted();
      if (seg.p > before) fails = 0;
      if (e.fatal) throw e;
      if (lane === 1 && seg.p === before && !e.slow) { // needs the cookies after all: the others finish the job
        r.anonOk = false;
        if (r.active > 1) return leave();
        lane = 0; seg.busy = false; continue;
      }
      if (r.active > 1 && e.throttle) { r.max = Math.max(1, r.active - 1); return leave(); }  // the server allows fewer connections
      if (r.active > 1 && (e.slow || fails >= settings.retries)) { r.growAt = performance.now() + 15000; return leave(); } // no free connection now: try again later
      if (e.slow && sharesHost(job)) { seg.busy = false; continue; }
      if (e.refused) { if (job.finalUrl !== job.url) job.finalUrl = job.url; else throw e; } // redirect target expired: ask the first address again
      if (++fails > settings.retries) throw e;
      seg.busy = false;
      await sleep(e.wait || Math.min(1000 * 2 ** (fails - 1), 30000), signal);
    } finally { seg.busy = false; }
  }
}
async function pull(job, r, seg, lane) {
  const at = seg.p, c = await request(job.finalUrl || job.url, { from: seg.p, to: seg.e, signal: r.ctl.signal, anon: lane === 1, stall: r.active > 1 ? WAIT_MS : STALL_MS });
  try {
    const { res } = c;
    if (!res.ok) throw httpError(res.status, res);
    if (res.status !== 206) throw fail('The server stopped allowing downloads in parts.', { throttle: true, refused: true });
    const m = /bytes\s+(\d+)-\d+\/(\d+|\*)/i.exec(res.headers.get('content-range') || '');
    if (!m || +m[1] !== at) throw fail('The server sent the wrong part of the file.');
    const tag = res.headers.get('etag') || '', mod = res.headers.get('last-modified') || '';
    if ((m[2] !== '*' && +m[2] !== job.size) || (tag && job.etag && tag !== job.etag && mod !== job.modified)) throw fail('The file on the server has changed. Choose Start over.', { fatal: true });
    await readAll(c, async chunk => {
      const left = seg.e - seg.p + 1;
      if (left <= 0) return false;
      if (chunk.byteLength > left) chunk = chunk.subarray(0, left);
      write(r, chunk, seg.p); seg.p += chunk.byteLength; account(r, chunk.byteLength);
      await limiter(chunk.byteLength, r.ctl.signal);
      return seg.p <= seg.e;
    });
    if (seg.p <= seg.e) throw fail('The connection was cut short.');
  } finally { c.done(); }
}
// Servers without range support: one connection, always from the beginning.
async function runSingle(job, r) {
  const signal = r.ctl.signal;
  for (let i = 0; ; i++) {
    const seg = { s: 0, p: 0, e: job.size > 0 ? job.size - 1 : 0, busy: true };
    job.segments = [seg]; r.handle.truncate(0); r.active = 1;
    try {
      const c = await request(job.url, { signal });
      try {
        if (!c.res.ok) throw httpError(c.res.status, c.res);
        await readAll(c, async chunk => { write(r, chunk, seg.p); seg.p += chunk.byteLength; if (job.size < 0) seg.e = seg.p; account(r, chunk.byteLength); await limiter(chunk.byteLength, signal); });
      } finally { c.done(); }
      if (job.size >= 0 && seg.p !== job.size) throw fail('The connection was cut short.');
      job.size = seg.p; seg.e = seg.p - 1; seg.busy = false; return;
    } catch (e) {
      signal.throwIfAborted();
      if (e.fatal || e.refused || i >= settings.retries) throw e;
      await sleep(e.wait || Math.min(1000 * 2 ** i, 30000), signal);
    }
  }
}
async function runHls(job, r) {
  const signal = r.ctl.signal;
  let pl = await loadPlaylist(job.hls.variant || job.url, job.referrer, signal);
  if (pl.master) { job.hls.variant = pl.variants[0]?.url; if (!job.hls.variant) throw fail('No video was found in this playlist.'); pl = await loadPlaylist(job.hls.variant, job.referrer, signal); }
  if (pl.encrypted) throw fail('This video is encrypted, so it cannot be downloaded.');
  if (pl.live) throw fail('This is a live stream. Only finished videos can be downloaded.');
  if (!pl.items.length) throw fail('No video was found in this playlist.');
  await setReferrer(pl.items.map(i => i.url), job.referrer);
  r.handle = await openTemp(job.id);
  const h = job.hls;
  if (h.total !== pl.items.length || r.handle.getSize() < h.pos) { h.next = 0; h.pos = 0; }
  h.total = pl.items.length; r.handle.truncate(h.pos);
  if (extOf(job.name) !== pl.ext) job.name = cleanName(job.name.replace(/\.(m3u8|mp4|ts|aac)$/i, '')) + '.' + pl.ext;
  const get = async it => {
    for (let i = 0; ; i++) {
      try {
        const c = await request(it.url, { from: it.from, to: it.to, signal }); const parts = []; let n = 0;
        try {
          if (!c.res.ok) throw httpError(c.res.status, c.res);
          if (it.from !== undefined && c.res.status !== 206) throw fail('The server stopped allowing downloads in parts.', { fatal: true });
          await readAll(c, async b => { parts.push(b); n += b.byteLength; account(r, b.byteLength); await limiter(b.byteLength, signal); });
        } finally { c.done(); }
        return new Uint8Array(await new Blob(parts).arrayBuffer());
      } catch (e) { signal.throwIfAborted(); if (e.fatal || (e.refused && i > 1) || i >= settings.retries) throw e; await sleep(e.wait || Math.min(1000 * 2 ** i, 15000), signal); }
    }
  };
  const ahead = new Map(), width = Math.min(job.connections, 6); let q = h.next; r.active = width;
  for (let i = h.next; i < h.total; i++) {
    while (ahead.size < width && q < h.total) { const p = get(pl.items[q]); p.catch(() => {}); ahead.set(q++, p); }
    const buf = await ahead.get(i); ahead.delete(i);
    signal.throwIfAborted();
    write(r, buf, h.pos); h.pos += buf.byteLength; h.next = i + 1;
  }
  job.size = h.pos;
}

// ---------- finishing ----------
const blobs = new Map();
async function save(job) {
  try {
    const file = await (await dir.getFileHandle(tempName(job.id))).getFile();
    if (blobs.has(job.id)) URL.revokeObjectURL(blobs.get(job.id));
    const url = URL.createObjectURL(new Blob([file], { type: 'application/octet-stream' })); blobs.set(job.id, url);
    const cat = [...settings.categories].find(c => c.id === job.category)?.folder ?? 'Other';
    const folder = job.folder ? cleanFolder(job.folder) : [cleanFolder(settings.rootFolder), settings.useCategoryFolders ? cleanFolder(cat) : ''].filter(Boolean).join('/');
    const r = await host('saveFile', { id: job.id, url, path: (folder ? folder + '/' : '') + job.name, saveAs: !!job.saveAs });
    if (!r?.ok) throw fail(r?.error || 'unknown reason');
  } catch (e) { saveFailed(job, e.message); }
}
function saveFailed(job, why) {
  if (!jobs.has(job.id) || job.status !== 'saving') return;
  job.status = 'error'; job.error = `Downloaded, but could not be saved to your Downloads folder (${why}). Resume to try saving again.`; job.ready = true;
  persist(job); touch(job);
}

// ---------- queue ----------
function pump() {
  if (queueStopped) return;
  const waiting = [...jobs.values()].filter(j => j.status === 'queued' && !live.has(j.id)).sort((a, b) => a.order - b.order);
  while (waiting.length && live.size < settings.maxActive) start(waiting.shift());
}
async function halt(job, status) {
  const r = live.get(job.id);
  if (r) { r.stop = status; r.ctl.abort(fail('stopped')); await r.done; }
  else if (['queued', 'later', 'downloading', 'error'].includes(job.status)) { job.status = status; persist(job); touch(job); }
}
function enqueue(job) {
  if (live.has(job.id) || ['complete', 'saving'].includes(job.status)) return;
  if (job.ready) { job.ready = false; job.status = 'saving'; job.error = ''; persist(job); touch(job); save(job); return; }
  job.status = 'queued'; job.error = ''; persist(job); touch(job);
}
function applyProbe(job, p) {
  Object.assign(job, { finalUrl: p.finalUrl, resumable: p.resumable, size: p.size, etag: p.etag, modified: p.modified, mime: p.mime, probed: true });
  if (!job.named) { job.name = p.name; job.named = true; }
  if (!job.category) job.category = categoryFor(job.name, settings).id;
}
let order = 0;
function create(a) {
  if (!isHttp(a.url)) throw fail('Only http and https addresses can be downloaded.');
  const same = [...jobs.values()].find(j => j.url === a.url && (j.hls?.variant || null) === (a.variant || null) && j.status !== 'complete');
  if (same) { if (a.start !== 'later') enqueue(same); return { id: same.id, duplicate: true }; }
  const job = {
    id: crypto.randomUUID(), kind: a.kind === 'hls' ? 'hls' : 'file', url: a.url, finalUrl: a.url, referrer: a.referrer || '', pageUrl: a.pageUrl || a.referrer || '',
    name: cleanName(a.name || guessName(a.url)), named: !!a.name, category: a.category || '', folder: a.folder || '', saveAs: !!a.saveAs,
    size: -1, resumable: false, probed: false, etag: '', modified: '', mime: '', segments: [], connections: Math.min(32, Math.max(1, +a.connections || settings.connections)),
    status: a.start === 'later' ? 'later' : 'queued', error: '', created: Date.now(), order: Date.now() * 1000 + (order++ % 1000), seconds: 0,
    hls: a.kind === 'hls' ? { variant: a.variant || null, next: 0, total: 0, pos: 0 } : null
  };
  if (a.probe) applyProbe(job, a.probe);
  if (job.kind === 'hls') job.category ||= 'video';
  jobs.set(job.id, job); persist(job); touch(job);
  return { id: job.id };
}
function done(a) {
  const name = cleanName(a.name);
  const job = {
    id: crypto.randomUUID(), kind: 'local', url: a.url, finalUrl: a.url, referrer: '', pageUrl: a.pageUrl || '', name, named: true, category: categoryFor(name, settings).id, folder: a.folder || '',
    size: a.size, resumable: false, probed: true, segments: [{ s: 0, p: a.size, e: a.size - 1 }], connections: 1, status: a.status, error: '', created: Date.now(), finished: Date.now(), order: Date.now() * 1000, seconds: 0, hls: null, dlId: a.dlId, path: a.path
  };
  jobs.set(job.id, job); persist(job); touch(job); return job;
}
async function remove(job) {
  if (live.has(job.id)) await halt(job, 'paused');
  jobs.delete(job.id); store('readwrite').delete(job.id); removed.add(job.id); touch(job);
  if (blobs.has(job.id)) { URL.revokeObjectURL(blobs.get(job.id)); blobs.delete(job.id); }
  await dropTemp(job.id);
}
const pick = ids => (ids || []).map(id => jobs.get(id)).filter(Boolean);

async function relink(job, url, p, referrer) {
  if (job.kind === 'hls') { if (live.has(job.id)) await halt(job, 'paused'); job.url = url; job.hls.variant = null; return true; }
  const begun = received(job) > 0;
  if (begun && (!p.resumable || p.size !== job.size)) throw fail('The new link points to a different file, so the download cannot continue from here.');
  if (live.has(job.id)) await halt(job, 'paused');
  Object.assign(job, { url, finalUrl: p.finalUrl, etag: p.etag, modified: p.modified, size: p.size, resumable: p.resumable, probed: true });
  if (referrer) job.referrer = referrer;
  return true;
}

const commands = {
  list: () => ({ jobs: [...jobs.values()].map(view), queueStopped }),
  probe: ({ url, referrer, quick }) => probe(url, referrer, undefined, quick ? 5000 : 15000),
  hlsInfo: async ({ url, referrer }) => { const p = await loadPlaylist(url, referrer); return p.master ? { variants: p.variants } : { variants: [], live: p.live, encrypted: p.encrypted, duration: p.duration }; },
  add: a => { const r = create(a); pump(); return r; },
  // Content that is already here (code from a chat, an image made by the page): write it, then save it like any download.
  addData: async ({ text, dataUrl, name, folder, pageUrl }) => {
    const data = dataUrl ? new Uint8Array(await (await fetch(dataUrl)).arrayBuffer()) : new TextEncoder().encode(text || '');
    const job = done({ name, folder, pageUrl, url: pageUrl, size: data.byteLength, status: 'saving' });
    const h = await openTemp(job.id);
    try { write({ handle: h }, data, 0); h.flush(); } finally { h.close(); }
    save(job); return { id: job.id };
  },
  // A file Chrome saved itself: only list it.
  track: a => { const j = done({ ...a, status: 'complete' }); return { id: j.id }; },
  addMany: ({ items }) => { let added = 0; for (const a of items) { try { if (!create(a).duplicate) added++; } catch { /* skip bad address */ } } pump(); return { added }; },
  pause: ({ ids }) => Promise.all(pick(ids).map(j => halt(j, 'paused'))),
  later: ({ ids }) => Promise.all(pick(ids).filter(j => !j.ready).map(j => halt(j, 'later'))),
  resume: ({ ids }) => { queueStopped = false; pick(ids).forEach(enqueue); pump(); },
  restart: async ({ ids }) => {
    for (const j of pick(ids)) {
      if (j.status === 'saving' || j.kind === 'local') continue;
      if (live.has(j.id)) await halt(j, 'paused');
      await dropTemp(j.id);
      Object.assign(j, { segments: [], probed: false, ready: false, status: 'queued', error: '', seconds: 0, finished: 0, finalUrl: j.url, order: Date.now() * 1000 });
      if (j.hls) Object.assign(j.hls, { next: 0, pos: 0, total: 0 });
      persist(j); touch(j);
    }
    pump();
  },
  first: ({ ids }) => { let min = Math.min(...[...jobs.values()].map(j => j.order)); pick(ids).reverse().forEach(j => { j.order = --min; persist(j); }); pump(); },
  remove: async ({ ids }) => { await Promise.all(pick(ids).map(remove)); pump(); },
  startQueue: () => { queueStopped = false; const n = [...jobs.values()].filter(j => j.status === 'later'); n.forEach(enqueue); pump(); channel.postMessage({ jobs: [], removed: [], queueStopped }); return n.length; },
  stopQueue: async () => { queueStopped = true; await Promise.all([...jobs.values()].filter(j => ['queued', 'downloading'].includes(j.status)).map(j => halt(j, 'later'))); channel.postMessage({ jobs: [], removed: [], queueStopped }); queueStopped = false; },
  relink: async ({ id, url, referrer }) => {
    const j = jobs.get(id); if (!j || j.kind === 'local') throw fail('This download has no link to refresh.');
    await relink(j, url, j.kind === 'hls' ? null : await probe(url, referrer || j.referrer), referrer); enqueue(j); pump();
  },
  tryRelink: async ({ id, probe: p, referrer }) => {
    const j = jobs.get(id); if (!j || !p.resumable || p.size !== j.size) return false;
    await relink(j, p.url, p, referrer); enqueue(j); pump(); return true;
  },
  saved: async ({ id, dlId, path }) => {
    const j = jobs.get(id); if (!j) return;
    Object.assign(j, { status: 'complete', dlId, path, finished: Date.now(), error: '', ready: false });
    persist(j); touch(j); URL.revokeObjectURL(blobs.get(id)); blobs.delete(id); await dropTemp(id); return { name: j.name, size: j.size };
  },
  saveFailed: ({ id, why }) => { const j = jobs.get(id); if (j) saveFailed(j, why); },
  settings: s => { settings = mergeSettings(s); nextFree = 0; pump(); }
};

const ready = (async () => {
  const open = indexedDB.open('strand', 1);
  open.onupgradeneeded = () => open.result.createObjectStore('jobs', { keyPath: 'id' });
  db = await req(open);
  dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('parts', { create: true });
  const s = await host('settings'); if (s?.ok) settings = mergeSettings(s.result);
  for (const j of await req(store('readonly').getAll())) {
    jobs.set(j.id, j);
    if (j.status === 'downloading' || j.status === 'queued') j.status = settings.autoResume ? 'queued' : 'paused';
    if (j.status === 'saving') { j.status = 'error'; j.ready = true; enqueue(j); }
  }
  for await (const name of dir.keys()) { const j = jobs.get(name.replace(/\.part$/, '')); if (!j || j.status === 'complete') dir.removeEntry(name).catch(() => {}); }
  pump();
})();

onmessage = async ({ data }) => {
  if (data.hid) { hostWait.get(data.hid)?.(data.reply); hostWait.delete(data.hid); return; }
  try {
    await ready;
    if (!Object.hasOwn(commands, data.cmd)) throw fail('Unknown command.');
    postMessage({ rid: data.rid, ok: true, result: await commands[data.cmd](data.args) });
  } catch (e) { postMessage({ rid: data.rid, ok: false, error: e?.message || String(e) }); }
};
