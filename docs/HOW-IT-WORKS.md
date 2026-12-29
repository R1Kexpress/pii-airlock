# How PII Airlock Works

Plain-language guide to the Chrome extension in this repository, grounded in the code under `src/`, `docs/`, and `tests/`. Use this to explain the project in interviews without relying on agent-generated summaries.

PII Airlock is a **Manifest V3** extension built for the [#BuildHybridAI 2026](https://buildhybridai.devpost.com/) hackathon. It intercepts chat prompts before they are sent to a site (today: **Gemini** at `https://gemini.google.com/*`), detects likely personally identifiable information (PII), replaces it with stable placeholders, sends the masked prompt, then restores real values in the assistant’s streamed reply inside the page.

---

## 1. Problem and threat model

### What problem it solves

Users paste emails, phone numbers, government IDs, payment numbers, and secrets into AI chat boxes. That text is stored and processed by the chat provider and its models. Airlock reduces **accidental disclosure in the outbound prompt** by masking spans the extension believes are sensitive, and puts values back only in what the user sees in the browser after the model responds.

The product goal is **practical risk reduction on send**, not perfect anonymization. Detection is heuristic (regex + optional model).

### What it protects (in scope)

| Layer | Mechanism | Code |
| --- | --- | --- |
| Outbound prompt | Replace detected spans with tokens like `[EMAIL_1]` before submit | `src/vault/rewrite.ts`, `src/protocol/protect.ts`, `src/content/turn-controller.ts` |
| PII categories | SSN, credit card (Luhn), email, phone, API-key heuristics, IBAN (MOD-97) | `src/detection/detectors/*`, `src/detection/regex.ts` |
| Extra model findings | Hybrid Gemini via Firebase AI Logic returns JSON findings merged with regex | `src/detection/model/*`, `src/inference/detect-with-model.ts` |
| User control | Preview overlay: per-span allow/redact; can send original or cancel | `src/preview/preview-panel.ts`, `src/content/overlay.ts` |
| Operator kill switch | Remote Config can force `enabled: false` | `src/settings/apply-remote-policy.ts`, `src/background/policy-sync.ts` |

### What it does **not** protect (honest limits)

These are stated explicitly in `docs/ARCHITECTURE-interception.md` (section 6) and enforced in code comments; they matter for interview honesty:

1. **While typing** — Airlock only runs on send. The site’s own scripts can read the draft anytime (`docs/ARCHITECTURE-interception.md` §6).
2. **After rehydration** — Restored values exist in the page DOM and are readable by page scripts (same doc).
3. **Cloud inference** — With default mode `prefer-on-device`, Firebase AI Logic may still send the **full prompt** to the **cloud** Gemini model for detection when on-device is unavailable (`src/inference/hybrid-model.ts`, `src/inference/modes.ts`). Only `only-on-device` avoids cloud for model detection (and then falls back to regex-only if the device model is missing).
4. **No disk persistence of secrets** — Mappings stay in **content-script memory** for the conversation (with caps), not in `chrome.storage` (`src/content/conversation-session.ts`, `SPEC.md` privacy rules).
5. **Attachments** — File/image uploads are **not** scanned (`docs/ARCHITECTURE-interception.md` §5).
6. **False negatives/positives** — Regex and model both miss and over-flag; merge logic picks winners but does not guarantee correctness (`src/detection/merge.ts`, `tests/precision-recall/`).
7. **Gemini DOM** — All chat selectors in `src/sites/config.ts` are marked **`selectorsVerified: false`** until a human confirms them in a real browser (`docs/ARCHITECTURE-interception.md` §9, U1–U5).

### Trust boundaries

```
[User types in Gemini page]
        |
        v
[Content script - isolated world]  --PROTECT_PROMPT{text}-->  [Service worker]
        |                              spans only           |
        |                                                    v
        |                                            [Offscreen document]
        |                                            Firebase AI Logic
        |
        +-- Vault (memory) never crosses to SW or logs
```

The service worker receives prompt text **only** to run detection; it must not store it after the response (`src/background/pipeline.ts`, `src/protocol/messages.ts`). The **placeholder vault** (`src/vault/vault.ts`) lives only in the content script.

---

## 2. End-to-end flow of one prompt

Below is the path from the user pressing Send to restored text in the answer. Phases match `src/protocol/events.ts` (`TURN_PHASES`).

### 2.1 Entry and wiring

1. `src/content/content-script.ts` pings the background (`PING`) and, if `matchSite(hostname)` hits, calls `startAirlock(site)` (`src/content/airlock.ts`).
2. `startAirlock` builds: input adapter, capture-phase interceptor, conversation session (vault), turn controller, overlay UI, and settings watchers.

### 2.2 Interception (capture phase)

- `src/content/intercept.ts` registers **capture-phase** listeners on `click` and `keydown`.
- Send click: `matchSendClick` against `site.send` from `src/sites/config.ts`.
- Enter key: `isSendKey` with IME/composition guards (`src/content/send-trigger.ts`).
- `turn-controller.onSendIntent()` returns `swallow` or `pass`:
  - **Swallow**: `preventDefault()` + `stopImmediatePropagation()` — the site never sees the send yet.
  - **Pass**: bypass flag set during programmatic re-send (`interceptor.bypassWhile`).

### 2.3 Read prompt and detect

1. **Phase `capturing`**: `input.read()` via strategies in `src/content/input-adapter.ts` (`value` or `inner-text`).
2. **Phase `detecting`**: `buildProtectRequest` → `chrome.runtime.sendMessage` (`src/content/messaging.ts`, `src/protocol/messages.ts`).
3. **Service worker** (`src/background/protect-handler.ts`):
   - Validates sender tab, hostname, `siteId`, protocol version.
   - `runProtectPipeline` (`src/background/pipeline.ts`):
     - If `!settings.enabled` → `outcome: 'disabled'`, empty spans.
     - `detectPiiRegex(text)` — sync (`src/detection/regex.ts`).
     - `requestModelDetection(text)` — async, raced against `clampModelTimeoutMs` (default 4000 ms) (`src/inference/bridge.ts` → offscreen host).
     - `mergeDetections(regex, model)` → filter by active preset categories → sorted spans.
     - Records ledger **counts only** (`src/session/ledger.ts`).
4. **Content script** sanitizes spans, checks `textLength` matches (`sanitizeSpans` in `src/protocol/messages.ts`).
5. If worker unreachable/timeout: local `detectPiiRegex`, `degraded: 'worker-unreachable'` (`src/content/turn-controller.ts` `detect()`).

### 2.4 Model path (offscreen + Firebase)

The service worker **cannot** call the Prompt API or Firebase AI directly for generation:

- `src/inference/offscreen-manager.ts` creates `src/inference/offscreen.html` with reason `DOM_PARSER`.
- `src/inference/offscreen.ts` bootstraps `registerInferenceHost()`.
- `handleDetect` → `detectWithModel` (`src/inference/host-handlers.ts`, `src/inference/detect-with-model.ts`):
  - `initFirebase()` (`src/firebase/init.ts`).
  - `createHybridClient` — `getGenerativeModel` with hybrid on-device + cloud params (`src/inference/hybrid-model.ts`).
  - `detectSpansWithClient` builds prompt (`src/detection/model/prompt.ts`), calls `generate`, parses strict JSON (`src/detection/model/parse.ts`), locates substrings (`src/detection/model/locate.ts`), emits spans with `source: 'model'`.

Bridge returns `{ ok, spans, run }` or error codes; late model results after the race are **discarded** in `pipeline.ts`.

### 2.5 Preview, vault, rewrite

If spans exist and protection is enabled:

1. **Phase `previewing`**: overlay shows highlights (`src/preview/highlight.ts`, closed shadow root in `src/content/overlay.ts`).
2. User: redact per span, send original, or cancel.
3. **Phase `rewriting`**: `session.beginTurn()` → `applyProtection` (`src/protocol/protect.ts`):
   - `selectSpansForRewrite` / `rewritePrompt` (`src/vault/rewrite.ts`).
   - `PlaceholderVault.getOrCreate(type, value)` → `[EMAIL_1]` style tokens (`src/vault/placeholder.ts`, `src/vault/vault.ts`).
4. Re-read input; if text changed → `input-changed`, one automatic restart (`turn-controller.ts` `verifyInput`).
5. **Write** protected text: ordered strategies from `site.input.write` with read-back verification (`input-adapter.ts`).

### 2.6 Re-send and observe response

1. **Phase `awaiting-response`**: `ResponseObserver.start()` (`src/content/response-observer.ts`).
2. `triggerSend` clicks send button or synthesizes Enter under `bypassWhile` (`src/content/send-trigger.ts`).
3. **Phase `streaming`**: `MutationObserver` on assistant message roots from `site.response.messageSelectors`.
4. For each text node (and cross-node joins inside a block): `restoreSnapshot(text, vault)` (`src/protocol/protect.ts`) — idempotent token → value replacement.
5. **Phase `finalizing` / `done`**: stream end heuristics (indicator gone + idle, or hard cap in observer timings); observer may **stay attached** so Gemini re-renders of finished answers get restored again (`docs/ARCHITECTURE-interception.md` §5, `conversation-session` per-conversation vault).
6. `MessageEpoch` skips restoring old chat messages that were already on the page when protection started (`src/content/message-epoch.ts`) — avoids wrong `[EMAIL_1]` mappings across sessions.

### Flow diagram (compact)

```mermaid
sequenceDiagram
  participant User
  participant CS as Content script
  participant SW as Service worker
  participant OS as Offscreen host
  participant Site as Gemini DOM

  User->>Site: Send / Enter
  Site--xCS: capture intercept
  CS->>CS: read prompt
  CS->>SW: PROTECT_PROMPT
  SW->>SW: regex detect
  SW->>OS: model detect (race timeout)
  OS-->>SW: spans / error
  SW->>SW: merge + preset filter
  SW-->>CS: spans (no raw text back)
  CS->>User: preview overlay
  CS->>CS: vault + rewrite input
  CS->>Site: programmatic send
  Site-->>CS: stream assistant DOM
  CS->>CS: restoreSnapshot per node
```

---

## 3. Why key decisions were made

| Decision | Rationale in code/docs |
| --- | --- |
| **Offscreen document for inference** | MV3 service workers lack the Prompt API / DOM context Firebase hybrid needs (`src/inference/offscreen-manager.ts`, `README.md`, `SPEC.md`). SW only routes messages (`src/inference/bridge.ts`). |
| **Vault in content script, per conversation** | SW can be killed when idle; rehydration needs the page DOM anyway; originals should not cross message boundaries (`docs/ARCHITECTURE-interception.md` §1, `src/content/conversation-session.ts`). Per-**conversation** (not per-turn) fixes Gemini re-rendering finished answers with placeholders (decision O1 in architecture doc). |
| **Regex always + model merged** | Regex is fast and local; model catches fuzzier PII; timeout never blocks send (`pipeline.ts` race, architecture §1.3). `mergeDetections` resolves same-type overlaps by confidence then prefers `model` over `regex` (`src/detection/merge.ts`). |
| **SW stateless per PROTECT_PROMPT** | One request / one response; preview is local (`architecture` §1.2). |
| **App Check debug + CustomProvider stub** | ReCaptcha providers pull remote scripts blocked by MV3 `extension_pages` CSP (`src/manifest.json` `connect-src`, `src/firebase/app-check.ts`). Debug token via `FIREBASE_APPCHECK_DEBUG_TOKEN` before `initializeAppCheck` (documented in `app-check.ts`; production provider marked **TODO(verify)**). |
| **Graceful degradation** | Model timeout/failure → regex spans + `degraded: true` (`pipeline.ts` `detectionReportFromRace`). Total detection failure → user chooses send unprotected or cancel (`turn-controller.ts` `askUnchecked`). |
| **Capture-phase intercept** | Run before site handlers; re-send uses bypass (`intercept.ts`). |
| **Closed shadow root for preview** | Page scripts cannot read overlay DOM (`architecture` §3). |
| **Remote policy via offscreen** | Remote Config fetch needs Firebase in DOM context (`policy-sync.ts` → `HOST_SYNC_POLICY` in offscreen). Cached in `chrome.storage.local` as policy JSON only — not vault data (`src/firebase/policy-keys.ts`). |
| **Kill switch sets `enabled: false`** | `applyRemotePolicy` when `policy.killSwitch` (`apply-remote-policy.ts`); content script clears vault on disable (`watchEnabledSetting` in `airlock.ts`). |

---

## 4. Detection details

### Regex layer

`detectPiiRegex` runs six detectors and merges internal overlaps (`src/detection/regex.ts`). Each span includes `type`, UTF-16 `start`/`end`, `confidence`, `source: 'regex'`.

### Model layer

- System prompt and JSON schema: `src/detection/model/prompt.ts`, `src/inference/schema.ts`.
- Up to 3 parse retries on invalid JSON (`DEFAULT_MAX_ATTEMPTS` in `src/detection/model/detect.ts`).
- Findings located in original text; unmatched findings dropped (`locate.ts`).

### Rewrite overlap

`selectSpansForRewrite` in `src/vault/rewrite.ts` resolves overlaps for replacement (separate from merge-for-detection). User “keep” spans from preview skip redaction (`keepFromDecisions` in `protect.ts`).

### Presets

Active preset filters which `PiiType`s are redacted (`filterSpansByPreset` in `pipeline.ts`; presets in `src/settings/types.ts` and `src/settings/presets.ts`).

---

## 5. Failure cases and handling

| Situation | Behavior | Primary code |
| --- | --- | --- |
| **Model timeout** | Regex-only response; `model: 'timeout'`, `degraded: true`; notice via status bus | `pipeline.ts` `raceModelDetection`; `turn-controller.ts` `degradedReason` |
| **Model unavailable / failed** | Same with `unavailable` or `failed` + static `modelErrorCode` | `modelFailureStatus`, `src/inference/host-errors.ts` |
| **SW unreachable / hard timeout** | Local regex; `worker-unreachable` degraded | `turn-controller.ts` `detect()` |
| **Total detection failure** (`detection-failed`, `bad-response`) | Unchecked dialog: send unprotected or cancel | `TOTAL_FAILURE_CODES`, `askUnchecked` |
| **Airlock disabled / kill switch** | Original send, no protection; vault cleared on disable | `pipeline.ts` outcome `disabled`; `apply-remote-policy.ts` |
| **Gemini DOM / selectors wrong** | Input not found → pass send with error notice; write failures → unchecked prompt | `onSendIntent` in `turn-controller.ts`; `selectorsVerified` warning in `airlock.ts` |
| **Input changed mid-flight** | Rollback turn mappings; restart once or warn | `verifyInput` |
| **Input write failed** | Offer send original only if read-back matches | `protectAndSend` |
| **Programmatic send failed** | Protected text left in box; user sends manually; next send may pass if text matches `manualSend` | `turn-controller.ts` |
| **Re-render reverts placeholders** | Long-lived observer + conversation vault re-applies `restoreInSubtree` | `response-observer.ts`, `conversation-session.ts` |
| **Unknown / expired vault token in response** | Left as literal `[TYPE_n]` | `restoreSnapshot` / `vault.lookup` |
| **False positive** | User allows span in preview (`redactByIndex[i] === false`) | `keepFromDecisions` |
| **False negative** | No span → original sent (or user sends original from preview) | Normal bypass paths |
| **Cloud / Firebase errors** | Model leg fails; regex still used; config errors surface as `firebase-config-missing` etc. | `detect-with-model.ts`, `handleSyncPolicy` → cached policy fallback |
| **Policy fetch failed** | Use cached Remote Config or `LOCAL_DEFAULT_POLICY` | `policy-sync.ts` `syncRemotePolicy` |
| **Second send while busy** | Swallowed with “still protecting” notice | `onSendIntent` when `current` set |
| **Vault size / idle / lifetime caps** | Oldest mappings forgotten; expiry after idle 60 min or max lifetime 4 h | `DEFAULT_SESSION_LIMITS` in `conversation-session.ts` |

Static error codes only in logs — never prompt text (`src/protocol/errors.ts`).

---

## 6. Extension surfaces (quick map)

| Surface | Role |
| --- | --- |
| `src/background/service-worker.ts` | Popup settings, ledger, inference bridge registration, protect handler |
| `src/popup/*` | Connection, enable toggle, inference mode, ledger display |
| `src/options/*` | Presets and settings persistence (`src/settings/storage.ts`) |
| `src/diagnostics/diagnostics.ts` | Manual model download / mode checks (extension page) |
| `site/` | Landing + **regex-only** demo bundling same detection/vault code (`README.md`) |

Manifest: content script only on Gemini; permissions `storage`, `offscreen`; broad `host_permissions` for Firebase (`src/manifest.json`).

---

## 7. Tests worth mentioning in interviews

| Area | Location |
| --- | --- |
| Protect pipeline races, preset filter | `src/background/pipeline.test.ts`, `protect-handler.test.ts` |
| Merge / regex metrics | `src/detection/merge.test.ts`, `tests/precision-recall/` |
| Turn controller / airlock integration | `src/content/turn-controller.test.ts`, `airlock.test.ts` |
| Response observer / re-render | `src/content/response-observer.test.ts`, `airlock-rerender.test.ts` |
| E2E mock chat | `tests/e2e/interception.spec.ts` |
| Hybrid / bridge | `src/inference/*/*.test.ts` |

E2E uses a static HTML fixture, not live Gemini (`tests/e2e/fixtures/mock-chat.html`).

---

## 8. Interview questions — concise answer outlines

1. **What does PII Airlock do in one sentence?**  
   MV3 extension that intercepts chat sends, detects PII with regex + optional Firebase hybrid model, swaps placeholders into the prompt, and restores values in the assistant’s rendered reply.

2. **Why three contexts (content script, service worker, offscreen)?**  
   CS needs DOM for intercept/rehydrate/vault; SW orchestrates and stays alive for messaging; offscreen has DOM + Firebase/Prompt API unavailable in SW (`offscreen-manager.ts`, architecture §3).

3. **Where is the mapping from `[EMAIL_1]` to the real email stored?**  
   In-memory `PlaceholderVault` in the content script, scoped per conversation, cleared on navigation/unload/disable/caps — never `chrome.storage` (`vault.ts`, `conversation-session.ts`).

4. **Does the model always run on-device?**  
   No. Default `prefer-on-device` uses Firebase hybrid params; cloud fallback is possible. `only-on-device` pre-checks `LanguageModel` and errors before sending text if missing (`hybrid-model.ts` `assertOnDeviceReady`).

5. **What happens if the model takes longer than 4 seconds?**  
   SW returns regex spans only; `degraded: true`, `model: 'timeout'`; UI notice; user can still send (`pipeline.ts`).

6. **How do regex and model results combine?**  
   `mergeDetections`: dedupe, same-type overlaps pick higher confidence then model over regex; different types may both apply until rewrite resolution (`merge.ts`).

7. **Can the user send sensitive text anyway?**  
   Yes: disable extension, choose “send original” in preview, or “send unprotected” when detection fully fails (`turn-controller.ts`).

8. **What is the threat model for the chat site itself?**  
   After rehydration, values are in the DOM readable by page JS; while typing, the site already had access — Airlock only gates the submitted prompt (`architecture` §6).

9. **Why per-conversation vault instead of per-turn?**  
   Gemini re-renders completed answers; a turn-scoped vault left placeholders visible and broke token numbering consistency (architecture O1, `conversation-session.ts` header).

10. **How is send intercepted without breaking the editor?**  
    Capture-phase swallow, then write via ordered strategies (`exec-command`, paste, native setter, direct DOM) with read-back verification (`input-adapter.ts`, `sites/config.ts`).

11. **How are placeholders restored during streaming?**  
    `MutationObserver` + idempotent `restoreSnapshot` per text node; optional join across inline nodes (`response-observer.ts`).

12. **What is App Check doing and why debug tokens?**  
    Intended to attest extension traffic to Firebase; MV3 CSP blocks typical ReCaptcha script providers, so code uses debug token + `CustomProvider` stub until a verified production approach exists (`app-check.ts` — **production path unverified**).

13. **What does the kill switch do?**  
    Remote Config `killSwitch` forces `settings.enabled = false` on sync (`apply-remote-policy.ts`); vault cleared when disabled (`airlock.ts`).

14. **What data leaves the browser for Firebase?**  
    For model detection in cloud fallback: the prompt text sent to Gemini via AI Logic; telemetry is opt-in counts only (`telemetry.ts`, SPEC privacy rules). Policy JSON cached locally, not secrets.

15. **What is still unverified in this repo?**  
    Gemini DOM selectors and untrusted programmatic click (`sites/config.ts` `selectorsVerified: false`, architecture §9 U1–U5). Timeout values marked TODO(tune). Attachments unscanned.

---

## 9. Related reading in-repo

- `SPEC.md` — rules, build order, privacy non-negotiables  
- `docs/ARCHITECTURE-interception.md` — detailed interception design, failure matrix, work split  
- `README.md` — setup, Firebase env, scripts  

If behavior in this guide and the code disagree, **the code wins** — file an issue or update this doc.