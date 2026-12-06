// Cloudflare Workers AI image generation (FLUX.2 klein 4B: free daily allocation, Apache-2.0 model).
// Up to 4 reference images keep characters looking the same in every shot.
const MODEL = '@cf/black-forest-labs/flux-2-klein-4b';
async function cfImage({ prompt, refs = [], width = 768, height = 1344, seed, log = () => {} }) {
  const acc = process.env.CLOUDFLARE_ACCOUNT_ID, tok = process.env.CLOUDFLARE_API_TOKEN;
  if (!acc || !tok) throw new Error('مفاتيح Cloudflare مش موجودة');
  const url = `https://api.cloudflare.com/client/v4/accounts/${acc}/ai/run/${MODEL}`;
  let p = prompt;
  for (let attempt = 0; attempt < 4; attempt++) {
    const fd = new FormData(); fd.append('prompt', p.slice(0, 2000)); fd.append('width', String(width)); fd.append('height', String(height));
    if (seed != null) fd.append('seed', String(seed + attempt));
    refs.slice(0, 4).forEach((b, i) => fd.append('input_image_' + i, new Blob([b], { type: 'image/jpeg' }), `ref${i}.jpg`));
    try {
      const r = await fetch(url, { method: 'POST', headers: { Authorization: 'Bearer ' + tok }, body: fd });
      const j = await r.json().catch(() => ({}));
      const img = j.result && j.result.image;
      if (r.ok && img) return Buffer.from(img, 'base64');
      const msg = JSON.stringify(j.errors || j).slice(0, 200);
      if (r.status === 429 || /neuron|limit|quota/i.test(msg)) throw Object.assign(new Error('حصة Cloudflare اليومية خلصت'), { quota: true });
      log(`⚠ صورة (محاولة ${attempt + 1}): ${msg}`);
      if (/flagged/i.test(msg)) p = prompt.replace(/\b(cigarette|blood|gun|knife|dead|death|kill\w*|fight\w*|poison\w*|drunk)\b/gi, '') + ', family friendly';
    } catch (e) { if (e.quota) throw e; log('⚠ صورة: ' + e.message); }
    await new Promise(r => setTimeout(r, 2000 * (attempt + 1)));
  }
  throw new Error('الصورة مارضيتش تتعمل');
}
module.exports = { cfImage, MODEL };
