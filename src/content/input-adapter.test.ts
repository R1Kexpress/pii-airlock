import { afterEach, describe, expect, it } from 'vitest';
import { GEMINI_SITE } from '../sites/config';
import {
  createInputAdapter,
  normalizeInputText,
  readElementText,
  sameInputText,
  writeElementText,
  type WriteEnv,
} from './input-adapter';

const cfg = { read: ['inner-text', 'value'] as const, write: GEMINI_SITE.input.write };

function env(overrides: Partial<WriteEnv> & { exec?: (cmd: string, value?: string) => boolean } = {}): WriteEnv {
  const doc = document;
  if (overrides.exec) {
    const exec = overrides.exec;
    (doc as unknown as { execCommand: unknown }).execCommand = (cmd: string, _ui: boolean, value?: string) =>
      exec(cmd, value);
  } else {
    delete (doc as unknown as { execCommand?: unknown }).execCommand;
  }
  return { doc, win: window, settle: () => Promise.resolve(), ...overrides };
}

function editable(html = ''): HTMLElement {
  document.body.innerHTML = `<div id="ed" contenteditable="true">${html}</div>`;
  return document.getElementById('ed')!;
}

afterEach(() => {
  document.body.innerHTML = '';
  delete (document as unknown as { execCommand?: unknown }).execCommand;
});

describe('text normalization', () => {
  it('normalizes line endings, nbsp and trailing newlines', () => {
    expect(normalizeInputText('a\r\nb\u00a0c\n\n')).toBe('a\nb c');
  });

  it('compares loosely across editor blank-line differences', () => {
    expect(sameInputText('a\nb', 'a\n\nb\n')).toBe(true);
    expect(sameInputText('a b', 'a  b')).toBe(false);
  });
});

describe('reading', () => {
  it('reads textarea value and contenteditable innerText, empty editor as empty', () => {
    document.body.innerHTML = '<textarea id="t"></textarea>';
    const t = document.getElementById('t') as HTMLTextAreaElement;
    t.value = 'hello\r\nworld';
    expect(readElementText(t, cfg.read)).toBe('hello\nworld');

    const ed = editable('<p>one</p><p>two</p>');
    expect(readElementText(ed, cfg.read)).toBe('one\ntwo');
    expect(readElementText(editable('<p>a</p><p><br></p><p>b</p>'), cfg.read)).toBe('a\n\nb');
    expect(readElementText(editable('a<br>b<div>c</div>'), cfg.read)).toBe('a\nb\nc');
    expect(readElementText(editable('<p><span>x</span><em>y</em></p>'), cfg.read)).toBe('xy');
    expect(readElementText(editable('<p><br></p>'), cfg.read)).toBe('');
  });

  it('returns undefined when no read strategy applies', () => {
    const ed = editable('x');
    expect(readElementText(ed, ['value'])).toBeUndefined();
  });
});

describe('writing with verified read-back', () => {
  it('uses exec-command when it sticks', async () => {
    const ed = editable('old text');
    const calls: string[] = [];
    const result = await writeElementText(
      ed,
      'new text',
      cfg,
      env({
        exec: (cmd, value) => {
          calls.push(cmd);
          if (cmd === 'insertText') ed.textContent = value ?? '';
          return true;
        },
      }),
    );
    expect(result).toEqual({ ok: true, strategy: 'exec-command' });
    expect(ed.textContent).toBe('new text');
    expect(calls).toContain('insertText');
  });

  it('lets the editor observe the selection before inserting (Lexical needs a tick)', async () => {
    const ed = editable('old');
    const order: string[] = [];
    const result = await writeElementText(
      ed,
      'new',
      cfg,
      env({
        settle: async () => {
          order.push('settle');
        },
        exec: (cmd, value) => {
          order.push(cmd);
          if (cmd === 'insertText') ed.textContent = value ?? '';
          return true;
        },
      }),
    );
    expect(result.ok).toBe(true);
    expect(order.slice(0, 2)).toEqual(['settle', 'insertText']);
  });

  it('inserts multi-line text line by line with paragraph breaks', async () => {
    const ed = editable('');
    ed.innerHTML = '<p>stale</p>';
    let fresh = true;
    const result = await writeElementText(
      ed,
      'one\ntwo',
      cfg,
      env({
        exec: (cmd, value) => {
          if (cmd === 'insertText') {
            if (fresh) ed.replaceChildren(document.createElement('p'));
            fresh = false;
            ed.lastElementChild!.textContent += value ?? '';
          }
          if (cmd === 'insertParagraph') ed.append(document.createElement('p'));
          return true;
        },
      }),
    );
    expect(result).toEqual({ ok: true, strategy: 'exec-command' });
    expect(ed.querySelectorAll('p')).toHaveLength(2);
    expect(readElementText(ed, cfg.read)).toBe('one\ntwo');
  });

  it('falls back to synthetic paste when exec-command is unavailable', async () => {
    const ed = editable('old');
    ed.addEventListener('paste', (e) => {
      const text = (e as ClipboardEvent).clipboardData?.getData('text/plain') ?? '';
      ed.textContent = text;
    });
    const result = await writeElementText(ed, 'pasted', cfg, env());
    expect(result).toEqual({ ok: true, strategy: 'synthetic-paste' });
  });

  it('skips a strategy whose read-back does not match and tries the next', async () => {
    const ed = editable('old');
    // exec "succeeds" but the editor ignores it; paste is ignored too; direct-dom sticks.
    const result = await writeElementText(ed, 'direct', cfg, env({ exec: () => true }));
    expect(result).toEqual({ ok: true, strategy: 'direct-dom' });
    expect(ed.textContent).toBe('direct');
  });

  it('writes a textarea through the native value setter and fires input', async () => {
    document.body.innerHTML = '<textarea id="t">old</textarea>';
    const t = document.getElementById('t') as HTMLTextAreaElement;
    let inputs = 0;
    t.addEventListener('input', () => (inputs += 1));
    const result = await writeElementText(t, 'fresh', { read: ['value'], write: ['native-value-setter'] }, env());
    expect(result).toEqual({ ok: true, strategy: 'native-value-setter' });
    expect(t.value).toBe('fresh');
    expect(inputs).toBe(1);
  });

  it('reports failure when the editor reverts every write', async () => {
    const ed = editable('old');
    const revert = (): void => {
      if (ed.textContent !== 'old') ed.textContent = 'old';
    };
    ed.addEventListener('input', revert);
    ed.addEventListener('paste', revert);
    const result = await writeElementText(
      ed,
      'new',
      cfg,
      env({
        settle: () => {
          revert();
          return Promise.resolve();
        },
        exec: () => true,
      }),
    );
    expect(result).toEqual({ ok: false, reason: 'read-back-mismatch' });
  });

  it('does not throw when a strategy throws', async () => {
    const ed = editable('old');
    const result = await writeElementText(
      ed,
      'x',
      { read: ['inner-text'], write: ['exec-command'] },
      env({
        exec: () => {
          throw new Error('boom');
        },
      }),
    );
    expect(result).toEqual({ ok: false, reason: 'no-strategy-applied' });
  });
});

describe('adapter resolution', () => {
  it('finds the input through selector strategies and reports the strategy index', () => {
    editable('hi');
    const adapter = createInputAdapter(
      { selectors: ['rich-textarea div.ql-editor', 'div[contenteditable="true"]'], read: ['inner-text'], write: [] },
      document,
      env(),
    );
    expect(adapter.resolve()?.strategyIndex).toBe(1);
    expect(adapter.read()).toBe('hi');
  });

  it('pierces open shadow roots', () => {
    document.body.innerHTML = '<chat-app></chat-app>';
    const shadow = document.querySelector('chat-app')!.attachShadow({ mode: 'open' });
    shadow.innerHTML = '<div role="textbox" contenteditable="true">deep</div>';
    const adapter = createInputAdapter(
      { selectors: ['div[contenteditable="true"]'], read: ['inner-text'], write: [] },
      document,
      env(),
    );
    expect(adapter.read()).toBe('deep');
  });

  it('returns undefined when nothing matches', () => {
    document.body.innerHTML = '<div>nothing</div>';
    const adapter = createInputAdapter(GEMINI_SITE.input, document, env());
    expect(adapter.resolve()).toBeUndefined();
    expect(adapter.read()).toBeUndefined();
  });
});
