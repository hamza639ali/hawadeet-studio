// AI-image director: turns the timed transcript into shots (one image each, ~2.5-4.5 s),
// with an English image prompt, the characters in frame, camera move and place/time for sound.
const D = require('./director');
const CAMS = ['push', 'pull', 'pan-left', 'pan-right', 'up', 'down', 'static'];
const PLACES = ['street', 'park', 'office', 'living', 'bedroom', 'kitchen', 'cafe', 'prison', 'police', 'corridor', 'neighborhood', 'busstop'];

function beats(captions, duration) {
  const words = []; (captions || []).forEach(c => (c.words || [{ w: c.text, s: c.s ?? c.start, e: c.e ?? c.end }]).forEach(w => words.push({ w: w.w || w.text, s: +w.s, e: +w.e })));
  const out = []; let cur = null;
  for (const w of words) {
    if (!cur) cur = { s: w.s, e: w.e, text: w.w };
    else { cur.e = w.e; cur.text += ' ' + w.w; }
    const len = cur.e - cur.s, stop = /[.!؟?…،,"]$/.test(w.w);
    if (len >= 3.6 || (len >= 2.0 && stop)) { out.push(cur); cur = null; }
  }
  if (cur) { if (out.length && cur.e - cur.s < 1.6) { out[out.length - 1].e = cur.e; out[out.length - 1].text += ' ' + cur.text; } else out.push(cur); }
  if (out.length) { out[0].s = 0; out[out.length - 1].e = duration; for (let i = 1; i < out.length; i++) out[i].s = out[i - 1].e; }
  return out;
}

function prompt(bs, series, notes, prev) {
  const chars = series.characters.map(c => `- ${c.id}: ${c.name} = ${c.desc}`).join('\n');
  return `You are the storyboard director of an animated Egyptian Arabic drama series "${series.title}".
World: ${series.world}
Characters (use ONLY these ids in "chars"):
${chars}
For EACH beat below write exactly one shot. Return ONLY JSON: {"shots":[{"i":0,"chars":["salem"],"prompt":"...","motion":"...","cam":"push","place":"street","time":"day"}]}
- prompt: ENGLISH, a vivid single-frame description for an image model: who is in frame (by name + key look), exact action and facial expression, location details, time of day, lighting, camera angle (close-up / medium shot / wide shot / over-the-shoulder / low angle). Vertical 9:16 framing.
- Show what the narration says at that moment. Vary shot sizes and angles; a close-up on faces at emotional lines; wide establishing shots when the place changes; inserts of objects (letter, contract, envelope, fish, pond) with chars [].
- motion: ENGLISH, what MOVES during this 2-4 second shot (for an image-to-video model): body action (walks toward camera, turns his head, raises the letter, laughs and claps, sits down, runs), facial change, cloth/hair/water/leaves movement, and one camera move (slow dolly in, pan left, tracking shot). Always some clear character motion when a character is in frame.
- Keep continuity: same place and clothes across consecutive shots unless the story moves.
- chars: ids visible in the frame (0-3). cam: one of ${CAMS.join(', ')}. place (for ambient sound): one of ${PLACES.join(', ')}. time: day|sunset|night.
- Never show text, letters with readable writing, logos or watermarks.
${notes ? 'Director notes: ' + notes : ''}
${prev ? 'Previous shot: ' + prev : ''}
Beats:
${bs.map((b, k) => `${k}: (${b.s.toFixed(1)}-${b.e.toFixed(1)}s) ${b.text}`).join('\n')}`;
}

async function shotList({ captions, duration, series, notes = '', settings = {}, log = () => {} }) {
  const bs = beats(captions, duration); const shots = []; const env = process.env;
  for (let i = 0; i < bs.length; i += 8) {
    const chunk = bs.slice(i, i + 8); let j = null; const text = prompt(chunk, series, notes, shots.length ? shots[shots.length - 1].prompt : '');
    const tries = [];
    if (env.OPENROUTER_API_KEY) tries.push(() => D.askOpenRouter(text, env.OPENROUTER_API_KEY, settings.openrouterModel, log));
    if (env.GEMINI_API_KEY) tries.push(() => D.askGemini(text, env.GEMINI_API_KEY, settings.geminiModel, log));
    if (env.GROQ_API_KEY) tries.push(() => D.askGroq(text, env.GROQ_API_KEY, settings.groqModel, log));
    for (const f of tries) { try { j = await f(); if (j && Array.isArray(j.shots)) break; } catch (e) { log('⚠ ' + e.message.slice(0, 120)); } }
    chunk.forEach((b, k) => {
      const s = (j && j.shots && (j.shots.find(x => +x.i === k) || j.shots[k])) || {};
      const ids = series.characters.map(c => c.id);
      shots.push({ start: +b.s.toFixed(2), end: +b.e.toFixed(2), text: b.text,
        chars: (Array.isArray(s.chars) ? s.chars : []).filter(c => ids.includes(c)).slice(0, 3),
        motion: String(s.motion || 'subtle natural movement, breathing, slight head turn, gentle camera push in').slice(0, 400),
        prompt: String(s.prompt || (shots.length ? shots[shots.length - 1].prompt : series.world)).slice(0, 1200),
        cam: CAMS.includes(s.cam) ? s.cam : CAMS[(i + k) % 6], set: PLACES.includes(s.place) ? s.place : 'neighborhood', time: ['day', 'sunset', 'night'].includes(s.time) ? s.time : 'day' });
    });
  }
  return shots;
}
module.exports = { shotList, beats };
