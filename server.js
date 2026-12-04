// حواديت 3D — local studio server. Run: node server.js  then open http://localhost:4747
const http = require('http');
const fs = require('fs');
const path = require('path');
const P = require('./lib/pipeline');

const PORT = +process.env.PORT || 4747;
const UI = path.join(__dirname, 'ui', 'index.html');
const TYPES = { '.mp4': 'video/mp4', '.srt': 'text/plain; charset=utf-8', '.json': 'application/json', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4' };

function send(res, code, body, type = 'application/json; charset=utf-8') { res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' }); res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)); }
function body(req, limit = 300 * 1024 * 1024) {
  return new Promise((resolve, reject) => { const chunks = []; let n = 0;
    req.on('data', c => { n += c.length; if (n > limit) { reject(new Error('الملف كبير قوي')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch (e) { reject(new Error('بيانات مش مفهومة')); } });
    req.on('error', reject); });
}
function serveFile(req, res, file) {
  if (!fs.existsSync(file)) return send(res, 404, { error: 'مش موجود' });
  const stat = fs.statSync(file); const type = TYPES[path.extname(file)] || 'application/octet-stream';
  const range = req.headers.range;
  const dl = new URL(req.url, 'http://x').searchParams.get('download');
  const headers = { 'Content-Type': type, 'Accept-Ranges': 'bytes' };
  if (dl) headers['Content-Disposition'] = `attachment; filename="${encodeURIComponent(dl)}"`;
  if (range) { const m = range.match(/bytes=(\d*)-(\d*)/); const start = m[1] ? +m[1] : 0; const end = m[2] ? +m[2] : stat.size - 1;
    res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${stat.size}`, 'Content-Length': end - start + 1 });
    fs.createReadStream(file, { start, end }).pipe(res); }
  else { res.writeHead(200, { ...headers, 'Content-Length': stat.size }); fs.createReadStream(file).pipe(res); }
}
const safeId = id => /^[a-z0-9]+$/.test(id || '');

http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://localhost'); const parts = u.pathname.split('/').filter(Boolean);
    if (req.method === 'GET' && (u.pathname === '/' || u.pathname === '/index.html')) return send(res, 200, fs.readFileSync(UI), 'text/html; charset=utf-8');
    if (parts[0] === 'files' && safeId(parts[1]) && parts[2] && !parts[2].includes('..')) { const f = path.join(P.dir(parts[1]), path.basename(parts[2]));
      if (!fs.existsSync(f) && P.STORE.enabled()) await P.STORE.fetchFile(parts[1], path.basename(parts[2]), f);
      return serveFile(req, res, f); }
    if (parts[0] !== 'api') return send(res, 404, { error: 'مش موجود' });
    if (parts[1] === 'settings') {
      if (req.method === 'GET') { const s = P.getSettings(); return send(res, 200, { ...s, groqKey: s.groqKey ? '••••' + s.groqKey.slice(-4) : '', geminiKey: s.geminiKey ? '••••' + s.geminiKey.slice(-4) : '', openrouterKey: s.openrouterKey ? '••••' + s.openrouterKey.slice(-4) : '', hasGroq: !!s.groqKey, hasGemini: !!s.geminiKey, hasOpenrouter: !!s.openrouterKey }); }
      const b = await body(req); ['groqKey', 'geminiKey', 'openrouterKey'].forEach(k => { if (typeof b[k] !== 'string' || !b[k].trim() || b[k].startsWith('••••')) delete b[k]; else b[k] = b[k].trim(); });
      ['fps', 'workers', 'shortMin', 'shortMax'].forEach(k => { if (b[k] !== undefined) b[k] = +b[k]; });
      P.saveSettings(b); return send(res, 200, { ok: true });
    }
    if (parts[1] === 'ollama') {
      const O = require('./lib/ollama');
      if (parts[2] === 'pull') { const b = await body(req); const rec = await O.recommended(); const m = b.model || rec.model; O.pull(m); return send(res, 200, { ok: true, model: m }); }
      const st = await O.status(); const rec = await O.recommended(); return send(res, 200, { ...st, recommended: rec, pulls: O.pulls });
    }
    if (parts[1] === 'test-keys') {
      const S = P.getSettings(); const out = {}; const D = require('./lib/director');
      const tryDir = async (settings, name) => { const logs = []; try { const r = await D.direct({ captions: [{ s: 0, e: 2, text: 'ده كريم. كريم فرحان.' }], duration: 2, title: 'test', notes: '', shortEnd: 2, settings, log: m => logs.push(m) }); return { ok: r.by.includes(name), logs }; } catch (e) { return { ok: false, logs: logs.concat(e.message) }; } };
      const O = require('./lib/ollama'); const st = await O.status();
      if (st.running && st.models.length) { const r = await tryDir({ useOllama: true, ollamaModel: S.ollamaModel }, 'Ollama'); out.ollama = r.ok ? 'شغال ✓' : 'مش شغال ✗'; out.ollamaLog = r.logs; }
      else out.ollama = st.running ? 'Ollama شغال بس مفيش موديل — دوس "نزّل الموديل"' : 'Ollama مش متسطب أو مش شغال';
      if (S.openrouterKey) { const r = await tryDir({ useOllama: false, openrouterKey: S.openrouterKey, openrouterModel: S.openrouterModel }, 'OpenRouter'); out.openrouter = r.ok ? 'شغال ✓' : 'مش شغال ✗'; } else out.openrouter = 'مفيش مفتاح';
      if (S.groqKey) { try { const r = await fetch('https://api.groq.com/openai/v1/models', { headers: { Authorization: 'Bearer ' + S.groqKey } }); out.groq = r.ok ? 'شغال ✓ (لتفريغ الصوت بس)' : 'مش شغال ✗'; } catch (e) { out.groq = 'مش شغال ✗'; } } else out.groq = 'مفيش مفتاح';
      out.director = out.ollama.startsWith('شغال') ? 'جهازك (Ollama)' : out.openrouter.startsWith('شغال') ? 'OpenRouter' : 'المخرج المدمج (ضعيف)';
      return send(res, 200, out);
    }
    if (parts[1] === 'episodes') {
      const id = parts[2];
      if (!id && req.method === 'GET') return send(res, 200, P.listEpisodes());
      if (!id && req.method === 'POST') { const b = await body(req); if (!b.audioBase64) return send(res, 400, { error: 'مفيش ملف صوت' });
        const nid = P.createEpisode(b); P.runEpisode(nid); return send(res, 200, { id: nid }); }
      if (!safeId(id)) return send(res, 400, { error: 'رقم حلقة غلط' });
      const act = parts[3];
      if (!act && req.method === 'GET') return send(res, 200, { state: P.readJ(id, 'state.json', null), episode: P.readJ(id, 'episode.json', null), input: P.readJ(id, 'input.json', null) });
      if (!act && req.method === 'DELETE') { P.deleteEpisode(id); return send(res, 200, { ok: true }); }
      if (act === 'stop') { P.stopEpisode(id); return send(res, 200, { ok: true }); }
      if (act === 'rerender') { const b = await body(req); if (b.scenes) P.updateScenes(id, b.scenes); P.runEpisode(id, 'render_h'); return send(res, 200, { ok: true }); }
      if (act === 'redirect') { const b = await body(req); P.updateNotes(id, b.notes || ''); P.runEpisode(id, 'direct'); return send(res, 200, { ok: true }); }
      if (act === 'restart') { P.runEpisode(id, 'transcribe'); return send(res, 200, { ok: true }); }
    }
    send(res, 404, { error: 'مش موجود' });
  } catch (e) { console.error(e); send(res, 500, { error: e.message }); }
}).listen(PORT, () => {
  P.STORE.restore(P.EPS);
  console.log('\n  حواديت 3D شغال ✔');
  console.log(`  افتح المتصفح على:  http://localhost:${PORT}`);
  const S = P.getSettings(); console.log(`  مفتاح Gemini: ${S.geminiKey ? 'موجود' : 'مش موجود'} · مفتاح Groq: ${S.groqKey ? 'موجود' : 'مش موجود'}\n`);
});
