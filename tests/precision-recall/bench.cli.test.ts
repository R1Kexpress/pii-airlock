import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'vitest';
import {
  computeRegexLayerMetrics,
  formatBenchmarkReport,
  type LabeledDataset,
} from './metrics';

const datasetPath = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '../data/labeled-prompts.json',
);

describe('regex benchmark CLI', () => {
  it('prints all-data and reviewed-only reports', () => {
    const dataset = JSON.parse(readFileSync(datasetPath, 'utf8')) as LabeledDataset;
    const all = computeRegexLayerMetrics(dataset, { reviewedOnly: false });
    const reviewedOnly = computeRegexLayerMetrics(dataset, { reviewedOnly: true });

    console.log('PII Airlock regex-layer benchmark (labeled-prompts.json)\n');
    console.log('--- all labeled data (includes unreviewed synthetic labels) ---');
    console.log(formatBenchmarkReport(all));
    console.log('\n--- reviewed labels only (ground truth after human verification) ---');
    if (reviewedOnly.promptCount === 0) {
      console.log(
        'view=reviewed-only prompts=0 — no prompts have reviewed: true yet. Set reviewed: true in JSON after worksheet verification.',
      );
    } else {
      console.log(formatBenchmarkReport(reviewedOnly));
    }
    console.log(
      '\nCaveats: regex detectors only; model/hybrid path not measured here. Labels are synthetic until reviewed.',
    );
  });
});