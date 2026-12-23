# Landing Page Assets

Drop your real media files into this folder before publishing `apps/landing/`:

- `demo.mp4` — short 30–60s walkthrough showing hold-to-talk dictation, a table command, and a flow diagram.
- `demo-poster.png` — thumbnail frame shown before the user hits play.
- `screenshot-day.png` — screenshot of the app in Day mode.
- `screenshot-night.png` — screenshot of the app in Night mode.
- `screenshot-history.png` — screenshot showing the History sidebar and/or Settings → Advanced (BYOK).

## Before Going Live

In `apps/landing/index.html`:

1. Replace the `.exe` download URL (`YOUR_USERNAME/YOUR_REPO/releases/latest/download/Dictation-Setup-0.1.0.exe`) with your real GitHub Release URL (or CDN link).
2. Replace `YOUR_WEB3FORMS_ACCESS_KEY` with your free access key from <https://web3forms.com>.

## Free Hosting Options

- **Render Static Site** — Root Directory: `apps/landing`, Publish Directory: `.`
- **Netlify** / **Vercel** / **GitHub Pages** — point directly at `apps/landing/` (no build step required).
