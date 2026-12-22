/**
 * DOM selectors for the **mock** chat fixture only.
 * Production Gemini selectors belong in `src/config/chat-sites.ts` — never here.
 */

export const MOCK_CHAT_ORIGIN = `http://127.0.0.1:${process.env.MOCK_CHAT_PORT ?? '4173'}`;

export const MOCK_CHAT_URL = `${MOCK_CHAT_ORIGIN}/mock-chat.html`;

/** Custom element wrapper (Gemini-like shell without real selectors). */
export const MOCK_CHAT_SITE = {
  customElement: 'mock-gemini-chat',
  input: '[data-testid="mock-chat-input"]',
  sendButton: '[data-testid="mock-chat-send"]',
  response: '[data-testid="mock-chat-response"]',
  sentPayload: '[data-testid="mock-chat-sent-payload"]',
} as const;

/**
 * Extension preview UI contract for e2e (class-based; stable across mock vs live if
 * the same `createPreviewPanel` component is mounted).
 */
export const PREVIEW_UI = {
  panel: 'article.preview-panel',
  sendProtected: '.preview-actions .btn.primary',
  sendOriginal: '.preview-actions .btn.ghost',
  redactToggleForItem: (itemIndex: number) =>
    `.detection-list .detection-item:nth-child(${itemIndex + 1}) .redact-toggle input`,
} as const;

export const SENSITIVE_EXAMPLES = {
  ssn: '123-45-6789',
  email: 'ada.lovelace@example.co.uk',
  card: '4532 0151 1283 0366',
} as const;