# Chat-site interception architecture (Gemini first)

Status: design, v1. Implementation is split between two workers (section 8). Nothing in the
DOM-facing parts has been verified in a real browser; every such assumption is tagged
**UNVERIFIED** and collected in section 9.

Code contracts referenced here already exist in this PR:

| Contract | File |
| --- | --- |
| Wire messages, timeouts, span validation | `src/protocol/messages.ts` |
| Error codes | `src/protocol/errors.ts` |
| Turn phases + status events (content-script internal) | `src/protocol/events.ts` |
| Rewrite / restore helpers | `src/protocol/protect.ts` |
| Site selectors and input/send strategies | `src/sites/config.ts` |

## 1. Decisions that shape everything

1. **The vault lives in the content script, not the service worker.** The worker returns span
   indices only; the content script owns the text, runs `rewritePrompt`, holds the
   `PlaceholderVault`, and rehydrates the response. Reasons: MV3 service workers are killed when
   idle (a vault there could vanish mid-stream); response rehydration happens in the page anyway;
   and original values then never cross a message boundary or sit in a long-lived worker.
2. **One request, one response.** `PROTECT_PROMPT` carries the raw text in, spans out. Preview
   (allow/deny) is a purely local step between the response and the rewrite, so there is no second
   round trip and the worker stays stateless per request.
3. **Regex always runs; the model is best-effort and time-boxed.** A slow or failed model degrades
   to regex-only with a visible notice. It never blocks the send.
4. **Conversation = vault lifetime.** (Decision O1, resolved: this was "turn = vault lifetime"
   until signed-in Gemini showed the cost.) One vault per conversation, in the content script's
   memory only. It survives the end of a turn so that a site re-rendering a finished answer from
   its own state (placeholders again, often in inline code) is restored again. It is cleared on
   conversation navigation, `pagehide`, the master toggle / kill switch turning Airlock off, and
   by the size and lifetime caps in section 5. See "Vault lifetime" in section 5 and the
   privacy trade in section 6.

## 2. Flow

```
User presses Send / Enter
  |
  v
[CS] capture-phase listener swallows the send            (phase: capturing)
[CS] read prompt text from the input
  |
  v
[CS] chrome.runtime.sendMessage(PROTECT_PROMPT{text})    (phase: detecting)
  |                         |
  |                         v
  |        [SW] validate sender+request, load settings (enabled? active preset)
  |        [SW] detectPiiRegex(text)                      (sync, ms)
  |        [SW] requestModelDetection(text) --> [OFFSCREEN] Firebase AI Logic hybrid
  |                     raced against modelTimeoutMs; late results discarded
  |        [SW] mergeDetections(regex, model) -> filter by preset categories
  |        [SW] respond { spans, detection{model status, degraded}, textLength }
  |
  v
[CS] sanitizeSpans(spans, text.length); verify textLength
  |-- no spans / disabled -> send original untouched (bypassed)
  v
[CS] (spans > 0) preview overlay: allow/deny per span     (phase: previewing)
  |     result: keep[] = keepFromDecisions(...)  (or "send original" / cancel)
  v
[CS] session.beginTurn(); applyProtection(text, spans, session.vault, keep)   (rewriting)
     (one vault per conversation: numbering continues, a repeated value reuses its token)
[CS] re-read input; if it differs from the captured text -> abort, restart (input-changed)
[CS] write protected text into the input (strategies in section 5), verify by read-back
[CS] RECORD_LEDGER (existing message, counts only)
[CS] re-trigger send with a one-shot bypass flag          (awaiting-response)
  |
  v
[CS] MutationObserver on assistant message elements        (streaming)
[CS] on each batch: restoreSnapshot(text node) using the vault
[CS] stream end (indicator gone + DOM idle, or hard cap)   (finalizing)
[CS] final sweep -> turn done (done); the observer keeps restoring re-rendered answers
     until the vault is cleared (navigation / unload / toggle off / caps)
```

CS = content script, SW = service worker. The only things that cross CS->SW are the prompt text
(request) and, SW->CS, indices/counts/codes (response).

## 3. Where each step runs

| Step | Runs in | Why |
| --- | --- | --- |
| Capture send, read/write input, re-send | Content script (isolated world) | Needs the page DOM; isolated world cannot be read or hooked by page scripts' variables. |
| Preview overlay | Content script, in a **closed shadow root** | Shows raw text; closed shadow root keeps it out of reach of `document.querySelector` from page scripts. Reuses `src/preview/preview-panel.ts` (its CSS must be injected into the shadow root). |
| Settings gate (enabled, preset categories) | Service worker | Single source of truth (`loadSettings` in `src/background/state.ts`). |
| Regex detection | Service worker (`detectPiiRegex`); content script has the same pure function for the local fallback | Pure, sync. |
| Model detection | Offscreen document via the existing bridge (`requestModelDetection` in `src/inference/bridge.ts`) | Prompt API / Firebase AI Logic cannot run in the worker. The SW must never import `detect-with-model` directly. |
| Merge, preset filter | Service worker (`mergeDetections`) | Pure. |
| Vault, rewrite, restore, rehydrate | Content script | See decision 1. |
| Ledger counts | Content script sends existing `RECORD_LEDGER`; worker stores | Counts only. |
| Status UI (badge, notices) | Content script, fed by `AirlockStatusEvent` | Events never leave the page context. |

### Messaging notes (verified in this repo)

- Protocol messages are namespaced `AIRLOCK_*` like the inference messages, deliberately **not**
  added to `MessageType` in `src/messaging/types.ts`. The existing hub listener in
  `service-worker.ts` ignores anything `isExtensionMessage` rejects, so the new handler is a
  separate `chrome.runtime.onMessage` listener (as `registerInferenceBridge` does). The handler
  must `return true` only for messages it claims (`looksLikeProtectPrompt`) so other listeners
  are unaffected.
- `registerInferenceBridge` accepts `AIRLOCK_MODEL_DETECT` from any sender with
  `sender.id === chrome.runtime.id`, which includes content scripts. The new handler should not
  rely on that; it calls `requestModelDetection` in-process.
- Currently the content script and `host_permissions` match all http(s) sites. Narrowing
  `content_scripts.matches` to the site config's `matchPatterns` is part of the Frontend work.
  **Do not narrow `host_permissions` without checking the offscreen Firebase calls first**
  (UNVERIFIED which origins they need).

## 4. Failure modes

Principle: **never block the user's send indefinitely, and never send something we know we did
not check without the user seeing that.**

| Situation | Behaviour |
| --- | --- |
| Model slow (> `modelTimeoutMs`, default 4000, clamped 500-10000) | SW responds with regex spans, `detection.model = 'timeout'`, `degraded = true`. Late model result is discarded. CS shows a non-blocking notice "checked with pattern matching only". Send proceeds. |
| Model offline / unavailable / failed | Same, with `model = 'unavailable' \| 'failed'` and the static `modelErrorCode`. |
| Model disabled (`skipped`) | Regex-only, `degraded = false` unless disabled by an error. |
| SW unreachable or no reply within `contentHardTimeoutMs` (model budget + 2000) | CS runs `detectPiiRegex` locally, emits `degraded: 'worker-unreachable'`, continues the normal flow (preview, rewrite, send). Total wait is bounded. |
| Detection total failure (`detection-failed`, `bad-response`, local regex throws) | Prompt is **unchecked**. CS shows an explicit choice: "Send unprotected" / "Cancel". The user decides; Airlock never waits on its own. Recommendation; see open decision O2. |
| Airlock disabled in settings | `outcome: 'disabled'`; send proceeds untouched, no notice. |
| Nothing detected | Send proceeds untouched; a brief "no sensitive data found" indicator. |
| Preview cancelled | Restore focus to the input, no send. Not an error. |
| User edits the input after capture (during detect or preview) | Re-read before writing; mismatch -> `input-changed`, discard the result, restart the pipeline once with the new text. |
| Input write cannot be verified (`input-write-failed`) | The original text is still in the box. Do NOT send it silently. Show "couldn't protect this prompt" with "Send unprotected" / "Cancel". |
| Send cannot be re-triggered (`send-failed`) | Protected text is in the input; tell the user to press send. Forget this turn's new mappings (not earlier turns') only if the turn is abandoned; if they send manually the capture-phase listener intercepts it again and runs the pipeline on the already-protected text (idempotent: placeholders are not PII). |
| Placeholder missing/unknown in the response | Left as the literal token. |
| Response never ends / indicator never disappears | Hard cap (default 120 s, TODO tune) then the turn is finalized. The vault stays; the observer keeps watching. |
| Site re-renders a finished answer (fresh nodes, placeholders, inline code) | The observer is still attached and restores it again. |
| User opens another conversation / tab closes / `pagehide` / Airlock switched off | Vault cleared, observer disconnected, any in-flight turn aborted (switch-off lets a send of the original finish). |
| Vault idle for 60 min, or 4 h old, or over 500 mappings / 100 000 characters | Idle and age: all values forgotten (numbering counters are kept, they hold no values). Size: oldest mappings forgotten first. |
| Second send while a turn is in flight | Swallowed (guard flag); UI says a send is already being protected. |
| Service worker restarted mid-request | Request fails with `sw-unreachable`; treated as above. No state to lose in the SW. |

Timeouts are unmeasured guesses (TODO(tune) in `TIMEOUTS`). The first on-device call also pays
offscreen-document creation and model session setup, so cold calls may regularly hit the budget;
measure before the demo. A possible mitigation (not specified here): a warm-up request when the
Gemini tab loads.

## 5. Gemini input and send handling (all UNVERIFIED)

All selectors and strategies are data in `src/sites/config.ts` (`GEMINI_SITE`), tagged
`TODO(verify)`. Selector lists are tried in order; the first element that exists and is visible
wins. `findFirst` returns the matching strategy index so the UI/diagnostics can say which
strategy matched without touching page text. Selectors cannot pierce shadow roots; if Gemini's
editor lives inside one, the config shape needs an extension (new field) and a doc update.

### Reading text

- Textarea: `.value`.
- Contenteditable / `rich-textarea` (`div.ql-editor`-style): `.innerText` (keeps line breaks;
  `textContent` does not). Normalize `\r\n` and non-breaking spaces before comparing.
- Treat a lone placeholder-paragraph (`<p><br></p>`, empty editor) as empty text.

### Writing text (ordered strategies, each verified by read-back)

Defined by `INPUT_WRITE_STRATEGIES`; `GEMINI_SITE.input.write` sets the order:

1. `exec-command`: focus, select the whole editable, `document.execCommand('insertText', false, text)`.
   Generates real `beforeinput`/`input` events that rich editors track. Deprecated API but still
   what editors commonly rely on. Multi-line text: insert line by line separated by
   `insertParagraph` or `insertLineBreak` (risk: editor-specific paragraph structure; verify
   multi-line prompts explicitly).
2. `synthetic-paste`: dispatch a `ClipboardEvent('paste')` with `DataTransfer` `text/plain`.
   Works only if the editor handles paste itself (synthetic events have no default action).
3. `native-value-setter`: for `<textarea>`/`<input>`: call the prototype's `value` setter then
   dispatch a bubbling `input` event (bypasses frameworks that shadow the instance property).
4. `direct-dom`: `textContent` + `input` event. Last resort; editors with their own document
   model usually revert it, which the read-back check detects.

After each attempt wait one animation frame (or <= 100 ms), read back, compare (normalized). Also
check that the send button is enabled before re-triggering. Risks: the editor may accept the
text visually but not in its model (send then submits the old text), which read-back cannot always
detect; `execCommand` may become unavailable; selection APIs inside a custom element may behave
differently. Mitigation: the "unchecked" prompt in section 4 on failure, and a manual test checklist
for the user (section 9).

### Intercepting send

- Listeners on `window`, **capture phase**, installed as early as possible
  (`run_at: document_start` is recommended so ours precede the site's; UNVERIFIED whether Gemini
  registers window-level capture handlers earlier or whether this matters).
  - `click`: delegated; matches if `event.target.closest(selector)` hits any
    `send.buttonSelectors`, or an element whose `aria-label` contains a `buttonLabelHints` entry
    (secondary strategy). Delegation because the button is re-rendered.
  - `keydown`: `key === 'Enter'`, none of `blockedModifiers` held, `!event.isComposing` and
    `keyCode !== 229` (IME composition), target inside the resolved input.
- On a match: `preventDefault()` and `stopImmediatePropagation()`, start the turn.
- Re-triggering send: set a one-shot `bypass` flag, then `sendButton.click()` (preferred). Fallback:
  dispatch an Enter `keydown`. Synthetic events have `isTrusted === false`; if Gemini rejects
  untrusted clicks, a different approach is needed (UNVERIFIED; see O4).
- Not covered in v1: suggestion chips, voice input, editing/re-sending an earlier message,
  attachments (file/image contents are **not** scanned; do not claim they are), pasted-in-flight
  edge cases, other forms of submit. Each is a gap the UI/README must not oversell.

### Observing the response

- `MutationObserver` (`childList`, `characterData`, `subtree`) on the nearest common ancestor of
  `response.messageSelectors` matches; if none resolves, observe `document.body` but only process
  nodes inside an assistant-message match (exclude `userMessageSelectors`, which keep their
  placeholders: that is what was sent).
- **Baseline strategy (use this first): idempotent per-text-node snapshot restore.** For each
  changed text node (and for tokens split across adjacent text nodes, e.g. `<em>`/`<code>`
  boundaries, join the text nodes of the enclosing block before matching; UNVERIFIED how Gemini's
  markdown renders) call `restoreSnapshot(nodeText, vault)` and write back only if changed.
  Because restored text contains no tokens, re-running is safe no matter whether the site
  appends to a node or replaces it. Do not hold back partial tokens in the DOM: if you trim
  `[EMAIL_` and the site later appends `1]`, the token is lost. Accept a momentary visible partial
  token. Guard against observer feedback loops caused by our own writes.
- **Enhancement: `createRehydrationBuffer`** (in `src/rehydrate/`) is for true chunked text
  deltas. It only applies if raw stream chunks are visible, which an isolated-world DOM observer
  cannot guarantee (the DOM is not the stream). A MAIN-world fetch/stream hook would expose
  chunks but is a much larger, riskier change; out of scope for v1.
- End of turn: streaming indicator selector gone **and** no relevant mutations for ~1.5 s
  (TODO(tune)), or hard cap. Then a final sweep and the turn ends (notice, phase `done`). **The
  observer is not disconnected**: it keeps watching with no idle or hard-cap timers (mutations
  plus a 1 s rescan for shadow roots) and re-applies the same idempotent restore to every
  assistant message the conversation vault may restore, including text inside `code` elements
  and nodes created by a replaced container, until the vault is cleared or the page goes away.
  Signed-in Gemini re-renders a finished answer from its own state some time after the stream
  ends; the turn-scoped observer of the first version had already stopped and the vault was
  already cleared, so the answer reverted to placeholders.
- Which messages may be restored: every assistant message except those that were already on the
  page, with content unchanged, when the vault was first used. A hash of each such message is
  taken then (no text kept); a message that still hashes to one of them, even in a fresh node, is
  skipped. Reason: a re-opened old chat carries placeholders from an earlier page load whose
  numbering this vault does not share, and restoring them could put the wrong value behind
  `[EMAIL_1]`. User messages are never restored (they show what was sent).

### Vault lifetime (decision O1, resolved)

- One `PlaceholderVault` per conversation (`conversation-session.ts`), shared by all turns.
  **Numbering continues** across turns (the second distinct email is `[EMAIL_2]`, never a second
  `[EMAIL_1]`), and **a value that comes back in a later prompt reuses its token**
  (`PlaceholderVault.getOrCreate` already de-duplicates by type and value), so the model's
  context stays consistent and an old `[EMAIL_1]` in a later answer is restored too.
- A turn that never sent its protected prompt (write failed, edited, cancelled) forgets only the
  mappings it added. Forgotten numbers are not reissued.
- Cleared on: navigation to another conversation, `pagehide`, Airlock switched off (settings
  `enabled: false`, which is also what the remote kill switch writes), and the caps below.
- Conversation identity is the URL path. A new chat gaining its id after the first send
  (`/app` -> `/app/abc`) is the same conversation; any other path change is not. Limitation: a
  user who is on a new-chat page whose URL has not yet gained an id and opens an old chat is
  treated as the same conversation; the history guard above still protects old messages that were
  already on the page.
- Caps (defaults in `DEFAULT_SESSION_LIMITS`, TODO(tune)): 500 mappings, 100 000 characters of
  original values (oldest forgotten first, checked when a turn begins), forgotten after 60 minutes
  without a send, and in any case 4 hours after first use. Expiry waits for a turn in flight.
  When values expire the counters are kept, so numbering still does not repeat within a page
  load; answers re-rendered after that show placeholders (the safe direction).

## 6. Privacy rules (binding for both workers)

1. **Never persist** prompt text, placeholders-to-value mappings, restored values or span text:
   no `chrome.storage.*` (local, session or sync), no IndexedDB, no `localStorage`, no cookies, no
   Cache API, no files.
2. **Never log** prompt text or values: no `console.*` of text, spans' text, vault contents, DOM
   snippets or caught errors that might embed them. Report static error codes only
   (`src/protocol/errors.ts`). Never build an error message from page data.
3. **Vault is memory only**, per conversation, owned by the content script, cleared on
   conversation navigation, on `pagehide`, when Airlock is switched off, and by its caps (section
   5), never exposed to page scripts: no `window.postMessage`, no custom DOM events, no globals,
   no data attributes, no MAIN-world access. A turn that fails before its protected prompt is
   sent forgets the mappings it added.
4. The service worker holds no vault and keeps no per-request state after responding. The
   request text must not be stored in module-level variables, caches, or the run report
   (`InferenceRunReport` is already prompt-free; keep it that way).
5. Responses and status events carry indices, counts, enums and codes only.
6. Telemetry (`src/firebase/telemetry.ts`) stays opt-in counts only; never add text fields.
7. Tests must use synthetic strings, never real PII.

### Honest limits (privacy-claim wording, for the user to decide)

- **The vault now lives for the conversation, not the turn.** Restored values therefore stay in
  the page DOM, and the mappings stay in the extension's memory, for as long as the conversation
  is open (bounded by the 60-minute idle / 4-hour caps), instead of until the answer finished.
  They are never written to storage or logged, and are dropped on navigation, tab close / reload,
  and when Airlock is switched off (popup toggle or remote kill switch). A user who wants values
  gone sooner can switch Airlock off or open another chat.
- Airlock acts on **send**. While the user types, the site's own scripts can already read the
  input (drafts, suggestions, keystroke handlers). Airlock cannot prevent that.
- After rehydration, the original values exist in the page DOM and are readable by the site's
  scripts.
- Detection with `prefer-on-device` can **fall back to the cloud**, in which case the raw prompt
  is sent to Firebase AI Logic's cloud model for detection. Only `only-on-device` keeps detection
  fully local (with regex-only as the result when the on-device model is unavailable).
- Attachments are not scanned. Regex and model detection are heuristics and will miss things.

## 7. Extending to other sites

Add a `SiteConfig` to `src/sites/config.ts` (and the `SiteId` list), add its `matchPatterns` to
the manifest, and run through the same pipeline: the protocol, service worker and vault logic
are site-agnostic. Per-site work is limited to selector lists, ordering of write strategies,
response/streaming selectors, and verifying the send re-trigger. If a site needs a behaviour that
is not data (e.g. shadow DOM, a nonstandard submit), extend the `SiteConfig` shape deliberately
and update this document rather than adding code branches keyed on site id.

## 8. Work split and file ownership

Rule: an owner edits only their files. Changes to shared contracts go through a PR that both
workers can see; do not edit another worker's files to "just fix" something: raise it in the PR.

### Backend worker: service worker pipeline

Owns (create/edit):

- `src/background/protect-handler.ts`: `registerProtectHandler()`: separate
  `chrome.runtime.onMessage` listener; claims only `looksLikeProtectPrompt` messages; validates
  with `isProtectPromptRequest` (reply `invalid-request` / `protocol-version`); checks
  `sender.id === chrome.runtime.id`, `sender.tab` present, and that `sender.url`'s hostname is
  matched by `matchSite` (reply `unsupported-sender`); `return true`; never throws; always
  responds.
- `src/background/pipeline.ts` (+ `pipeline.test.ts`): `runProtectPipeline(request, deps)`,
  dependencies injected (settings loader, regex detector, model requester, clock) so tests need
  no `chrome`. Steps: settings gate (`enabled`) -> `detectPiiRegex` -> model request raced
  against `clampModelTimeoutMs(request.modelTimeoutMs)` -> `mergeDetections` -> filter by the
  active preset's enabled categories -> build `ProtectPromptSuccess` (`textLength`, `detection`,
  `elapsedMs`). Map model outcome to `ModelStatus`/`modelErrorCode`; map inference error codes
  to `unavailable` vs `failed` (do not guess codes: read `src/detection/model/detect.ts` and
  `src/inference/*`). Test: timeout, model failure, model unavailable, disabled, preset filtering,
  merge, late-result discard, no text in any response or thrown error.
- `src/background/service-worker.ts`: single added line calling `registerProtectHandler()`
  (Backend is the only writer of this file in this effort).
- May touch `src/inference/bridge.ts` / `src/inference/*` only if an abort/timeout hook is
  needed, keeping the existing public behaviour and tests.

Must not: store request text anywhere, import Firebase directly in the worker (go through the
bridge), edit `src/protocol/**`, `src/sites/config.ts` shape, `src/content/**`, `src/preview/**`,
`src/ui/**`, `src/manifest.json`.

### Frontend worker: content script and UI

Owns (create/edit):

- `src/content/**`: `content-script.ts` (entry; replaces the current ping-only stub, keeping
  the PING for the popup's connection status), plus suggested modules:
  `intercept.ts` (capture-phase click/Enter, bypass flag, in-flight guard),
  `input-adapter.ts` (read/write strategies from config, read-back verification),
  `send-trigger.ts`, `conversation-session.ts` (the per-conversation vault, caps and lifetime),
  `message-epoch.ts` (which messages may be restored), `conversation-watch.ts` (navigation and
  settings signals), `turn-controller.ts` (state machine over `TURN_PHASES`, borrows the vault,
  calls `buildProtectRequest` / `chrome.runtime.sendMessage` with `contentHardTimeoutMs`, local
  regex fallback, `applyProtection`, `RECORD_LEDGER`), `response-observer.ts` (section 5),
  `overlay.ts` / badge + notices (closed shadow root, consumes `AirlockStatusEvent` via
  `createStatusBus`). Tests for each with happy-dom; contenteditable behaviour that happy-dom
  cannot emulate must be isolated behind small interfaces and flagged in the PR.
- `src/preview/**`, `src/ui/**` (existing preview panel / styles; adapt for the shadow root).
- `src/manifest.json`: narrow `content_scripts.matches` to the sites' `matchPatterns`, set
  `run_at` as needed, add web-accessible assets only if required. Leave `host_permissions` alone
  unless the Backend/inference owner confirms what the offscreen host needs.
- `src/sites/config.ts` **values only** (selector lists, ordering, hints) once the user
  verifies them. Changes to the types or field set need an architecture PR.

Must not: edit `src/background/**`, `src/inference/**`, `src/protocol/**`; import
`src/inference/**`, `src/firebase/**` or `src/background/**` at runtime (ESLint enforces this for
`src/content/**`, `src/protocol/**`, `src/sites/**`, `src/rehydrate/**`; type imports are allowed);
persist or log text.

### Shared / read-only for both

- `src/protocol/**`, `src/sites/config.ts` (shape), `docs/ARCHITECTURE-interception.md`:
  architecture-owned. Bug or gap: open a PR to these with both workers tagged.
- `src/vault/**`, `src/detection/**`, `src/rehydrate/**`, `src/settings/**`,
  `src/session/**`: existing, consumed as-is; fixes go in separate small PRs.

### Integration contract (what each side can rely on)

- Backend guarantees: always responds; `ok:false` only with a `ProtectErrorCode`; spans are in
  bounds for `request.text` and sorted; no text in the response; a model timeout is a success with
  `degraded: true`, not an error; total time is at most `clampModelTimeoutMs(req) +` a small
  overhead (well under `contentHardTimeoutMs`).
- Frontend guarantees: sends at most one in-flight PROTECT_PROMPT per turn; runs `sanitizeSpans`
  and checks `textLength`; sends the request text unmodified from what it later rewrites (or
  restarts on `input-changed`); never relies on the worker for the vault.

## 9. Unverified assumptions and open decisions

### Unverified (need a human or real browser)

- U1. Every selector in `GEMINI_SITE` (input, send button, response elements, streaming
  indicator). `selectorsVerified` stays `false` until confirmed.
- U2. That Gemini's editor accepts `execCommand('insertText')` and/or synthetic paste and keeps
  its internal model in sync (read-back cannot prove the model's state).
- U3. That a programmatic `button.click()` (untrusted event) submits the message.
- U4. That Enter is handled on `keydown` (not only `beforeinput`/`keypress`) and that our
  window-capture listener runs before the site's.
- U5. That the editor and message elements are in light DOM (selectors cannot pierce shadow
  roots) and how markdown splits placeholder tokens across text nodes.
- U6. The model-timeout default (4 s) vs real cold-start latency of the offscreen host.
- U7. Which origins the offscreen Firebase calls need before any `host_permissions` narrowing.
- U8. Chrome behaviour of `chrome.runtime.sendMessage` from a content script at `document_start`
  before the service worker is awake (should wake it; not tested).
- U9. Firebase AI Logic API usage remains owned by the existing inference modules; this design
  adds no new Firebase calls.

### Open decisions for the user

- O1. **Vault scope across turns. RESOLVED: per conversation.** Per turn (the spec's reading)
  failed on signed-in Gemini: the finished answer is re-rendered after the turn and reverted to
  placeholders, later answers could not be restored, and numbering restarted so `[EMAIL_1]` could
  mean different values inside the model's context. Now: one memory-only vault per conversation,
  cleared on navigation / unload / toggle off / caps; numbering continues; repeated values reuse
  their token. See decision 4, "Vault lifetime" in section 5 and the privacy limit in section 6.
- O2. Total detection failure: ask ("Send unprotected / Cancel", recommended) vs fail-open with a
  notice vs fail-closed.
- O3. Preview policy. v1: show preview only when spans exist. A user setting
  (`always` / `on-detection` / `never`) would need a settings schema change and is not included.
- O4. If untrusted-click or untrusted-key re-triggering fails on Gemini, whether to accept a
  MAIN-world helper (larger privacy/attack surface) or ask the user to press send after
  rewriting.

### Repository notes found while writing this

- `src/rehydrate/` was missing from `main`: PR #4 (rehydration buffer) was stacked on the regex
  branch and merged into that branch, not `main`. This PR restores the four files unchanged from
  `origin/cursor/streaming-rehydration-buffer-f212` so the Frontend can import them.
- `src/config/chat-sites.ts` (empty stub) is removed; selectors now live in `src/sites/config.ts`
  and SPEC rule 2 / README point there.
