// Step 1 on GitHub: find the new voiceover, transcribe it, let the director write scenes, plan the render jobs.
const fs = require('fs');
const path = require('path');
const { ROOT, config, epDir, findAudio, setOutput, summary, log } = require('./gh-common');
const { probeDuration } = require('../lib/media');
const { transcribe, pickShortEnd } = require('../lib/transcribe');
const { direct } = require('../lib/director');

const AUDIO_RE = /\.(mp3|wav|m4a|aac|ogg|flac)$/i;

function slug(name) { return name.normalize('NFC').replace(/[\\/:*?"<>|#%{}^~\[\]`]+/g, ' ').replace(/\s+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || ('episode-' + Date.now()); }

// move inbox/<name>.mp3 (+ <name>.txt script, <name>.notes.txt) into episodes/<name>/
function takeFromInbox() {
  const inbox = path.join(ROOT, 'inbox');
  let files = [];
  try { const ev = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')); for (const c of ev.commits || []) files.push(...(c.added || []), ...(c.modified || [])); } catch (e) {}
  files = files.filter(f => f.startsWith('inbox/') && AUDIO_RE.test(f) && fs.existsSync(path.join(ROOT, f)));
  if (!files.length) files = (fs.existsSync(inbox) ? fs.readdirSync(inbox) : []).filter(f => AUDIO_RE.test(f)).map(f => 'inbox/' + f);
  if (!files.length) return null;
  const rel = files[files.length - 1]; const base = path.basename(rel).replace(AUDIO_RE, '');
  const name = slug(base); const dir = epDir(name); fs.mkdirSync(dir, { recursive: true });
  const ext = path.extname(rel).toLowerCase();
  fs.renameSync(path.join(ROOT, rel), path.join(dir, 'voice' + ext));
  const move = (from, to) => { const p = path.join(inbox, from); if (fs.existsSync(p)) fs.renameSync(p, path.join(dir, to)); };
  move(base + '.notes.txt', 'notes.txt'); move(base + '.txt', 'script.txt');
  fs.writeFileSync(path.join(dir, 'title.txt'), base);
  return name;
}

(async () => {
  const cfg = config();
  const mode = process.env.MODE || 'full';
  let name = (process.env.EPISODE || '').trim();
  if (!name) { name = takeFromInbox(); if (!name) { log('مفيش ملف صوت جديد في inbox.'); setOutput('skip', 'true'); return; } }
  const dir = epDir(name); if (!fs.existsSync(dir)) throw new Error('الفولدر مش موجود: episodes/' + name);
  const audioName = findAudio(dir); if (!audioName) throw new Error('مفيش voice.mp3 جوه episodes/' + name);
  const audio = path.join(dir, audioName);
  const read = f => { try { return fs.readFileSync(path.join(dir, f), 'utf8').trim(); } catch (e) { return ''; } };
  const title = read('title.txt') || name, script = read('script.txt'), notes = read('notes.txt');
  const epFile = path.join(dir, 'episode.json');
  let ep = null; try { ep = JSON.parse(fs.readFileSync(epFile, 'utf8')); } catch (e) {}
  const duration = await probeDuration(audio);
  let inp = {}; try { inp = JSON.parse(read('input.json') || '{}'); } catch (e) {}
  const format = inp.format === 'short' ? 'short' : 'both';
  if (mode === 'seo' && ep) { // only (re)write the YouTube SEO pack, no render
    const { makeSeo } = require('../lib/seo'); const seo = await makeSeo({ title, duration: ep.duration || duration, shortEnd: ep.shortEnd || 45, captions: ep.captions, settings: cfg, log });
    fs.writeFileSync(path.join(dir, 'seo.json'), JSON.stringify(seo, null, 1)); log(`SEO: ${seo.chapters.length} فصول`);
    setOutput('ep', name); setOutput('title', name); setOutput('skip', 'false'); setOutput('jobs', JSON.stringify([{ fmt: 'h', k: 0, f0: 0, f1: 1 }])); return;
  }
  if (mode === 'full' || !ep) {
    log(`الحلقة: ${process.env.QUIET ? name : title} (${duration.toFixed(1)} ثانية)`);
    const tr = await transcribe({ audio, duration, script, settings: cfg, log });
    const shortEnd = format === 'short' ? duration : pickShortEnd(tr.captions, tr.silences, duration, cfg.shortMin, cfg.shortMax);
    log(`التفريغ (${tr.source}): ${tr.words.length} كلمة · الشورت لحد ${shortEnd.toFixed(1)} ث`);
    const d = await direct({ captions: tr.captions, duration, title, notes, shortEnd, settings: cfg, log });
    ep = { title, duration, shortEnd, captions: tr.captions, transcribedBy: tr.source, directedBy: d.by, scenes: d.scenes };
    { const used = new Set(); ep.scenes.forEach(sc => (sc.objects || []).forEach(o => o.asset && used.add(o.asset))); log(`موديلات المكتبة: ${used.size} موديل مختلف في ${ep.scenes.filter(sc => (sc.objects || []).some(o => o.asset)).length} لقطة`); }
    if (d.fixes && d.fixes.length) log('الفحص بدّل: ' + [...new Set(d.fixes)].slice(0, 8).join('، '));
    try { const { makeSeo } = require('../lib/seo'); const seo = await makeSeo({ title, duration, shortEnd, captions: tr.captions, settings: cfg, log });
      fs.writeFileSync(path.join(dir, 'seo.json'), JSON.stringify(seo, null, 1)); log(`SEO: عنوان + وصف + تاجز للحلقة والشورت، و${seo.chapters.length} فصول`); } catch (e) { log('⚠ SEO: ' + e.message); }
  } else log('رندر بس بالمشاهد اللي في episode.json');
  ep.title = title; ep.duration = duration; ep.capColor = cfg.capColor; ep.titleOn = read('titleOn.txt') === '1';
  ep.format = format; if (format === 'short') ep.shortEnd = duration;
  ep.sound = { music: inp.music !== false && cfg.music !== false, sfx: inp.sfx !== false && cfg.sfx !== false };
  fs.writeFileSync(epFile, JSON.stringify(ep, null, 2));
  // plan jobs
  const fps = +cfg.fps || 30, per = Math.max(120, +cfg.framesPerJob || 540);
  const jobs = [];
  const plan = (fmt, end, maxJobs, pj = per) => { const total = Math.round(end * fps); const n = Math.max(1, Math.min(maxJobs, Math.ceil(total / pj))); const step = Math.ceil(total / n);
    for (let k = 0; k < n; k++) { const f0 = k * step, f1 = Math.min(total, f0 + step); if (f1 > f0) jobs.push({ fmt, k, f0, f1 }); } };
  if (format === 'short') plan('v', duration, 20, 300); else { plan('h', duration, 40); plan('v', ep.shortEnd, 8); }
  log(format === 'short' ? `شورت بس: ${duration.toFixed(1)} ث على ${jobs.length} جهاز` : `عرضي + شورت: ${jobs.length} جهاز`);
  setOutput('ep', name); setOutput('title', process.env.QUIET ? name : title); setOutput('skip', 'false'); setOutput('jobs', JSON.stringify(jobs));
  if (!process.env.QUIET) summary(`## ${title}\n- المدة: ${duration.toFixed(1)} ث · الشورت: ${ep.shortEnd.toFixed(1)} ث\n- التفريغ: ${ep.transcribedBy} · المخرج: ${ep.directedBy} · ${ep.scenes.length} مشهد\n- أجزاء الرندر: ${jobs.length}`);
})().catch(e => { console.error('❌ ' + e.message); process.exit(1); });
