// Run from web/ after npm run build. --fixtures-only isolates model and control checks.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { extname } from "node:path";

const policy = "default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline' https:; img-src 'self' data: blob: https:; font-src 'self' data: https:; media-src 'self' data: blob: https:; connect-src 'self' https: wss:; frame-src https:; worker-src 'self' blob:; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";
const types = {
  ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".gltf": "model/gltf+json",
  ".json": "application/json", ".webp": "image/webp", ".svg": "image/svg+xml", ".png": "image/png", ".txt": "text/plain",
};
const root = new URL("../../dist/", import.meta.url);
const server = createServer(async (req, res) => {
  const path = new URL(req.url, "http://loopback").pathname.slice(1) || "index.html";
  try {
    if (!/^[\w./-]+$/.test(path) || path.includes("..") || path.startsWith("/")) throw new Error("Invalid export path");
    const bytes = await readFile(new URL(path, root));
    res.writeHead(200, { "content-type": types[extname(path)] ?? "application/octet-stream", "content-security-policy": policy });
    res.end(bytes);
  } catch {
    res.writeHead(404);
    res.end();
  }
});
await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
try {
  const url = `http://127.0.0.1:${server.address().port}/`;
  const args = process.argv.slice(2);
  const command = args.includes("--fixtures-only")
    ? ["tests/e2e/csp-fixtures.mjs", url, ...args]
    : ["tools/hosted-check/check.mjs", url, "--allow-local", "--swiftshader", ...args];
  process.exitCode = await new Promise((resolve, reject) => {
    spawn(process.execPath, command, { stdio: "inherit" })
      .once("error", reject).once("exit", (code) => resolve(code ?? 1));
  });
} finally {
  server.close();
}
