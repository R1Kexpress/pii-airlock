# PII Airlock

Chrome extension (Manifest V3) for the [#BuildHybridAI 2026](https://buildhybridai.devpost.com/) hackathon: detect sensitive data in chat prompts, mask it before send, and restore it in responses. Hybrid inference uses **Firebase AI Logic** (Gemini Nano on-device when the browser supports it, cloud fallback otherwise).

## Live demo & landing page

The static site in [`site/`](site/) explains the product, documents the privacy model, and includes an **in-browser regex demo** (same `src/detection` and `src/vault` code as the extension—no network calls on the demo page).

| Artifact | How to open |
|----------|-------------|
| Local preview | `npm run build:site` then `npx serve site/dist` (or any static file server) |
| Hosted URL | Deploy with Firebase Hosting (see [Deploy hosting](#deploy-hosting) below) |

Replace the YouTube placeholder in `site/index.html` when your demo video is ready.

## Requirements

- Node.js 20+
- npm 10+
- Google Chrome (for the extension)

## Setup

```bash
git clone https://github.com/R1Kexpress/pii-airlock.git
cd pii-airlock
npm install
```

## Scripts

| Command        | Purpose                          |
|----------------|----------------------------------|
| `npm run dev`  | Vite dev build with CRX HMR      |
| `npm run build`| Production extension to `dist/`  |
| `npm test`     | Vitest unit tests                |
| `npm run bench` | Regex precision/recall/F1 on `tests/data/labeled-prompts.json` (all vs reviewed-only) |
| `npm run test:precision-recall` | Vitest guard for the labeled benchmark dataset |
| `npm run test:e2e` | Playwright e2e (requires `npm run build` first) |
| `npm run lint` | ESLint                           |

## Firebase AI Logic (hybrid inference)
### Firebase config (extension hybrid inference)

Config is injected at build time and never committed. Copy `.env.example` to `.env.local`, fill in
the Firebase web config, and (for debug builds) `VITE_APPCHECK_DEBUG_TOKEN` (`true` to have the SDK
generate one, then register it in the Firebase console, or paste a registered token). `.env*` files
are git-ignored. Then `npm run build`.

- Inference runs in an offscreen document (`src/inference/offscreen.html`), because the Prompt API
  is not expected to exist in the service worker. The service worker only routes messages.
- The popup shows the inference mode setting and which backend ran last (from the SDK's
  `inferenceSource`). Default is prefer-on-device; cloud-only and on-device-only exist for testing.
- `chrome-extension://<id>/src/diagnostics/diagnostics.html` (popup: "Open diagnostics") downloads
  the on-device model (needs a click), checks `LanguageModel` in the page and in the offscreen
  host, and runs detection per mode.

## Scripts

| Command | Purpose |
|---------|---------|
| `npm run dev` | Vite dev build with CRX HMR |
| `npm run build` | Production extension to `dist/` |
| `npm run build:site` | Landing page + demo to `site/dist/` |
| `npm run package:extension` | Zip `dist/` → `pii-airlock-v<version>.zip` (run `build` first) |
| `npm test` | Vitest unit tests |
| `npm run lint` | ESLint |

## Install the extension (load unpacked)

1. Run `npm run build` (with `.env.local` filled in if you use model detection).
2. Open `chrome://extensions`, enable **Developer mode**.
3. **Load unpacked** → select the `dist/` directory.
4. Open the extension popup; status should show **Extension connected**.
5. On any page, the content script should load without errors (see service worker / page console — no prompt text is logged).

### Pre-built release zip

On version tags (`v*`), CI builds the extension and attaches `pii-airlock-v*.zip` to [GitHub Releases](https://github.com/R1Kexpress/pii-airlock/releases). Unzip and load the folder contents via **Load unpacked** (you still need valid Firebase env values in a local rebuild for hybrid inference).

## Deploy hosting

Hosting is configured in [`firebase.json`](firebase.json) (`site/dist` after `npm run build:site`). Firestore rules in the same file are unchanged.

### One-time setup (your machine)

```bash
npm install -g firebase-tools   # or use npx firebase-tools
firebase login
firebase use --add              # pick your Firebase project
```

### GitHub Actions (push to `main` or manual)

The [Deploy Firebase Hosting](.github/workflows/deploy-hosting.yml) workflow always runs `npm run build:site` when triggered. **Firebase deploy runs only** when both credentials below are set; otherwise the job finishes successfully with a skip notice in the run summary (no auth error).

1. In **Settings → Secrets and variables → Actions**, add:
   - **Secret** `FIREBASE_SERVICE_ACCOUNT` — JSON for a Google service account with Firebase Hosting Admin (Google Cloud → IAM → Service accounts → Keys). Paste the full JSON file contents.
   - **Variable** `FIREBASE_PROJECT_ID` — your Firebase project ID (plain text, not secret).
2. Push to `main` (paths in the workflow) or run **Actions → Deploy Firebase Hosting → Run workflow**.

Manual deploy from your machine:

```bash
npm run build:site
firebase deploy --only hosting
```

## Project layout

- `site/` — public landing page and client-side regex demo
- `src/detection/` — regex detectors, merge logic, types
- `src/sites/config.ts` — per-site chat DOM selectors and input/send strategies (Gemini entry unverified; see docs/ARCHITECTURE-interception.md)
- `src/firebase/` — Firebase init (env config, App Check debug wiring)
- `src/inference/` — hybrid model client, offscreen host, service-worker bridge
- `src/diagnostics/` — manual verification page
- `src/background/` — service worker + messaging
- `src/content/` — content script
- `src/popup/` — popup UI
- `SPEC.md` — plan, rules, build order

## License

Apache License 2.0 — see [LICENSE](LICENSE).