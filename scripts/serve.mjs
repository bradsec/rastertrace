// Static file server for development and the Playwright suite.
// Usage: node scripts/serve.mjs [--bind <address>]
// Only this machine can connect unless --bind names a wider address.
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, resolve, sep } from "node:path";
import { parseArgs } from "node:util";

const PORT = 8137;
/** @type {Record<string, string>} */
const TYPES = {
  ".css": "text/css",
  ".html": "text/html",
  ".ico": "image/x-icon",
  ".js": "text/javascript",
  ".json": "application/json",
  ".mjs": "text/javascript",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain",
  ".wasm": "application/wasm",
  ".webmanifest": "application/manifest+json",
  ".xml": "application/xml",
};
const root = resolve(import.meta.dirname, "..");
const { values } = parseArgs({ options: { bind: { type: "string", default: "127.0.0.1" } } });

const server = createServer(async (request, response) => {
  try {
    const { pathname } = new URL(request.url ?? "/", "http://localhost");
    const path = decodeURIComponent(pathname);
    // Hidden files hold the git history and local settings.
    if (path.split(/[\\/]/).some((part) => part.startsWith("."))) throw new Error("hidden file");
    let file = resolve(join(root, path));
    if (file !== root && !file.startsWith(root + sep)) throw new Error("outside the project");
    if ((await stat(file)).isDirectory()) file = join(file, "index.html");
    const { size } = await stat(file);
    response.writeHead(200, {
      "content-type": TYPES[extname(file)] ?? "application/octet-stream",
      "content-length": size,
      "cache-control": "no-cache",
    });
    if (request.method === "HEAD") response.end();
    else createReadStream(file).pipe(response);
  } catch {
    response.writeHead(404, { "content-type": "text/plain" }).end("Not found");
  }
});
server.listen(PORT, values.bind, () => console.log(`Serving http://${values.bind}:${PORT}`));
