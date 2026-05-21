const express = require('express');
const path    = require('path');
const fs      = require('fs');
const crypto  = require('crypto');

const SM_HTML = path.join(__dirname, 'ui.html');

function createSoundManagerRouter({ dataDir, elevenLabsKey, authToken, devMode, defaultVoiceId = null, apiBase = '/api/sounds' }) {
  const router = express.Router();

  function serveHtml(res) {
    const html = fs.readFileSync(SM_HTML, 'utf8');
    const injected = html.replace('<head>', `<head>\n  <script>window.__SM_API = '${apiBase}';</script>`);
    res.set('Content-Type', 'text/html').send(injected);
  }

  const CANDIDATES_DIR  = path.join(dataDir, 'candidates');
  const SOUNDS_MANIFEST = path.join(dataDir, 'manifest.json');

  const SM_COOKIE_VAL = authToken
    ? crypto.createHash('sha256').update('sm:' + authToken).digest('hex')
    : null;

  function getSmCookie(req) {
    for (const seg of (req.headers.cookie ?? '').split(';')) {
      const eq = seg.indexOf('=');
      if (eq !== -1 && seg.slice(0, eq).trim() === 'sm_auth')
        return seg.slice(eq + 1).trim();
    }
    return null;
  }

  function smAuthed(req) {
    return devMode || (SM_COOKIE_VAL !== null && getSmCookie(req) === SM_COOKIE_VAL);
  }

  const devOnly = (req, res, next) =>
    smAuthed(req) ? next() : res.status(403).json({ error: 'Not authorized.' });

  // Sound manager HTML: gate behind dev mode or token auth
  router.get('/sounds-manager.html', (req, res) => {
    if (devMode) return serveHtml(res);

    if (!authToken) return res.status(404).send('Not found');

    // ?key=TOKEN in the URL → validate, set cookie, redirect to clean URL
    if (req.query.key === authToken) {
      res.cookie('sm_auth', SM_COOKIE_VAL, {
        httpOnly: true,
        maxAge:   24 * 60 * 60 * 1000, // 24 hours
        sameSite: 'strict',
        path:     '/',
      });
      return res.redirect('/sounds-manager.html');
    }

    if (smAuthed(req)) return serveHtml(res);
    return res.status(404).send('Not found');
  });

  router.get('/api/sounds/manifest', (req, res) => {
    try { res.json(JSON.parse(fs.readFileSync(SOUNDS_MANIFEST, 'utf8'))); }
    catch { res.json({ candidates: {}, active: {} }); }
  });

  router.put('/api/sounds/manifest', devOnly, (req, res) => {
    try {
      fs.mkdirSync(path.dirname(SOUNDS_MANIFEST), { recursive: true });
      fs.writeFileSync(SOUNDS_MANIFEST, JSON.stringify(req.body, null, 2));
      res.json({ ok: true });
    } catch (err) { res.status(500).json({ error: err.message }); }
  });

  router.post('/api/sounds/candidates/:key/rename', devOnly, (req, res) => {
    const oldKey = req.params.key.replace(/[^a-z0-9\-]/gi, '');
    const newKey = (req.body.newKey ?? '').replace(/[^a-z0-9\-]/gi, '');
    if (!newKey) return res.status(400).json({ error: 'Invalid name' });
    const oldPath = path.join(CANDIDATES_DIR, `${oldKey}.mp3`);
    const newPath = path.join(CANDIDATES_DIR, `${newKey}.mp3`);
    if (!fs.existsSync(oldPath)) return res.status(404).json({ error: 'Not found' });
    if (fs.existsSync(newPath)) return res.status(409).json({ error: 'Name already taken' });
    try { fs.renameSync(oldPath, newPath); res.json({ ok: true }); }
    catch (err) { res.status(500).json({ error: err.message }); }
  });

  router.delete('/api/sounds/candidates/:key', devOnly, (req, res) => {
    const key = req.params.key.replace(/[^a-z0-9\-]/gi, '');
    const p   = path.join(CANDIDATES_DIR, `${key}.mp3`);
    try { if (fs.existsSync(p)) fs.unlinkSync(p); res.json({ ok: true }); }
    catch (err) { res.status(500).json({ error: err.message }); }
  });

  router.post('/api/sounds/generate', devOnly, async (req, res) => {
    const { type, prompt, text, duration = 3, voice = defaultVoiceId } = req.body;
    if (!type) return res.status(400).json({ error: 'Missing type' });
    if (!elevenLabsKey) return res.status(503).json({ error: 'No ElevenLabs key' });

    let manifest = { candidates: {}, active: {} };
    try { manifest = JSON.parse(fs.readFileSync(SOUNDS_MANIFEST, 'utf8')); } catch {}

    const source = type === 'sfx' ? (prompt ?? '') : (text ?? '');
    const slug   = source
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, '')
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 4)
      .join('-')
      .slice(0, 36) || (type === 'sfx' ? 'sfx' : 'tts');
    let key = slug;
    let n   = 2;
    while (manifest.candidates[key]) { key = `${slug}-${n++}`; }

    try {
      let audioBuf;
      if (type === 'sfx') {
        const r = await fetch('https://api.elevenlabs.io/v1/sound-generation', {
          method: 'POST',
          headers: { 'xi-api-key': elevenLabsKey, 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: prompt, duration_seconds: duration, prompt_influence: 0.4 }),
        });
        if (!r.ok) throw new Error(await r.text());
        audioBuf = Buffer.from(await r.arrayBuffer());
      } else {
        const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voice}`, {
          method: 'POST',
          headers: { 'xi-api-key': elevenLabsKey, 'Content-Type': 'application/json' },
          body: JSON.stringify({ text, model_id: 'eleven_turbo_v2_5', voice_settings: { stability: 0.55, similarity_boost: 0.75 } }),
        });
        if (!r.ok) throw new Error(await r.text());
        audioBuf = Buffer.from(await r.arrayBuffer());
      }

      fs.mkdirSync(CANDIDATES_DIR, { recursive: true });
      fs.writeFileSync(path.join(CANDIDATES_DIR, `${key}.mp3`), audioBuf);

      manifest.candidates[key] = type === 'sfx'
        ? { type: 'sfx', prompt, duration, created: new Date().toISOString() }
        : { type: 'tts', text, voice, created: new Date().toISOString() };
      fs.mkdirSync(path.dirname(SOUNDS_MANIFEST), { recursive: true });
      fs.writeFileSync(SOUNDS_MANIFEST, JSON.stringify(manifest, null, 2));

      res.json({ key });
    } catch (err) {
      console.error('Generate error:', err.message);
      res.status(500).json({ error: err.message });
    }
  });

  // Audio file routes — these must be mounted before express.static so the router owns them
  router.get('/sounds/manifest.json', (req, res) => {
    try { res.json(JSON.parse(fs.readFileSync(SOUNDS_MANIFEST, 'utf8'))); }
    catch { res.json({ candidates: {}, active: {} }); }
  });

  router.get('/sounds/candidates/:file', (req, res) => {
    const file = path.basename(req.params.file);
    if (!/^[a-z0-9-]+\.mp3$/i.test(file)) return res.status(400).send('Invalid filename');
    const filePath = path.join(CANDIDATES_DIR, file);
    if (!fs.existsSync(filePath)) return res.status(404).send('Not found');
    res.sendFile(filePath);
  });

  return router;
}

module.exports = createSoundManagerRouter;
