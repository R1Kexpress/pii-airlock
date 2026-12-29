# PII Airlock — manual verification (~20 minutes)

Use this checklist after a local `npm run build` with a filled `.env.local` (see `.env.example`). Record your extension ID from `chrome://extensions` (Developer mode → **ID**). Times are approximate.

**Pass / fail:** mark one box per item.

---

## Prerequisites

| Step | Action |
|------|--------|
| A | Copy `.env.example` → `.env.local`; set `VITE_FIREBASE_*` and `VITE_APPCHECK_DEBUG_TOKEN` (`true` for first-run token generation). |
| B | `npm run build` |
| C | `chrome://extensions` → Developer mode → **Load unpacked** → `dist/` |
| D | Popup shows **Extension connected** and the inference panel (mode + **Open diagnostics**). |

---

## 1. Build and load

1. Run `npm run build` with valid `.env.local`.
2. Load `dist/` unpacked; pin the extension if you use a stable App Check debug token.
3. Open the service worker **Inspect** console; confirm no errors on startup.

**Expected:** Extension loads; popup status is **Extension connected**; `gemini.google.com` is allowed in the manifest.

| Pass | Fail |
|:----:|:----:|
| ☐ | ☐ |

---

## 2. Diagnostics — context checks

Open diagnostics: popup → **Open diagnostics** (or `chrome-extension://<id>/src/diagnostics/diagnostics.html`).

### 2a. This page vs offscreen host

1. Click **Check this page**.
2. Click **Check offscreen host**.

**Expected:**

- **Check this page:** JSON includes `context: "extension-page"`, `hasLanguageModel` (true on supported Chrome), `availability` (`available` | `downloadable` | `downloading` | `unavailable` | `missing` | `error`), `appCheck` (`debug` if `VITE_APPCHECK_DEBUG_TOKEN` set, else `init-failed` or `disabled`).
- **Check offscreen host:** `ok: true`, `diagnostics.context: "offscreen-document"`, same shape for on-device fields.

| Pass | Fail |
|:----:|:----:|
| ☐ | ☐ |

### 2b. Initialize on-device model (optional but recommended)

1. Click **Initialize on-device model** (requires user activation).
2. Watch the progress bar; read **warm-out**.

**Expected:** Progress advances; ends with `initializeDeviceModel resolved...` or a static failure name (no prompt text). On Chrome without Nano, warm-up may still resolve while `availability` stays non-`available`.

| Pass | Fail |
|:----:|:----:|
| ☐ | ☐ |

---

## 3. Diagnostics — inference modes (section 3 **Run detection**)

Use the built-in sample text (synthetic email + phone). Click **Run** for each mode.

### 3a. Prefer on-device (cloud fallback)

1. Mode: **Prefer on-device (cloud fallback)**.
2. Click **Run**.

**Expected:** `ok: true`, `spans` ≥ 1, `ran on:` **On-device** or **Cloud**, `attempt sources` lists `on-device` and/or `cloud`.  
**How to tell fallback happened:** `ran on: Cloud` while mode was prefer-on-device, or `attempt sources` is only `cloud` (SDK used `inferenceSource` → `InferenceSource.IN_CLOUD` per `firebase/ai`). If Nano is `available`, you should usually see **On-device**.

| Pass | Fail |
|:----:|:----:|
| ☐ | ☐ |

### 3b. Cloud only

1. Mode: **Cloud only (testing)**.
2. Click **Run**.

**Expected:** `ok: true`, `ran on: Cloud`, `attempt sources: cloud`. If this fails with `fetch-error;status=...;host=...`, see [Troubleshooting](#7-troubleshooting-diagnostics-error-codes).

| Pass | Fail |
|:----:|:----:|
| ☐ | ☐ |

### 3c. On-device only when Nano unavailable

Test on a machine **without** a working on-device model (Nano flag off, unsupported OS, or `availability` ≠ `available` in context checks).

1. Mode: **On-device only (testing)**.
2. Click **Run**.

**Expected (Airlock guard):** `ok: false`, `error:` starts with `on-device-unavailable:` (extension fails before cloud when `LanguageModel` is missing or not `available` — see `assertOnDeviceReady` in `hybrid-model.ts`).  
**Expected (if you only lack Nano but `hasLanguageModel` is false in offscreen):** SDK would silently use cloud for `ONLY_ON_DEVICE`; Airlock should still error with `on-device-unavailable:language-model-missing` when the host has no `LanguageModel`.  
**Warning line:** `onDeviceViolation` should **not** appear on failure; it appears when a request unexpectedly ran off-device under on-device-only.

**Contrast:** With Nano **available**, same mode should show `ran on: On-device` and `attempt sources: on-device`.

| Pass | Fail |
|:----:|:----:|
| ☐ | ☐ |

### 3d. Prefer on-device → cloud fallback (hybrid behavior)

On the **unavailable-Nano** machine from 3c:

1. Mode: **Prefer on-device (cloud fallback)**.
2. Click **Run** (Firebase config and API key must work).

**Expected:** `ok: true`, `ran on: Cloud`, successful spans — confirms hybrid fallback when on-device is not ready (SDK `InferenceMode.PREFER_ON_DEVICE`).

| Pass | Fail |
|:----:|:----:|
| ☐ | ☐ |

---

## 4. Signed-in Gemini — interception and restoration

Sign in at [https://gemini.google.com](https://gemini.google.com). Open DevTools → **Elements** and note your editor variant:

| Variant | How to recognize |
|---------|------------------|
| **Quill** | `<rich-textarea>`, `div.ql-editor[contenteditable]` |
| **Lexical** | `[data-lexical-editor="true"][contenteditable]` |

Repeat the flow below on **whichever variant your profile uses**; if you can switch profiles or accounts to see the other DOM, run a shortened send/restore check there too.

**Common expectations:** Preview panel before send; toast **Protected N values before sending**; after the model replies, toast **Restored N values in the reply**; user bubble shows placeholders (e.g. `[EMAIL_1]`), assistant text shows real values.

### 4a. Single value

1. Prompt: `My email is ada.lovelace@example.com — summarize in one sentence.`
2. Confirm preview lists email; send protected.

**Expected:** Sent text contains `[EMAIL_1]` (or similar); reply restores the real email in the assistant message.

| Pass | Fail |
|:----:|:----:|
| ☐ | ☐ |

### 4b. Multiple values

1. Prompt: `Contact ada@example.com or 555-010-0199 about invoice 42.`

**Expected:** Multiple placeholders in sent message; both restored in reply.

| Pass | Fail |
|:----:|:----:|
| ☐ | ☐ |

### 4c. Multiline

1. Enter a **Shift+Enter** multiline prompt with an email on the second line.
2. Send with Enter (not Shift+Enter).

**Expected:** Read/write captures multiple lines; protection still runs.

| Pass | Fail |
|:----:|:----:|
| ☐ | ☐ |

### 4d. Second turn — token reuse

1. After 4a, send: `Also cc ada.lovelace@example.com on the follow-up.`

**Expected:** Same email reuses **`[EMAIL_1]`** (vault de-duplicates by value); reply can restore that token in context of the first turn.

| Pass | Fail |
|:----:|:----:|
| ☐ | ☐ |

### 4e. ~60s after reply (re-render)

1. Complete any turn with restoration working.
2. Wait **60 seconds** without navigating away.
3. Re-read the **assistant** message (scroll away and back if needed).

**Expected:** Restored values remain (placeholders should not reappear in the finished answer). Signed-in Gemini may re-render the DOM after the stream; the content script keeps re-applying restoration while the vault lives.

| Pass | Fail |
|:----:|:----:|
| ☐ | ☐ |

### 4f. New conversation — vault clear

1. In the same tab, open a **different** chat (URL path changes; not merely `/app` → `/app/<new-id>` right after first send in the same thread).
2. Send a prompt with PII.

**Expected:** Placeholder numbering **starts fresh** (`[EMAIL_1]` again). No restoration of tokens from the previous chat.

| Pass | Fail |
|:----:|:----:|
| ☐ | ☐ |

### 4g. Kill switch / protection off

**Popup toggle**

1. Open popup → turn **Protection** off.
2. Send a prompt with obvious PII.

**Expected:** No preview; message sends unchanged; toast **Sent without protection, as you chose** if you bypass manually, or no Airlock interception.

**Remote kill switch (optional)**

1. In Firebase → **Remote Config**, set boolean `airlock_kill_switch` to `true`, publish, reload extension / wait for policy sync (SW calls `syncRemotePolicy` on startup).
2. Ensure popup still shows protection on but effective setting disables Airlock.

**Expected:** Same as toggle off; vault cleared with reason `disabled` when toggled.

| Pass | Fail |
|:----:|:----:|
| ☐ | ☐ |

---

## 5. Degraded regex-only notice

Force the **model path unavailable** but keep the extension enabled (e.g. rebuild once **without** valid Firebase env, reload extension, or block the offscreen host — service worker logs `inference-host` codes).

1. On Gemini, send: `Email me at test.user@example.com.`
2. Watch toasts (not the preview-only regex demo on the options page).

**Expected:** Warn toast: **Checked with pattern matching only: the AI check is unavailable.** (or **timed out** / **failed** / **background service did not answer** for other `degraded` reasons in `status-notices.ts`). Send can still proceed after preview if regex found spans.

| Pass | Fail |
|:----:|:----:|
| ☐ | ☐ |

---

## 6. Popup inference badge

After a successful Gemini send with model enabled:

1. Open popup → read **Last run** under inference mode.

**Expected:** Matches diagnostics vocabulary: **On-device** or **Cloud** (from stored `InferenceRunReport.source`, derived from SDK `inferenceSource`). Header badge shows last known mode (`on-device` / `cloud` / `offline` / `unknown`).

| Pass | Fail |
|:----:|:----:|
| ☐ | ☐ |

---

## 7. Troubleshooting — diagnostics error codes

The diagnostics **Run** output shows `error: <code>` and a `hint:` when the host returns a failure. Codes are static (no prompt text). Grouped by what the diagnostics page handles (`src/diagnostics/diagnostics.ts`).

### Host bridge (offscreen / messaging)

| Code | Meaning | What to do |
|------|---------|------------|
| `offscreen-create-failed` | Offscreen document not created | `chrome://extensions` → Errors; confirm `"offscreen"` permission in manifest; reload extension. |
| `host-listener-timeout` | Offscreen did not answer ping in time | Rebuild `dist/`, reload; inspect offscreen via **Inspect views: offscreen.html**. |
| `host-no-response` | Message sent, no reply | Same as above; check SW console for `inference-host` lines. |
| `host-message-failed` | `runtime.sendMessage` failed | Reload extension; check for crashed SW. |
| `host-unreachable` | Generic bridge failure | Inspect SW + offscreen consoles. |
| `host-bad-response` | Malformed host payload | Rebuild; report if reproducible on clean build. |
| *(UI only)* `No response from service worker.` | SW did not answer `MODEL_DETECT` | Reload extension; confirm service worker is active. |

### Firebase init (build-time config)

| Code | Meaning | What to do |
|------|---------|------------|
| `firebase-config-missing` | Required `VITE_FIREBASE_*` absent at build | Fill `.env.local`, `npm run build`, reload. |
| `firebase-init-failed` | `initializeApp` / App Check / `getAI` failed | Check env values; offscreen console for App Check errors. |

### Cloud API / Firebase AI Logic

| Code pattern | Meaning | What to do |
|--------------|---------|------------|
| `api-not-enabled` (+ optional `status=`) | AI Logic API disabled | Firebase console → enable **Firebase AI Logic** for the project; wait a few minutes. |
| `fetch-error;status=403;host=firebasevertexai.googleapis.com` | Often **API key HTTP referrer** blocking `chrome-extension://` | [Google Cloud API key referrer fix](#google-cloud-api-key-http-referrer-chrome-extension) |
| `fetch-error;status=401;...` or `...app-check...` in code | App Check rejected | [App Check debug token](#firebase-app-check-debug-token) |
| `fetch-error;status=0` or missing `status` | CSP / network | Reload; manifest CSP `connect-src` includes `https://*.googleapis.com`. |
| `fetch-error;status=404` / other HTTP | Wrong project, model, or endpoint | Check `VITE_AI_CLOUD_MODEL` (default `gemini-3.5-flash-lite`), GCP/Firebase console. |
| `request-error;...` | Same bucket as `fetch-error` in hints | Use `status=` and `host=` in the code string. |
| `model-call-failed` | SDK error without a safe `code` | SW/offscreen log `inference-model`; upgrade pin `firebase` if needed. |
| `AI/...` (safe subset) | Firebase AI SDK error code | Firebase docs for that code; check quota and API enablement. |

### On-device guards (extension-enforced)

| Code pattern | Meaning | What to do |
|--------------|---------|------------|
| `on-device-unavailable:language-model-missing` | No `LanguageModel` in offscreen context | Use Chrome 139+ (per Firebase hybrid docs); extension page host required. |
| `on-device-unavailable:unavailable` / `downloadable` / `downloading` / `error` | Nano not ready | Run diagnostics warm-up; check `chrome://on-device-internals`; disk/GPU requirements. |

### Model output parsing (after a call succeeded)

| Code pattern | Meaning | What to do |
|--------------|---------|------------|
| `invalid-output:not-json` | Model did not return JSON | Retry; check cloud model; inspect span count only in diagnostics. |
| `invalid-output:not-an-object` | JSON root not an object | Same. |
| `invalid-output:findings-not-array` | Missing `findings` array | Same. |
| `invalid-output:finding-bad-type` | Unknown PII `type` string | Same. |
| `invalid-output:finding-bad-text` / `finding-bad-text-length` | Malformed finding | Same. |
| `invalid-output:too-many-findings` | > 200 findings | Shorten sample text. |
| `invalid-output:finding-not-object` | Bad array element | Same. |

### Other

| Code | Meaning | What to do |
|------|---------|------------|
| `internal-error` | Unexpected failure in host handler | Offscreen console stack trace (must not contain prompt text). |

**Check offscreen host** failure: `{ "ok": false, "errorCode": "internal-error" }` — inspect offscreen document console.

**Warm-up failure:** `initializeDeviceModel failed: <ErrorName>` — Nano download/policy issue; cloud path may still work in prefer-on-device mode.

---

## Google Cloud: API key HTTP referrer (`chrome-extension://`)

When diagnostics shows `fetch-error;status=403;host=firebasevertexai.googleapis.com` (hint: API key referrer):

1. Open [Google Cloud Console](https://console.cloud.google.com/) → select the **same project** as Firebase.
2. **APIs & Services** → **Credentials**.
3. Under **API keys**, open the key that matches `VITE_FIREBASE_API_KEY` (Browser key created by Firebase).
4. **Application restrictions**:
   - **For local testing:** set **None** (least restrictive; rotate key if leaked), **or**
   - **HTTP referrers (web sites)** → **Add**:
     - `chrome-extension://<YOUR_EXTENSION_ID>/*`
   - Replace `<YOUR_EXTENSION_ID>` with the ID from `chrome://extensions`.
5. **API restrictions:** ensure **Firebase AI Logic** / Generative Language access is allowed (or “Don’t restrict” for debugging).
6. Save → wait ~5 minutes → reload extension → rerun diagnostics **Cloud only**.

Unpacked extension IDs change if the load path changes; update referrers or set a fixed `key` in `manifest.json` for a stable ID (see Project store `docs/firebase-hybrid-api-notes.md` §7).

---

## Firebase: App Check debug token

When diagnostics hints App Check (`401`, or `403` on `firebaseappcheck.googleapis.com`, or `app-check` in the error code):

1. Build with `VITE_APPCHECK_DEBUG_TOKEN=true` in `.env.local` (or paste a registered token string).
2. Reload extension → open offscreen inspector: `chrome://extensions` → extension → **Inspect views: offscreen.html** (or service worker link to offscreen).
3. In the **Console**, find the SDK log line with the **App Check debug token** (Firebase docs: set `self.FIREBASE_APPCHECK_DEBUG_TOKEN = true` before `initializeAppCheck`).
4. Firebase console → **Build** → **App Check** → your **Web** app → **⋮** → **Manage debug tokens** → **Add debug token** → paste token → Save.
5. Rebuild with the same token string in `VITE_APPCHECK_DEBUG_TOKEN=<token>` to avoid regeneration, reload, rerun **Cloud only**.

Confirm **Firebase AI Logic** is listed under App Check **APIs** with enforcement consistent with your testing plan (`docs/firebase-hybrid-api-notes.md` §7).

---

## Reference — Firebase API names used in this repo

Only symbols wired in code / `docs/firebase-hybrid-api-notes.md` (Project store):  
`initializeApp`, `getAI`, `GoogleAIBackend`, `getGenerativeModel`, `InferenceMode` (`PREFER_ON_DEVICE`, `ONLY_ON_DEVICE`, `ONLY_IN_CLOUD`), `InferenceSource` (`ON_DEVICE`, `IN_CLOUD`), `initializeDeviceModel`, `generateContent` / `generateContentStream`, `Schema`, `initializeAppCheck`, `CustomProvider`, `getRemoteConfig`, `fetchAndActivate`, `getValue`.

---

## Gaps found (code review — not fixed here)

- **`GEMINI_SITE.selectorsVerified` is `false`:** All Gemini selectors remain TODO(verify); signed-in DOM may differ from Dec 2025 signed-out observations (Quill vs Lexical).
- **Hybrid fallback when Nano throws after availability says `available`:** SDK does not retry on cloud (`PREFER_ON_DEVICE`); not covered by diagnostics Run alone.
- **`ONLY_ON_DEVICE` without Airlock guard:** Raw Firebase SDK still routes to cloud when `LanguageModel` is absent; extension mitigates via `assertOnDeviceReady` only for `only-on-device` mode — not retested for every Chrome context.
- **Remote Config + App Check from `chrome-extension://`:** `fetchRemotePolicy` and debug token exchange marked TODO(verify) in code; kill-switch check depends on this path.
- **ReCaptcha App Check providers:** Not used (CSP); production App Check for MV3 is unverified — debug token path only.
- **`host-bad-response`:** No dedicated diagnostics hint (falls through to generic SW console message).
- **`request-error` prefix:** Handled in hints but no unit test produces it in-repo.
- **Programmatic send on Gemini:** Untrusted Enter/click may be ignored (`ARCHITECTURE-interception.md` O4).
- **Streamed chunk semantics / `generateContentStream` on Nano:** Rehydration assumes DOM observer, not raw stream chunks.
- **Telemetry / policy sync failures:** `policy-fetch-failed`, `telemetry-failed` surface on host policy RPCs, not on diagnostics **Run**.
- **E2E tests use mock Gemini only:** No automated coverage of real gemini.google.com editors.
- **Warm-up runs on diagnostics page, detection runs on offscreen:** `LanguageModel` availability can differ between contexts (UNVERIFIED in notes).