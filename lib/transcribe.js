// Turns a voiceover into timed words + caption lines.
// 1) Groq Whisper (free key) gives real word timings.
// 2) Fallback: the written script (if given) is spread over the speech found by silence detection.
// 3) Last resort: no text, only speech regions (captions off).
const fs = require('fs');
const path = require('path');
const { silences } = require('./media');
const { execFile } = require('child_process');

function localWhisper(file, lang, model, log) {
  return new Promise((resolve, reject) => {
    log('بيفرّغ الصوت بـ Whisper على السيرفر (' + model + ')...');
    execFile(process.env.PYTHON || 'python3', [path.join(__dirname, '..', 'scripts', 'whisper_local.py'), file, lang || '', model], { maxBuffer: 64 * 1024 * 1024 },
      (err, out, errOut) => { if (err) return reject(new Error('Whisper المحلي فشل: ' + (errOut || err.message).slice(-300))); try { resolve(JSON.parse(out)); } catch (e) { reject(e); } });
  });
}

async function groqWhisper(file, key, lang, log) {
  const buf = fs.readFileSync(file);
  if (buf.length > 25 * 1024 * 1024) throw new Error('الملف أكبر من 25MB، Groq مش هيقبله. صغّر جودة الـ MP3.');
  const fd = new FormData();
  fd.append('file', new Blob([buf]), path.basename(file));
  fd.append('model', 'whisper-large-v3');
  fd.append('response_format', 'verbose_json');
  fd.append('timestamp_granularities[]', 'word');
  fd.append('timestamp_granularities[]', 'segment');
  if (lang) fd.append('language', lang);
  log('بيبعت الصوت لـ Groq Whisper...');
  const r = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', { method: 'POST', headers: { Authorization: 'Bearer ' + key }, body: fd });
  if (!r.ok) throw new Error('Groq Whisper رد بخطأ ' + r.status + ': ' + (await r.text()).slice(0, 300));
  const j = await r.json();
  let words = (j.words || []).map(w => ({ w: String(w.word).trim(), s: +w.start, e: +w.end })).filter(w => w.w);
  if (!words.length && j.segments) words = spreadSegments(j.segments.map(s => ({ text: s.text, s: s.start, e: s.end })));
  return { words, text: j.text || words.map(w => w.w).join(' ') };
}

function spreadSegments(segs) {
  const words = [];
  for (const sg of segs) {
    const ws = String(sg.text).trim().split(/\s+/).filter(Boolean); const tot = ws.reduce((a, w) => a + w.length + 1, 0); let acc = 0;
    ws.forEach(w => { const s = sg.s + (sg.e - sg.s) * acc / tot; acc += w.length + 1; words.push({ w, s, e: sg.s + (sg.e - sg.s) * acc / tot }); });
  }
  return words;
}

// spread script sentences over speech regions proportionally to their length
function alignScript(script, speech) {
  const sentences = script.replace(/\r/g, '').split(/(?<=[.!?؟…])\s+|\n+/).map(s => s.trim()).filter(Boolean);
  const words = []; if (!sentences.length || !speech.length) return words;
  const total = speech.reduce((a, r) => a + (r.e - r.s), 0);
  const all = sentences.join(' ').split(/\s+/).filter(Boolean);
  const chars = all.reduce((a, w) => a + w.length + 1, 0);
  // map "speech time" -> real time
  const toReal = st => { let acc = 0; for (const r of speech) { const d = r.e - r.s; if (st <= acc + d) return r.s + (st - acc); acc += d; } return speech[speech.length - 1].e; };
  let c = 0;
  for (const w of all) { const a = c / chars * total; c += w.length + 1; const b = c / chars * total; words.push({ w, s: toReal(a), e: toReal(b) }); }
  return words;
}

function buildCaptions(words) {
  const caps = []; let cur = [];
  const flush = () => { if (cur.length) caps.push({ s: cur[0].s, e: cur[cur.length - 1].e, text: cur.map(w => w.w).join(' '), words: cur }); cur = []; };
  words.forEach((w, i) => {
    cur.push(w);
    const next = words[i + 1];
    const punct = /[.!?؟،,…:]$/.test(w.w);
    const gap = next ? next.s - w.e : 9;
    const span = w.e - cur[0].s;
    if (punct || gap > 0.45 || cur.length >= 7 || span > 3.6) flush();
  });
  flush();
  return caps;
}

async function transcribe({ audio, duration, script, settings, log }) {
  const { speech, sil } = await silences(audio, duration);
  let words = [], source = 'none';
  if (settings.groqKey) {
    try { const r = await groqWhisper(audio, settings.groqKey, settings.lang || 'ar', log); words = r.words; source = 'groq-whisper'; }
    catch (e) { log('⚠ ' + e.message); }
  }
  if (!words.length && process.env.LOCAL_WHISPER === '1') {
    try { words = await localWhisper(audio, settings.lang || 'ar', settings.whisperModel || 'small', log); source = 'whisper-local'; }
    catch (e) { log('⚠ ' + e.message); }
  }
  if (!words.length && script && script.trim()) { words = alignScript(script, speech); source = 'script+silence'; log('اتوزّع النص المكتوب على الكلام بالتقريب (من غير Whisper).'); }
  if (!words.length) log('⚠ مافيش تفريغ ولا نص مكتوب: الحلقة هتطلع من غير كابشن. ضيف مفتاح Groq أو الصق نص الحدوتة.');
  const captions = buildCaptions(words);
  return { words, captions, speech, silences: sil, source };
}

// pick short end: the biggest pause between min and max seconds
function pickShortEnd(captions, sil, duration, min, max) {
  if (duration <= max) return duration;
  const gaps = [];
  for (let i = 0; i < captions.length - 1; i++) gaps.push({ t: (captions[i].e + captions[i + 1].s) / 2, len: captions[i + 1].s - captions[i].e });
  for (const s of sil) gaps.push({ t: (s.s + s.e) / 2, len: s.e - s.s });
  const inRange = gaps.filter(g => g.t >= min && g.t <= max).sort((a, b) => b.len - a.len);
  if (inRange.length) return Math.min(duration, inRange[0].t + Math.min(.4, inRange[0].len / 2));
  return Math.min(duration, max);
}

module.exports = { transcribe, buildCaptions, pickShortEnd, alignScript };
