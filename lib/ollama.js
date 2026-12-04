// Local AI director: Ollama running on the user's own PC (free, no limits, no keys).
const { execFile } = require('child_process');
const BASE = () => (process.env.OLLAMA_URL || 'http://127.0.0.1:11434').replace(/\/$/, '');
const PREFER = ['qwen3:14b', 'gpt-oss:20b', 'qwen3:8b', 'gemma3:12b', 'qwen2.5:14b', 'llama3.1:8b'];

async function status() {
  try { const r = await fetch(BASE() + '/api/tags'); if (!r.ok) return { running: false, models: [] };
    const j = await r.json(); return { running: true, models: (j.models || []).map(m => m.name) }; }
  catch (e) { return { running: false, models: [] }; }
}
function vramMB() {
  return new Promise(res => execFile('nvidia-smi', ['--query-gpu=memory.total', '--format=csv,noheader,nounits'], (e, out) => res(e ? 0 : Math.max(...String(out).trim().split('\n').map(Number).filter(isFinite), 0))));
}
async function recommended() { const v = await vramMB(); return { vram: v, model: v >= 15000 ? 'qwen3:14b' : 'qwen3:8b' }; }
async function pickModel(wanted) {
  const st = await status(); if (!st.running) throw new Error('Ollama مش شغال على الجهاز');
  const has = n => st.models.find(m => m === n || m === n + ':latest' || m.split(':')[0] === n);
  if (wanted && wanted !== 'auto' && has(wanted)) return has(wanted);
  for (const p of PREFER) { const h = has(p); if (h) return h; }
  if (st.models.length) return st.models[0];
  throw new Error('مفيش موديل متسطب في Ollama. من الإعدادات دوس "نزّل الموديل".');
}
// streamed chat so long generations never time out
async function chat(model, text, think) {
  const body = { model, messages: [{ role: 'user', content: text }], format: 'json', stream: true, options: { temperature: 0.7, num_ctx: 8192 } };
  if (think === false) body.think = false;
  const r = await fetch(BASE() + '/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) { const t = await r.text(); const e = new Error('Ollama (' + model + ') رد بخطأ ' + r.status + ': ' + t.slice(0, 200)); e.body = t; throw e; }
  let buf = '', out = ''; const dec = new TextDecoder();
  for await (const chunk of r.body) { buf += dec.decode(chunk, { stream: true }); let i;
    while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (!line) continue;
      const j = JSON.parse(line); if (j.error) throw new Error('Ollama: ' + j.error); if (j.message && j.message.content) out += j.message.content; } }
  return out;
}
async function ask(text, wanted, log) {
  const model = await pickModel(wanted);
  log('المخرج: بيفكر على جهازك (' + model + ')...');
  let out;
  try { out = await chat(model, text, false); } catch (e) { if (/think/i.test(e.message)) out = await chat(model, text); else throw e; }
  return out;
}
const pulls = {}; // model -> {status, pct, error}
async function pull(model) {
  if (pulls[model] && pulls[model].status === 'pulling') return;
  pulls[model] = { status: 'pulling', pct: 0 };
  try {
    const r = await fetch(BASE() + '/api/pull', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model, stream: true }) });
    let buf = ''; const dec = new TextDecoder();
    for await (const chunk of r.body) { buf += dec.decode(chunk, { stream: true }); let i;
      while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (!line) continue;
        const j = JSON.parse(line); if (j.error) throw new Error(j.error); if (j.total) pulls[model].pct = j.completed / j.total; pulls[model].msg = j.status; } }
    pulls[model] = { status: 'done', pct: 1 };
  } catch (e) { pulls[model] = { status: 'error', error: e.message }; }
}
module.exports = { status, recommended, pickModel, ask, pull, pulls };
