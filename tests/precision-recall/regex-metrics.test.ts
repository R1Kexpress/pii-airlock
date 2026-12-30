import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  computeRegexLayerMetrics,
  formatBenchmarkReport,
  type LabeledDataset,
} from './metrics';

const datasetPath = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '../data/labeled-prompts.json',
);

function loadDataset(): LabeledDataset {
  return JSON.parse(readFileSync(datasetPath, 'utf8')) as LabeledDataset;
}

describe('regex layer precision/recall (labeled set)', () => {
  const dataset = loadDataset();

  it('runs metrics on expanded synthetic dataset', () => {
    expect(dataset.prompts.length).toBeGreaterThanOrEqual(150);
    expect(dataset.labelStatus).toBe('draft');
    expect(dataset.prompts.every((p) => p.reviewed === false)).toBe(true);
    expect(dataset.prompts.every((p) => p.labelSource === 'synthetic')).toBe(true);

    for (const prompt of dataset.prompts) {
      expect(prompt.id).toBeTruthy();
      expect(prompt.text.length).toBeGreaterThan(0);
    }

    const all = computeRegexLayerMetrics(dataset, { reviewedOnly: false });
    console.log(`\n${formatBenchmarkReport(all)}\n`);

    const reviewedOnly = computeRegexLayerMetrics(dataset, { reviewedOnly: true });
    expect(reviewedOnly.promptCount).toBe(0);
  });
});