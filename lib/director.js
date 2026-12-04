// The "director": turns the story (caption lines with times) into a list of 3D scenes.
// Tries Gemini -> Groq -> built-in offline rules. Everything is validated against the engine's library.
const LIB = {
  sets: ['bedroom', 'street', 'busstop', 'office', 'studio', 'stage', 'living', 'kitchen', 'cafe', 'corridor', 'lobby', 'postoffice', 'park', 'company', 'custom'],
  times: ['day', 'night', 'sunset', 'dark'],
  shots: ['wide', 'medium', 'close', 'orbit'],
  moves: ['push', 'pull', 'pan', 'orbit', 'low', 'high', 'static'],
  chars: ['karim', 'sara', 'boss', 'kid', 'friend'],
  actions: ['idle', 'talk', 'wave', 'walk', 'run', 'jump', 'happy', 'sit', 'sleep', 'shocked', 'sad', 'think', 'idea', 'phone', 'point', 'fist', 'cry', 'angry'],
  faces: ['normal', 'happy', 'sad', 'shock', 'determined', 'blank', 'smug', 'sleep', 'talk'],
  positions: ['left', 'center', 'right'],
  facing: ['camera', 'left', 'right', 'back', 'other'],
  props: ['clocks', 'confetti', 'tumbleweed', 'bus', 'rain'],
  icons: ['heart', 'sweat', 'question', 'exclaim', 'idea'],
  objects: ['table', 'chair', 'sofa', 'bed', 'wardrobe', 'door', 'window', 'lamp', 'computer', 'desk', 'tv', 'fridge', 'stove', 'counter', 'shelf', 'bookshelf', 'plant', 'tree', 'bench', 'car', 'bus', 'streetlamp', 'mailbox', 'box', 'rug', 'mirror', 'wallclock', 'painting', 'stairs', 'building', 'fence', 'trashcan', 'elevator', 'reception', 'cup', 'balloon', 'cake', 'phone', 'sign', 'pillow']
};

function prompt(caps, duration, title, notes, shortEnd, range, prev) {
  const lines = caps.map((c, i) => `[${c.s.toFixed(2)}-${c.e.toFixed(2)}] ${c.text}`).join('\n');
  return `You are the film director of a 3D stick-figure animated YouTube story (Egyptian Arabic narration). You DESIGN every scene: place, colors, light, objects and their positions, characters, actions and camera. Each scene must look different and match exactly what the narration says at that moment.

WORLD: x = left(-4)..right(+4), z = back wall(-2)..front(+2.5) (camera is in front). Floor y=0. Characters are ~2 units tall.
PLACES (set): bedroom, living, kitchen, cafe, corridor, lobby, office, postoffice, studio (plain), stage (yellow sunburst, for big decisions/emotions), street, busstop, park, company (outside a company building), custom (empty room you furnish yourself; give "wall" and "floor" hex colors; "outdoor":true for outside).
time: day | night | sunset | dark
OBJECTS you can place (any set): ${LIB.objects.join(', ')}. Object = {"type","x","z","rot"(degrees, 0 faces camera),"s"(scale 0.5-2),"color"(hex, optional)}. Put 0-6 objects per scene to dress it and show story details (e.g. cake+balloons for a birthday, desk+computer for work, mailbox for post office). Keep walkways clear around characters.
CHARACTERS (id): karim (hero, red tie), sara (woman), boss (old man, glasses+mustache), kid, friend. 1-3 per scene. Character = {"id","action","x","z","face"(optional),"facing"(camera|left|right|back|other),"icon"(optional),"to":[x,z] for walk/run}.
actions: ${LIB.actions.join(', ')}  (sit uses the place's seat; sleep lies down, on the bed in bedroom).
faces: ${LIB.faces.join(', ')}   icons: ${LIB.icons.join(', ')}
camera: "shot": wide|medium|close|orbit and "move": push|pull|pan|orbit|low|high|static. Use close for emotions/punchlines, wide to show places, low for heroic moments, high for small/sad moments.
effects ("props"): ${LIB.props.join(', ')}.   "label": optional tiny Arabic on-screen badge (max 3 words, rarely).

RULES:
- Output scenes that exactly cover ${range[0].toFixed(2)} to ${range[1].toFixed(2)} seconds, in order, no gaps; cut on line boundaries. Usually one scene per 1-3 narration lines (2-7 s). Change the shot every scene.
- Follow the story literally: who is there, where they are, what they do, what they hold.
- Keep continuity: same place keeps the same colors/objects until the story moves.
${range[0] < shortEnd ? `- Seconds 0-${shortEnd.toFixed(0)} become a YouTube Short: make that part extra visual and punchy.` : ''}
${notes ? '- Notes from the producer: ' + notes : ''}
${prev ? '- Previous scene (for continuity): ' + JSON.stringify(prev) : ''}

Episode: ${title || ''}
Narration [start-end] text:
${lines || '(no text)'}

Return ONLY JSON: {"scenes":[{"start":0,"end":3.2,"set":"living","time":"night","shot":"medium","move":"push","chars":[{"id":"karim","action":"sad","x":0.5,"z":0.6,"facing":"camera"}],"objects":[{"type":"cake","x":-0.6,"z":0.1}],"props":[],"label":""}]}`;
}

async function geminiCandidates(key) {
  const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { headers: { 'x-goog-api-key': key } });
  if (!r.ok) throw new Error('مفتاح Gemini مش شغال (' + r.status + '): ' + (await r.text()).slice(0, 200));
  const j = await r.json();
  const names = (j.models || []).filter(m => (m.supportedGenerationMethods || []).includes('generateContent')).map(m => m.name.replace(/^models\//, ''))
    .filter(n => /gemini/.test(n) && /flash|pro/.test(n) && !/image|tts|audio|live|embed|vision|thinking-exp|robotics|computer/.test(n));
  const ver = n => { const m = n.match(/gemini-(\d+(?:\.\d+)?)/); return m ? parseFloat(m[1]) : 0; };
  const score = n => (/preview|exp/.test(n) ? 0 : 100) + (/flash/.test(n) && !/lite/.test(n) ? 50 : /lite/.test(n) ? 20 : 10) + ver(n) * 5 + (/latest/.test(n) ? 3 : 0);
  return names.sort((x, y) => score(y) - score(x));
}

async function geminiCall(text, key, m) {
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text }] }], generationConfig: { responseMimeType: 'application/json', temperature: 0.7 } })
  });
  const raw = await r.text();
  if (!r.ok) { const e = new Error('Gemini (' + m + ') رد بخطأ ' + r.status + ': ' + raw.slice(0, 200)); e.status = r.status; throw e; }
  const j = JSON.parse(raw);
  const out = (j.candidates?.[0]?.content?.parts || []).filter(p => !p.thought).map(p => p.text || '').join('');
  if (!out.trim()) throw new Error('Gemini (' + m + ') رجّع رد فاضي');
  return JSON.parse(cleanJson(out));
}

async function askGemini(text, key, model, log) {
  const tried = new Set(); let last;
  if (model && model !== 'auto') { tried.add(model); log('المخرج: بيسأل Gemini (' + model + ')...'); try { return await geminiCall(text, key, model); } catch (e) { last = e; log('⚠ ' + e.message); } }
  const list = await geminiCandidates(key);
  for (const m of list.filter(n => !tried.has(n)).slice(0, 4)) {
    log('المخرج: بيسأل Gemini (' + m + ')...');
    try { return await geminiCall(text, key, m); } catch (e) { last = e; if (e.status === 403 || e.status === 401) { log('⚠ Gemini مش متاح للمفتاح ده (' + e.status + ')، هيكمل بالمخرج اللي بعده.'); break; } log('⚠ ' + e.message); if (e.status === 429) await new Promise(r => setTimeout(r, 3000)); }
  }
  throw last || new Error('مفيش موديل Gemini متاح للمفتاح ده');
}

async function groqCall(text, key, m) {
  const body = { model: m, messages: [{ role: 'user', content: text }], response_format: { type: 'json_object' }, temperature: 0.7, max_tokens: 6000 };
  if (/gpt-oss/.test(m)) body.reasoning_effort = 'low';
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await fetch('https://api.groq.com/openai/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key }, body: JSON.stringify(body) });
    const raw = await r.text();
    if (r.status === 429) { const w = Math.min(60, (+r.headers.get('retry-after') || 20) + 1); await new Promise(res => setTimeout(res, w * 1000)); continue; }
    if (!r.ok) { const e = new Error('Groq (' + m + ') رد بخطأ ' + r.status + ': ' + raw.slice(0, 200)); e.status = r.status; throw e; }
    const j = JSON.parse(raw); return JSON.parse(cleanJson(j.choices?.[0]?.message?.content || ''));
  }
  throw new Error('Groq (' + m + '): الحد المجاني في الدقيقة خلص، جرّب كمان شوية');
}
async function askGroq(text, key, model, log) {
  const models = [...new Set([model || 'openai/gpt-oss-120b', 'llama-3.3-70b-versatile', 'openai/gpt-oss-20b'])]; let last;
  for (const m of models) { log('المخرج: بيسأل Groq (' + m + ')...'); try { return await groqCall(text, key, m); } catch (e) { last = e; log('⚠ ' + e.message); if (e.status === 401) break; } }
  throw last;
}
async function askOpenRouter(text, key, model, log) {
  const m = model || 'openrouter/free'; log('المخرج: بيسأل OpenRouter (' + m + ')...');
  const r = await fetch('https://openrouter.ai/api/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
    body: JSON.stringify({ model: m, messages: [{ role: 'user', content: text }], temperature: 0.7 }) });
  const raw = await r.text(); if (!r.ok) throw new Error('OpenRouter رد بخطأ ' + r.status + ': ' + raw.slice(0, 200));
  const j = JSON.parse(raw); return JSON.parse(cleanJson(j.choices?.[0]?.message?.content || ''));
}

async function askGithubModels(text, token, model, log) {
  const m = model || 'openai/gpt-4.1-mini';
  log('المخرج: بيسأل GitHub Models (' + m + ')...');
  const r = await fetch('https://models.github.ai/inference/chat/completions', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-GitHub-Api-Version': '2022-11-28', Authorization: 'Bearer ' + token },
    body: JSON.stringify({ model: m, messages: [{ role: 'system', content: 'Reply with JSON only.' }, { role: 'user', content: text }], temperature: 0.7 })
  });
  const raw = await r.text();
  if (!r.ok) throw new Error('GitHub Models رد بخطأ ' + r.status + ': ' + raw.slice(0, 300));
  let j; try { j = JSON.parse(raw); } catch (e) { throw new Error('GitHub Models رد مش مفهوم: ' + raw.slice(0, 120)); }
  return JSON.parse(cleanJson(j.choices?.[0]?.message?.content || ''));
}

function cleanJson(s) { s = String(s).trim().replace(/^```(json)?/i, '').replace(/```$/, '').trim(); const a = s.indexOf('{'), b = s.lastIndexOf('}'); return a >= 0 ? s.slice(a, b + 1) : s; }

// ---------- offline rule-based director ----------
const KW = [
  [/نايم|نام|بينام|السرير|صحي|يصحى|منبه/, { set: 'bedroom' }],
  [/أتوبيس|اتوبيس|المحطة|محطة/, { set: 'busstop' }],
  [/الشارع|شارع|بره|برا|ماشي في/, { set: 'street' }],
  [/مكتب|الشغل|شغل|المدير|مدير|مقابلة|شركة/, { set: 'office' }],
  [/الليل|بالليل|الفجر/, { time: 'night' }]
];
const ACT = [
  [/نايم|نام|بينام/, 'sleep'], [/جري|يجري|بيجري|جرى/, 'run'], [/ماشي|مشي|يمشي|راح/, 'walk'],
  [/أخيرا|أخيراً|مبسوط|فرحان|فرح|نجح|كسب/, 'jump'], [/زعلان|حزين|زعل|خسر|بيفوته|فاته|فاتها|ومفيش/, 'sad'], [/بيعيط|عيط|يعيط/, 'cry'],
  [/اتخض|اتصدم|مصدوم|صدمة|فجأة|فجأه/, 'shocked'], [/فكر|بيفكر|يفكر/, 'think'], [/فكرة|فكره/, 'idea'],
  [/الموبايل|موبايل|التليفون|تليفون|اتصل/, 'phone'], [/قرر|لازم|هيغير|يغيّر|يغير/, 'fist'], [/قعد|قاعد|يقعد/, 'sit'],
  [/زعق|غضبان|متعصب|اتعصب/, 'angry'], [/قال|بيقول|سأل|رد|كلم/, 'talk'], [/^ده |^دي |^دول /, 'wave']
];
function offline(caps, duration) {
  const scenes = []; let set = 'studio', time = 'day'; let k = 0;
  const groups = []; let g = [];
  caps.forEach(c => { g.push(c); const span = g[g.length - 1].e - g[0].s; if (span > 3.5 || g.length >= 2 || /[.!?؟]$/.test(c.text)) { groups.push(g); g = []; } });
  if (g.length) groups.push(g);
  if (!groups.length) { for (let t = 0; t < duration; t += 4) groups.push([{ s: t, e: Math.min(duration, t + 4), text: '' }]); }
  groups.forEach((gr, i) => {
    const text = gr.map(c => c.text).join(' ');
    for (const [re, v] of KW) if (re.test(text)) { if (v.set) set = v.set; if (v.time) time = v.time; }
    let action = 'idle'; for (const [re, a] of ACT) if (re.test(text)) { action = a; break; }
    if (action === 'idle') action = ['idle', 'talk', 'happy', 'point'][i % 4];
    const ch = { id: 'karim', action };
    if (action === 'walk' || action === 'run') { ch.pos = 'left'; ch.to = 'right'; }
    const props = [];
    if (/منبه|منبهات/.test(text)) props.push('clocks');
    if (action === 'jump') props.push('confetti');
    if (/أتوبيس|اتوبيس/.test(text) && (set === 'street' || set === 'busstop')) props.push('bus');
    if (/ومفيش|ولا حاجة|محدش/.test(text)) props.push('tumbleweed');
    const s = { start: i === 0 ? 0 : gr[0].s, end: i === groups.length - 1 ? duration : groups[i + 1][0].s, set, time, shot: ['wide', 'medium', 'close', 'wide', 'orbit'][k++ % 5], chars: [ch], props };
    if (action === 'fist') s.set = 'stage';
    scenes.push(s);
  });
  return { scenes };
}

const HEX = /^#[0-9a-fA-F]{6}$/;
const num = (v, lo, hi, d) => { v = +v; return isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d; };
function validate(raw, duration, caps) {
  let sc = Array.isArray(raw?.scenes) ? raw.scenes : Array.isArray(raw) ? raw : [];
  sc = sc.map(s => ({ ...s, start: +s.start || 0, end: +s.end || 0 })).filter(s => s.end > s.start).sort((a, b) => a.start - b.start);
  if (!sc.length) return null;
  const fixes = []; let prevSet = 'studio';
  sc = sc.map((s, i) => {
    const o = { start: Math.max(0, s.start), end: Math.min(duration, s.end) };
    o.set = LIB.sets.includes(s.set) ? s.set : prevSet; if (o.set !== s.set) fixes.push(`مكان "${s.set}" ← ${o.set}`); prevSet = o.set;
    o.time = LIB.times.includes(s.time) ? s.time : 'day';
    o.shot = LIB.shots.includes(s.shot) ? s.shot : LIB.shots[i % 3];
    if (LIB.moves.includes(s.move)) o.move = s.move;
    if (o.set === 'custom') { if (HEX.test(s.wall)) o.wall = s.wall; if (HEX.test(s.floor)) o.floor = s.floor; if (s.outdoor) o.outdoor = true; }
    o.chars = (Array.isArray(s.chars) ? s.chars : []).slice(0, 3).map(c => {
      const a = LIB.actions.includes(c.action) ? c.action : 'idle'; if (a !== c.action && c.action) fixes.push(`حركة "${c.action}" ← ${a}`);
      const r = { id: LIB.chars.includes(c.id) ? c.id : 'karim', action: a };
      if (c.x != null && isFinite(+c.x)) { r.x = num(c.x, -4, 4, 0); r.z = num(c.z, -1.5, 2.2, .5); } else if (LIB.positions.includes(c.pos)) r.pos = c.pos;
      if (Array.isArray(c.to) && c.to.length >= 2) r.to = [num(c.to[0], -6, 6, 0), num(c.to[1], -1.5, 2.5, .5)]; else if (LIB.positions.includes(c.to)) r.to = c.to;
      if (LIB.faces.includes(c.face)) r.face = c.face; if (LIB.icons.includes(c.icon)) r.icon = c.icon; if (LIB.facing.includes(c.facing)) r.facing = c.facing;
      return r;
    });
    if (!o.chars.length) o.chars = [{ id: 'karim', action: 'idle' }];
    o.objects = (Array.isArray(s.objects) ? s.objects : []).filter(b => b && LIB.objects.includes(b.type)).slice(0, 10).map(b => {
      const r = { type: b.type, x: num(b.x, -6, 6, 0), z: num(b.z, -3, 3, 0) }; if (b.rot) r.rot = num(b.rot, -360, 360, 0); if (b.s) r.s = num(b.s, .3, 3, 1); if (HEX.test(b.color) || (b.type === 'window' && LIB.times.includes(b.color))) r.color = b.color; return r; });
    o.props = (Array.isArray(s.props) ? s.props : []).filter(p => LIB.props.includes(p));
    if (s.label && String(s.label).length <= 30) o.label = String(s.label);
    return o;
  });
  sc[0].start = 0;
  for (let i = 0; i < sc.length - 1; i++) { if (sc[i + 1].start < sc[i].start + .3) sc[i + 1].start = sc[i].start + .3; sc[i].end = sc[i + 1].start; }
  sc[sc.length - 1].end = duration;
  sc = sc.filter(s => s.end - s.start > .2);
  return { scenes: sc, fixes };
}

// split the narration into chunks so each request stays small (free tiers limit tokens per minute)
function chunks(caps, duration, maxLines = 12) {
  if (!caps.length) return [{ caps: [], range: [0, duration] }];
  const out = []; for (let i = 0; i < caps.length; i += maxLines) out.push(caps.slice(i, i + maxLines));
  return out.map((c, k) => ({ caps: c, range: [k === 0 ? 0 : c[0].s, k === out.length - 1 ? duration : out[k + 1][0].s] }));
}

async function direct({ captions, duration, title, notes, shortEnd, settings, log }) {
  const asks = [];
  if (settings.geminiKey) asks.push(['Gemini', t => askGemini(t, settings.geminiKey, settings.geminiModel, log)]);
  if (settings.groqKey) asks.push(['Groq', t => askGroq(t, settings.groqKey, settings.groqModel, log)]);
  if (settings.openrouterKey) asks.push(['OpenRouter', t => askOpenRouter(t, settings.openrouterKey, settings.openrouterModel, log)]);
  if (settings.githubToken) asks.push(['GitHub Models', t => askGithubModels(t, settings.githubToken, settings.githubModel, log)]);
  const dead = new Set(); const all = []; let by = new Set(); let prev = null;
  const parts = chunks(captions, duration);
  for (let k = 0; k < parts.length; k++) {
    const { caps, range } = parts[k]; let got = null;
    if (parts.length > 1) log(`المخرج: الجزء ${k + 1} من ${parts.length} (${range[0].toFixed(0)}–${range[1].toFixed(0)} ث)`);
    for (const [name, fn] of asks) {
      if (dead.has(name)) continue;
      try { const raw = await fn(prompt(caps, duration, title, notes, shortEnd, range, prev)); const sc = (raw?.scenes || []).filter(s => +s.end > range[0] && +s.start < range[1]);
        if (sc.length) { got = sc.map(s => ({ ...s, start: Math.max(range[0], +s.start), end: Math.min(range[1], +s.end) })); by.add(name); break; } log(`⚠ ${name} رجّع رد فاضي.`); }
      catch (e) { log('⚠ ' + e.message); if (/401|403|مش متاح|key/i.test(e.message)) dead.add(name); }
    }
    if (!got) { log('الجزء ده اتعمل بالمخرج المدمج.'); got = offline(caps.length ? caps : [{ s: range[0], e: range[1], text: '' }], range[1]).scenes.filter(s => s.end > range[0]).map(s => ({ ...s, start: Math.max(range[0], s.start) })); by.add('offline'); }
    if (got.length) got[0].start = range[0];
    all.push(...got); prev = got[got.length - 1];
  }
  const v = validate({ scenes: all }, duration, captions);
  log(`المخرج (${[...by].join(' + ')}) كتب ${v.scenes.length} مشهد.`);
  return { ...v, by: [...by].join('+') };
}

module.exports = { direct, validate, LIB };
