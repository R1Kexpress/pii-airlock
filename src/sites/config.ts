/**
 * Chat-site configuration. This is the ONLY place chat-site DOM selectors live (SPEC rule 2).
 *
 * Shape is owned by the architecture doc (docs/ARCHITECTURE-interception.md). Selector VALUES
 * are expected to be edited by whoever verifies them in a real browser; changing the TYPES
 * needs a PR that both the content-script and service-worker owners see.
 *
 * Selectors are resolved with multi-strategy lists: try each CSS selector in order and use the
 * first element that exists and is visible. No selector here pierces shadow roots.
 *
 * Pure module: no DOM access at import time, safe to import from content script, tests and docs.
 */

export const SITE_IDS = ['gemini'] as const;
export type SiteId = (typeof SITE_IDS)[number];

/**
 * How text is written into the prompt input. Tried in order; after each attempt the content
 * script reads the input back and moves to the next strategy when it does not match.
 *
 * - `native-value-setter`: `<textarea>`/`<input>`. Call the prototype's `value` setter (not the
 *   instance property, which frameworks may have shadowed), then dispatch a bubbling `input`.
 * - `exec-command`: contenteditable. Focus, select all contents of the input, then
 *   `document.execCommand('insertText', false, text)`. The call is deprecated but is the usual
 *   way to make the browser fire trusted-looking `beforeinput`/`input` events that rich editors
 *   (Quill/ProseMirror/Lexical) react to. TODO(verify): still works for Gemini on current Chrome.
 * - `synthetic-paste`: dispatch a `paste` ClipboardEvent carrying a DataTransfer with
 *   `text/plain`. Synthetic events are not default-actioned, so this only works if the editor
 *   handles paste itself and reads `clipboardData`. TODO(verify).
 * - `direct-dom`: set `textContent` and dispatch `input`. Last resort; editors with an internal
 *   document model usually ignore or revert it, which the read-back check detects.
 */
export const INPUT_WRITE_STRATEGIES = [
  'native-value-setter',
  'exec-command',
  'synthetic-paste',
  'direct-dom',
] as const;
export type InputWriteStrategy = (typeof INPUT_WRITE_STRATEGIES)[number];

/**
 * How the current prompt text is read from the input element.
 * - `value`: `.value` (textarea/input)
 * - `inner-text`: `.innerText` (contenteditable; preserves line breaks that `textContent` loses)
 */
export const INPUT_READ_STRATEGIES = ['value', 'inner-text'] as const;
export type InputReadStrategy = (typeof INPUT_READ_STRATEGIES)[number];

export interface InputConfig {
  /** CSS selectors for the editable element itself (not its wrapper), tried in order. */
  selectors: readonly string[];
  read: readonly InputReadStrategy[];
  write: readonly InputWriteStrategy[];
}

export interface SendConfig {
  /**
   * CSS selectors for the send control. Matching is delegated: a capture-phase click listener
   * on `window` tests `event.target.closest(selector)`, because frameworks re-render the button.
   * Also used to find the button to click programmatically after the protected text is written.
   */
  buttonSelectors: readonly string[];
  /**
   * Substrings (case-insensitive) matched against `aria-label`/`mat-icon[fonticon]`-style
   * attributes as a secondary strategy when no CSS selector matches. Kept as data so that all
   * site-specific strings live here.
   */
  buttonLabelHints: readonly string[];
  /** Enter submits when none of `blockedModifiers` is held and no IME composition is active. */
  enterSubmits: boolean;
  /** Modifier keys that mean "newline, not send" (usually Shift). */
  blockedModifiers: readonly ('shiftKey' | 'altKey' | 'ctrlKey' | 'metaKey')[];
}

export interface ResponseConfig {
  /** Elements holding one assistant turn (observed for streamed text). */
  messageSelectors: readonly string[];
  /** Elements holding the user's own turns; Airlock does NOT rehydrate these. */
  userMessageSelectors: readonly string[];
  /**
   * Present while the assistant is still generating (e.g. a stop button). Absence, together with
   * a DOM idle period, ends the turn. Optional: when none match, idle detection alone is used.
   */
  streamingIndicatorSelectors: readonly string[];
}

export interface SiteConfig {
  id: SiteId;
  displayName: string;
  /** Exact `location.hostname` values this entry applies to. */
  hostnames: readonly string[];
  /**
   * Chrome match patterns for `manifest.json` content_scripts.matches. Keep in sync by hand;
   * the manifest cannot import TypeScript.
   */
  matchPatterns: readonly string[];
  /** False until a human has confirmed the selectors in a real browser. */
  selectorsVerified: boolean;
  input: InputConfig;
  send: SendConfig;
  response: ResponseConfig;
}

export const GEMINI_SITE: SiteConfig = {
  id: 'gemini',
  displayName: 'Gemini',
  hostnames: ['gemini.google.com'],
  matchPatterns: ['https://gemini.google.com/*'],
  // TODO(verify): every selector below is an unverified guess from memory of the public Gemini
  // web app DOM. It must be confirmed (and likely corrected) in a real browser before the
  // interception slice is considered working.
  selectorsVerified: false,
  input: {
    selectors: [
      // Observed 2026-12-22 on a signed-out Chromium session. Gemini served two different DOMs
      // to fresh profiles: variant A (Angular, Quill editor in <rich-textarea>) and variant B
      // (Lexical editor, atomic CSS classes, no custom elements). Not yet confirmed signed in.
      // Variant B:
      'div[contenteditable="true"][data-test-id="prompt-input"]',
      '[data-lexical-editor="true"][contenteditable="true"]',
      // Variant A (the Quill editor; a hidden div.ql-clipboard[contenteditable] also exists and
      // must not be picked, so keep these specific entries before the generic fallbacks):
      'rich-textarea div.ql-editor[contenteditable="true"]',
      'rich-textarea [contenteditable="true"]',
      'div.ql-editor[contenteditable="true"]',
      'div[contenteditable="true"][role="textbox"]',
      '[role="textbox"][contenteditable="true"]',
      'div[contenteditable="true"][aria-label*="prompt" i]',
      'div[contenteditable="true"][aria-label*="message" i]',
      'div[contenteditable="true"]',
      'rich-textarea textarea',
      'textarea',
    ],
    read: ['inner-text', 'value'],
    write: ['exec-command', 'synthetic-paste', 'native-value-setter', 'direct-dom'],
  },
  send: {
    buttonSelectors: [
      // Observed in both variants (signed out): `aria-label="Send message"`; the button only
      // exists while the input holds text. Variant B also has data-test-id="send-button".
      'button[data-test-id="send-button"]',
      'button[aria-label="Send message"]',
      'button[aria-label*="send" i]',
      'button.send-button',
      'button:has(mat-icon[fonticon="send"])',
      'button:has(mat-icon[data-mat-icon-name="send"])',
      '[role="button"][aria-label*="send" i]',
    ],
    buttonLabelHints: ['send'],
    enterSubmits: true,
    blockedModifiers: ['shiftKey'],
  },
  response: {
    messageSelectors: [
      // Variant B: <section aria-label="Gemini" data-test-id="model-response">.
      'section[data-test-id="model-response"]',
      // Variant A (observed): <model-response><...><message-content><div class="markdown">.
      'model-response message-content',
      'model-response .markdown',
      'message-content .markdown',
      'model-response',
      '[data-test-id="model-response-text"]',
    ],
    userMessageSelectors: [
      'user-query',
      '.user-query-container',
      '[data-test-id="user-query"]',
      '[data-testid="user-prompt-bubble"]',
    ],
    streamingIndicatorSelectors: [
      // Observed: while generating, the send button is replaced by `aria-label="Stop response"`
      // (variant B: data-test-id="stop-button").
      'button[data-test-id="stop-button"]',
      'button[aria-label*="stop" i]',
      'button:has(mat-icon[fonticon="stop"])',
      'model-response[aria-busy="true"]',
    ],
  },
};

export const SITES: readonly SiteConfig[] = [GEMINI_SITE];

/** Returns the config whose `hostnames` contain `hostname` (exact, case-insensitive). */
export function matchSite(
  hostname: string,
  sites: readonly SiteConfig[] = SITES,
): SiteConfig | undefined {
  const h = hostname.toLowerCase();
  return sites.find((s) => s.hostnames.some((host) => host.toLowerCase() === h));
}

export interface SelectorRoot {
  querySelectorAll(selectors: string): ArrayLike<Element>;
}

export interface FindOptions {
  /** Defaults to accepting everything; the content script passes a visibility check. */
  accept?: (el: Element) => boolean;
}

/**
 * Runs `selectors` in order and returns the first accepted match with the index of the selector
 * that produced it (so callers can report which strategy matched, without any page text).
 * Invalid selectors (e.g. `:has()` on an engine that rejects it) are skipped, never thrown.
 */
export function findFirst(
  root: SelectorRoot,
  selectors: readonly string[],
  options: FindOptions = {},
): { element: Element; strategyIndex: number } | undefined {
  const accept = options.accept ?? (() => true);
  for (let i = 0; i < selectors.length; i += 1) {
    let matches: ArrayLike<Element>;
    try {
      matches = root.querySelectorAll(selectors[i]);
    } catch {
      continue;
    }
    for (let j = 0; j < matches.length; j += 1) {
      if (accept(matches[j])) {
        return { element: matches[j], strategyIndex: i };
      }
    }
  }
  return undefined;
}
