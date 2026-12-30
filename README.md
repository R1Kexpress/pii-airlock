# PII Airlock

Chrome extension (Manifest V3) that scans chat prompts for sensitive data, replaces matches with typed placeholders before send, and restores the original values in the assistant’s reply—so providers see tokens like `[EMAIL_1]` instead of your email.

Built for the [#BuildHybridAI 2026](https://buildhybridai.devpost.com/) hackathon. Optional **Firebase AI Logic** hybrid inference adds model-assisted detection (Gemini Nano on-device when the browser supports it, cloud Gemini otherwise).

![Demo: a prompt with an email and phone number is intercepted, Gemini receives EMAIL_1 and PHONE_1 placeholders, and the reply is restored with the real values](docs/media/demo.gif)

## Why this exists

People paste emails, keys, and account numbers into web chat without thinking. PII Airlock is a client-side gate: you review detections in a preview overlay, only masked text goes to the chat provider, and placeholders in the response are swapped back locally. It **reduces accidental disclosure**; it is **not** anonymity or DLP for hostile sites.

## How it works

```
You press Send
  → content script intercepts and reads the prompt
  → service worker runs regex (+ optional hybrid model detection in an offscreen document)
  → you allow/deny spans in a preview overlay
  → prompt is rewritten with placeholders; vault holds mappings in tab memory
  → masked prompt is sent to the chat site
  → assistant reply is observed; placeholders are restored as text streams in
```

Per-site DOM selectors and send/input strategies live in `src/sites/config.ts`. Wire protocol, vault lifetime, and privacy rules are documented in **[docs/ARCHITECTURE-interception.md](docs/ARCHITECTURE-interception.md)** (recommended read before changing interception code).

## Requirements

- Node.js 20+ (CI uses 22)
- npm 10+
- Google Chrome for the extension

## Setup

```bash
git clone https://github.com/R1Kexpress/pii-airlock.git
cd pii-airlock
npm install
```

### Firebase config (hybrid inference)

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

1. Copy `.env.example` to `.env.local` and fill in values from the Firebase console.
2. For local/debug builds, set `VITE_APPCHECK_DEBUG_TOKEN` (`true` lets the SDK print a token to register in the console, or paste a registered token).
3. Run `npm run build`.

Inference runs in an offscreen document (`src/inference/offscreen.html`) because the Prompt API is not available in the service worker. The popup shows inference mode and which backend last ran (`inferenceSource`). Open **Diagnostics** from the popup (`chrome-extension://<id>/src/diagnostics/diagnostics.html`) to download the on-device model and verify modes.

A production build without real Firebase values will compile (CI uses placeholders) but hybrid detection will not work until you configure `.env.local`.

## Build and load (unpacked)

```bash
npm run build
```

1. Open `chrome://extensions`, enable **Developer mode**.
2. **Load unpacked** → select the `dist/` directory.
3. Open the extension popup; status should show **Extension connected**.
4. Use a supported chat site; the content script should load without errors (service worker / page console—no prompt text is logged).

### Zip package

```bash
npm run package:extension   # run npm run build first
```

Produces `pii-airlock-v<version>.zip`. Tagged releases (`v*`) attach the same artifact on [GitHub Releases](https://github.com/R1Kexpress/pii-airlock/releases).

## Privacy model

| Surface | Behavior |
|--------|----------|
| **Regex detection** | Runs in the browser on prompt text. No network for regex-only paths. |
| **Model-assisted detection** | When enabled, text (or segments per settings) may go to **Firebase AI Logic**—on-device when available, otherwise Google’s cloud Gemini endpoint. That is the main network exposure for raw content. `only-on-device` avoids cloud detection; `prefer-on-device` may still fall back to cloud. |
| **Chat provider** | Receives **masked** prompts (placeholders), not original secrets. They still see your account, metadata, and masked content. |
| **Placeholder vault** | Mappings live **in memory** in the content script for the conversation (bounded by idle/lifetime caps in the architecture doc). Not written to extension storage as vault data; code must not log raw prompt text. |
| **After restore** | Original values appear in the page DOM and are visible to the site’s own scripts. Airlock only acts on **send**, not while you type. |

Binding rules for implementers: [docs/ARCHITECTURE-interception.md §6](docs/ARCHITECTURE-interception.md).

The static site in [`site/`](site/) mirrors the regex layer in a **no-network** browser demo (`npm run build:site`).

## Known limitations

- **Gemini DOM integration** — Selectors and send/re-trigger behavior in `src/sites/config.ts` are **not verified** against a live Gemini UI; site updates can break interception without warning.
- **Detection precision** — Regex and optional model layers are heuristics (emails, phones, cards, SSN-shaped strings, IBAN, API keys, etc.). Expect false positives and missed secrets; use the preview overlay.
- **Vault scope** — One in-memory vault per conversation in the tab. Cleared on navigation, tab close/reload, turning Airlock off, and size/time caps—not a persistent secrets store.
- **Cloud fallback** — Hybrid modes need valid Firebase config and App Check setup; cloud fallback sends prompt content to Google for detection unless you force on-device-only.
- **Attachments** — File uploads are not scanned.
- **Other sites** — Architecture is site-agnostic; only configured hosts are wired today (see `src/sites/config.ts` and `src/manifest.json`).

## Scripts

All commands below are defined in `package.json`.

| Command | Purpose |
|---------|---------|
| `npm run dev` | Vite dev build with CRX HMR |
| `npm run build` | Production extension → `dist/` |
| `npm run build:site` | Landing page + client demo → `site/dist/` |
| `npm run package:extension` | Zip `dist/` → `pii-airlock-v<version>.zip` (run `build` first) |
| `npm test` | Vitest unit tests (includes precision/recall suite under `tests/precision-recall`) |
| `npm run test:watch` | Vitest watch mode |
| `npm run test:precision-recall` | Regex metrics on labeled prompts (`tests/data/labeled-prompts.json`) |
| `npm run test:e2e` | Playwright e2e (run `npm run build` first; CI uses `xvfb-run`) |
| `npm run test:e2e:headed` | Playwright with visible browser |
| `npm run lint` | ESLint |

**CI** (`.github/workflows/ci.yml` on push to `main` and on pull requests): `npm ci` → `npm run lint` → `npm test` → `npm run build` (placeholder Firebase env) → Playwright Chromium install → `xvfb-run -a npm run test:e2e`.

## Project layout

- `site/` — public landing page and client-side regex demo
- `src/detection/` — regex detectors, merge logic, optional model path
- `src/sites/` — per-site DOM selectors and input/send strategies
- `src/firebase/` — Firebase init, App Check, telemetry hooks
- `src/inference/` — hybrid model client, offscreen host, service-worker bridge
- `src/background/` — MV3 service worker and protect pipeline
- `src/content/` — interception, vault, rehydration
- `src/popup/`, `src/options/` — UI
- `docs/ARCHITECTURE-interception.md` — interception design and privacy rules
- `SPEC.md` — build plan and slice notes

## License

Apache License 2.0 — see [LICENSE](LICENSE).