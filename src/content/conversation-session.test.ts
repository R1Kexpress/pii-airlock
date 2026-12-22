import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GEMINI_SITE, type SiteConfig } from '../sites/config';
import { createConversationSession, type ConversationSession } from './conversation-session';

const site: SiteConfig = {
  ...GEMINI_SITE,
  response: {
    messageSelectors: ['model-response'],
    userMessageSelectors: ['user-query'],
    streamingIndicatorSelectors: [],
  },
};

const MIN = 60_000;
const limits = { maxEntries: 5, maxValueChars: 50, idleMs: 10 * MIN, maxLifetimeMs: 60 * MIN };

function make(overrides: Partial<typeof limits> = {}): ConversationSession {
  return createConversationSession({ site, limits: { ...limits, ...overrides } });
}

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = '';
});
afterEach(() => {
  vi.useRealTimers();
});

describe('conversation session: sharing across turns', () => {
  it('continues numbering and reuses tokens for repeated values', () => {
    const s = make();
    const first = s.beginTurn();
    expect(s.vault.getOrCreate('email', 'a@x.test')).toBe('[EMAIL_1]');
    first.release();
    const second = s.beginTurn();
    expect(s.vault.getOrCreate('email', 'b@x.test')).toBe('[EMAIL_2]');
    expect(s.vault.getOrCreate('email', 'a@x.test')).toBe('[EMAIL_1]');
    expect(s.vault.lookup('[EMAIL_1]')).toBe('a@x.test');
    second.release();
  });

  it('rollback forgets only what the turn added', () => {
    const s = make();
    const first = s.beginTurn();
    s.vault.getOrCreate('email', 'a@x.test');
    first.release();
    const second = s.beginTurn();
    s.vault.getOrCreate('ssn', '111-11-1111');
    second.rollback();
    expect(s.vault.lookup('[SSN_1]')).toBeUndefined();
    expect(s.vault.lookup('[EMAIL_1]')).toBe('a@x.test');
  });

  it('takes the DOM baseline once per vault lifetime, at the first turn', () => {
    document.body.innerHTML = '<model-response>old answer</model-response>';
    const s = make();
    expect(s.epoch).toBeUndefined();
    s.beginTurn();
    const epoch = s.epoch!;
    expect(epoch.accepts(document.querySelector('model-response')!)).toBe(false);
    document.body.insertAdjacentHTML('beforeend', '<model-response>new answer</model-response>');
    s.beginTurn();
    expect(s.epoch).toBe(epoch);
    expect(epoch.accepts(document.querySelectorAll('model-response')[1])).toBe(true);
  });
});

describe('conversation session: size caps', () => {
  it('forgets the oldest mappings first when the entry cap is exceeded', () => {
    const s = make({ maxEntries: 3 });
    const t1 = s.beginTurn();
    for (const v of ['1', '2', '3', '4']) s.vault.getOrCreate('phone', v);
    t1.release();
    s.beginTurn();
    expect(s.vault.tokens()).toEqual(['[PHONE_2]', '[PHONE_3]', '[PHONE_4]']);
    expect(s.vault.getOrCreate('phone', '5')).toBe('[PHONE_5]');
  });

  it('forgets the oldest mappings first when the value size cap is exceeded', () => {
    const s = make({ maxValueChars: 20 });
    const t1 = s.beginTurn();
    s.vault.getOrCreate('api_key', 'a'.repeat(12));
    s.vault.getOrCreate('api_key', 'b'.repeat(12));
    s.vault.getOrCreate('email', 'c@d.ef');
    t1.release();
    s.beginTurn();
    expect(s.vault.tokens()).toEqual(['[API_KEY_2]', '[EMAIL_1]']);
  });
});

describe('conversation session: lifetime', () => {
  it('expires after the idle period and keeps counters so numbers are not reissued', () => {
    const s = make();
    const turn = s.beginTurn();
    s.vault.getOrCreate('email', 'a@x.test');
    turn.release();
    const cleared = vi.fn();
    s.onClear(cleared);

    vi.advanceTimersByTime(9 * MIN);
    expect(s.vault.size).toBe(1);
    vi.advanceTimersByTime(2 * MIN);
    expect(s.vault.size).toBe(0);
    expect(cleared).toHaveBeenCalledWith({ reason: 'expired', hadValues: true });
    expect(s.epoch).toBeUndefined();

    const next = s.beginTurn();
    expect(s.vault.getOrCreate('email', 'b@x.test')).toBe('[EMAIL_2]');
    next.release();
  });

  it('a new turn postpones idle expiry', () => {
    const s = make();
    s.beginTurn().release();
    s.vault.getOrCreate('email', 'a@x.test');
    vi.advanceTimersByTime(8 * MIN);
    s.beginTurn().release();
    vi.advanceTimersByTime(8 * MIN);
    expect(s.vault.size).toBe(1);
  });

  it('expires after the absolute lifetime even when the user keeps sending', () => {
    const s = make();
    s.beginTurn().release();
    s.vault.getOrCreate('email', 'a@x.test');
    for (let i = 0; i < 7; i += 1) {
      vi.advanceTimersByTime(9 * MIN);
      if (s.vault.size === 0) break;
      s.beginTurn().release();
    }
    expect(s.vault.size).toBe(0);
  });

  it('does not expire while a turn is in flight', () => {
    const s = make();
    const turn = s.beginTurn();
    s.vault.getOrCreate('email', 'a@x.test');
    vi.advanceTimersByTime(30 * MIN);
    expect(s.vault.size).toBe(1);
    turn.release();
    vi.advanceTimersByTime(11 * MIN);
    expect(s.vault.size).toBe(0);
  });
});

describe('conversation session: clear', () => {
  it.each(['navigation', 'unload', 'disabled', 'stopped'] as const)(
    '%s forgets everything and resets numbering',
    (reason) => {
      const s = make();
      const turn = s.beginTurn();
      s.vault.getOrCreate('email', 'a@x.test');
      turn.release();
      const cleared = vi.fn();
      s.onClear(cleared);
      s.clear(reason);
      expect(cleared).toHaveBeenCalledWith({ reason, hadValues: true });
      expect(s.vault.size).toBe(0);
      expect(s.epoch).toBeUndefined();
      expect(s.vault.getOrCreate('email', 'z@x.test')).toBe('[EMAIL_1]');
      vi.advanceTimersByTime(2 * 60 * MIN);
    },
  );

  it('reports hadValues false when there was nothing to forget, and a listener error cannot block it', () => {
    const s = make();
    const second = vi.fn();
    s.onClear(() => {
      throw new Error('boom');
    });
    s.onClear(second);
    s.clear('navigation');
    expect(second).toHaveBeenCalledWith({ reason: 'navigation', hadValues: false });
  });
});
