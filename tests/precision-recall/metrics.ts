import type { PiiType } from '../../src/detection/types';
import { detectPiiRegex } from '../../src/detection/regex';
import type { DetectionSpan } from '../../src/detection/types';
import { PII_TYPES } from '../../src/detection/types';

export interface LabeledExpectation {
  type: PiiType;
  /** Exact substring that should be detected */
  text: string;
}

export interface LabeledPrompt {
  id: string;
  text: string;
  expected: LabeledExpectation[];
  notes?: string;
}

export interface LabeledDataset {
  labelStatus: 'draft' | 'verified';
  description?: string;
  prompts: LabeledPrompt[];
}

export interface CategoryCounts {
  tp: number;
  fp: number;
  fn: number;
}

export type CategoryMetrics = CategoryCounts & {
  precision: number;
  recall: number;
};

function sliceText(text: string, span: DetectionSpan): string {
  return text.slice(span.start, span.end);
}

function matchExpected(
  promptText: string,
  detection: DetectionSpan,
  expected: LabeledExpectation,
): boolean {
  return (
    detection.type === expected.type &&
    sliceText(promptText, detection) === expected.text
  );
}

function scorePrompt(
  promptText: string,
  detections: DetectionSpan[],
  expected: LabeledExpectation[],
): CategoryCounts {
  const matchedDetections = new Set<DetectionSpan>();
  const matchedExpected = new Set<LabeledExpectation>();
  let tp = 0;

  for (const exp of expected) {
    const hit = detections.find(
      (d) => !matchedDetections.has(d) && matchExpected(promptText, d, exp),
    );
    if (hit) {
      matchedDetections.add(hit);
      matchedExpected.add(exp);
      tp += 1;
    }
  }

  const fn = expected.length - matchedExpected.size;
  const fp = detections.length - matchedDetections.size;
  return { tp, fp, fn };
}

export function computeRegexLayerMetrics(dataset: LabeledDataset): {
  perCategory: Record<PiiType, CategoryMetrics>;
  micro: CategoryMetrics;
  labelStatus: LabeledDataset['labelStatus'];
} {
  const totals: Record<PiiType, CategoryCounts> = Object.fromEntries(
    PII_TYPES.map((t) => [t, { tp: 0, fp: 0, fn: 0 }]),
  ) as Record<PiiType, CategoryCounts>;

  for (const prompt of dataset.prompts) {
    const detections = detectPiiRegex(prompt.text);
    const byType = (type: PiiType) => ({
      detections: detections.filter((d) => d.type === type),
      expected: prompt.expected.filter((e) => e.type === type),
    });

    for (const type of PII_TYPES) {
      const { detections: dets, expected: exp } = byType(type);
      const { tp, fp, fn } = scorePrompt(prompt.text, dets, exp);
      totals[type].tp += tp;
      totals[type].fp += fp;
      totals[type].fn += fn;
    }
  }

  const withRates = (counts: CategoryCounts): CategoryMetrics => {
    const precision = counts.tp + counts.fp === 0 ? 1 : counts.tp / (counts.tp + counts.fp);
    const recall = counts.tp + counts.fn === 0 ? 1 : counts.tp / (counts.tp + counts.fn);
    return { ...counts, precision, recall };
  };

  const perCategory = Object.fromEntries(
    PII_TYPES.map((t) => [t, withRates(totals[t])]),
  ) as Record<PiiType, CategoryMetrics>;

  const microCounts = PII_TYPES.reduce(
    (acc, t) => ({
      tp: acc.tp + totals[t].tp,
      fp: acc.fp + totals[t].fp,
      fn: acc.fn + totals[t].fn,
    }),
    { tp: 0, fp: 0, fn: 0 },
  );

  return {
    perCategory,
    micro: withRates(microCounts),
    labelStatus: dataset.labelStatus,
  };
}

export function formatMetricsTable(
  perCategory: Record<PiiType, CategoryMetrics>,
): string {
  const header = 'type\ttp\tfp\tfn\tprecision\trecall';
  const rows = PII_TYPES.map((t) => {
    const m = perCategory[t];
    return `${t}\t${m.tp}\t${m.fp}\t${m.fn}\t${m.precision.toFixed(3)}\t${m.recall.toFixed(3)}`;
  });
  return [header, ...rows].join('\n');
}