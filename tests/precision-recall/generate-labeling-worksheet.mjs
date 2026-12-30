/**
 * Writes docs/benchmark/labeling-worksheet.md from tests/data/labeled-prompts.json.
 * Run: node tests/precision-recall/generate-labeling-worksheet.mjs
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');
const datasetPath = path.join(root, 'tests/data/labeled-prompts.json');
const outPath = path.join(root, 'docs/benchmark/labeling-worksheet.md');

const dataset = JSON.parse(readFileSync(datasetPath, 'utf8'));

function escCell(s) {
  return String(s).replace(/\|/g, '\\|').replace(/\n/g, ' ');
}

function excerpt(text, max = 120) {
  const one = text.replace(/\s+/g, ' ').trim();
  return one.length <= max ? one : `${one.slice(0, max - 1)}…`;
}

const priority = [];
const routine = [];

for (const p of dataset.prompts) {
  const row = {
    id: p.id,
    excerpt: excerpt(p.text),
    expected:
      p.expected.length === 0
        ? '(none)'
        : p.expected.map((e) => `${e.type}:"${e.text}"`).join('; '),
    notes: p.notes ?? '',
    reviewed: p.reviewed === true,
    labelSource: p.labelSource ?? 'unknown',
  };
  if (!row.reviewed) {
    if (row.notes) priority.push(row);
    else routine.push(row);
  }
}

const lines = [
  '# Labeling worksheet (human review)',
  '',
  'All prompts in `tests/data/labeled-prompts.json` are **synthetic** (`labelSource: synthetic`) and **unreviewed** until you set `reviewed: true` on each verified row.',
  '',
  '## How to review',
  '',
  '1. Open `tests/data/labeled-prompts.json` and find the prompt `id`.',
  '2. Confirm each `expected` span is exact substring match in `text` and the correct `type`.',
  '3. For negatives (`expected: []`), confirm no regex-class PII should be labeled in that prompt.',
  '4. Set `"reviewed": true` and optionally `"labelSource": "human-reviewed"` when done.',
  '5. When every prompt is reviewed, set top-level `"labelStatus": "verified"`.',
  '6. Re-run `npm run bench` and refresh `docs/benchmark/RESULTS.md`.',
  '',
  `Dataset: **${dataset.prompts.length}** prompts · reviewed: **${dataset.prompts.filter((p) => p.reviewed === true).length}** · status: **${dataset.labelStatus}**`,
  '',
  '## Priority rows (draft notes or edge cases)',
  '',
  '| id | excerpt | expected | notes |',
  '| --- | --- | --- | --- |',
  ...priority.map(
    (r) => `| ${r.id} | ${escCell(r.excerpt)} | ${escCell(r.expected)} | ${escCell(r.notes)} |`,
  ),
  '',
  '## Remaining rows (no author notes — still require review)',
  '',
  '| id | excerpt | expected |',
  '| --- | --- | --- |',
  ...routine.map(
    (r) => `| ${r.id} | ${escCell(r.excerpt)} | ${escCell(r.expected)} |`,
  ),
  '',
];

mkdirSync(path.dirname(outPath), { recursive: true });
writeFileSync(outPath, lines.join('\n'), 'utf8');
console.log(`Wrote ${outPath} (${priority.length} priority + ${routine.length} routine rows)`);