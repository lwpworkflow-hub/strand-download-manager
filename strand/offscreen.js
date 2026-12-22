// Thin bridge between the service worker and the download worker.
const worker = new Worker('engine.js', { type: 'module' });
const waiting = new Map(); let seq = 0;
worker.onmessage = async ({ data }) => {
  if (data.rid) { waiting.get(data.rid)?.(data); waiting.delete(data.rid); return; }
  // the worker is asking the service worker for something
  let reply;
  try { reply = await chrome.runtime.sendMessage({ to: 'bg', cmd: data.host, args: data.args }); } catch (e) { reply = { ok: false, error: String(e.message || e) }; }
  worker.postMessage({ hid: data.hid, reply });
};
chrome.runtime.onMessage.addListener((msg, sender, send) => {
  if (msg?.to !== 'engine' || sender.id !== chrome.runtime.id || sender.tab) return;
  const rid = ++seq;
  waiting.set(rid, d => send({ ok: d.ok, result: d.result, error: d.error }));
  worker.postMessage({ rid, cmd: msg.cmd, args: msg.args || {} });
  return true;
});
