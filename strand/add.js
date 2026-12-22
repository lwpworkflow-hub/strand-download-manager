import { bg, engine, getSettings, parseUrlList, fmtBytes, fmtTime, categoryFor, OTHER, isHttp, cleanName, extOf } from './shared.js';
import { $, el } from './ui.js';
const key = decodeURIComponent(location.hash.slice(1)), st = await getSettings();
const given = key ? (await chrome.storage.session.get(key))[key] || {} : {};
if (key) chrome.storage.session.remove(key);
const cats = [...st.categories, OTHER];
$('#cat').append(el('option', { value: '' }, 'Automatic'), ...cats.map(c => el('option', { value: c.id }, c.name)));
for (const n of [1, 2, 4, 6, 8, 12, 16, 24, 32]) $('#conn').append(el('option', { value: n, selected: n === st.connections }, String(n)));
if (!$('#conn').value) $('#conn').value = 8;
$('#folder').value = given.folder || '';
const facts = (t, bad) => { $('#facts').textContent = t; $('#facts').className = bad ? 'bad' : 'soft'; };
let urls = [], probe = null, kind = 'file', variants = [], turn = 0, blocked = false, typedName = false;

async function check() {
  const mine = ++turn; urls = parseUrlList($('#url').value); probe = null; variants = []; blocked = false; kind = 'file';
  const single = urls.length === 1, original = single && urls[0] === given.url;
  $('#one').hidden = !single; $('#one').style.display = single ? 'grid' : 'none'; $('#qBox').hidden = true; $('#chrome').hidden = !(single && given.probe && original);
  for (const b of ['#now', '#later']) $(b).disabled = !urls.length;
  if (!urls.length) return facts(given.note || ($('#url').value.trim() ? 'That is not an http or https address.' : 'Paste a link to check the file.'), !!$('#url').value.trim());
  if (!single) return facts(`${urls.length} files will be added.`);
  const url = urls[0], referrer = original ? given.referrer : '';
  if (!typedName) $('#name').value = original && given.name || '';
  facts('Checking the file…');
  try {
    if ((original && given.kind === 'hls') || /\.m3u8(\?|$)/i.test(url)) {
      kind = 'hls'; const i = await engine('hlsInfo', { url, referrer }); if (mine !== turn) return;
      if (!$('#name').value) $('#name').value = 'video.mp4';
      if (i.encrypted || i.live) { blocked = true; $('#now').disabled = $('#later').disabled = true; return facts(i.encrypted ? 'This video is encrypted, so it cannot be downloaded.' : 'This is a live stream. Only finished videos can be downloaded.', true); }
      variants = i.variants;
      if (variants.length) { $('#quality').replaceChildren(...variants.map((v, n) => el('option', { value: n }, v.label))); $('#qBox').hidden = false; }
      return facts('Streamed video' + (i.duration ? ', ' + fmtTime(i.duration) : '') + '. The pieces are joined into one file.' + (variants.some(v => v.audioUrl) ? ' This site keeps sound separate, so you will get a second file with the audio.' : ''));
    }
    const p = original && given.probe || await engine('probe', { url, referrer }); if (mine !== turn) return;
    probe = p; if (!$('#name').value) $('#name').value = p.name;
    facts(`${fmtBytes(p.size) === 'Unknown' ? 'Unknown size' : fmtBytes(p.size)}. ` + (p.resumable ? 'Can be paused and resumed.' : 'This server allows one connection only, and a pause means starting over.') + (p.mime === 'text/html' ? ' This link leads to a web page, not a file.' : ''));
  } catch (e) { if (mine === turn) facts(e.message, true); }
}
async function submit(start) {
  if (!urls.length || blocked) return;
  const common = { start, connections: +$('#conn').value, folder: $('#folder').value.trim(), category: $('#cat').value };
  try {
    if (urls.length > 1) await engine('addMany', { items: urls.map(url => ({ ...common, url })) });
    else {
      const url = urls[0], original = url === given.url, name = cleanName($('#name').value, ''), v = variants[+$('#quality').value || 0];
      const a = { ...common, url, name, kind, referrer: original ? given.referrer : '', probe: probe && { ...probe, url }, saveAs: $('#saveAs').checked, variant: v?.url };
      if (!a.category && kind !== 'hls' && name) a.category = categoryFor(name, st).id;
      await engine('add', a);
      if (v?.audioUrl) await engine('add', { ...a, variant: v.audioUrl, category: a.category || 'music', name: name.replace(new RegExp('\\.' + extOf(name) + '$'), '') + ' (audio).mp4' });
    }
    await bg('manager', {}); close();
  } catch (e) { facts(e.message, true); }
}
$('#f').onsubmit = e => { e.preventDefault(); submit('now'); };
$('#later').onclick = () => submit('later');
$('#cancel').onclick = () => close();
$('#chrome').onclick = async () => { await bg('chromeDownload', { url: given.url }); close(); };
$('#name').oninput = () => { typedName = true; };
let t; $('#url').oninput = () => { clearTimeout(t); t = setTimeout(check, 350); };
$('#url').onkeydown = e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); submit('now'); } };
addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
if (given.url) $('#url').value = given.url;
else try { const c = (await navigator.clipboard.readText()).trim(); if (isHttp(c) && !/\s/.test(c)) $('#url').value = c; } catch { /* clipboard not available */ }
check();
