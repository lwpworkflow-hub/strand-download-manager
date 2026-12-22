import { chatOf, cleanFolder, getSettings, isHttp, hostOf, siteMatches, extOf, cleanName, guessName, mimeExt, parseHls } from './shared.js';

const session = chrome.storage.session, SELF = chrome.runtime.id;

// ---------- engine ----------
let creating;
async function ensureEngine() {
  if (!creating) {
    const open = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
    if (open.length) return;
    creating ??= chrome.offscreen.createDocument({ url: 'offscreen.html', reasons: ['WORKERS', 'BLOBS'], justification: 'Runs downloads in the background and saves the finished files.' }).finally(() => { creating = null; });
  }
  await creating;
}
async function engine(cmd, args) {
  await ensureEngine();
  const r = await chrome.runtime.sendMessage({ to: 'engine', cmd, args });
  if (!r) throw new Error('The download engine did not answer.');
  if (!r.ok) throw new Error(r.error);
  return r.result;
}

// ---------- messages ----------
const fromPages = { // allowed from our content script, which runs inside web pages
  media: async (_, sender) => ({ on: (await getSettings()).overlay, items: await mediaOf(sender.tab.id) }),
  bypass: () => { bypassUntil = Date.now() + 4000; },
  mediaFound: async ({ url }, sender) => { if (isHttp(url)) await addMedia(sender.tab.id, { url, mime: '', size: -1, page: sender.url }); },
  offerMedia: async ({ url }, sender) => { const m = (await mediaOf(sender.tab.id)).find(x => x.url === url); if (m) await openDialog(mediaToAdd(m)); }
};
const fromUs = {
  engine: ({ cmd, args }) => engine(cmd, args),
  settings: () => getSettings(),
  active: async ({ n }) => { await chrome.action.setBadgeBackgroundColor({ color: '#c8401c' }); await chrome.action.setBadgeText({ text: n ? String(n) : '' }); },
  referrer: setReferrer,
  saveFile,
  failed: async ({ name, error }) => { if ((await getSettings()).notify) notify('fail:' + Date.now(), 'Download stopped', name + '\n' + error); },
  tabMedia: ({ tabId }) => mediaOf(tabId),
  dialog: a => openDialog(a),
  offer: ({ media }) => openDialog(mediaToAdd(media)),
  grab: ({ tabId }) => grabLinks(tabId),
  saveChat,
  manager: ({ hash }) => openManager(hash),
  chromeDownload: ({ url }) => chrome.downloads.download({ url }),
  waitForLink: ({ id }) => session.set({ relink: id ? { id, until: Date.now() + 10 * 60000 } : null })
};
chrome.runtime.onMessage.addListener((msg, sender, send) => {
  if (msg?.to !== 'bg' || sender.id !== SELF) return;
  const own = sender.url?.startsWith(chrome.runtime.getURL(''));
  const table = own ? fromUs : fromPages;
  if (!Object.hasOwn(table, msg.cmd) || (!own && !sender.tab)) return;
  Promise.resolve().then(() => table[msg.cmd](msg.args || {}, sender)).then(result => send({ ok: true, result }), e => send({ ok: false, error: e?.message || String(e) }));
  return true;
});

// ---------- Referer, which many file hosts check ----------
const ruleId = h => { let n = 7; for (const c of h) n = (n * 31 + c.charCodeAt(0)) % 1000000007; return n + 1; };
async function setReferrer({ hosts, referrer }) {
  const from = new URL(referrer);
  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: hosts.map(ruleId),
    addRules: hosts.map(h => ({
      id: ruleId(h), priority: 1,
      action: { type: 'modifyHeaders', requestHeaders: [{ header: 'Referer', operation: 'set', value: h === from.hostname ? from.origin + from.pathname + from.search : from.origin + '/' }, { header: 'Origin', operation: 'remove' }] },
      condition: { initiatorDomains: [SELF], requestDomains: [h], resourceTypes: ['xmlhttprequest', 'other'] }
    }))
  });
}

// ---------- taking over Chrome's downloads ----------
let bypassUntil = 0;
chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
  decide(item).then(s => suggest(s), () => suggest());
  return true;
});
async function decide(item) {
  if (item.byExtensionId === SELF) {
    const s = (await session.get('saves')).saves?.[item.url];
    if (s?.direct) { // an image from a chat: the real type is only known now
      const ext = extOf(s.path) || mimeExt(item.mime) || extOf(item.filename) || 'png';
      await editTracked(t => { t[item.id] = { chat: true, pageUrl: s.pageUrl }; });
      return { filename: extOf(s.path) ? s.path : s.path + '.' + ext, conflictAction: 'uniquify' };
    }
    return s && { filename: s.path, conflictAction: 'uniquify' };
  }
  if (item.byExtensionId || item.incognito || Date.now() < bypassUntil) return;
  const url = item.finalUrl || item.url, st = await getSettings();
  const wait = (await session.get('relink')).relink, relinking = wait && wait.until > Date.now();
  const chat = st.chatFiles && !relinking && chatOf(item.referrer, item.url, item.finalUrl);
  if (chat && !siteMatches(hostOf((item.referrer || item.url).replace(/^blob:/, '')), st.excludeSites)) {
    const folder = chatFolder(st, chat), name = cleanName(item.filename.split(/[\\/]/).pop());
    // Large files get the full engine. Small ones and files made inside the page are saved by Chrome, then sorted and listed.
    if (st.intercept && isHttp(url) && item.fileSize >= st.minSizeKB * 1024) {
      const p = await engine('probe', { url, referrer: item.referrer, quick: true }).catch(() => null);
      if (p?.resumable && p.size === item.fileSize) {
        const add = { url: item.url, referrer: item.referrer, name, folder, probe: { ...p, name, url: item.url } };
        if (st.showDialog) await openDialog(add); else await engine('add', add);
        await discard(item.id); return;
      }
    }
    await editTracked(t => { t[item.id] = { chat: true, pageUrl: isHttp(item.referrer) ? item.referrer : '' }; });
    return { filename: folder + '/' + name, conflictAction: 'uniquify' };
  }
  if (!isHttp(url) || (!st.intercept && !relinking)) return;
  if (!relinking) {
    if ([item.url, item.finalUrl, item.referrer].some(u => siteMatches(hostOf(u), st.excludeSites))) return;
    if (item.fileSize > 0 && item.fileSize < st.minSizeKB * 1024) return;
    const known = st.categories.some(c => c.exts.split(/[\s,]+/).includes(extOf(item.filename)));
    if (!known && !st.allTypes) return;
  }
  // Ask the server first. Chrome keeps its own download unless we are sure we can do it too.
  const probe = await engine('probe', { url, referrer: item.referrer, quick: true });
  if (!probe.resumable || (item.fileSize > 0 && probe.size !== item.fileSize) || (!relinking && probe.size < st.minSizeKB * 1024)) return;
  probe.name = cleanName(item.filename.split(/[\\/]/).pop() || probe.name);
  if (relinking && await engine('tryRelink', { id: wait.id, probe, referrer: item.referrer })) { await session.set({ relink: null }); await discard(item.id); openManager(); return; }
  if (relinking && !st.intercept) return;
  const add = { url: item.url, referrer: item.referrer, name: probe.name, probe: { ...probe, url: item.url } };
  if (st.showDialog) await openDialog(add); else await engine('add', add);
  await discard(item.id);
}
async function discard(id) { await chrome.downloads.cancel(id).catch(() => {}); setTimeout(() => chrome.downloads.erase({ id }).catch(() => {}), 300); }

// ---------- saving finished files ----------
let savesLock = Promise.resolve();
const editSaves = fn => (savesLock = savesLock.then(async () => { const { saves = {} } = await session.get('saves'); fn(saves); await session.set({ saves }); }));
const editTracked = fn => (savesLock = savesLock.then(async () => { const { tracked = {} } = await session.get('tracked'); fn(tracked); await session.set({ tracked }); }));
async function saveFile({ id, url, path, saveAs }) {
  await editSaves(s => { s[url] = { id, path }; });
  await chrome.downloads.download({ url, filename: path, conflictAction: 'uniquify', saveAs });
}
chrome.downloads.onChanged.addListener(async d => {
  if (!d.state || d.state.current === 'in_progress') return;
  const [item] = await chrome.downloads.search({ id: d.id });
  await savesLock;
  const t = item && (await session.get('tracked')).tracked?.[d.id];
  if (t) {
    await editTracked(x => { delete x[d.id]; });
    if (item.byExtensionId === SELF) await editSaves(x => { delete x[item.url]; });
    const name = item.filename.split(/[\\/]/).pop();
    if (d.state.current === 'complete') await engine('track', { name, size: Math.max(item.fileSize, item.bytesReceived, 0), dlId: d.id, path: item.filename, url: item.url.slice(0, 4000), pageUrl: t.pageUrl });
    else if (item.error !== 'USER_CANCELED' && (await getSettings()).notify) notify('fail:' + d.id, 'Download stopped', (name || 'A file from the chat') + ' could not be saved. Open the chat and try again.');
    return;
  }
  if (item?.byExtensionId !== SELF) return;
  const s = (await session.get('saves')).saves?.[item.url]; if (!s) return;
  await editSaves(x => { delete x[item.url]; });
  if (d.state.current === 'complete') {
    const done = await engine('saved', { id: s.id, dlId: d.id, path: item.filename });
    if (done && (await getSettings()).notify) notify('done:' + d.id, 'Download complete', done.name);
  } else { await engine('saveFailed', { id: s.id, why: (item.error || 'cancelled').toLowerCase().replaceAll('_', ' ') }); chrome.downloads.erase({ id: d.id }); }
});
function notify(id, title, message) { chrome.notifications.create(id, { type: 'basic', iconUrl: 'icons/128.png', title, message, silent: false }); }
chrome.notifications.onClicked.addListener(id => {
  chrome.notifications.clear(id);
  if (id.startsWith('done:')) chrome.downloads.show(+id.slice(5)); else openManager();
});

// ---------- windows ----------
async function openDialog(add) {
  const key = 'add:' + crypto.randomUUID();
  await session.set({ [key]: add });
  await chrome.windows.create({ url: 'add.html#' + key, type: 'popup', width: 610, height: 590 });
}
async function openManager(hash = '') {
  const url = chrome.runtime.getURL('manager.html');
  const [c] = await chrome.runtime.getContexts({ contextTypes: ['TAB'], documentUrls: [url] }).catch(() => []);
  if (c && !hash) { await chrome.tabs.update(c.tabId, { active: true }); await chrome.windows.update(c.windowId, { focused: true }); } else await chrome.tabs.create({ url: url + hash });
}
const chatFolder = (st, chat, title) => [cleanFolder(st.rootFolder), 'AI chats', chat, title && cleanName(title, '').slice(0, 80).trim()].filter(Boolean).join('/');

// Runs inside the chat page. Relies on what things are (code blocks, images, download buttons), not on the site's class names.
function scanChat() {
  const out = [], FILE = /[^\s\/\\:*?"<>|]{1,100}\.[a-z][a-z0-9]{0,9}\b/i; let n = 0;
  const EXT = { python: 'py', py: 'py', javascript: 'js', js: 'js', jsx: 'jsx', typescript: 'ts', ts: 'ts', tsx: 'tsx', html: 'html', css: 'css', scss: 'scss', json: 'json', bash: 'sh', shell: 'sh', sh: 'sh', zsh: 'sh', powershell: 'ps1', sql: 'sql', java: 'java', kotlin: 'kt', swift: 'swift', c: 'c', cpp: 'cpp', 'c++': 'cpp', csharp: 'cs', 'c#': 'cs', go: 'go', rust: 'rs', php: 'php', ruby: 'rb', r: 'r', dart: 'dart', yaml: 'yml', yml: 'yml', toml: 'toml', xml: 'xml', svg: 'svg', markdown: 'md', md: 'md', csv: 'csv', dockerfile: 'dockerfile', latex: 'tex', mermaid: 'mmd', vue: 'vue' };
  document.querySelectorAll('pre').forEach(pre => {
    if (pre.parentElement.closest('pre')) return;
    const code = pre.querySelector('code') || pre.querySelector('[contenteditable],.cm-content') || pre;
    const text = (code.matches('.cm-content') ? code.innerText : code.textContent).replace(/\u00a0/g, ' ').replace(/\n+$/, '') + '\n';
    if (text.trim().length < 2) return;
    const cls = /(?:language|lang)-([\w+#-]+)/i.exec(code.className + ' ' + pre.className)?.[1];
    const around = [pre.innerText.split('\n')[0], pre.previousElementSibling?.innerText, pre.parentElement.firstElementChild !== pre && pre.parentElement.firstElementChild?.innerText].map(x => String(x || '').trim().split('\n')[0].toLowerCase());
    const lang = (cls || around.find(a => Object.hasOwn(EXT, a)) || '').toLowerCase();
    const hint = /^\s*(?:#|\/\/|--|;|\/\*|<!--)\s*(?:file(?:name)?:\s*)?([\w@.\/-]+\.[a-z][a-z0-9]{0,9})\s*(?:\*\/|-->)?\s*$/i.exec(text.split('\n')[0])?.[1];
    out.push({ kind: 'code', name: hint ? hint.split('/').pop() : `code-${String(++n).padStart(2, '0')}.${EXT[lang] || 'txt'}`, body: text, text: text.trim().split('\n')[0].slice(0, 120) });
  });
  let k = 0;
  const seen = new Set();
  document.querySelectorAll('img').forEach(i => {
    const u = i.currentSrc || i.src; if (i.naturalWidth < 200 || i.naturalHeight < 120 || seen.has(u)) return; seen.add(u);
    const name = /\.(png|jpe?g|webp|gif|svg)$/i.test(i.alt) ? i.alt : 'image-' + String(++k).padStart(2, '0');
    if (/^https?:/.test(u)) out.push({ kind: 'image', name, url: u, text: i.alt || '' });
    else if (/^(blob|data):/.test(u)) { i.dataset.strandId = 'i' + k; out.push({ kind: 'pageImage', mark: 'i' + k, name, text: i.alt || '' }); }
  });
  let b = 0;
  const labelOf = e => [e.innerText, e.getAttribute('aria-label'), e.title].filter(Boolean).join(' ').trim(), isDownload = e => /\bdownload\b/i.test(labelOf(e));
  const textIn = box => { const w = document.createTreeWalker(box, NodeFilter.SHOW_TEXT); while (w.nextNode()) { const m = FILE.exec(w.currentNode.data); if (m) return m[0]; } };
  document.querySelectorAll('button,[role=button],a').forEach(e => {
    const label = labelOf(e);
    if (!isDownload(e) || !e.getClientRects().length || e.closest('nav,pre') || label.length > 160) return;
    if (/^https?:/.test(e.getAttribute('href') || '')) return; // ordinary links are collected separately
    let box = e, name = FILE.exec(label.replace(/\bdownload\b/i, ''))?.[0];
    for (let up = 0; !name && up < 4 && (box = box.parentElement); up++) {
      if (box.innerText.length > 300 || [...box.querySelectorAll('button,[role=button],a')].filter(isDownload).length > 1) break; // holds other files too
      name = textIn(box);
    }
    if (!name && /\b(app|desktop|windows|mac|ios|android|extension)\b/i.test(label)) return;
    e.dataset.strandId = 'b' + ++b; out.push({ kind: 'button', mark: 'b' + b, name: name || label.slice(0, 80), text: label.replace(/\s+/g, ' ').slice(0, 120) });
  });
  return out;
}
async function saveChat({ tabId, chat, title, page, items }) {
  const folder = chatFolder(await getSettings(), chat, title), used = new Set(), failed = [];
  const unique = n => { let x = n, i = 2; while (used.has(x.toLowerCase())) x = n.replace(/(\.[^.]*)?$/, m => ` (${i++})` + m); used.add(x.toLowerCase()); return x; };
  const inPage = (func, args) => chrome.scripting.executeScript({ target: { tabId }, func, args }).then(r => r[0].result);
  for (const it of items) try {
    if (it.kind === 'code') await engine('addData', { text: it.body, name: unique(cleanName(it.name)), folder, pageUrl: page });
    else if (it.kind === 'image') {
      await editSaves(s => { s[it.url] = { path: folder + '/' + unique(cleanName(it.name)), direct: true, pageUrl: page }; });
      await chrome.downloads.download({ url: it.url });
    } else if (it.kind === 'pageImage') {
      const dataUrl = await inPage(async mark => { const i = document.querySelector(`[data-strand-id="${mark}"]`), f = await (await fetch(i.currentSrc || i.src)).blob(); return new Promise(ok => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(f); }); }, [it.mark]);
      if (!dataUrl) throw 0;
      await engine('addData', { dataUrl, name: unique(cleanName(extOf(it.name) ? it.name : it.name + '.' + (mimeExt(dataUrl.slice(5, 60)) || 'png'))), folder, pageUrl: page });
    } else if (it.kind === 'button') { // the site makes its own link; the takeover above catches the file
      if (!await inPage(mark => { const e = document.querySelector(`[data-strand-id="${mark}"]`); e?.click(); return !!e; }, [it.mark])) throw 0;
      await new Promise(r => setTimeout(r, 1200));
    }
  } catch (e) { console.warn('Chat file failed:', it.name, e); failed.push(it.name); }
  return { failed };
}
async function grabLinks(tabId) {
  const res = await chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    func: () => {
      const out = [], add = (u, t) => { try { const x = new URL(u, document.baseURI); if (/^https?:$/.test(x.protocol)) { x.hash = ''; out.push({ url: x.href, text: (t || '').trim().replace(/\s+/g, ' ').slice(0, 120) }); } } catch { /* not an address */ } };
      document.querySelectorAll('a[href],area[href]').forEach(a => add(a.href, a.textContent || a.title));
      document.querySelectorAll('img').forEach(i => i.currentSrc && add(i.currentSrc, i.alt));
      document.querySelectorAll('video,audio,source').forEach(v => (v.currentSrc || v.src) && add(v.currentSrc || v.src, v.title));
      return { page: location.href, links: out };
    }
  });
  const seen = new Map();
  for (const f of res) for (const l of f.result?.links || []) if (!seen.has(l.url)) seen.set(l.url, { ...l, referrer: f.result.page });
  const key = 'links:' + crypto.randomUUID(), tab = await chrome.tabs.get(tabId);
  const chat = chatOf(tab.url), found = chat ? (await chrome.scripting.executeScript({ target: { tabId }, func: scanChat }))[0].result || [] : [];
  const images = new Set(found.filter(f => f.kind === 'image').map(f => f.url)), links = [...seen.values()].filter(l => !images.has(l.url));
  await session.set({ [key]: { title: tab.title, tabId, chat, page: tab.url, found, links: links.slice(0, 5000) } });
  await chrome.tabs.create({ url: 'links.html#' + key });
}

// ---------- menus and shortcuts ----------
chrome.runtime.onInstalled.addListener(async ({ reason, previousVersion }) => {
  if (reason === 'update' && /^1\.[01]\./.test(previousVersion)) { // move people on the old default to the faster one
    const { settings } = await chrome.storage.local.get('settings');
    if (settings?.connections === 8) await chrome.storage.local.set({ settings: { ...settings, connections: 16 } });
  }
  chrome.contextMenus.removeAll(() => {
    const m = (id, title, contexts) => chrome.contextMenus.create({ id, title, contexts, documentUrlPatterns: ['http://*/*', 'https://*/*'] });
    m('link', 'Download link with Strand', ['link']);
    m('image', 'Download image with Strand', ['image']);
    m('media', 'Download this media with Strand', ['video', 'audio']);
    m('page', 'Grab all links on this page', ['page', 'selection', 'link']);
  });
  if (reason === 'install') openManager();
});
chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === 'page') return grabLinks(tab.id);
  const url = info.menuItemId === 'link' ? info.linkUrl : info.srcUrl;
  const ref = info.frameUrl || info.pageUrl;
  if (isHttp(url)) return openDialog({ url, referrer: ref });
  await openDialog({ note: 'This player does not expose a file address. Open Strand from the toolbar to see the videos found on this page.' });
});
chrome.commands.onCommand.addListener(c => c === 'add-url' ? openDialog({}) : openManager());

// ---------- video and audio found on pages ----------
const media = new Map();
const mediaReady = session.get(null).then(all => { for (const k in all) if (k.startsWith('media:')) media.set(+k.slice(6), all[k]); });
const mediaOf = async id => { await mediaReady; return media.get(id) || []; };
const HLS_MIME = /mpegurl/i, SKIP_HOST = /(^|\.)(youtube\.com|googlevideo\.com|youtu\.be|netflix\.com|nflxvideo\.net|spotify\.com|scdn\.co)$/;
async function addMedia(tabId, m) {
  await mediaReady;
  if (tabId < 0) return;
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab || SKIP_HOST.test(hostOf(tab.url)) || SKIP_HOST.test(hostOf(m.url))) return;
  const list = media.get(tabId) || [], old = list.find(x => x.url === m.url);
  if (old) { if (m.size > old.size) old.size = m.size; if (m.mime) old.mime = m.mime; }
  else {
    if (list.some(x => x.children?.includes(m.url))) return;
    m.hls = HLS_MIME.test(m.mime) || /\.m3u8(\?|$)/i.test(m.url); m.title = tab.title || '';
    if (!m.page || tab.url.startsWith(m.page + '/')) m.page = tab.url; // Chrome only reports the site, the tab knows the page
    list.push(m); if (list.length > 40) list.shift(); media.set(tabId, list);
    if (m.hls) try { // hide the per-quality playlists that belong to a main one
      const p = parseHls(await (await fetch(m.url, { credentials: 'include' })).text(), m.url);
      if (p.master) { m.children = p.children; for (let i = list.length; i--;) if (m.children.includes(list[i].url)) list.splice(i, 1); }
    } catch { /* unreadable now; the engine will report it if chosen */ }
  }
  await session.set({ ['media:' + tabId]: list });
  chrome.action.setTitle({ tabId, title: `Strand: ${list.length} media file${list.length === 1 ? '' : 's'} found on this page` }).catch(() => {});
}
function forgetMedia(tabId) { media.delete(tabId); session.remove('media:' + tabId); }
function mediaToAdd(m) {
  const ext = m.hls ? 'mp4' : extOf(guessName(m.url, '', m.mime)) || mimeExt(m.mime) || 'mp4';
  const title = cleanName(m.title, '').replace(/\.[a-z0-9]{2,4}$/i, '');
  return { url: m.url, referrer: m.page, kind: m.hls ? 'hls' : 'file', name: (title || 'video') + '.' + ext };
}
chrome.webRequest.onResponseStarted.addListener(d => {
  if (d.tabId < 0) return;
  if (d.type === 'main_frame') { forgetMedia(d.tabId); if (!/^(video|audio)\//.test(header(d, 'content-type'))) return; }
  if (d.statusCode !== 200 && d.statusCode !== 206) return;
  const mime = header(d, 'content-type').split(';')[0].trim().toLowerCase(), path = d.url.split(/[?#]/)[0];
  const hls = HLS_MIME.test(mime) || /\.m3u8$/i.test(path);
  if (!hls) {
    if (!/^(video|audio)\//.test(mime) || mime === 'video/mp2t' || /\.(ts|m4s|m4f|cmfv|cmfa)$/i.test(path)) return;
  }
  const size = +(/\/(\d+)$/.exec(header(d, 'content-range'))?.[1] || (d.statusCode === 200 && header(d, 'content-length')) || -1);
  if (!hls && size >= 0 && size < 200 * 1024) return;
  addMedia(d.tabId, { url: d.url, mime, size, page: d.documentUrl || d.initiator });
}, { urls: ['http://*/*', 'https://*/*'], types: ['main_frame', 'media', 'xmlhttprequest', 'object', 'other'] }, ['responseHeaders']);
const header = (d, n) => d.responseHeaders?.find(h => h.name.toLowerCase() === n)?.value || '';
chrome.tabs.onRemoved.addListener(forgetMedia);

// ---------- scheduler ----------
const at = (hhmm, day) => { const [h, m] = hhmm.split(':').map(Number), d = new Date(day); d.setHours(h, m, 0, 0); return d; };
function nextTime(hhmm, days) {
  for (let i = 0; i < 9; i++) { const day = new Date(); day.setDate(day.getDate() + i); const t = at(hhmm, day); if (t > Date.now() && (!days || days.includes(t.getDay()))) return +t; }
}
function inWindow(s) { // a window may run past midnight; it belongs to the day it starts on
  for (const back of [0, 1]) {
    const day = new Date(); day.setDate(day.getDate() - back);
    const a = at(s.start, day); if (!s.days.includes(a.getDay())) continue;
    let b = at(s.stopOn ? s.stop : '23:59', day); if (b <= a) b = new Date(+b + 86400000);
    if (Date.now() >= a && Date.now() < b) return true;
  }
  return false;
}
async function arm() {
  await chrome.alarms.clear('start'); await chrome.alarms.clear('stop');
  const { scheduler: s } = await getSettings(); if (!s.on || !s.days.length) return;
  chrome.alarms.create('start', { when: nextTime(s.start, s.days) });
  if (s.stopOn) chrome.alarms.create('stop', { when: nextTime(s.stop) });
}
chrome.alarms.onAlarm.addListener(async a => {
  const { scheduler: s } = await getSettings();
  if (s.on && a.name === 'start' && inWindow(s)) await engine('startQueue');
  if (s.on && a.name === 'stop' && !inWindow(s)) await engine('stopQueue');
  await arm();
});
chrome.storage.onChanged.addListener(async (c, area) => {
  if (area !== 'local' || !c.settings) return;
  await engine('settings', c.settings.newValue);
  if (JSON.stringify(c.settings.oldValue?.scheduler) !== JSON.stringify(c.settings.newValue?.scheduler)) await arm();
});
chrome.runtime.onStartup.addListener(async () => {
  await ensureEngine(); await arm();
  const { scheduler: s } = await getSettings(); if (s.on && inWindow(s)) await engine('startQueue');
});
