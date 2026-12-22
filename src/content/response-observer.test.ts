import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GEMINI_SITE, type SiteConfig } from '../sites/config';
import { PlaceholderVault } from '../vault/vault';
import { createMessageEpoch } from './message-epoch';
import { createResponseObserver, restoreInSubtree } from './response-observer';

const EMAIL = 'ada@example.test';
const SSN = '123-45-6789';

const site: SiteConfig = {
  ...GEMINI_SITE,
  response: {
    messageSelectors: ['model-response'],
    userMessageSelectors: ['user-query'],
    streamingIndicatorSelectors: ['button.stop'],
  },
};

function vaultWith(): { vault: PlaceholderVault; email: string; ssn: string } {
  const vault = new PlaceholderVault();
  return { vault, email: vault.getOrCreate('email', EMAIL), ssn: vault.getOrCreate('ssn', SSN) };
}

const tick = (ms = 0): Promise<void> => new Promise((r) => setTimeout(r, ms));

beforeEach(() => {
  document.body.innerHTML = '';
});
afterEach(() => {
  vi.useRealTimers();
});

describe('restoreInSubtree', () => {
  it('restores a token inside one text node and is idempotent', () => {
    const { vault, email } = vaultWith();
    document.body.innerHTML = `<p>Mail ${email}.</p>`;
    expect(restoreInSubtree(document.body, vault)).toBe(1);
    expect(document.body.textContent).toBe(`Mail ${EMAIL}.`);
    expect(restoreInSubtree(document.body, vault)).toBe(0);
    expect(document.body.textContent).toBe(`Mail ${EMAIL}.`);
  });

  it('restores a token split across inline elements', () => {
    const { vault } = vaultWith();
    document.body.innerHTML = '<p>Ref <em>[SSN</em>_1] ok</p>';
    expect(restoreInSubtree(document.body, vault)).toBe(1);
    expect(document.body.textContent).toBe(`Ref ${SSN} ok`);
  });

  it('does not join text across block boundaries', () => {
    const { vault } = vaultWith();
    document.body.innerHTML = '<p>[SSN</p><p>_1]</p>';
    expect(restoreInSubtree(document.body, vault)).toBe(0);
    expect(document.body.textContent).toBe('[SSN_1]');
  });

  it('leaves unknown tokens and skips script/style/textarea content', () => {
    const { vault } = vaultWith();
    document.body.innerHTML =
      '<p>[EMAIL_9] and [EMAIL_1]</p><textarea>[EMAIL_1]</textarea><script>x="[EMAIL_1]"</script>';
    restoreInSubtree(document.body, vault);
    expect(document.querySelector('p')!.textContent).toBe(`[EMAIL_9] and ${EMAIL}`);
    expect(document.querySelector('textarea')!.textContent).toBe('[EMAIL_1]');
    expect(document.querySelector('script')!.textContent).toBe('x="[EMAIL_1]"');
  });

  it('handles two split tokens in one block', () => {
    const { vault } = vaultWith();
    document.body.innerHTML = '<p><b>[EMAIL</b>_1] / <i>[SSN</i>_1]</p>';
    expect(restoreInSubtree(document.body, vault)).toBe(2);
    expect(document.body.textContent).toBe(`${EMAIL} / ${SSN}`);
  });
});

describe('response observer', () => {
  const timings = { idleMs: 40, hardCapMs: 2000, throttleMs: 0 };

  function setup(extraHtml = '') {
    const { vault, email, ssn } = vaultWith();
    document.body.innerHTML = `${extraHtml}<main id="chat"></main>`;
    const onEnd = vi.fn();
    const onFirstResponse = vi.fn();
    const observer = createResponseObserver({
      site,
      vault,
      timings,
      callbacks: { onEnd, onFirstResponse },
    });
    return { vault, email, ssn, onEnd, onFirstResponse, observer, chat: document.getElementById('chat')! };
  }

  it('restores streamed text appended to a text node and ends after idle', async () => {
    const { observer, chat, onEnd, onFirstResponse, email } = setup();
    observer.start();
    const resp = document.createElement('model-response');
    const text = document.createTextNode('');
    resp.append(text);
    chat.append(resp);
    await tick(5);
    expect(onFirstResponse).toHaveBeenCalledTimes(1);

    text.data = 'Hi ';
    await tick(5);
    text.data = `Hi ${email.slice(0, 4)}`;
    await tick(5);
    text.data = `Hi ${email} bye`;
    await tick(5);
    expect(text.data).toBe(`Hi ${EMAIL} bye`);

    await tick(120);
    expect(onEnd).toHaveBeenCalledWith({ tokensRestored: expect.any(Number), reason: 'idle' });
    expect(onEnd.mock.calls[0][0].tokensRestored).toBe(1);
  });

  it('survives a site that replaces the node text with the full snapshot every chunk and counts distinct tokens', async () => {
    const { observer, chat, ssn, onEnd } = setup();
    observer.start();
    const resp = document.createElement('model-response');
    const p = document.createElement('p');
    resp.append(p);
    chat.append(resp);
    for (const chunk of ['Ref ', `Ref ${ssn.slice(0, 3)}`, `Ref ${ssn}`, `Ref ${ssn} ok`]) {
      p.textContent = chunk;
      await tick(5);
    }
    expect(p.textContent).toBe(`Ref ${SSN} ok`);
    observer.stop();
    expect(onEnd).toHaveBeenCalledWith({ tokensRestored: 1, reason: 'stopped' });
  });

  it('restores tokens split across inline markup in the final sweep', async () => {
    const { observer, chat, onEnd } = setup();
    observer.start();
    const resp = document.createElement('model-response');
    resp.innerHTML = '<p>Ref <em>[SSN</em>_1]</p>';
    chat.append(resp);
    await tick(100);
    expect(resp.textContent).toBe(`Ref ${SSN}`);
    expect(onEnd).toHaveBeenCalled();
  });

  it('never touches answers that existed before the turn, nor user messages', async () => {
    const { observer, chat } = setup('<model-response id="old">[EMAIL_1] old turn</model-response>');
    observer.start();
    const user = document.createElement('user-query');
    user.textContent = '[EMAIL_1] sent';
    chat.append(user);
    const fresh = document.createElement('model-response');
    fresh.textContent = '[EMAIL_1] new';
    chat.append(fresh);
    await tick(100);
    expect(document.getElementById('old')!.textContent).toBe('[EMAIL_1] old turn');
    expect(user.textContent).toBe('[EMAIL_1] sent');
    expect(fresh.textContent).toBe(`${EMAIL} new`);
  });

  it('processes a pre-existing container that the site reuses for the new answer', async () => {
    const { observer, onEnd } = setup('<model-response id="reused">[EMAIL_1] previous answer</model-response>');
    const reused = document.getElementById('reused')!;
    observer.start();
    await tick(10);
    expect(reused.textContent).toBe('[EMAIL_1] previous answer');
    reused.textContent = '';
    await tick(5);
    reused.textContent = 'Now [SSN_1]';
    await tick(100);
    expect(reused.textContent).toBe(`Now ${SSN}`);
    expect(onEnd).toHaveBeenCalled();
  });

  it('keeps the turn open while the streaming indicator is visible', async () => {
    const { observer, chat, onEnd } = setup();
    observer.start();
    const stop = document.createElement('button');
    stop.className = 'stop';
    chat.append(stop);
    const resp = document.createElement('model-response');
    resp.textContent = 'partial';
    chat.append(resp);
    await tick(120);
    expect(onEnd).not.toHaveBeenCalled();
    stop.remove();
    await tick(120);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it('does not end before any response appears, and enforces the hard cap', async () => {
    vi.useFakeTimers();
    const { vault } = vaultWith();
    document.body.innerHTML = '<main></main>';
    const onEnd = vi.fn();
    const observer = createResponseObserver({
      site,
      vault,
      timings: { idleMs: 40, hardCapMs: 1000, throttleMs: 0 },
      callbacks: { onEnd },
    });
    observer.start();
    await vi.advanceTimersByTimeAsync(900);
    expect(onEnd).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(onEnd).toHaveBeenCalledWith({ tokensRestored: 0, reason: 'hard-cap' });
  });

  it('stop() sweeps once, reports once and ignores later mutations', async () => {
    const { observer, chat, onEnd } = setup();
    observer.start();
    const resp = document.createElement('model-response');
    resp.textContent = '[SSN_1]';
    chat.append(resp);
    observer.stop();
    observer.stop();
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(resp.textContent).toBe(SSN);
    resp.textContent = '[SSN_1] again';
    await tick(10);
    expect(resp.textContent).toBe('[SSN_1] again');
  });

  it('dispose() disconnects without calling onEnd', async () => {
    const { observer, chat, onEnd } = setup();
    observer.start();
    observer.dispose();
    const resp = document.createElement('model-response');
    resp.textContent = '[SSN_1]';
    chat.append(resp);
    await tick(80);
    expect(onEnd).not.toHaveBeenCalled();
    expect(resp.textContent).toBe('[SSN_1]');
  });

  it('observes responses inside open shadow roots', async () => {
    const { vault } = vaultWith();
    document.body.innerHTML = '<main></main>';
    const onEnd = vi.fn();
    const observer = createResponseObserver({
      site,
      vault,
      timings: { ...timings, pollMs: 20 },
      callbacks: { onEnd },
    });
    observer.start();
    const host = document.createElement('chat-host');
    document.body.append(host);
    const shadow = host.attachShadow({ mode: 'open' });
    await tick(5);
    const resp = document.createElement('model-response');
    shadow.append(resp);
    await tick(5);
    resp.textContent = 'x [SSN_1]';
    await tick(150);
    expect(resp.textContent).toBe(`x ${SSN}`);
    expect(onEnd).toHaveBeenCalled();
  });
});

describe('restoring after the turn ended (conversation epoch)', () => {
  const timings = { idleMs: 30, hardCapMs: 2000, throttleMs: 0, watchPollMs: 20 };
  const live: { dispose(): void }[] = [];
  afterEach(() => {
    for (const o of live.splice(0)) o.dispose();
  });

  function setupEpoch(history = '') {
    const { vault, email, ssn } = vaultWith();
    document.body.innerHTML = `${history}<main id="chat"></main>`;
    const epoch = createMessageEpoch(document, site);
    const chat = document.getElementById('chat')!;
    const onEnd = vi.fn();
    const make = () => {
      const observer = createResponseObserver({ site, vault, timings, epoch, callbacks: { onEnd } });
      observer.start();
      live.push(observer);
      return observer;
    };
    const answer = (html: string): HTMLElement => {
      const el = document.createElement('model-response');
      el.innerHTML = html;
      chat.append(el);
      return el;
    };
    return { vault, email, ssn, epoch, chat, onEnd, make, answer };
  }

  it('re-applies restoration when the site replaces the finished answer with fresh nodes', async () => {
    const { make, answer, onEnd, email, ssn } = setupEpoch();
    const observer = make();
    const first = answer(`<p>Contact ${email} (${ssn})</p>`);
    await tick(5);
    expect(first.textContent).toBe(`Contact ${EMAIL} (${SSN})`);
    await tick(80);
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(onEnd.mock.calls[0][0]).toMatchObject({ tokensRestored: 2, reason: 'idle' });

    first.remove();
    const rerendered = answer(`<p>Contact <code>${email}</code> (<code>${ssn}</code>)</p>`);
    await tick(5);
    expect(rerendered.textContent).toBe(`Contact ${EMAIL} (${SSN})`);
    expect(onEnd).toHaveBeenCalledTimes(1);
    observer.dispose();
  });

  it('restores a placeholder that sits inside inline code and inside a code block', async () => {
    const { make, answer, email, ssn } = setupEpoch();
    const observer = make();
    await tick(80);
    const el = answer(`<p>Use <code class="inline-code">${email}</code></p><pre><code>id = "${ssn}"</code></pre>`);
    await tick(5);
    expect(el.querySelector('p code')!.textContent).toBe(EMAIL);
    expect(el.querySelector('pre code')!.textContent).toBe(`id = "${SSN}"`);
    observer.dispose();
  });

  it('restores tokens split by code markup after the turn ended', async () => {
    const { make, answer } = setupEpoch();
    const observer = make();
    await tick(5);
    answer('<p>ok</p>');
    await tick(80);
    const late = answer('<p>Ref <code>[SSN</code>_1]</p>');
    await tick(5);
    expect(late.textContent).toBe(`Ref ${SSN}`);
    observer.dispose();
  });

  it('keeps restoring text that the site rewrites in place later (re-render of the same node)', async () => {
    const { make, answer, email } = setupEpoch();
    const observer = make();
    const el = answer('<p>draft</p>');
    await tick(80);
    el.querySelector('p')!.textContent = `Final: ${email}`;
    await tick(5);
    expect(el.textContent).toBe(`Final: ${EMAIL}`);
    observer.dispose();
  });

  it('restores answers of earlier turns of this conversation when they are re-rendered', async () => {
    const { make, answer, vault, chat, email } = setupEpoch();
    const turn1 = make();
    const old = answer(`<p>Turn 1: ${email}</p>`);
    await tick(80);
    expect(old.textContent).toBe(`Turn 1: ${EMAIL}`);

    turn1.dispose();
    const second = vault.getOrCreate('phone', '555-0100');
    const turn2 = make();
    old.remove();
    const oldAgain = answer(`<p>Turn 1: ${email}</p>`);
    const newer = answer(`<p>Turn 2: ${second}</p>`);
    await tick(5);
    expect(oldAgain.textContent).toBe(`Turn 1: ${EMAIL}`);
    expect(newer.textContent).toBe('Turn 2: 555-0100');
    expect(chat.querySelectorAll('model-response')).toHaveLength(2);
    turn2.dispose();
  });

  it('restores older answers while a later turn is still streaming', async () => {
    const { make, answer, email } = setupEpoch();
    const turn1 = make();
    const old = answer(`<p>One ${email}</p>`);
    await tick(80);
    turn1.dispose();

    const turn2 = make();
    old.remove();
    const oldAgain = answer(`<p>One ${email}</p>`);
    const streaming = answer('<p>Two...</p>');
    await tick(5);
    expect(oldAgain.textContent).toBe(`One ${EMAIL}`);
    expect(streaming.textContent).toBe('Two...');
    turn2.dispose();
  });

  it('leaves history that was on the page before the vault was used, even when re-rendered', async () => {
    const { make, answer, email } = setupEpoch('<model-response id="h">Old chat [EMAIL_1]</model-response>');
    const observer = make();
    await tick(40);
    expect(document.getElementById('h')!.textContent).toBe('Old chat [EMAIL_1]');

    document.getElementById('h')!.remove();
    const rerenderedHistory = answer('Old chat [EMAIL_1]');
    const fresh = answer(`New ${email}`);
    await tick(40);
    expect(rerenderedHistory.textContent).toBe('Old chat [EMAIL_1]');
    expect(fresh.textContent).toBe(`New ${EMAIL}`);
    observer.dispose();
  });

  it('never restores the user message', async () => {
    const { make, chat, answer } = setupEpoch();
    const observer = make();
    answer('<p>ok</p>');
    await tick(80);
    const user = document.createElement('user-query');
    user.textContent = 'sent [EMAIL_1]';
    chat.append(user);
    await tick(40);
    expect(user.textContent).toBe('sent [EMAIL_1]');
    observer.dispose();
  });

  it('stops restoring once disposed or once the vault is empty', async () => {
    const { make, answer, vault, email } = setupEpoch();
    const observer = make();
    answer('<p>ok</p>');
    await tick(80);

    vault.clear();
    const afterClear = answer(`<p>${email}</p>`);
    await tick(40);
    expect(afterClear.textContent).toBe(email);

    observer.dispose();
    const afterDispose = answer('<p>[SSN_1]</p>');
    await tick(40);
    expect(afterDispose.textContent).toBe('[SSN_1]');
  });

  it('without an epoch the observer still disconnects at turn end (previous behaviour)', async () => {
    const { vault, email } = vaultWith();
    document.body.innerHTML = '<main id="chat"></main>';
    const onEnd = vi.fn();
    const observer = createResponseObserver({ site, vault, timings, callbacks: { onEnd } });
    observer.start();
    const el = document.createElement('model-response');
    el.textContent = 'x';
    document.getElementById('chat')!.append(el);
    await tick(80);
    expect(onEnd).toHaveBeenCalledTimes(1);
    const late = document.createElement('model-response');
    late.textContent = email;
    document.getElementById('chat')!.append(late);
    await tick(40);
    expect(late.textContent).toBe(email);
  });

  it('still ends a turn on the hard cap and then keeps watching', async () => {
    const { vault, email } = vaultWith();
    document.body.innerHTML = '<main id="chat"></main>';
    const epoch = createMessageEpoch(document, site);
    const onEnd = vi.fn();
    const observer = createResponseObserver({
      site,
      vault,
      epoch,
      timings: { idleMs: 10_000, hardCapMs: 40, throttleMs: 0, watchPollMs: 20 },
      callbacks: { onEnd },
    });
    observer.start();
    const chat = document.getElementById('chat')!;
    const el = document.createElement('model-response');
    el.textContent = 'working';
    chat.append(el);
    await tick(80);
    expect(onEnd).toHaveBeenCalledWith(expect.objectContaining({ reason: 'hard-cap' }));
    el.textContent = `done ${email}`;
    await tick(5);
    expect(el.textContent).toBe(`done ${EMAIL}`);
    observer.dispose();
  });
});
