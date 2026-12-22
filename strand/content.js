// Adds a small download button to videos, and lets Alt+click skip the takeover.
(() => {
  const tell = (cmd, args) => { try { return chrome.runtime.sendMessage({ to: 'bg', cmd, args }).catch(() => null); } catch { return Promise.resolve(null); } };
  addEventListener('mousedown', e => { if (e.isTrusted && e.altKey) tell('bypass'); }, true);

  let host, root, video, hideTimer;
  function build() {
    host = document.createElement('div');
    host.style.cssText = 'all:initial;position:fixed;z-index:2147483647;display:none';
    root = host.attachShadow({ mode: 'closed' });
    root.innerHTML = `<style>
      *{box-sizing:border-box;font:13px/1.35 system-ui,sans-serif}
      button{cursor:pointer;border:0;text-align:left}
      .main{background:#15202b;color:#fff;border-radius:6px;padding:7px 12px;font-weight:600;box-shadow:0 2px 8px #0006}
      .main:hover{background:#c8401c}
      .list{position:absolute;right:0;top:calc(100% + 4px);width:300px;max-height:220px;overflow:auto;background:#fff;color:#15202b;border-radius:6px;box-shadow:0 4px 18px #0006;padding:4px}
      .list button{display:block;width:100%;background:none;color:inherit;padding:8px;border-radius:4px;overflow-wrap:anywhere}
      .list button:hover{background:#e9eef2}.list p{margin:8px}
      button:focus-visible{outline:2px solid #ff8a65;outline-offset:1px}
    </style><button class="main">Download video</button><div class="list" hidden></div>`;
    const list = root.querySelector('.list');
    root.querySelector('.main').onclick = async e => {
      e.stopPropagation();
      if (!list.hidden) { list.hidden = true; return; }
      const items = (await tell('media'))?.result?.items || [];
      if (items.length === 1) return tell('offerMedia', { url: items[0].url });
      list.replaceChildren(...(items.length ? items.map(m => {
        const b = document.createElement('button');
        const file = decodeURIComponent((m.url.split(/[?#]/)[0].split('/').pop() || 'video').replace(/%(?![0-9a-f]{2})/gi, '%25'));
        b.textContent = file.slice(0, 80) + (m.hls ? ' (stream)' : m.size > 0 ? ` (${(m.size / 1048576).toFixed(1)} MB)` : '');
        b.onclick = ev => { ev.stopPropagation(); list.hidden = true; tell('offerMedia', { url: m.url }); };
        return b;
      }) : [Object.assign(document.createElement('p'), { textContent: 'No downloadable file found yet. Start the video, then try again. Protected videos cannot be downloaded.' })]));
      list.hidden = false;
    };
    host.addEventListener('mouseenter', () => clearTimeout(hideTimer));
    host.addEventListener('mouseleave', later);
    document.documentElement.append(host);
  }
  const later = () => { clearTimeout(hideTimer); hideTimer = setTimeout(() => { if (host) { host.style.display = 'none'; root.querySelector('.list').hidden = true; } video = null; }, 900); };
  function place() {
    const r = video.getBoundingClientRect();
    host.style.top = Math.max(8, r.top + 10) + 'px'; host.style.right = Math.max(8, document.documentElement.clientWidth - r.right + 10) + 'px';
  }
  let enabled = null;
  addEventListener('mousemove', async e => {
    if (e.target === host) return;
    const v = document.elementsFromPoint(e.clientX, e.clientY).find(x => x.tagName === 'VIDEO');
    if (!v || v.offsetWidth < 200 || v.offsetHeight < 110) { if (video) { later(); } return; }
    if (v === video) { clearTimeout(hideTimer); place(); return; }
    video = v;
    if (/^https?:/.test(v.currentSrc)) await tell('mediaFound', { url: v.currentSrc });
    const r = (await tell('media'))?.result; enabled = !!r?.on && !/(^|\.)(youtube|netflix)\.com$/.test(location.hostname);
    if (!enabled || video !== v) return;
    if (!host) build();
    clearTimeout(hideTimer); place(); host.style.display = 'block';
  }, { passive: true, capture: true });
  addEventListener('scroll', () => { if (video && host) place(); }, { passive: true, capture: true });
})();
