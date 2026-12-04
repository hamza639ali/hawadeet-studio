// shared helpers for the GitHub Actions scripts
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');

function config() {
  const c = JSON.parse(fs.readFileSync(path.join(ROOT, 'studio.config.json'), 'utf8'));
  return {
    ...c,
    geminiKey: process.env.GEMINI_API_KEY || '',
    groqKey: process.env.GROQ_API_KEY || '',
    openrouterKey: process.env.OPENROUTER_API_KEY || '',
    githubToken: process.env.GITHUB_TOKEN || ''
  };
}
function dims(cfg, fmt) { const big = cfg.quality === '720' ? [1280, 720] : [1920, 1080]; return fmt === 'v' ? [big[1], big[0]] : big; }
function epDir(name) { return path.join(ROOT, 'episodes', name); }
function findAudio(dir) { return fs.readdirSync(dir).find(f => /^voice\.(mp3|wav|m4a|aac|ogg|flac)$/i.test(f)); }
function setOutput(k, v) { if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `${k}<<__EOF__\n${v}\n__EOF__\n`); console.log(`output ${k}=${String(v).slice(0, 200)}`); }
function summary(md) { if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + '\n'); }
const log = m => console.log('• ' + m);

module.exports = { ROOT, config, dims, epDir, findAudio, setOutput, summary, log };
