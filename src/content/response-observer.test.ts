import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GEMINI_SITE, type SiteConfig } from '../sites/config';
import { PlaceholderVault } from '../vault/vault';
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
