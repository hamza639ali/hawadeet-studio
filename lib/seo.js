// YouTube SEO pack for every episode: title / description / tags for the long video AND the Short,
// plus chapters (timestamps) for the long video. Uses the same free AI as the director; falls back to rules.
const D = require('./director');

const mmss = t => { t = Math.max(0, Math.round(t)); const h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), s = t % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s).padStart(2, '0'); };

function blocks(captions, duration, size = 15) { // transcript in ~15 s blocks with start times
  const words = []; (captions || []).forEach(c => (c.words || []).forEach(w => words.push(w)));
  if (!words.length) (captions || []).forEach(c => words.push({ w: c.text, s: c.start }));
  const out = []; let cur = null;
  for (const w of words) { if (!cur || w.s - cur.t >= size) { cur = { t: w.s, text: '' }; out.push(cur); } cur.text += (cur.text ? ' ' : '') + (w.w || w.text || ''); }
  return out;
}

function prompt({ title, duration, shortEnd, captions }) {
  const b = blocks(captions, duration);
  const shortText = b.filter(x => x.t < shortEnd).map(x => x.text).join(' ');
  return `You are a YouTube SEO expert for an Arabic (Egyptian) animated story channel called "حكايات وقصص" (3D cartoon stories).
Write everything in Arabic (Egyptian-friendly, clear). Return ONLY JSON:
{"long":{"title":"","description":"","tags":[]},"short":{"title":"","description":"","tags":[]},"chapters":[{"t":0,"title":""}]}
Rules:
- long.title: max 70 chars, curiosity + main keyword, no clickbait lies, may include one emoji.
- long.description: 3 short paragraphs (hook, what happens without spoiling the end, call to subscribe), then 5-8 hashtags on the last line. Do NOT put the chapters in it (they are added automatically).
- long.tags: 15-25 search tags (Arabic + a few English), each under 30 chars, total under 450 chars.
- short.title: max 60 chars, punchy and clear. Do NOT put #shorts in the title.
- short.description: 1-2 lines + "القصة كاملة على القناة" + 3-5 hashtags including #shorts.
- short.tags: 10-15 tags.
- chapters: 4-10 chapters for the long video. First at t=0. Each at least 15 seconds apart. t must be one of the block start times below. Chapter titles max 40 chars, describe what happens.
Episode name: ${title || '(none)'} — length ${Math.round(duration)} s. The Short is the first ${Math.round(shortEnd)} s.
Short part text: ${shortText.slice(0, 1200)}
Full story in timed blocks (seconds: text):
${b.map(x => `${x.t.toFixed(1)}: ${x.text}`).join('\n').slice(0, 9000)}`;
}

function clean(j, { title, duration, shortEnd, captions }) {
  const s = v => String(v || '').replace(/\s+\n/g, '\n').trim();
  const tags = (a, n) => [...new Set((Array.isArray(a) ? a : String(a || '').split(',')).map(x => String(x).replace(/^#/, '').trim()).filter(Boolean))].slice(0, n);
  const out = { long: { title: s(j.long?.title).slice(0, 100) || title || 'حكاية جديدة', description: s(j.long?.description), tags: tags(j.long?.tags, 30) },
    short: { title: s(j.short?.title).slice(0, 100) || (title || 'حكاية'), description: s(j.short?.description), tags: tags(j.short?.tags, 20) } };
  out.short.title = out.short.title.replace(/\s*#shorts\b/ig, '').trim();
  if (!/#shorts/i.test(out.short.description)) out.short.description = (out.short.description + '\n#shorts').trim();
  let total = 0; out.long.tags = out.long.tags.filter(t => (total += t.length + 1) <= 490);
  // chapters: YouTube needs first at 0:00, >= 3 chapters, each >= 10 s
  const bl = blocks(captions, duration).map(x => x.t);
  let ch = (Array.isArray(j.chapters) ? j.chapters : []).map(c => ({ t: Math.max(0, +c.t || 0), title: s(c.title).slice(0, 60) })).filter(c => c.title && c.t < duration - 10).sort((a, b) => a.t - b.t);
  ch = ch.map(c => ({ ...c, t: bl.length ? bl.reduce((p, x) => Math.abs(x - c.t) < Math.abs(p - c.t) ? x : p, bl[0]) : c.t }));
  const fixed = []; for (const c of ch) { if (!fixed.length) { fixed.push({ ...c, t: 0 }); continue; } if (c.t - fixed[fixed.length - 1].t >= 12) fixed.push(c); }
  if (fixed.length < 3) { fixed.length = 0; const n = Math.max(3, Math.min(8, Math.floor(duration / 30))); for (let i = 0; i < n; i++) fixed.push({ t: Math.round(i * duration / n), title: i === 0 ? 'البداية' : i === n - 1 ? 'النهاية' : 'الجزء ' + (i + 1) }); }
  out.chapters = fixed.map(c => ({ t: c.t, time: mmss(c.t), title: c.title }));
  out.long.chaptersText = out.chapters.map(c => `${c.time} ${c.title}`).join('\n');
  out.long.fullDescription = [out.long.description.replace(/\n?(#\S+\s*)+$/, '').trim(), '', '⏱️ فصول الحكاية:', out.long.chaptersText, '', (out.long.description.match(/(#\S+\s*)+$/) || [''])[0].trim()].join('\n').trim();
  out.short.fullDescription = out.short.description;
  return out;
}

async function makeSeo(opts) {
  const { settings = {}, log = () => {} } = opts; const text = prompt(opts); let j = null;
  const env = process.env; const L = m => log('SEO: ' + m.replace(/^المخرج: ?/, ''));
  const tries = [];
  if (env.OPENROUTER_API_KEY) tries.push(() => D.askOpenRouter(text, env.OPENROUTER_API_KEY, settings.openrouterModel, L));
  if (env.GEMINI_API_KEY) tries.push(() => D.askGemini(text, env.GEMINI_API_KEY, settings.geminiModel, L));
  if (env.GROQ_API_KEY) tries.push(() => D.askGroq(text, env.GROQ_API_KEY, settings.groqModel, L));
  for (const f of tries) { try { j = await f(); if (j && (j.long || j.chapters)) break; } catch (e) { L('⚠ ' + e.message.slice(0, 120)); } }
  return clean(j || {}, opts);
}
module.exports = { makeSeo, mmss };
