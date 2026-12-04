// Private cloud storage for episodes on Hugging Face (a private dataset repo).
// The Space's own disk is wiped on restart, so every episode is mirrored here.
// Works only when HF_TOKEN + HF_DATASET are set (on the Space); otherwise does nothing.
const fs = require('fs');
const path = require('path');

const TOKEN = process.env.HF_TOKEN || '';
const DATASET = process.env.HF_DATASET || '';
const enabled = () => !!(TOKEN && DATASET);
let hubP = null;
const hub = () => (hubP = hubP || import('@huggingface/hub'));
const repo = () => ({ type: 'dataset', name: DATASET });
let ready = null;

async function ensure() {
  if (!enabled()) return false;
  if (!ready) ready = (async () => { const h = await hub();
    try { await h.createRepo({ repo: repo(), accessToken: TOKEN, private: true }); } catch (e) { if (!/exist|409|conflict/i.test(String(e.message))) console.error('[store]', e.message); }
    return true; })();
  return ready;
}

// upload some files of an episode folder (names relative to the folder)
async function push(id, dir, names) {
  if (!(await ensure())) return;
  try {
    const h = await hub();
    const files = names.filter(n => fs.existsSync(path.join(dir, n))).map(n => ({ path: `episodes/${id}/${n}`, content: new Blob([fs.readFileSync(path.join(dir, n))]) }));
    if (!files.length) return;
    await h.uploadFiles({ repo: repo(), accessToken: TOKEN, files, commitTitle: `episode ${id}` });
  } catch (e) { console.error('[store] upload failed:', e.message); }
}

async function fetchFile(id, name, dest) {
  if (!(await ensure())) return false;
  try {
    const h = await hub();
    let r = await h.downloadFile({ repo: repo(), path: `episodes/${id}/${name}`, accessToken: TOKEN });
    if (!r) return false;
    const buf = Buffer.from(await (r.arrayBuffer ? r.arrayBuffer() : new Response(r).arrayBuffer()));
    fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.writeFileSync(dest, buf); return true;
  } catch (e) { console.error('[store] download failed:', name, e.message); return false; }
}

// on start: bring back the list of episodes (small files only; videos come on demand)
async function restore(epsDir) {
  if (!(await ensure())) return;
  try {
    const h = await hub(); const ids = new Set();
    for await (const f of h.listFiles({ repo: repo(), accessToken: TOKEN, path: 'episodes', recursive: true })) {
      const m = String(f.path).match(/^episodes\/([a-z0-9]+)\/state\.json$/); if (m) ids.add(m[1]);
    }
    for (const id of ids) {
      const d = path.join(epsDir, id); if (fs.existsSync(path.join(d, 'state.json'))) continue;
      for (const n of ['state.json', 'input.json', 'episode.json']) await fetchFile(id, n, path.join(d, n));
    }
    if (ids.size) console.log(`[store] رجّعت ${ids.size} حلقة من التخزين الخاص`);
  } catch (e) { console.error('[store] restore failed:', e.message); }
}

module.exports = { enabled, push, fetchFile, restore };
