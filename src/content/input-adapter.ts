/**
 * Reads and writes the chat prompt input. All selectors and strategy orderings come from
 * `src/sites/config.ts`. Writing is verified by reading the input back; a strategy that does not
 * stick is followed by the next one. Never logs or stores text.
 */

import type { InputConfig, InputReadStrategy, InputWriteStrategy } from '../sites/config';
import { findFirstDeep, nextFrame } from './dom-utils';

export type EditableElement = HTMLElement;

export function isTextControl(el: Element): el is HTMLTextAreaElement | HTMLInputElement {
  return el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement;
}

/** `\r\n` -> `\n`, non-breaking and zero-width spaces -> plain/none, trailing newlines trimmed. */
export function normalizeInputText(raw: string): string {
  return raw
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .replace(/[\u200b\ufeff]/g, '')
    .replace(/\n+$/, '');
}

/** Equality used for read-back checks: ignores editor-specific blank-line and trailing spacing. */
export function sameInputText(a: string, b: string): boolean {
  const squash = (s: string): string =>
    normalizeInputText(s)
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{2,}/g, '\n')
      .trim();
  return squash(a) === squash(b);
}

const BLOCK_TAGS = new Set([
  'P', 'DIV', 'LI', 'UL', 'OL', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'PRE', 'BLOCKQUOTE', 'TR', 'SECTION',
]);

/**
 * Text of a contenteditable with exactly one `\n` per line break or block boundary. `innerText`
 * is not used because Chrome renders adjacent `<p>` elements as a blank line (`a\n\nb`), which
 * would double the blank lines every time a rewritten prompt is written back paragraph by
 * paragraph.
 */
export function extractEditableText(root: Element): string {
  let out = '';
  const endLine = (): void => {
    if (out !== '' && !out.endsWith('\n')) out += '\n';
  };
  const visit = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      out += (node as Text).data;
      return;
    }
    if (!(node instanceof Element)) return;
    if (node.tagName === 'BR') {
      out += '\n';
      return;
    }
    const block = BLOCK_TAGS.has(node.tagName);
    if (block) endLine();
    node.childNodes.forEach(visit);
    if (block) endLine();
  };
  root.childNodes.forEach(visit);
  return out;
}

export function readElementText(
  el: EditableElement,
  strategies: readonly InputReadStrategy[],
): string | undefined {
  for (const strategy of strategies) {
    if (strategy === 'value' && isTextControl(el)) return normalizeInputText(el.value);
    if (strategy === 'inner-text' && !isTextControl(el)) {
      return normalizeInputText(extractEditableText(el));
    }
  }
  return undefined;
}

export interface WriteEnv {
  doc: Document;
  win: Window;
  /** Resolves after the editor had a chance to react (one frame or a short timer). */
  settle: () => Promise<void>;
}

export function browserWriteEnv(win: Window = window): WriteEnv {
  return { doc: win.document, win, settle: () => nextFrame(win) };
}

function focusElement(el: EditableElement): void {
  try {
    el.focus({ preventScroll: true });
  } catch {
    // Focus failure is surfaced by the read-back check.
  }
}

function selectAllContents(el: EditableElement, doc: Document): void {
  if (isTextControl(el)) {
    el.select();
    return;
  }
  const selection = doc.defaultView?.getSelection();
  if (!selection) return;
  const range = doc.createRange();
  range.selectNodeContents(el);
  selection.removeAllRanges();
  selection.addRange(range);
}

function fireInput(el: EditableElement, text: string): void {
  try {
    el.dispatchEvent(
      new InputEvent('input', {
        bubbles: true,
        composed: true,
        inputType: 'insertText',
        data: text,
      }),
    );
  } catch {
    el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
  }
}

type Attempt = (el: EditableElement, text: string, env: WriteEnv) => boolean | Promise<boolean>;

function execInsert(env: WriteEnv, command: string, value?: string): boolean {
  const exec = (env.doc as Document & { execCommand?: Document['execCommand'] }).execCommand;
  if (typeof exec !== 'function') return false;
  try {
    return exec.call(env.doc, command, false, value);
  } catch {
    return false;
  }
}

const attempts: Record<InputWriteStrategy, Attempt> = {
  'exec-command': async (el, text, env) => {
    focusElement(el);
    selectAllContents(el, env.doc);
    // Lexical (Gemini variant B) only learns about a programmatic selection on the asynchronous
    // `selectionchange`; inserting in the same task appends to the old text instead of replacing.
    await env.settle();
    if (text === '') return execInsert(env, 'delete');
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      if (i > 0 && !execInsert(env, 'insertParagraph')) return false;
      if (lines[i] !== '' && !execInsert(env, 'insertText', lines[i])) return false;
    }
    return true;
  },

  'synthetic-paste': async (el, text, env) => {
    focusElement(el);
    selectAllContents(el, env.doc);
    await env.settle();
    let transfer: DataTransfer;
    try {
      transfer = new DataTransfer();
      transfer.setData('text/plain', text);
    } catch {
      return false;
    }
    const event = new ClipboardEvent('paste', {
      bubbles: true,
      cancelable: true,
      composed: true,
      clipboardData: transfer,
    });
    el.dispatchEvent(event);
    return true;
  },

  'native-value-setter': (el, text) => {
    if (!isTextControl(el)) return false;
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (!setter) return false;
    focusElement(el);
    setter.call(el, text);
    fireInput(el, text);
    return true;
  },

  'direct-dom': (el, text) => {
    if (isTextControl(el)) return false;
    focusElement(el);
    el.textContent = text;
    fireInput(el, text);
    return true;
  },
};

export type WriteResult =
  | { ok: true; strategy: InputWriteStrategy }
  | { ok: false; reason: 'no-strategy-applied' | 'read-back-mismatch' };

/**
 * Tries each write strategy in order until the read-back matches `text`. A thrown error from the
 * page or the browser counts as a failed attempt; nothing is logged.
 */
export async function writeElementText(
  el: EditableElement,
  text: string,
  config: Pick<InputConfig, 'read' | 'write'>,
  env: WriteEnv = browserWriteEnv(),
): Promise<WriteResult> {
  let anyApplied = false;
  for (const strategy of config.write) {
    let applied = false;
    try {
      applied = await attempts[strategy](el, text, env);
    } catch {
      applied = false;
    }
    if (!applied) continue;
    anyApplied = true;
    await env.settle();
    const back = readElementText(el, config.read);
    if (back !== undefined && sameInputText(back, text)) return { ok: true, strategy };
  }
  return { ok: false, reason: anyApplied ? 'read-back-mismatch' : 'no-strategy-applied' };
}

export interface ResolvedInput {
  element: EditableElement;
  strategyIndex: number;
}

export interface InputAdapter {
  /** Currently matched input, or undefined when no selector matches a visible element. */
  resolve(): ResolvedInput | undefined;
  /** Normalized current text; undefined when no input is found or the text cannot be read. */
  read(): string | undefined;
  write(text: string): Promise<WriteResult>;
  focus(): void;
}

export function createInputAdapter(
  config: InputConfig,
  root: Document | ShadowRoot = document,
  env: WriteEnv = browserWriteEnv(),
): InputAdapter {
  const resolve = (): ResolvedInput | undefined => {
    const found = findFirstDeep(root, config.selectors);
    return found ? { element: found.element as EditableElement, strategyIndex: found.strategyIndex } : undefined;
  };
  return {
    resolve,
    read() {
      const found = resolve();
      return found ? readElementText(found.element, config.read) : undefined;
    },
    async write(text) {
      const found = resolve();
      if (!found) return { ok: false, reason: 'no-strategy-applied' };
      return writeElementText(found.element, text, config, env);
    },
    focus() {
      const found = resolve();
      if (found) focusElement(found.element);
    },
  };
}
