import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'vitest';
import { detectPiiRegex } from '../../src/detection/regex';
import type { LabeledDataset } from './metrics';

const datasetPath = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '../data/labeled-prompts.json',
);

describe('labeled-prompts.json draft validation hints', () => {
  it('lists regex vs label mismatches for worksheet prioritization', () => {
    const dataset = JSON.parse(readFileSync(datasetPath, 'utf8')) as LabeledDataset & {
      prompts: Array<LabeledDataset['prompts'][number] & { labelSource?: string; reviewed?: boolean }>;
    };
    const mismatches: string[] = [];
    for (const prompt of dataset.prompts) {
      const detections = detectPiiRegex(prompt.text).map((d) => ({
        type: d.type,
        text: prompt.text.slice(d.start, d.end),
      }));
      const key = (x: { type: string; text: string }) => `${x.type}\t${x.text}`;
      const detSet = new Set(detections.map(key));
      const expSet = new Set(prompt.expected.map(key));
      const extra = detections.filter((d) => !expSet.has(key(d)));
      const missing = prompt.expected.filter((e) => !detSet.has(key(e)));
      if (extra.length || missing.length) {
        mismatches.push(
          `${prompt.id}: missing=${JSON.stringify(missing)} extra=${JSON.stringify(extra)}`,
        );
      }
    }
    if (mismatches.length) {
      console.log(`\n[label draft vs regex detector: ${mismatches.length} prompts differ]\n${mismatches.join('\n')}\n`);
    }
  });
});