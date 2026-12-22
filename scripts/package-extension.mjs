import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const distDir = path.join(root, 'dist');

if (!fs.existsSync(distDir)) {
  console.error('Run npm run build first — dist/ is missing.');
  process.exit(1);
}

const zipName = `pii-airlock-v${pkg.version}.zip`;
const zipPath = path.join(root, zipName);

if (fs.existsSync(zipPath)) {
  fs.unlinkSync(zipPath);
}

execSync(`zip -r ${JSON.stringify(zipPath)} .`, {
  cwd: distDir,
  stdio: 'inherit',
});

console.log(`Wrote ${zipPath}`);