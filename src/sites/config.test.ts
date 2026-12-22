import { describe, expect, it } from 'vitest';
import {
  GEMINI_SITE,
  INPUT_READ_STRATEGIES,
  INPUT_WRITE_STRATEGIES,
  SITES,
  findFirst,
  matchSite,
} from './config';

describe('site config shape', () => {
  it('has unique ids and non-empty selector lists for every site', () => {
    expect(new Set(SITES.map((s) => s.id)).size).toBe(SITES.length);
    for (const site of SITES) {
      expect(site.hostnames.length).toBeGreaterThan(0);
      expect(site.matchPatterns.length).toBeGreaterThan(0);
      expect(site.input.selectors.length).toBeGreaterThan(0);
      expect(site.send.buttonSelectors.length).toBeGreaterThan(0);
      expect(site.response.messageSelectors.length).toBeGreaterThan(0);
      for (const w of site.input.write) expect(INPUT_WRITE_STRATEGIES).toContain(w);
      for (const r of site.input.read) expect(INPUT_READ_STRATEGIES).toContain(r);
    }
  });

  it('keeps Gemini marked unverified until a human confirms selectors', () => {
    expect(GEMINI_SITE.selectorsVerified).toBe(false);
  });

  it('every selector is syntactically valid CSS for the DOM implementation or skipped safely', () => {
    document.body.innerHTML = '<div id="x"></div>';
    const all = [
      ...GEMINI_SITE.input.selectors,
      ...GEMINI_SITE.send.buttonSelectors,
      ...GEMINI_SITE.response.messageSelectors,
      ...GEMINI_SITE.response.userMessageSelectors,
      ...GEMINI_SITE.response.streamingIndicatorSelectors,
    ];
    for (const selector of all) {
      expect(() => findFirst(document, [selector])).not.toThrow();
    }
  });
});

describe('matchSite', () => {
  it('matches the exact hostname, case-insensitively', () => {
    expect(matchSite('gemini.google.com')?.id).toBe('gemini');
    expect(matchSite('Gemini.Google.com')?.id).toBe('gemini');
  });

  it('does not match look-alike or parent hosts', () => {
    expect(matchSite('google.com')).toBeUndefined();
    expect(matchSite('gemini.google.com.evil.test')).toBeUndefined();
    expect(matchSite('evilgemini.google.com')).toBeUndefined();
  });
});

describe('findFirst', () => {
  it('returns the first selector (in list order) that matches, with its index', () => {
    document.body.innerHTML = '<div role="textbox" contenteditable="true"></div><textarea></textarea>';
    const hit = findFirst(document, ['nope', 'textarea', '[role=textbox]']);
    expect(hit?.element.tagName).toBe('TEXTAREA');
    expect(hit?.strategyIndex).toBe(1);
  });

  it('skips invalid selectors instead of throwing', () => {
    document.body.innerHTML = '<textarea></textarea>';
    const hit = findFirst(document, ['div[', 'textarea']);
    expect(hit?.strategyIndex).toBe(1);
  });

  it('honours the accept predicate and moves on to later matches', () => {
    document.body.innerHTML = '<textarea id="a" hidden></textarea><textarea id="b"></textarea>';
    const hit = findFirst(document, ['textarea'], {
      accept: (el) => !(el as HTMLElement).hidden,
    });
    expect(hit?.element.id).toBe('b');
  });

  it('returns undefined when nothing matches', () => {
    document.body.innerHTML = '';
    expect(findFirst(document, ['textarea'])).toBeUndefined();
  });
});
