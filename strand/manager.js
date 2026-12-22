import { bg, engine, getSettings, fmtBytes, fmtTime, OTHER, parseUrlList, cleanFolder } from './shared.js';
import { $, el, drawStrand, percent, timeLeft, sizeText, STATUS } from './ui.js';
let st = await getSettings(), filter = 'all', anchor = null, detailId = null;
const jobs = new Map(), rows = new Map(), picked = new Set();
let toastT; const toast = m => { $('#toast').textContent = m; $('#toast').hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { $('#toast').hidden = true; }, 5000); };
const act = fn => async (...a) => { try { await fn(...a); } catch (e) { toast(e.message || String(e)); } };
const ask = (title, text, yes) => new Promise(ok => { $('#askT').textContent = title; $('#askP').textContent = text; $('#askY').textContent = yes; const d = $('#ask'); d.returnValue = 'no'; d.onclose = () => ok(d.returnValue === 'yes'); d.showModal(); });

const ACTIVE = ['downloading', 'queued', 'saving'];
const FILTERS = [['all', 'All', () => true], ['active', 'Active', j => ACTIVE.includes(j.status)], ['paused', 'Paused', j => j.status === 'paused'], ['later', 'Scheduled', j => j.status === 'later'], ['error', 'Stopped', j => j.status === 'error'], ['complete', 'Complete', j => j.status === 'complete']];
const filters = () => [...FILTERS, ...[...st.categories, OTHER].map(c => ['c:' + c.id, c.name, j => (j.category || 'other') === c.id])];
function shown() {
  const f = filters().find(x => x[0] === filter) || FILTERS[0], q = $('#search').value.toLowerCase();
  return [...jobs.values()].filter(j => f[2](j) && (!q || (j.name + ' ' + j.url).toLowerCase().includes(q))).sort((a, b) => b.created - a.created);
}
function drawNav() {
  const all = [...jobs.values()], make = ([id, name, fn]) => el('button', { ariaCurrent: String(id === filter), onclick: () => { filter = id; picked.clear(); draw(); } }, name, el('span', { className: 'soft' }, String(all.filter(fn).length || '')));
  const f = filters(), had = document.activeElement?.closest('#nav') ? [...$('#nav').querySelectorAll('button')].indexOf(document.activeElement) : -1;
  $('#nav').replaceChildren(...f.slice(0, 6).map(make), el('h3', {}, 'Categories'), ...f.slice(6).map(make));
  if (had >= 0) $('#nav').querySelectorAll('button')[had]?.focus();
}
function row(j) {
  let r = rows.get(j.id);
  if (!r) {
    r = { name: el('div', { className: 'name cut' }), sub: el('div', { className: 'soft small cut' }), cv: el('canvas', { className: 'strand' }), state: el('div', { className: 'small cut' }), speed: el('td'), left: el('td'), added: el('td', { className: 'soft' }) };
    r.tr = el('tr', { tabIndex: 0 }, el('td', {}, r.name, r.sub), el('td', {}, r.cv, r.state), r.speed, r.left, r.added);
    r.tr.onclick = e => select(j.id, e); r.tr.ondblclick = act(() => open(jobs.get(j.id)));
    r.tr.onkeydown = e => {
      if (e.key === 'Enter') act(() => open(jobs.get(j.id)))();
      if (e.key === ' ') { e.preventDefault(); select(j.id, e); }
      const to = e.key === 'ArrowDown' ? r.tr.nextElementSibling : e.key === 'ArrowUp' ? r.tr.previousElementSibling : null;
      if (to) { e.preventDefault(); to.focus(); to.click(); }
    };
    rows.set(j.id, r);
  }
  r.name.textContent = r.name.title = j.name;
  r.sub.textContent = sizeText(j) || new URL(j.url).hostname;
  const pc = percent(j);
  r.state.textContent = j.status === 'error' ? j.error : j.status === 'complete' ? 'Complete' : `${STATUS[j.status]}${pc > 0 ? ', ' + (pc < 99.95 ? pc.toFixed(1) : '100') + '%' : ''}`;
  r.state.title = j.error || ''; r.state.className = 'small cut' + (j.status === 'error' ? ' bad' : ' soft');
  r.speed.textContent = j.status === 'downloading' ? fmtBytes(j.speed) + '/s' : ''; r.left.textContent = timeLeft(j);
  const d = new Date(j.created); r.added.textContent = d.toDateString() === new Date().toDateString() ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString();
  r.tr.ariaSelected = String(picked.has(j.id));
  return r;
}
function select(id, e) {
  const ids = shown().map(j => j.id);
  if (e?.shiftKey && anchor) { const [a, b] = [ids.indexOf(anchor), ids.indexOf(id)].sort((x, y) => x - y); picked.clear(); ids.slice(Math.max(a, 0), b + 1).forEach(i => picked.add(i)); }
  else if (e?.ctrlKey || e?.metaKey) { picked.has(id) ? picked.delete(id) : picked.add(id); anchor = id; }
  else { picked.clear(); picked.add(id); anchor = id; }
  draw();
}
const chosen = () => [...picked].map(i => jobs.get(i)).filter(Boolean);
function draw() {
  drawNav();
  const list = shown(), body = $('#rows'), keep = new Set(list.map(j => j.id));
  for (const [id, r] of rows) if (!keep.has(id)) { r.tr.remove(); if (!jobs.has(id)) rows.delete(id); }
  list.forEach((j, i) => { const r = row(j); if (body.children[i] !== r.tr) body.insertBefore(r.tr, body.children[i] || null); drawStrand(r.cv, j); });
  $('#empty').hidden = !!list.length; $('#list table').hidden = !list.length;
  if (!list.length) { $('#empty h2').textContent = jobs.size ? 'Nothing here' : 'No downloads yet'; $('#empty p').textContent = jobs.size ? 'No download matches this view.' : 'Click a file in Chrome and Strand picks it up, or choose Add download and paste a link.'; }
  const c = chosen(), has = s => c.some(j => s.includes(j.status));
  $('#resume').disabled = !has(['paused', 'later', 'error']); $('#pause').disabled = !has(['downloading', 'queued']); $('#later').disabled = !has(['downloading', 'queued', 'paused', 'error']); $('#remove').disabled = !c.length;
  $('#qstart').disabled = ![...jobs.values()].some(j => j.status === 'later'); $('#qstop').disabled = ![...jobs.values()].some(j => ['downloading', 'queued'].includes(j.status));
  drawDetail(c.length === 1 ? c[0] : null);
}
let d = null;
function drawDetail(j) {
  $('#detail').hidden = !j; if (!j) { detailId = null; return; }
  const kind = j.id + j.status;
  if (detailId !== kind) {
    detailId = kind; const one = { ids: [j.id] };
    const b = (t, fn) => el('button', { onclick: act(fn) }, t);
    d = { cv: el('canvas', { className: 'strand' }), facts: el('div', { id: 'facts' }), err: el('p', { className: 'bad' }) };
    $('#detail').replaceChildren(el('h2', { className: 'cut', title: j.name }, j.name), d.cv, d.err, d.facts, el('p', { className: 'soft small', style: 'overflow-wrap:anywhere' }, j.url),
      el('div', { className: 'row' },
        ...(j.status === 'complete' ? [b('Open file', () => open(j)), b('Show in folder', () => chrome.downloads.show(j.dlId))] : j.kind === 'local' ? [] : [b('Refresh link', () => askRelink(j)), j.status === 'queued' ? b('Download next', () => engine('first', one)) : null]),
        j.kind === 'local' ? null : b('Start over', async () => { if (!['complete', 'error'].includes(j.status) && !await ask('Start over?', 'The part already downloaded will be thrown away.', 'Start over')) return; await engine('restart', one); }),
        j.kind === 'local' ? null : b('Copy link', async () => { await navigator.clipboard.writeText(j.url); toast('Link copied'); }), j.pageUrl ? b('Open page', () => chrome.tabs.create({ url: j.pageUrl })) : null));
  }
  d.err.textContent = j.error; d.err.hidden = !j.error;
  const f = [['Status', STATUS[j.status]], ['Size', sizeText(j) || 'Unknown'], ['Average speed', j.seconds ? fmtBytes(j.received / j.seconds) + '/s' : ''], ['Time spent', j.seconds ? fmtTime(j.seconds) : ''],
    ['Connections', j.status === 'downloading' ? `${j.active} of ${j.connections}` : String(j.connections)], ['Can resume', j.kind === 'local' ? '' : j.kind === 'hls' || j.resumable ? 'Yes' : j.size < 0 && !j.received ? 'Not checked yet' : 'No'], ['Saved as', j.path || '']].filter(x => x[1]);
  d.facts.replaceChildren(...f.map(([a, v]) => el('div', {}, el('span', {}, a), el('span', { className: 'cut', title: v }, v))));
  drawStrand(d.cv, j);
}
async function open(j) {
  if (j.status !== 'complete') return;
  const [x] = await chrome.downloads.search({ id: j.dlId }); if (!x || x.exists === false) throw new Error('The file was moved or deleted.');
  await chrome.downloads.open(j.dlId);
}
let relinkJob;
function askRelink(j) { relinkJob = j; $('#newUrl').value = ''; $('#relinkMsg').textContent = ''; $('#openPage').hidden = !j.pageUrl; $('#relink').showModal(); }
$('#useUrl').onclick = async () => { try { await engine('relink', { id: relinkJob.id, url: $('#newUrl').value.trim() }); $('#relink').close(); } catch (e) { $('#relinkMsg').textContent = e.message; } };
$('#openPage').onclick = act(async () => { await engine('pause', { ids: [relinkJob.id] }); await bg('waitForLink', { id: relinkJob.id }); $('#relink').close(); await chrome.tabs.create({ url: relinkJob.pageUrl }); });

const ids = () => ({ ids: [...picked] });
$('#add').onclick = act(() => bg('dialog', {}));
$('#resume').onclick = act(() => engine('resume', ids())); $('#pause').onclick = act(() => engine('pause', ids())); $('#later').onclick = act(() => engine('later', ids()));
$('#remove').onclick = act(async () => {
  const c = chosen(), part = c.filter(j => j.status !== 'complete' && j.received > 0).length;
  if (part && !await ask('Remove from the list?', `${part} unfinished download${part === 1 ? '' : 's'} will lose the part already downloaded. Finished files stay on your computer.`, 'Remove')) return;
  await engine('remove', { ids: c.map(j => j.id) }); picked.clear();
});
$('#qstart').onclick = act(() => engine('startQueue')); $('#qstop').onclick = act(() => engine('stopQueue'));
$('#search').oninput = draw;
addEventListener('keydown', e => {
  if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName) || document.querySelector('dialog[open]')) return;
  if (e.key === 'Delete' && picked.size) $('#remove').click();
  if ((e.ctrlKey || e.metaKey) && e.key === 'a') { e.preventDefault(); shown().forEach(j => picked.add(j.id)); draw(); }
});
addEventListener('resize', draw);
matchMedia('(prefers-color-scheme:dark)').addEventListener('change', draw);

// ---------- settings ----------
const F = $('#sf').elements, plain = ['intercept', 'showDialog', 'allTypes', 'overlay', 'chatFiles', 'limitOn', 'useCategoryFolders', 'notify', 'autoResume'], nums = ['minSizeKB', 'connections', 'maxActive', 'retries', 'limitKB'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
$('#days').append(...DAYS.map((n, i) => el('label', { className: 'check' }, el('input', { type: 'checkbox', value: i }), el('span', {}, n))));
const catRow = c => { const r = el('div', { className: 'cat' }, el('input', { value: c.name, ariaLabel: 'Category name', placeholder: 'Name' }), el('input', { value: c.folder, ariaLabel: 'Folder', placeholder: 'Folder' }), el('input', { value: c.exts, ariaLabel: 'File types', placeholder: 'zip rar', spellcheck: false })); r.dataset.id = c.id; return r; };
async function openSettings() {
  st = await getSettings(); plain.forEach(k => { F[k].checked = st[k]; }); nums.forEach(k => { F[k].value = st[k]; });
  F.excludeSites.value = st.excludeSites.join('\n'); F.rootFolder.value = st.rootFolder;
  F.s_on.checked = st.scheduler.on; F.s_stopOn.checked = st.scheduler.stopOn; F.s_start.value = st.scheduler.start; F.s_stop.value = st.scheduler.stop;
  $('#days').querySelectorAll('input').forEach(i => { i.checked = st.scheduler.days.includes(+i.value); });
  $('#cats').replaceChildren(...st.categories.map(catRow)); $('#settings').returnValue = ''; $('#settings').showModal(); $('#settings').scrollTop = 0;
}
$('#prefs').onclick = act(openSettings); $('#closeS').onclick = () => $('#settings').close('');
$('#addCat').onclick = () => { const r = catRow({ id: crypto.randomUUID(), name: '', folder: '', exts: '' }); $('#cats').append(r); r.firstChild.focus(); };
$('#settings').onclose = act(async () => {
  if ($('#settings').returnValue !== 'save') return;
  const s = { ...st }; plain.forEach(k => { s[k] = F[k].checked; }); nums.forEach(k => { s[k] = +F[k].value; });
  s.excludeSites = F.excludeSites.value.split(/[\s,]+/).map(x => x.replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0].toLowerCase()).filter(Boolean);
  s.rootFolder = cleanFolder(F.rootFolder.value);
  s.scheduler = { on: F.s_on.checked, stopOn: F.s_stopOn.checked, start: F.s_start.value, stop: F.s_stop.value, days: [...$('#days').querySelectorAll('input:checked')].map(i => +i.value) };
  s.categories = [...$('#cats').children].map(r => { const [n, f, e] = [...r.children].map(i => i.value.trim()); return { id: r.dataset.id, name: n, folder: cleanFolder(f || n), exts: e.toLowerCase().replace(/[.,;]+/g, ' ').trim().replace(/\s+/g, ' ') }; }).filter(c => c.name);
  await chrome.storage.local.set({ settings: s }); st = s; draw(); toast('Settings saved');
});
$('#export').onclick = () => { const a = el('a', { href: URL.createObjectURL(new Blob([[...jobs.values()].map(j => j.url).join('\r\n')], { type: 'text/plain' })), download: 'strand-links.txt' }); a.click(); };
$('#import').onclick = () => $('#file').click();
$('#file').onchange = act(async e => { const u = parseUrlList(await e.target.files[0].text()); e.target.value = ''; if (!u.length) throw new Error('No links were found in that file.'); const r = await engine('addMany', { items: u.map(url => ({ url, start: 'later' })) }); $('#settings').close(''); toast(`${r.added} links added to the schedule`); });

let frame; const later = () => { frame ??= requestAnimationFrame(() => { frame = null; draw(); }); };
new BroadcastChannel('strand').onmessage = ({ data }) => { data.jobs.forEach(j => jobs.set(j.id, j)); data.removed.forEach(id => { jobs.delete(id); picked.delete(id); }); later(); };
await act(async () => (await engine('list')).jobs.forEach(j => jobs.set(j.id, j)))();
draw();
if (location.hash === '#settings') openSettings();
