# express-sound-manager

A self-contained Express router for managing and serving game audio. Drop it into any Node.js/Express app to get a browser UI for generating sound effects and TTS clips via ElevenLabs, organizing them into cue slots, and serving them to your game at runtime.

## What it does

- Serves a browser UI at `/sounds-manager.html` for building your sound library
- Generates SFX and TTS clips via ElevenLabs and saves them to disk
- Stores all assignments, volumes, and behaviors in a `manifest.json` your game reads at runtime
- Serves audio files at `/sounds/candidates/:file` and the manifest at `/sounds/manifest.json`
- Handles auth — open in dev mode locally, token-protected on hosted deployments

## Install

Copy the `sound-manager/` folder into your project, or install directly from GitHub:

```
npm install github:mhughes72/express-sound-manager
```

## Quick start

### 1. Mount the router

In your `server.js`, mount **before** `express.static`:

```js
const createSoundManager = require('express-sound-manager');
// or: require('./sound-manager') if copied locally

app.use(createSoundManager({
  dataDir:        path.join(__dirname, 'public', 'sounds'),
  elevenLabsKey:  process.env.ELEVENLABS_API_KEY,
  authToken:      process.env.SOUND_MANAGER_TOKEN,
  devMode:        process.env.DEV === '1',
  defaultVoiceId: 'your-elevenlabs-voice-id',  // optional
}));

app.use(express.static(path.join(__dirname, 'public')));
```

### 2. Seed the manifest

On first startup, write your app's event groups into the manifest if they aren't there yet:

```js
const fs   = require('fs');
const path = require('path');
const MANIFEST = path.join(__dirname, 'public', 'sounds', 'manifest.json');
const SEED     = require('./my-app-seed.json');

let mf = {};
try { mf = JSON.parse(fs.readFileSync(MANIFEST, 'utf8')); } catch {}
if (!mf.eventGroups) {
  Object.assign(mf, SEED);
  fs.mkdirSync(path.dirname(MANIFEST), { recursive: true });
  fs.writeFileSync(MANIFEST, JSON.stringify(mf, null, 2));
}
```

### 3. Create your seed file

Copy `example-seed.json` and replace the events with whatever cues your app needs:

```json
{
  "eventGroups": [
    { "key": "main", "label": "Game Events", "events": ["start", "win", "lose"] }
  ],
  "cueDescriptions": {
    "start": "Game starts",
    "win":   "Player wins",
    "lose":  "Player loses"
  },
  "behaviors": {
    "bg-music": { "loop": true, "duck": true }
  }
}
```

### 4. Start the server

```
node server.js --dev        # dev mode — auth bypassed, UI open to anyone
```

Open `http://localhost:3000/sounds-manager.html`.

## Config options

| Option | Required | Description |
|---|---|---|
| `dataDir` | yes | Absolute path to the folder that will hold `manifest.json` and `candidates/`. |
| `elevenLabsKey` | no | ElevenLabs API key. Required for SFX/TTS generation; UI loads without it. |
| `authToken` | no | Secret token for production auth (see Auth below). |
| `devMode` | no | `true` bypasses all auth. Use locally. |
| `defaultVoiceId` | no | ElevenLabs Voice ID pre-filled in the TTS generation form. |
| `apiBase` | no | URL prefix for all API routes. Defaults to `/api/sounds`. |

## Routes

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/sounds-manager.html` | dev or token | Serves the browser UI. |
| GET | `/api/sounds/manifest` | public | Returns `manifest.json`. |
| PUT | `/api/sounds/manifest` | required | Writes the full manifest. |
| POST | `/api/sounds/candidates/:key/rename` | required | Renames a candidate file. |
| DELETE | `/api/sounds/candidates/:key` | required | Deletes a candidate file. |
| POST | `/api/sounds/generate` | required | Generates a clip via ElevenLabs and saves to `candidates/`. |
| GET | `/sounds/manifest.json` | public | Alias for game clients reading the manifest. |
| GET | `/sounds/candidates/:file` | public | Streams an MP3 from `dataDir/candidates/`. |

## Auth

| Mode | How to enable | Effect |
|---|---|---|
| Dev | `devMode: true` | All routes open, no auth. |
| Token | Set `authToken` | `/sounds-manager.html?key=TOKEN` sets a 24-hour cookie and redirects to the clean URL. Requests without a valid cookie get a 404. |

For hosted deployments set `SOUND_MANAGER_TOKEN` in your environment and share the `?key=` URL with collaborators.

## Seed file format

```json
{
  "eventGroups": [
    { "key": "group-key", "label": "Display Label", "events": ["cue-a", "cue-b"] }
  ],
  "cueDescriptions": {
    "cue-a": "Shown as a subtitle in the UI"
  },
  "behaviors": {
    "cue-a": { "loop": true, "duck": true },
    "cue-b": { "volOnly": true }
  }
}
```

**`behaviors` flags:**

| Flag | Effect |
|---|---|
| `loop: true` | Clip plays on repeat. |
| `duck: true` | Auto-silences while listening (e.g. during speech recognition). |
| `volOnly: true` | Shows only a volume slider — no candidate pool. Use for TTS volume controls. |

## Manifest format

`manifest.json` is written by the UI and read by your game at runtime:

```json
{
  "candidates":      { "clip-key": { "type": "sfx", "prompt": "...", "gain": 1.0 } },
  "cues":            { "correct": [ { "id": "t1", "name": "SFX", "pool": ["clip-key"] } ] },
  "volumes":         { "correct": 0.9 },
  "chipGains":       { "correct": { "t1": { "clip-key": 1.0 } } },
  "labels":          { "correct": { "name": "Correct Answer", "desc": "..." } },
  "behaviors":       { "bg-music": { "loop": true, "duck": true } },
  "eventGroups":     [ { "key": "game", "label": "Game Cues", "events": ["correct"] } ],
  "cueDescriptions": { "correct": "Any player answers correctly" }
}
```

Your game reads `cues` to know which clips to play, `volumes` for level, and `behaviors` for loop/duck. Everything else is managed by the UI.

## Using the UI

Open `/sounds-manager.html` (requires dev mode or a valid token cookie).

**Left panel — generate and browse:**
1. Click **Generate New Sound** and choose **SFX** (prompt-based) or **Voice (TTS)**.
2. Hit **Generate** — clips appear in **Just Generated** as they finish.
3. Audition, keep, or discard before they land in the candidates list.
4. Drag any candidate card to a cue track on the right panel.

**Right panel — cue slots:**
- Each cue shows its tracks as collapsed badges. Click a badge to expand the pool editor.
- The **vol** slider sets playback volume for that cue.
- Pool chips have a **▶** preview button and **✕** to remove from the pool.
- Changes auto-save 600 ms after the last edit.

**Candidates list:**
- Each card shows a loudness meter (RMS bar, peak tick, dB reading).
- **✕** deletes the file from disk. Cannot delete a clip that's in an active pool.
- **Delete all unused** removes every candidate not assigned to any pool.

## Requirements

- Node.js 18+
- Express 4+
- ElevenLabs API key (optional — only needed for clip generation)
