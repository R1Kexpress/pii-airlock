import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, extname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const fixturesDir = fileURLToPath(new URL('.', import.meta.url));
const port = Number(process.env.MOCK_CHAT_PORT ?? 4173);

const mimeByExt = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', `http://127.0.0.1:${port}`);
    let pathname = url.pathname === '/' ? '/mock-chat.html' : url.pathname;
    pathname = normalize(pathname).replace(/^(\.\.(\/|\\|$))+/, '');
    const filePath = join(fixturesDir, pathname);
    if (!filePath.startsWith(fixturesDir)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    const body = await readFile(filePath);
    const ext = extname(filePath);
    res.writeHead(200, { 'Content-Type': mimeByExt[ext] ?? 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404);
    res.end('Not found');
  }
}).listen(port, '127.0.0.1', () => {
  console.log(`mock chat fixtures at http://127.0.0.1:${port}/mock-chat.html`);
});