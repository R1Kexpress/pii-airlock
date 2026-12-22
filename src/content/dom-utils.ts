import { findFirst, type SelectorRoot } from '../sites/config';

/** Element or shadow root that can be searched and (for roots) observed. */
type Searchable = Document | DocumentFragment | Element;

function isHidden(el: Element): boolean {
  const html = el as HTMLElement;
  if (typeof html.checkVisibility === 'function') {
    return !html.checkVisibility({ checkVisibilityCSS: true } as CheckVisibilityOptions);
  }
  if (html.hidden) return true;
  const view = el.ownerDocument.defaultView;
  const style = view?.getComputedStyle(el);
  return style?.display === 'none' || style?.visibility === 'hidden';
}

/** True when the element is rendered (not `display:none`, `visibility:hidden` or `hidden`). */
export function isVisible(el: Element): boolean {
  return !isHidden(el);
}

function collectOpenShadowRoots(root: Searchable, out: ShadowRoot[]): void {
  const scope: Searchable = root;
  const elements = scope.querySelectorAll('*');
  for (let i = 0; i < elements.length; i += 1) {
    const shadow = elements[i].shadowRoot;
    if (shadow) {
      out.push(shadow);
      collectOpenShadowRoots(shadow, out);
    }
  }
}

/**
 * A `SelectorRoot` that searches the light DOM first and then every OPEN shadow root below
 * `root`. Closed shadow roots cannot be searched by any extension code. The shadow roots are
 * collected once, on the first light-DOM miss, so create one per lookup, not per page.
 */
export function createDeepRoot(root: Searchable): SelectorRoot {
  let shadows: ShadowRoot[] | undefined;
  return {
    querySelectorAll(selectors: string): ArrayLike<Element> {
      const light = Array.from(root.querySelectorAll(selectors));
      if (light.length > 0) return light;
      shadows ??= (() => {
        const found: ShadowRoot[] = [];
        collectOpenShadowRoots(root, found);
        return found;
      })();
      const deep: Element[] = [];
      for (const shadow of shadows) deep.push(...Array.from(shadow.querySelectorAll(selectors)));
      return deep;
    },
  };
}

export interface DeepMatch {
  element: Element;
  strategyIndex: number;
}

export function findFirstDeep(
  root: Searchable,
  selectors: readonly string[],
  accept: (el: Element) => boolean = isVisible,
): DeepMatch | undefined {
  return findFirst(createDeepRoot(root), selectors, { accept });
}

/** All elements matched by any selector, de-duplicated, in selector order (deep, accepted). */
export function findAllDeep(
  root: Searchable,
  selectors: readonly string[],
  accept: (el: Element) => boolean = () => true,
): Element[] {
  const deep = createDeepRoot(root);
  const seen = new Set<Element>();
  const out: Element[] = [];
  for (const selector of selectors) {
    let matches: ArrayLike<Element>;
    try {
      matches = deep.querySelectorAll(selector);
    } catch {
      continue;
    }
    for (let i = 0; i < matches.length; i += 1) {
      const el = matches[i];
      if (!seen.has(el) && accept(el)) {
        seen.add(el);
        out.push(el);
      }
    }
  }
  return out;
}

/** Parent in the composed tree (crosses shadow boundaries, including closed ones we hold). */
export function composedParent(node: Node): Node | null {
  if (node.parentNode) return node.parentNode instanceof ShadowRoot ? node.parentNode.host : node.parentNode;
  return node instanceof ShadowRoot ? node.host : null;
}

export function composedContains(ancestor: Node, node: Node): boolean {
  let cur: Node | null = node;
  while (cur) {
    if (cur === ancestor) return true;
    cur = composedParent(cur);
  }
  return false;
}

/** True when `el` or one of its composed ancestors matches any selector. */
export function closestMatchesAny(el: Element, selectors: readonly string[]): boolean {
  let cur: Node | null = el;
  while (cur) {
    if (cur instanceof Element) {
      for (const selector of selectors) {
        try {
          if (cur.matches(selector)) return true;
        } catch {
          // Invalid selector for this engine: skip.
        }
      }
    }
    cur = composedParent(cur);
  }
  return false;
}

export function nextFrame(win: Window): Promise<void> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (): void => {
      if (done) return;
      done = true;
      resolve();
    };
    // rAF is paused in background tabs; the timer guarantees progress.
    win.setTimeout(finish, 100);
    win.requestAnimationFrame?.(finish);
  });
}
