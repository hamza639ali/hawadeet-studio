// The "director": turns the story (caption lines with times) into a list of 3D scenes.
// Tries Gemini -> Groq -> built-in offline rules. Everything is validated against the engine's library.
const LIB = {
  sets: ['bedroom', 'street', 'busstop', 'office', 'studio', 'stage', 'living', 'kitchen', 'cafe', 'corridor', 'lobby', 'postoffice', 'park', 'company', 'prison', 'police', 'neighborhood', 'custom'],
  times: ['day', 'night', 'sunset', 'dark'],
  shots: ['wide', 'medium', 'close', 'orbit'],
  moves: ['push', 'pull', 'pan', 'orbit', 'low', 'high', 'static'],
  chars: ['karim', 'sara', 'boss', 'kid', 'friend', 'police', 'prisoner', 'elder', 'villager', 'woman'],
  actions: ['idle', 'talk', 'wave', 'walk', 'run', 'jump', 'happy', 'sit', 'sleep', 'shocked', 'sad', 'think', 'idea', 'phone', 'point', 'fist', 'cry', 'angry'],
  faces: ['normal', 'happy', 'sad', 'shock', 'determined', 'blank', 'smug', 'sleep', 'talk'],
  positions: ['left', 'center', 'right'],
  facing: ['camera', 'left', 'right', 'back', 'other'],
  props: ['clocks', 'confetti', 'tumbleweed', 'bus', 'rain'],
  icons: ['heart', 'sweat', 'question', 'exclaim', 'idea'],
  objects: ['table', 'chair', 'sofa', 'bed', 'wardrobe', 'door', 'window', 'lamp', 'computer', 'desk', 'tv', 'fridge', 'stove', 'counter', 'shelf', 'bookshelf', 'plant', 'tree', 'bench', 'car', 'bus', 'streetlamp', 'mailbox', 'box', 'rug', 'mirror', 'wallclock', 'painting', 'stairs', 'building', 'fence', 'trashcan', 'elevator', 'reception', 'cup', 'balloon', 'cake', 'phone', 'sign', 'pillow', 'bars', 'bunkbed', 'poster', 'chairsrow', 'crate', 'bottles', 'cat', 'house', 'trafficlight', 'noticeboard', 'ladder', 'toilet']
};

// beats = short story moments (~1.2-3 s). Every beat becomes its own shot, so the video never sits still.
function makeBeats(caps, duration) {
  const beats = [];
  if (!caps.length) { for (let t = 0; t < duration; t += 2.5) beats.push({ s: t, e: Math.min(duration, t + 2.5), text: '' }); return beats; }
  for (const c of caps) {
    const len = c.e - c.s;
    if (len > 3.4 && c.words && c.words.length > 3) { const n = Math.ceil(len / 2.6), per = Math.ceil(c.words.length / n);
      for (let i = 0; i < c.words.length; i += per) { const w = c.words.slice(i, i + per); beats.push({ s: w[0].s, e: w[w.length - 1].e, text: w.map(x => x.w).join(' ') }); } }
    else beats.push({ s: c.s, e: c.e, text: c.text });
  }
  // merge very short beats into the next one
  const out = []; for (const b of beats) { const last = out[out.length - 1]; if (last && (last.e - last.s) < 1.0) { last.e = b.e; last.text += ' ' + b.text; } else out.push({ ...b }); }
  out[0].s = 0; for (let i = 0; i < out.length - 1; i++) out[i].e = out[i + 1].s; out[out.length - 1].e = duration;
  return out;
}


// ---- 3D model library (assets/catalog.json, free CC0 Kenney kits) ----
let CATALOG = {}; try { CATALOG = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', 'assets', 'catalog.json'), 'utf8')); } catch (e) {}
const MENU_KITS = { furniture: null, food: 50, 'mini-market': null, car: ['ambulance', 'delivery', 'firetruck', 'garbage-truck', 'hatchback-sports', 'police', 'sedan', 'suv', 'taxi', 'truck', 'van', 'tractor', 'cone', 'box'],
  nature: 60, survival: 40, 'city-suburban': ['planter', 'tree-large', 'tree-small', 'fence', 'fence-low', 'path-stones-short'], 'city-commercial': ['detail-awning', 'detail-parasol-a', 'detail-parasol-b'], holiday: ['bench', 'lantern', 'lantern-hanging', 'present-a-cube', 'present-b-round', 'snowman', 'sled', 'rocks-medium'] };
function assetMenu() {
  const out = [];
  for (const [kit, pick] of Object.entries(MENU_KITS)) {
    let names = Object.keys(CATALOG).filter(k => k.startsWith(kit + '/')).map(k => k.slice(kit.length + 1));
    if (!names.length) continue;
    if (Array.isArray(pick)) names = names.filter(n => pick.includes(n));
    else { names = names.filter(n => !/(_dark|_fall|_detail|Narrow|Round_|debris|wheel|kart|race|-half$|_half|cliff_|ground_|bridge_side|path_|-raw$|-cut$|-wrapper$)/.test(n)); if (typeof pick === 'number') { const step = names.length / pick; names = names.length > pick ? Array.from({ length: pick }, (_, i) => names[Math.floor(i * step)]) : names; } }
    out.push(`${kit}/: ${names.join(' ')}`);
  }
  return out.join('\n');
}
const MENU = assetMenu();

function prompt(beats, title, notes, shortEnd, prev, story) {
  const lines = beats.map(b => `#${b.id} [${b.s.toFixed(1)}-${b.e.toFixed(1)}s] ${b.text}`).join('\n');
  return `You are the film director of a 3D stick-figure animated YouTube story (Egyptian Arabic narration). For EVERY numbered beat below you design ONE separate shot that shows exactly what that line says. Consecutive shots must look different (new camera, new angle, new action or new place) — the video must never feel static.

WORLD: x = left(-4)..right(+4), z = back wall(-2)..front(+2.5) (camera is in front). Floor y=0. Characters are ~2 units tall.
PLACES (set): bedroom, living, kitchen, cafe, corridor, lobby, office, postoffice, prison (cell), police (police station), neighborhood (street with colorful houses and cars), studio (plain), stage (yellow sunburst for big decisions/emotions), street, busstop, park, company (outside a company building), custom (furnish it yourself; give "wall" and "floor" hex colors; "outdoor":true for outside).
time: day | night | sunset | dark
OBJECTS: ${LIB.objects.join(', ')}. Object = {"type","x","z","rot"(degrees),"s"(0.5-2),"color"(hex)}. Use 2-6 objects to show story details (cake+balloons = birthday, desk+computer = work, mailbox = post office, wallclock = time pressure).
CHARACTERS (id): karim (hero, blue shirt red tie), sara (woman, pink dress), boss (old man, brown suit, glasses+mustache), kid, friend, police (officer with cap), prisoner (orange jumpsuit), elder (old man in white robe+turban+beard), villager (man in robe), woman (woman in long dress+headscarf). Character = {"id","action","x","z","face","facing"(camera|left|right|back|other),"icon","to":[x,z] for walk/run}.
actions: ${LIB.actions.join(', ')}   faces: ${LIB.faces.join(', ')}   icons: ${LIB.icons.join(', ')}
camera: "shot": wide|medium|close|orbit, "move": push|pull|pan|orbit|low|high. Alternate shots every beat. close = emotions/punchlines, wide = new place, low = heroic, high = small/sad.
effects ("props"): ${LIB.props.join(', ')}.   "label": almost never (max one per episode part), tiny Arabic badge.
Big objects (building, tree, car, bus, streetlamp, wardrobe, shelf) go in the BACK (z <= -1.2). Never put anything between the camera and the characters.${MENU ? `
3D MODEL LIBRARY (realistic detailed models — prefer these to dress every shot with what the line describes; 3-8 per shot): put {"asset":"kit/name","x","z","rot","s"(0.5-2),"y"(only for things ON a surface: table 0.76, desk 0.9, kitchen counter 1.04, coffee table 0.53)} in "objects". Furniture against the back wall at z=-1.6, never between camera and characters. Pick exactly the names below:
${MENU}` : ''}

Story so far (for context): ${story || '(start)'}
${prev ? 'Previous shot: ' + JSON.stringify(prev) : ''}
${notes ? 'Producer notes: ' + notes : ''}
${beats[0].s < shortEnd ? `Seconds 0-${shortEnd.toFixed(0)} become a YouTube Short: make them extra visual and punchy.` : ''}

Episode: ${title || ''}
BEATS:
${lines}

Return ONLY JSON with exactly ${beats.length} shots, one per beat, in order:
{"shots":[{"beat":${beats[0].id},"set":"living","time":"night","shot":"medium","move":"push","chars":[{"id":"karim","action":"sad","x":0.5,"z":0.6,"facing":"camera"}],"objects":[{"type":"cake","x":-0.6,"z":0.1}],"props":[]}]}`;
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
const OLL = require('./ollama');
async function askOllama(text, model, log) { return JSON.parse(cleanJson(await OLL.ask(text, model, log))); }
async function askOpenRouter(text, key, model, log) {
  const m = model || 'openrouter/free'; let last;
  for (let attempt = 0; attempt < 4; attempt++) {
    log('المخرج: بيسأل OpenRouter (' + m + ')' + (attempt ? ' محاولة ' + (attempt + 1) : '') + '...');
    const r = await fetch('https://openrouter.ai/api/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key, 'X-Title': 'Hawadeet Studio' },
      body: JSON.stringify({ model: m, messages: [{ role: 'user', content: text }], temperature: 0.7 }) });
    const raw = await r.text();
    if (r.status === 429 || r.status >= 500) { last = new Error('OpenRouter ' + r.status + ': ' + raw.slice(0, 150)); await new Promise(res => setTimeout(res, 20000)); continue; }
    if (!r.ok) throw new Error('OpenRouter رد بخطأ ' + r.status + ': ' + raw.slice(0, 200));
    try { const j = JSON.parse(raw); return JSON.parse(cleanJson(j.choices?.[0]?.message?.content || '')); } catch (e) { last = new Error('OpenRouter رد مش JSON'); }
  }
  throw last;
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
    o.objects = (Array.isArray(s.objects) ? s.objects : []).map(b => { if (b && !b.asset && typeof b.type === 'string' && CATALOG[b.type]) b.asset = b.type; return b; })
      .filter(b => b && (LIB.objects.includes(b.type) || (b.asset && CATALOG[b.asset]))).slice(0, 12).map(b => {
      if (b.asset) { const r = { asset: b.asset, x: num(b.x, -6, 6, 0), z: num(b.z, -3, 3, 0) }; if (b.y) r.y = num(b.y, 0, 3, 0); if (b.rot) r.rot = num(b.rot, -360, 360, 0); if (b.s) r.s = num(b.s, .5, 2.5, 1); return r; }
      const r = { type: b.type, x: num(b.x, -6, 6, 0), z: num(b.z, -3, 3, 0) }; if (b.rot) r.rot = num(b.rot, -360, 360, 0); if (b.s) r.s = num(b.s, .3, 3, 1); if (HEX.test(b.color) || (b.type === 'window' && LIB.times.includes(b.color))) r.color = b.color; return r; });
    o.props = (Array.isArray(s.props) ? s.props : []).filter(p => LIB.props.includes(p));
    if (s.label && String(s.label).length <= 30) o.label = String(s.label);
    return o;
  });
  let lastLabel = -99; sc.forEach(s => { if (s.label) { if (s.start - lastLabel < 20) delete s.label; else lastLabel = s.start; } });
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

// any shot longer than ~3 s is split into extra camera shots so something always changes on screen
const SHOT_CYCLE = [['wide', 'push'], ['medium', 'pan'], ['close', 'push'], ['medium', 'low'], ['orbit', 'orbit'], ['close', 'pull'], ['wide', 'high']];
function breakLong(scenes, maxLen = 3.0) {
  const out = []; let k = 0;
  for (const s of scenes) {
    const len = s.end - s.start; const n = Math.max(1, Math.round(len / maxLen));
    for (let i = 0; i < n; i++) {
      const sub = JSON.parse(JSON.stringify(s)); sub.start = s.start + len * i / n; sub.end = s.start + len * (i + 1) / n;
      if (i > 0) { let c = SHOT_CYCLE[k++ % SHOT_CYCLE.length]; if (c[0] === out[out.length - 1].shot) c = SHOT_CYCLE[k++ % SHOT_CYCLE.length]; sub.shot = c[0]; sub.move = c[1]; delete sub.label; }
      out.push(sub);
    }
  }
  // never two identical shots in a row
  for (let i = 1; i < out.length; i++) if (out[i].shot === out[i - 1].shot && out[i].set === out[i - 1].set && (out[i].move || '') === (out[i - 1].move || '')) { const c = SHOT_CYCLE[(i * 3) % SHOT_CYCLE.length]; out[i].shot = c[0] === out[i - 1].shot ? 'close' : c[0]; out[i].move = c[1]; }
  return out;
}

async function direct({ captions, duration, title, notes, shortEnd, settings, log }) {
  const asks = [];
  if (settings.useOllama !== false && (await OLL.status()).running) asks.push(['جهازك (Ollama)', t => askOllama(t, settings.ollamaModel, log)]);
  if (settings.geminiKey) asks.push(['Gemini', t => askGemini(t, settings.geminiKey, settings.geminiModel, log)]);
  if (settings.openrouterKey) asks.push(['OpenRouter', t => askOpenRouter(t, settings.openrouterKey, settings.openrouterModel, log)]);
  if (settings.groqKey && settings.groqDirector) asks.push(['Groq', t => askGroq(t, settings.groqKey, settings.groqModel, log)]);
  if (!asks.length) log('⚠ مفيش مخرج AI متاح. سطّب Ollama (من الإعدادات) علشان المخرج يشتغل على جهازك.');
  const beats = makeBeats(captions, duration).map((b, i) => ({ ...b, id: i + 1 }));
  log(`المخرج: الحدوتة اتقسمت ${beats.length} لقطة.`);
  const dead = new Set(); const by = new Set(); const shots = new Array(beats.length).fill(null); let prev = null;
  const PER = 8;
  for (let k = 0; k < beats.length; k += PER) {
    const part = beats.slice(k, k + PER);
    const story = beats.slice(Math.max(0, k - 6), k).map(b => b.text).join(' ');
    log(`المخرج: لقطات ${part[0].id}–${part[part.length - 1].id} من ${beats.length}`);
    let got = null;
    for (const [name, fn] of asks) {
      if (dead.has(name)) continue;
      try { const raw = await fn(prompt(part, title, notes, shortEnd, prev, story)); const arr = raw?.shots || raw?.scenes || [];
        if (Array.isArray(arr) && arr.length) { got = arr; by.add(name); break; } log(`⚠ ${name} رجّع رد فاضي.`); }
      catch (e) { log('⚠ ' + e.message); if (/401|403|مش متاح|invalid.*key/i.test(e.message)) dead.add(name); }
    }
    part.forEach((b, i) => {
      let sh = got && (got.find(x => +x.beat === b.id) || got[i]);
      if (!sh) { sh = offlineShot(b, prev); by.add('offline'); }
      shots[b.id - 1] = { ...sh, start: b.s, end: b.e };
      prev = shots[b.id - 1];
    });
  }
  const v = validate({ scenes: breakLong(shots) }, duration, captions);
  log(`المخرج (${[...by].join(' + ') || 'offline'}) كتب ${v.scenes.length} لقطة.`);
  return { ...v, by: [...by].join('+') || 'offline' };
}

function offlineShot(b, prev) {
  const r = offline([{ s: b.s, e: b.e, text: b.text }], b.e).scenes[0] || { set: 'studio', chars: [{ id: 'karim', action: 'talk' }] };
  if (prev && !KW.some(([re]) => re.test(b.text))) { r.set = prev.set; r.time = prev.time; r.objects = prev.objects; if (prev.wall) r.wall = prev.wall; if (prev.floor) r.floor = prev.floor; }
  return r;
}

module.exports = { askOpenRouter, askGemini, askGroq, askOllama, MENU, CATALOG, direct, validate, LIB, makeBeats, breakLong };
