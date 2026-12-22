import { detectPiiRegex } from '@/detection/regex';
import type { DetectionSpan, PiiType } from '@/detection/types';
import { buildHighlightedSegments } from '@/preview/highlight';
import { PlaceholderVault, restoreText, rewritePrompt } from '@/vault';

const PII_LABELS: Record<PiiType, string> = {
  ssn: 'SSN',
  credit_card: 'Card',
  email: 'Email',
  phone: 'Phone',
  api_key: 'API key',
  iban: 'IBAN',
};

const SAMPLE = `Hi — please review this account update for Jane Doe (jane.doe@example.com, 555-867-5309).
SSN on file: 123-45-6789. Card: 4111 1111 1111 1111. IBAN DE89370400440532013000.
Dev key (fake): sk-live-abcdefghijklmnopqrstuvwxyz123456`;

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderHighlighted(container: HTMLElement, text: string, spans: DetectionSpan[]): void {
  const segments = buildHighlightedSegments(text, spans);
  container.replaceChildren();
  for (const seg of segments) {
    if (seg.kind === 'plain') {
      container.append(document.createTextNode(seg.text));
      continue;
    }
    const span = spans[seg.spanIndex ?? 0];
    const mark = document.createElement('mark');
    mark.className = 'demo-highlight';
    mark.dataset.type = span?.type ?? 'unknown';
    mark.title = span ? PII_LABELS[span.type] : 'PII';
    mark.textContent = seg.text;
    container.append(mark);
  }
}

function renderFindingList(list: HTMLElement, spans: DetectionSpan[]): void {
  list.replaceChildren();
  if (spans.length === 0) {
    const li = document.createElement('li');
    li.className = 'demo-findings-empty';
    li.textContent = 'No regex hits in this text.';
    list.append(li);
    return;
  }
  const sorted = [...spans].sort((a, b) => a.start - b.start);
  for (const s of sorted) {
    const li = document.createElement('li');
    li.innerHTML = `<span class="demo-finding-type">${escapeHtml(PII_LABELS[s.type])}</span>
      <span class="demo-finding-meta">chars ${s.start}–${s.end}</span>`;
    list.append(li);
  }
}

export function mountDemo(root: HTMLElement): void {
  const input = root.querySelector<HTMLTextAreaElement>('#demo-input');
  const responseInput = root.querySelector<HTMLTextAreaElement>('#demo-response');
  const originalView = root.querySelector<HTMLElement>('#demo-original-view');
  const maskedOut = root.querySelector<HTMLElement>('#demo-masked-output');
  const restoredOut = root.querySelector<HTMLElement>('#demo-restored-output');
  const findings = root.querySelector<HTMLElement>('#demo-findings');
  const sampleBtn = root.querySelector<HTMLButtonElement>('#demo-sample');
  const clearBtn = root.querySelector<HTMLButtonElement>('#demo-clear');
  const status = root.querySelector<HTMLElement>('#demo-status');

  if (
    !input ||
    !responseInput ||
    !originalView ||
    !maskedOut ||
    !restoredOut ||
    !findings ||
    !sampleBtn ||
    !clearBtn ||
    !status
  ) {
    return;
  }

  const vault = new PlaceholderVault();

  const run = (): void => {
    vault.clear();
    const text = input.value;
    const spans = detectPiiRegex(text);
    renderHighlighted(originalView, text, spans);
    renderFindingList(findings, spans);

    const masked = rewritePrompt(text, spans, vault);
    maskedOut.textContent = masked;

    const response = responseInput.value.trim()
      ? responseInput.value
      : `Thanks — we updated the record for [EMAIL_1] and confirmed [PHONE_1].`;
    restoredOut.textContent = restoreText(response, vault);

    const count = spans.length;
    status.textContent =
      count === 0
        ? 'Regex scan complete — nothing matched.'
        : `Regex scan complete — ${count} span${count === 1 ? '' : 's'} masked in the outbound preview.`;
  };

  input.addEventListener('input', run);
  responseInput.addEventListener('input', run);

  sampleBtn.addEventListener('click', () => {
    input.value = SAMPLE;
    responseInput.value =
      'Confirmed changes for [EMAIL_1]; callback number [PHONE_1] is on file.';
    run();
    input.focus();
  });

  clearBtn.addEventListener('click', () => {
    input.value = '';
    responseInput.value = '';
    run();
    input.focus();
  });

  run();
}