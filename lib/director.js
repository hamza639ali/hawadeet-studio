// The "director": turns the story (caption lines with times) into a list of 3D scenes.
// Tries Gemini -> Groq -> built-in offline rules. Everything is validated against the engine's library.
const LIB = {
  sets: ['bedroom', 'street', 'busstop', 'office', 'studio', 'stage'],
  times: ['day', 'night'],
  shots: ['wide', 'medium', 'close', 'orbit'],
  chars: ['karim', 'sara', 'boss', 'kid', 'friend'],
  actions: ['idle', 'talk', 'wave', 'walk', 'run', 'jump', 'happy', 'sit', 'sleep', 'shocked', 'sad', 'think', 'idea', 'phone', 'point', 'fist', 'cry', 'angry'],
  faces: ['normal', 'happy', 'sad', 'shock', 'determined', 'blank', 'smug', 'sleep', 'talk'],
  positions: ['left', 'center', 'right'],
  props: ['clocks', 'confetti', 'tumbleweed', 'bus', 'rain'],
  icons: ['heart', 'sweat', 'question', 'exclaim', 'idea']
};

function prompt(caps, duration, title, notes, shortEnd) {
  const lines = caps.map((c, i) => `${i}. [${c.s.toFixed(2)}-${c.e.toFixed(2)}] ${c.text}`).join('\n');
  return `You are the director of a 3D stick-figure animated YouTube story (Egyptian Arabic narration).
Turn the narration below into a list of scenes for our 3D engine. Use ONLY these values:
sets: ${LIB.sets.join(', ')}   (bedroom=room with bed/window/shelves, street=sidewalk+buildings+bench, busstop=street with bus sign and bench, office=desk/computer/chair, studio=plain neutral space, stage=yellow sunburst background with pedestal for big moments/decisions)
time: day | night
shot: ${LIB.shots.join(', ')}
characters (id): karim (main hero, red tie), sara (woman), boss (glasses+mustache), kid (child), friend (cap)
actions: ${LIB.actions.join(', ')}  (walk/run need "pos" and "to"; sit uses the set's seat; sleep lies down, on the bed in bedroom)
faces (optional): ${LIB.faces.join(', ')}
pos: left | center | right
props (optional): ${LIB.props.join(', ')}  (bus only in street/busstop)
icon (optional, per character): ${LIB.icons.join(', ')}
label (optional): very short Arabic text badge on screen for a key moment (max 3 words, use rarely).

Rules:
- Scenes must cover 0 to ${duration.toFixed(2)} seconds with no gaps, in order. Each scene start/end should sit on caption boundaries (use the times given). Typical scene 2-7 seconds.
- 1 to 3 characters per scene. Keep the same set while the story stays in the same place.
- Vary the shot (wide/medium/close/orbit) so it feels edited; use close for emotions and punchlines.
- The first ${shortEnd.toFixed(0)} seconds become a YouTube Short: make them a strong, clear hook with lots of visual change.
- Match the action to what the narration says.
${notes ? '- Director notes from the user: ' + notes : ''}

Episode title: ${title || ''}
Narration lines (index. [start-end] text):
${lines || '(no text available)'}

Return ONLY JSON: {"scenes":[{"start":0,"end":3.2,"set":"bedroom","time":"day","shot":"wide","chars":[{"id":"karim","action":"sleep"}],"props":[],"label":""}]}`;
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

async function askGroq(text, key, model, log) {
  const m = model || 'openai/gpt-oss-120b';
  log('المخرج: بيسأل Groq (' + m + ')...');
  const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
    body: JSON.stringify({ model: m, messages: [{ role: 'user', content: text }], response_format: { type: 'json_object' }, temperature: 0.7 })
  });
  if (!r.ok) throw new Error('Groq رد بخطأ ' + r.status + ': ' + (await r.text()).slice(0, 300));
  const j = await r.json();
  return JSON.parse(cleanJson(j.choices?.[0]?.message?.content || ''));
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

function validate(raw, duration, caps) {
  let sc = Array.isArray(raw?.scenes) ? raw.scenes : Array.isArray(raw) ? raw : [];
  sc = sc.map(s => ({ ...s, start: +s.start || 0, end: +s.end || 0 })).filter(s => s.end > s.start).sort((a, b) => a.start - b.start);
  if (!sc.length) return null;
  const fixes = [];
  let prevSet = 'studio';
  sc = sc.map((s, i) => {
    const o = { start: Math.max(0, s.start), end: Math.min(duration, s.end) };
    o.set = LIB.sets.includes(s.set) ? s.set : prevSet; if (o.set !== s.set) fixes.push(`مكان "${s.set}" ← ${o.set}`); prevSet = o.set;
    o.time = s.time === 'night' ? 'night' : 'day';
    o.shot = LIB.shots.includes(s.shot) ? s.shot : LIB.shots[i % 3];
    o.chars = (Array.isArray(s.chars) ? s.chars : []).slice(0, 3).map(c => {
      const a = LIB.actions.includes(c.action) ? c.action : 'idle'; if (a !== c.action && c.action) fixes.push(`حركة "${c.action}" ← ${a}`);
      const r = { id: LIB.chars.includes(c.id) ? c.id : 'karim', action: a };
      if (LIB.positions.includes(c.pos)) r.pos = c.pos; if (LIB.positions.includes(c.to)) r.to = c.to;
      if (LIB.faces.includes(c.face)) r.face = c.face; if (LIB.icons.includes(c.icon)) r.icon = c.icon;
      return r;
    });
    if (!o.chars.length) o.chars = [{ id: 'karim', action: 'idle' }];
    o.props = (Array.isArray(s.props) ? s.props : []).filter(p => LIB.props.includes(p));
    if (s.label && String(s.label).length <= 30) o.label = String(s.label);
    return o;
  });
  // make contiguous
  sc[0].start = 0;
  for (let i = 0; i < sc.length - 1; i++) { if (sc[i + 1].start < sc[i].start + .3) sc[i + 1].start = sc[i].start + .3; sc[i].end = sc[i + 1].start; }
  sc[sc.length - 1].end = duration;
  sc = sc.filter(s => s.end - s.start > .2);
  return { scenes: sc, fixes };
}

async function direct({ captions, duration, title, notes, shortEnd, settings, log }) {
  const text = prompt(captions, duration, title, notes, shortEnd);
  const tries = [];
  if (settings.geminiKey) tries.push(['Gemini', () => askGemini(text, settings.geminiKey, settings.geminiModel, log)]);
  if (settings.groqKey) tries.push(['Groq', () => askGroq(text, settings.groqKey, settings.groqModel, log)]);
  if (settings.githubToken) tries.push(['GitHub Models', () => askGithubModels(text, settings.githubToken, settings.githubModel, log)]);
  for (const [name, fn] of tries) {
    try { const raw = await fn(); const v = validate(raw, duration, captions); if (v && v.scenes.length) { log(`المخرج (${name}) كتب ${v.scenes.length} مشهد.`); return { ...v, by: name }; } log(`⚠ ${name} رجّع رد مش مفهوم.`); }
    catch (e) { log('⚠ ' + e.message); }
  }
  log('المخرج المدمج (من غير إنترنت) هو اللي هيكتب المشاهد.');
  const v = validate(offline(captions, duration), duration, captions);
  return { ...v, by: 'offline' };
}

module.exports = { direct, validate, LIB };
