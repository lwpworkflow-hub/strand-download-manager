import { bg, engine, getSettings, categoryFor, guessName, extOf } from './shared.js';
import { $, el } from './ui.js';
const key = decodeURIComponent(location.hash.slice(1)), st = await getSettings();
const data = (await chrome.storage.session.get(key))[key] || { title: 'This list has expired. Grab the page again.', links: [] };
$('#title').textContent = data.title;
const images = /^(jpe?g|png|gif|webp|svg|bmp|avif|tiff?)$/;
const KIND = { code: 'Code block', image: 'Image', pageImage: 'Image', button: 'Download button on the page' };
const items = [...(data.found || []).map(f => ({ ...f, cat: 'chat', src: f.url, url: KIND[f.kind], on: f.kind !== 'button' })), ...data.links.map(l => { const name = guessName(l.url); return { ...l, name, cat: images.test(extOf(name)) ? 'images' : categoryFor(name, st).id, on: false }; })];
const kinds = [...(data.chat ? [['chat', 'Files in this chat']] : []), ['files', 'All known files'], ...st.categories.map(c => [c.id, c.name]), ['images', 'Images'], ['any', 'Every link']];
const test = { files: i => !['other', 'images', 'chat'].includes(i.cat), any: () => true };
const match = (i, k) => (test[k] || (x => x.cat === k))(i);
$('#type').append(...kinds.map(([v, t]) => el('option', { value: v }, `${t} (${items.filter(i => match(i, v)).length})`)));
if (data.chat) $('#tip').hidden = false;
else if (!items.some(test.files)) $('#type').value = 'any';
let shown = [];
function count() { const n = items.filter(i => i.on).length; $('#count').textContent = `${n} selected, ${shown.length} shown`; $('#go').disabled = $('#later').disabled = !n; $('#go').textContent = n ? `Download ${n} file${n === 1 ? '' : 's'}` : 'Download'; }
function draw() {
  const q = $('#filter').value.toLowerCase(); shown = items.filter(i => match(i, $('#type').value) && (!q || (i.name + i.url + i.text).toLowerCase().includes(q)));
  $('#rows').replaceChildren(...shown.map(i => el('tr', {}, el('td', {}, i.box = el('input', { type: 'checkbox', checked: i.on, ariaLabel: i.name, onchange: e => { i.on = e.target.checked; count(); } })), el('td', { className: 'cut', title: i.name }, i.name), el('td', { className: 'cut soft', title: i.url }, i.url), el('td', { className: 'cut' }, i.text))));
  $('#empty').hidden = !!shown.length; count();
}
$('#type').onchange = $('#filter').oninput = draw;
$('#all').onclick = () => { shown.forEach(i => { i.on = true; }); draw(); };
$('#none').onclick = () => { items.forEach(i => { i.on = false; }); draw(); };
const send = start => async () => { try {
  const on = items.filter(i => i.on), chat = on.filter(i => i.kind), links = on.filter(i => !i.kind);
  $('#go').disabled = $('#later').disabled = true;
  if (links.length) await engine('addMany', { items: links.map(i => ({ url: i.url, referrer: i.referrer, start })) });
  if (chat.length) {
    const title = data.title.replace(/\s*[-|–]\s*(ChatGPT|Claude|Gemini|Copilot)$/i, '').replace(/^(ChatGPT|Claude|Gemini|Copilot)\s*[-|–]\s*/i, '');
    const r = await bg('saveChat', { tabId: data.tabId, chat: data.chat, title, page: data.page, items: chat.map(({ box, ...i }) => ({ ...i, url: i.src })) });
    if (r.failed.length) { count(); $('#count').textContent = `Could not get: ${r.failed.join(', ')}. Reload the chat and try again.`; return; }
  }
  await bg('manager', {}); count();
} catch (e) { $('#count').textContent = e.message; } };
$('#go').onclick = send('now'); $('#later').onclick = send('later');
draw();
