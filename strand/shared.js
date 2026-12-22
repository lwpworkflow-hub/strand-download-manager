// Helpers and defaults used by every part of the extension.
export const DEFAULTS = {
  intercept: true,          // take over downloads that Chrome starts
  allTypes: false,          // take over every file type, not only the ones listed in categories
  showDialog: true,         // ask before starting a taken-over download
  minSizeKB: 512,
  excludeSites: [],
  chatFiles: true,          // sort and list every file from AI chat sites
  overlay: true,            // button on videos
  connections: 16,
  maxActive: 3,
  retries: 8,
  limitOn: false,
  limitKB: 1024,
  autoResume: true,
  notify: true,
  rootFolder: '',           // subfolder of Chrome's Downloads folder
  useCategoryFolders: true,
  scheduler: { on: false, start: '02:00', stopOn: true, stop: '07:00', days: [0, 1, 2, 3, 4, 5, 6] },
  categories: [
    { id: 'archives', name: 'Archives', folder: 'Archives', exts: 'zip rar 7z tar gz tgz bz2 xz zst iso img cab' },
    { id: 'documents', name: 'Documents', folder: 'Documents', exts: 'pdf doc docx xls xlsx ppt pptx odt ods odp epub mobi csv' },
    { id: 'music', name: 'Music', folder: 'Music', exts: 'mp3 m4a aac flac wav ogg oga opus wma aif aiff' },
    { id: 'video', name: 'Video', folder: 'Video', exts: 'mp4 mkv webm avi mov wmv flv m4v mpg mpeg 3gp ts ogv' },
    { id: 'programs', name: 'Programs', folder: 'Programs', exts: 'exe msi msix dmg pkg deb rpm appimage apk jar bin' }
  ]
};
export const OTHER = { id: 'other', name: 'Other', folder: 'Other', exts: '' };

export function mergeSettings(saved = {}) {
  return { ...structuredClone(DEFAULTS), ...saved, scheduler: { ...DEFAULTS.scheduler, ...(saved.scheduler || {}) } };
}
export async function getSettings() {
  return mergeSettings((await chrome.storage.local.get('settings')).settings);
}

// AI chat sites, with the separate addresses they serve files from.
const CHATS = [
  ['ChatGPT', ['chatgpt.com', 'chat.openai.com', 'oaiusercontent.com']],
  ['Claude', ['claude.ai', 'claudeusercontent.com']],
  ['Gemini', ['gemini.google.com']],
  ['Copilot', ['copilot.microsoft.com']]
];
export function chatOf(...urls) {
  for (const u of urls) { const h = hostOf(String(u || '').replace(/^blob:/, '')); const c = h && CHATS.find(x => siteMatches(h, x[1])); if (c) return c[0]; }
  return '';
}
export const isHttp = u => /^https?:\/\//i.test(u || '');
export const hostOf = u => { try { return new URL(u).hostname; } catch { return ''; } };
export const extOf = n => (/\.([a-z0-9]{1,10})$/i.exec(n || '')?.[1] || '').toLowerCase();
export const siteMatches = (host, list) => list.some(s => s && (host === s || host.endsWith('.' + s)));

export function categoryFor(name, settings) {
  const e = extOf(name);
  return settings.categories.find(c => c.exts.split(/[\s,]+/).includes(e) && e) || OTHER;
}

// Make a name that is safe on Windows, macOS and Linux.
export function cleanName(name, fallback = 'download') {
  let n = String(name || '').replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/[<>:"/\\|?*]/g, '_').replace(/\s+/g, ' ').trim().replace(/^\.+/, '').replace(/[. ]+$/, '');
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(n)) n = '_' + n;
  if (n.length > 180) { const e = extOf(n); n = n.slice(0, 170 - e.length) + (e ? '.' + e : ''); }
  return n || fallback;
}
export function cleanFolder(path) {
  return String(path || '').split(/[\\/]+/).map(p => p.trim()).filter(p => p && p !== '.' && p !== '..').map(p => cleanName(p, '')).filter(Boolean).join('/');
}

const MIME_EXT = {
  'video/mp4': 'mp4', 'video/webm': 'webm', 'video/x-matroska': 'mkv', 'video/quicktime': 'mov', 'video/x-flv': 'flv', 'video/ogg': 'ogv',
  'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/aac': 'aac', 'audio/ogg': 'ogg', 'audio/wav': 'wav', 'audio/flac': 'flac', 'audio/webm': 'webm',
  'application/pdf': 'pdf', 'application/zip': 'zip', 'application/x-7z-compressed': '7z', 'application/gzip': 'gz',
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'text/html': 'html', 'text/plain': 'txt', 'text/markdown': 'md', 'text/csv': 'csv', 'image/svg+xml': 'svg', 'image/avif': 'avif', 'application/json': 'json'
};
export const mimeExt = m => MIME_EXT[(m || '').split(';')[0].trim().toLowerCase()] || '';

function headerText(s) { // header bytes arrive as latin-1; many servers send UTF-8
  try { return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(s, c => c.charCodeAt(0))); } catch { return s; }
}
export function nameFromDisposition(cd) {
  if (!cd) return '';
  const star = /filename\*\s*=\s*([\w-]+)'[^']*'([^;]+)/i.exec(cd);
  if (star) { try { return decodeURIComponent(star[2].trim().replace(/^"|"$/g, '')); } catch { /* use the plain one */ } }
  const plain = /filename\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;]+))/i.exec(cd);
  if (!plain) return '';
  const raw = headerText((plain[1] ?? plain[2]).trim().replace(/\\(.)/g, '$1'));
  try { return /%[0-9a-f]{2}/i.test(raw) ? decodeURIComponent(raw) : raw; } catch { return raw; }
}
export function nameFromUrl(url) {
  try {
    const last = new URL(url).pathname.split('/').filter(Boolean).pop() || '';
    try { return decodeURIComponent(last); } catch { return last; }
  } catch { return ''; }
}
export function guessName(url, disposition, mime) {
  let n = cleanName(nameFromDisposition(disposition) || nameFromUrl(url));
  if (!extOf(n) && mimeExt(mime)) n += '.' + mimeExt(mime);
  return n;
}

// file[001-120].jpg or part[a-f].zip -> list of addresses
export function expandPattern(url, cap = 2000) {
  const m = /\[(\d+)-(\d+)\]|\[([a-z])-([a-z])\]/i.exec(url);
  if (!m) return [url];
  const out = [], put = s => out.push(...expandPattern(url.slice(0, m.index) + s + url.slice(m.index + m[0].length), cap));
  const [a, b] = m[1] !== undefined ? [+m[1], +m[2]] : [m[3].charCodeAt(0), m[4].charCodeAt(0)];
  for (let i = Math.min(a, b); i <= Math.max(a, b) && out.length < cap; i++) put(m[1] !== undefined ? String(i).padStart(m[1].length, '0') : String.fromCharCode(i));
  return out.slice(0, cap);
}
export function parseUrlList(text) {
  const all = String(text || '').split(/[\r\n]+|\s+(?=https?:\/\/)/).map(s => s.trim()).filter(isHttp).flatMap(u => expandPattern(u));
  return [...new Set(all)].slice(0, 2000);
}

export function fmtBytes(n) {
  if (n == null || n < 0) return 'Unknown';
  const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0;
  while (n >= 1024 && i < 4) { n /= 1024; i++; }
  return (i === 0 || n >= 100 ? Math.round(n) : n.toFixed(n >= 10 ? 1 : 2)) + ' ' + u[i];
}
export function fmtTime(s) {
  if (!isFinite(s) || s < 0) return '';
  s = Math.ceil(s);
  if (s < 60) return s + ' s';
  if (s < 3600) return Math.floor(s / 60) + ' min ' + (s % 60) + ' s';
  if (s < 172800) return Math.floor(s / 3600) + ' h ' + Math.floor(s % 3600 / 60) + ' min';
  return Math.floor(s / 86400) + ' days';
}

// ---- HLS playlists ----
const attrs = line => Object.fromEntries([...line.matchAll(/([A-Z0-9-]+)=("[^"]*"|[^,]*)/g)].map(m => [m[1], m[2].replace(/^"|"$/g, '')]));
export function parseHls(text, base) {
  if (!/^\uFEFF?\s*#EXTM3U/.test(text)) throw new Error('This is not a video playlist.');
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean), abs = u => new URL(u, base).href;
  if (lines.some(l => l.startsWith('#EXT-X-STREAM-INF'))) {
    const audio = {}, variants = [];
    for (const l of lines) if (l.startsWith('#EXT-X-MEDIA:')) {
      const a = attrs(l);
      if (a.TYPE === 'AUDIO' && a.URI && (!audio[a['GROUP-ID']] || a.DEFAULT === 'YES')) audio[a['GROUP-ID']] = abs(a.URI);
    }
    lines.forEach((l, i) => {
      if (!l.startsWith('#EXT-X-STREAM-INF')) return;
      const uri = lines.slice(i + 1).find(x => !x.startsWith('#')); if (!uri) return;
      const a = attrs(l), h = +(a.RESOLUTION || '').split('x')[1] || 0, bw = +a.BANDWIDTH || 0;
      variants.push({ url: abs(uri), height: h, bandwidth: bw, label: (h ? h + 'p' : 'Stream') + (bw ? ' · ' + (bw / 1e6).toFixed(1) + ' Mbps' : ''), audioUrl: audio[a.AUDIO] || null });
    });
    variants.sort((x, y) => y.height - x.height || y.bandwidth - x.bandwidth);
    return { master: true, variants, children: [...variants.map(v => v.url), ...variants.map(v => v.audioUrl).filter(Boolean)] };
  }
  const items = []; let dur = 0, encrypted = false, range = null, lastEnd = {}, fmp4 = false;
  for (const l of lines) {
    if (l.startsWith('#EXT-X-KEY')) { if (attrs(l).METHOD !== 'NONE') encrypted = true; }
    else if (l.startsWith('#EXTINF:')) dur += parseFloat(l.slice(8)) || 0;
    else if (l.startsWith('#EXT-X-BYTERANGE:')) { const [n, o] = l.slice(17).split('@'); range = { n: +n, o: o === undefined ? null : +o }; }
    else if (l.startsWith('#EXT-X-MAP:')) {
      const a = attrs(l), it = { url: abs(a.URI) }; fmp4 = true;
      if (a.BYTERANGE) { const [n, o] = a.BYTERANGE.split('@'); it.from = +(o || 0); it.to = it.from + +n - 1; }
      items.push(it);
    } else if (!l.startsWith('#')) {
      const it = { url: abs(l) };
      if (range) { it.from = range.o ?? lastEnd[it.url] ?? 0; it.to = it.from + range.n - 1; lastEnd[it.url] = it.to + 1; range = null; }
      items.push(it);
    }
  }
  const first = items.find(i => !/init/i.test(i.url))?.url || '';
  return { master: false, items, duration: dur, encrypted, live: !lines.includes('#EXT-X-ENDLIST'), ext: fmp4 ? 'mp4' : /\.aac(\?|$)/i.test(first) ? 'aac' : 'ts' };
}

// ---- messaging from pages ----
export async function bg(cmd, args = {}) {
  const r = await chrome.runtime.sendMessage({ to: 'bg', cmd, args });
  if (!r) throw new Error('The extension did not answer. Try again.');
  if (!r.ok) throw new Error(r.error);
  return r.result;
}
export const engine = (cmd, args) => bg('engine', { cmd, args });
