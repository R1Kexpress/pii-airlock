import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  computeRegexLayerMetrics,
  formatMetricsTable,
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

  it('runs metrics and prints per-category report', () => {
    const result = computeRegexLayerMetrics(dataset);

    console.log(
      `\n[labeled-prompts.json status=${result.labelStatus}]\n${formatMetricsTable(result.perCategory)}\n` +
        `micro precision=${result.micro.precision.toFixed(3)} recall=${result.micro.recall.toFixed(3)}`,
    );

    expect(dataset.prompts.length).toBeGreaterThanOrEqual(28);
    expect(result.labelStatus).toBe('draft');

    for (const prompt of dataset.prompts) {
      expect(prompt.id).toBeTruthy();
      expect(prompt.text.length).toBeGreaterThan(0);
    }
  });
});