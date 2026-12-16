import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = new URL('../', import.meta.url);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png' };
const allowed = [
  /^\/dev-preview\/(?:(?:preview|preview-dark|options)\.html|(?:preview|browser|fixtures)\.js)$/,
  /^\/dist\/(?:(?:index|options)\.html|manifest\.json|assets\/[\w.-]+\.(?:css|js)|icons\/icon\d+\.png)$/,
  /^\/store-assets\/shot\.html$/,
];

// 只公开预览所需文件，不把仓库根目录、签名材料和本地备份作为静态资源。
export async function serveDemo(port = 0) {
  const server = createServer(async (request, response) => {
    const path = request.url.split('?')[0];
    if (path === '/') {
      response.writeHead(302, { Location: '/dev-preview/preview.html' }).end();
      return;
    }
    if (!allowed.some(pattern => pattern.test(path))) {
      response.writeHead(404).end();
      return;
    }
    try {
      const data = await readFile(new URL(path.slice(1), root));
      response.writeHead(200, {
        'Content-Type': types[extname(path)] + (path.endsWith('.png') ? '' : '; charset=utf-8'),
        'Cache-Control': 'no-store',
        'Content-Security-Policy': "connect-src 'self'; img-src 'self' data:; object-src 'none'",
      }).end(data);
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  return { origin: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { origin } = await serveDemo(Number(process.env.PORT || 8899));
  console.log(`Marknest 本地预览  ${origin}/`);
}
