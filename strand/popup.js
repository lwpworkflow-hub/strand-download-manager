import { chatOf, bg, engine, getSettings, fmtBytes, guessName, isHttp } from './shared.js';
import { $, el, drawStrand, percent, STATUS, sizeText } from './ui.js';
const say = e => { $('#msg').textContent = e.message || e; $('#msg').hidden = false; };
const act = fn => async () => { try { await fn(); } catch (e) { say(e); } };
const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
const jobs = new Map(), rows = new Map(), SHOW = ['downloading', 'queued', 'saving', 'paused', 'error'];
$('#add').onclick = act(async () => { await bg('dialog', {}); close(); });
$('#open').onclick = act(async () => { await bg('manager', {}); close(); });
$('#grab').disabled = !isHttp(tab?.url);
if (chatOf(tab?.url)) $('#grab').textContent = 'Get files from this chat';
$('#grab').onclick = act(async () => { await bg('grab', { tabId: tab.id }); close(); });

const s = await getSettings();
const put = async c => chrome.storage.local.set({ settings: { ...await getSettings(), ...c } });
$('#intercept').checked = s.intercept; $('#intercept').onchange = e => put({ intercept: e.target.checked });
$('#limit').checked = s.limitOn; $('#limitText').textContent = `Limit speed to ${fmtBytes(s.limitKB * 1024)}/s`; $('#limit').onchange = e => put({ limitOn: e.target.checked });

const media = tab ? await bg('tabMedia', { tabId: tab.id }) : [];
$('#media').replaceChildren(...(media.length ? media.map(m => el('button', { className: 'media', title: m.url, onclick: act(async () => { await bg('offer', { media: m }); close(); }) },
  el('span', { className: 'grow cut' }, guessName(m.url, '', m.mime)), el('span', { className: 'soft small' }, m.hls ? 'Stream' : m.size > 0 ? fmtBytes(m.size) : ''))) :
  [el('p', { className: 'soft small' }, 'Nothing found yet. Start a video and open this again.')]));

function draw() {
  const list = [...jobs.values()].filter(j => SHOW.includes(j.status)).sort((a, b) => SHOW.indexOf(a.status) - SHOW.indexOf(b.status) || b.created - a.created).slice(0, 12);
  for (const [id, r] of rows) if (!list.some(j => j.id === id)) { r.root.remove(); rows.delete(id); }
  $('#jobs .empty')?.remove();
  if (!list.length) $('#jobs').append(el('p', { className: 'soft small empty' }, 'No downloads running.'));
  for (const j of list) {
    let r = rows.get(j.id);
    if (!r) {
      r = { name: el('span', { className: 'grow cut' }), btn: el('button'), cv: el('canvas', { className: 'strand' }), info: el('span', { className: 'soft small' }) };
      r.root = el('div', { className: 'job' }, el('div', { className: 'row' }, r.name, r.btn), r.cv, r.info);
      $('#jobs').append(r.root); rows.set(j.id, r);
    }
    const running = ['downloading', 'queued'].includes(j.status);
    r.name.textContent = r.name.title = j.name; r.btn.textContent = running ? 'Pause' : 'Resume'; r.btn.disabled = j.status === 'saving';
    r.btn.onclick = act(() => engine(running ? 'pause' : 'resume', { ids: [j.id] }));
    r.info.textContent = j.status === 'downloading' ? `${Math.floor(percent(j))}%, ${fmtBytes(j.speed)}/s` : j.status === 'error' ? j.error : [STATUS[j.status], sizeText(j)].filter(Boolean).join(', ');
    drawStrand(r.cv, j);
  }
}
new BroadcastChannel('strand').onmessage = ({ data }) => { data.jobs.forEach(j => jobs.set(j.id, j)); data.removed.forEach(id => jobs.delete(id)); draw(); };
try { (await engine('list')).jobs.forEach(j => jobs.set(j.id, j)); } catch (e) { say(e); }
draw();
