# Dictation

A calm, local-first **Windows dictation app** built with Electron, React, TypeScript, and a stateless Node.js backend.

Hold `Right Ctrl`, speak naturally in **English, Hindi, or Hinglish**, and release — Dictation cleans up your speech, sketches **tables** and **flow diagrams** on a warm vintage-paper page, and pastes straight into Notepad, Word, Chrome, VS Code, or any app that accepts `Ctrl+V`.

---

## Features

- **Hold-to-talk anywhere** — Global hotkey (`Right Ctrl` default, plus `Right Alt` / `F8`) with automatic paste & clipboard restore.
- **Multilingual & Hinglish** — Supports Auto-detect, English, Hindi, and Hinglish (Roman or Devanagari script).
- **Voice → Tables & Flow Diagrams** — Explicit spoken commands (*"Make a table of…"* / *"Draw a flow diagram of…"*) render editable open-sided ink tables and hand-drawn monochrome flowcharts (with staggered ink-draw reveal).
- **Multi-page paper notebook** — Day (parchment) and Night (obsidian-gold) themes, Undo/Redo, page rename/switch, local history (capped at 100 entries) with search & raw/cleaned comparison, full-bleed zero-margin PDF & Markdown export.
- **Personal Dictionary** — Bias speech-to-text toward custom names, acronyms, and Hinglish spellings (up to 50 terms).
- **Bring Your Own Key (BYOK)** — Users configure their own API keys in **Settings → Advanced** (encrypted locally with Windows DPAPI).
  - **Speech-to-Text (STT):** Gemini, Groq (Whisper), OpenAI, Deepgram
  - **Cleanup & Structure LLM:** Gemini, Claude (Anthropic), GPT (OpenAI), Groq, Grok (xAI)
  - *(Claude and Grok are LLM-only because they do not offer dedicated STT endpoints.)*
- **Privacy & security first** — Audio clips, history, and notebook pages stay in local Windows `AppData`. Audio is deleted after successful paste. The backend logs only timings, byte counts, and numeric token usage — never audio, transcripts, or API keys.

---

## Project Structure

```text
d:\Dictation
├── packages/
│   └── shared/          # Shared TypeScript types, table/diagram/paper formatters, BYOK constants
├── apps/
│   ├── backend/         # Stateless Node.js API (GET /health, POST /v1/dictate, provider adapters)
│   ├── desktop/         # Electron + React + TypeScript desktop app & NSIS installer config
│   └── landing/         # Static vintage-paper marketing site (Netlify-ready, Web3Forms feedback)
├── tests/
│   ├── audio/           # Place your own test audio clips here (gitignored)
│   └── scripts/         # Evaluation runner (npm run eval:testset)
├── render.yaml          # Render deployment blueprint for apps/backend
└── .gitignore
```

---

## Local Development

**Requirements:** Windows 10/11 (64-bit), Node.js 20+ (built with `v22.14.0`). No C++ Build Tools required (`uiohook-napi` and `koffi` use prebuilt N-API binaries).

1. **Install dependencies:**
   ```powershell
   npm install
   ```
2. **Create a `.env` file** at the repo root (gitignored) for local backend testing:
   ```env
   STT_PROVIDER=gemini
   LLM_PROVIDER=gemini
   GEMINI_API_KEY=your_key_here
   GEMINI_STT_MODEL=gemini-3.1-flash-lite
   GEMINI_LLM_MODEL=gemini-3.1-flash-lite
   ALLOW_SERVER_KEYS=true
   ```
3. **Start the backend (Terminal 1):**
   ```powershell
   npm run dev:backend
   ```
4. **Start the desktop app (Terminal 2):**
   ```powershell
   npm run dev
   ```

---

## Build, Test & Package

```powershell
# Build all workspaces (shared, backend, desktop)
npm run build

# Typecheck all workspaces
npm run typecheck

# Run unit & integration test suites
npm run test:step1
npm run test:step2
npm run test:step3
npm run test:step4
npm run test:step6
npm run test:tables
npm run test:diagrams
npm --workspace=@dictation/backend run test:byok
npm --workspace=@dictation/desktop run test:byok

# Smoke-test Electron main/preload/native bindings
npm run smoke:step1

# Build Windows NSIS installer -> release/Dictation-Setup-0.1.0.exe
npm run dist:win
```

*(Note: `release/Dictation-Setup-0.1.0.exe` is unsigned, so Windows SmartScreen will show an unknown-publisher warning on other PCs — click **More info → Run anyway**.)*

---

## Deployment

### Backend on Render
Use [render.yaml](render.yaml) or create a **Web Service** manually:
- **Root Directory:** *(leave blank)*
- **Build Command:** `npm install --include=dev && npm run build:shared && npm run build:backend`
- **Start Command:** `npm --workspace=@dictation/backend run start`
- **Health Check Path:** `/health`
- **Recommended Env Vars (BYOK mode):**
  - `BACKEND_HOST=0.0.0.0`
  - `ALLOW_SERVER_KEYS=false`
  - `RATE_LIMIT_PER_MINUTE=20`
  - `MAX_AUDIO_DURATION_MS=120000`
  - `STT_TIMEOUT_MS=10000`
  - `LLM_TIMEOUT_MS=4000`

### Landing Page on Netlify
- **Base directory:** `apps/landing`
- **Build command:** *(leave blank)*
- **Publish directory:** `apps/landing`
- Before deploying, update the `.exe` release link and `YOUR_WEB3FORMS_ACCESS_KEY` inside `apps/landing/index.html`, and drop screenshots/video into `apps/landing/assets/`.

---

## Pointing the Desktop App at Your Backend

The desktop app reads `DICTATION_BACKEND_URL` if set, otherwise defaults to `DEFAULT_BACKEND_URL` in `apps/desktop/src/main/index.ts`. Currently configured to:

```text
https://dictation-app-d084.onrender.com
```

To change it, update `DEFAULT_BACKEND_URL` and rebuild with `npm run dist:win`.

---

## Security & Privacy Rules

- Never commit `.env` files or API keys to Git.
- Never log audio bytes, transcripts, personal dictionaries, or API keys.
- Transcripts passed to cleanup LLMs are delimited with XML tags (`<transcript>...</transcript>`) to resist prompt injection.
- API keys entered in **Settings → Advanced** are encrypted at rest with Windows DPAPI and never sent back to the renderer process in plain text.
