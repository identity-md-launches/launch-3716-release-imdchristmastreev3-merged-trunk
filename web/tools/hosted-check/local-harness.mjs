#!/usr/bin/env node
// Bounded local harness: serve a built export directory on numeric loopback with the observed host CSP header,
// run check.mjs against it, and label the result as local. It never produces a hosted pass.
// Negative controls alter what is served (never the export on disk) so each probe gate can be shown to fail.
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { readFile, readdir, mkdtemp, writeFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, extname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const here = dirname(fileURLToPath(import.meta.url));
const usage = `Usage: node web/tools/hosted-check/local-harness.mjs --dist DIR [options] [-- check.mjs options]
  --dist DIR          built export to serve (e.g. a checkout's dist/)
  --control NAME      positive (default) | wrong-label | zero-uninitialized | count-mismatch |
                      missing-textures | enabled-writes | csp-strict
  --csp-file FILE     JSON with contentSecurityPolicy (default observed-host-csp.json beside this script)
  --out FILE          labelled JSON result (default stdout)
  --timeout-ms N      wall-clock bound for the whole probe (default 300000)
Everything after -- goes to check.mjs (e.g. --viewport desktop --routes 0,100 --sample-ms 1000).
Exit codes follow check.mjs: 0 automated pass, 1 failed checks, 2 invocation/runtime failure.`;

export const controls = {
  positive: "exact export bytes under the observed host CSP",
  "wrong-label": "banner text altered so it no longer says 'synthetic ornaments'",
  "zero-uninitialized": "glTF models answer 404, so the fixture banner shows while the scene never initializes",
  "count-mismatch": "after load the scene is repopulated with one ornament fewer (one more at zero) than the banner",
  "missing-textures": "WebP textures answer 404",
  "enabled-writes": "the disabled attribute is stripped from Buy buttons",
  "csp-strict": "observed CSP minus 'wasm-unsafe-eval', blocking the meshopt WebAssembly decoder",
};

const mime = {
  ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json",
  ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".jpg": "image/jpeg", ".gltf": "model/gltf+json",
  ".glb": "model/gltf-binary", ".bin": "application/octet-stream", ".wasm": "application/wasm", ".txt": "text/plain",
  ".ktx2": "image/ktx2",
};

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

async function inventory(root) {
  const files = new Map();
  async function walk(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) await walk(path);
      else if (entry.isFile()) {
        const bytes = await readFile(path);
        files.set(relative(root, path).split(sep).join("/"), { bytes: bytes.length, sha256: sha256(bytes) });
      }
    }
  }
  await walk(root);
  return files;
}

// Runs before the app's module script (classic, same-origin, allowed by script-src 'self').
const mutators = {
  "count-mismatch": `(() => {
    const n = Number(new URLSearchParams(location.search).get("fixture"));
    if (!Number.isFinite(n)) return;
    const timer = setInterval(() => {
      const t = window.__tree;
      if (!t || !t.soldSlots || t.soldSlots.length !== n || !(t.ornamentLod?.levels?.length > 0)) return;
      clearInterval(timer);
      const m = n > 0 ? n - 1 : 1;
      t.setOrnaments(Array.from({ length: m }, (_, i) => ({ slot: i, kind: 1, color: 0xc8102e, owner: "0x0", wish: "" })));
    }, 50);
  })();`,
  "enabled-writes": `setInterval(() => {
    for (const b of document.querySelectorAll("button[disabled]")) if (/^\\s*buy\\b/i.test(b.textContent)) b.disabled = false;
  }, 20);`,
};

export async function startServer({ dist, control = "positive", csp }) {
  const root = resolve(dist);
  const served = [];
  const policy = control === "csp-strict" ? csp.replace(/\s*'wasm-unsafe-eval'/g, "") : csp;
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, "http://127.0.0.1");
    let path = decodeURIComponent(url.pathname);
    if (path.endsWith("/")) path += "index.html";
    const headers = { "content-security-policy": policy, "cache-control": "no-store", "x-content-type-options": "nosniff",
      "referrer-policy": "strict-origin-when-cross-origin" };
    const finish = (status, body, type, altered = false) => {
      served.push({ path, status, altered, sha256: body ? sha256(body) : null });
      response.writeHead(status, { ...headers, ...(type ? { "content-type": type } : {}) });
      response.end(request.method === "HEAD" ? undefined : body);
    };
    if (request.method !== "GET" && request.method !== "HEAD") return finish(405, null);
    if (path === "/__harness/mutate.js" && mutators[control]) return finish(200, Buffer.from(mutators[control]), mime[".js"], true);
    if ((control === "zero-uninitialized" && /\.gltf$/i.test(path)) || (control === "missing-textures" && /\.webp$/i.test(path))) {
      return finish(404, Buffer.from("not found (harness control)"), "text/plain", true);
    }
    const file = resolve(root, `.${path}`);
    if (file !== root && !file.startsWith(root + sep)) return finish(403, null);
    let bytes;
    try {
      bytes = await readFile(file);
    } catch {
      return finish(404, Buffer.from("not found"), "text/plain");
    }
    let altered = false;
    if (path === "/index.html" && mutators[control]) {
      bytes = Buffer.from(bytes.toString("utf8").replace("<head>", '<head>\n    <script src="./__harness/mutate.js"></script>'));
      altered = true;
    }
    if (control === "wrong-label" && /\.js$/.test(path) && bytes.includes("synthetic ornaments, not chain state")) {
      bytes = Buffer.from(bytes.toString("utf8").replaceAll("synthetic ornaments, not chain state", "sample ornaments, not chain state"));
      altered = true;
    }
    return finish(200, bytes, mime[extname(file).toLowerCase()] ?? "application/octet-stream", altered);
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  return { server, served, policy, base: `http://127.0.0.1:${server.address().port}/` };
}

// Compare every probed same-origin response body with the export file of the same path.
export function exportMatch(result, files, base) {
  const rows = [];
  for (const run of result.runs ?? []) {
    for (const asset of run.assets ?? []) {
      if (!asset.url.startsWith(base) || !asset.sha256) continue;
      let path = decodeURIComponent(new URL(asset.url).pathname).slice(1);
      if (path === "" || path.endsWith("/")) path += "index.html";
      const file = files.get(path);
      rows.push({ path, matched: !!file && file.sha256 === asset.sha256 });
    }
  }
  const unique = [...new Map(rows.map((row) => [`${row.path}:${row.matched}`, row])).values()];
  return { compared: unique.length, mismatched: unique.filter(({ matched }) => !matched).map(({ path }) => path),
    exact: unique.length > 0 && unique.every(({ matched }) => matched) };
}

async function main() {
  const split = process.argv.indexOf("--");
  const own = split === -1 ? process.argv.slice(2) : process.argv.slice(2, split);
  const passthrough = split === -1 ? [] : process.argv.slice(split + 1);
  const { values } = parseArgs({ args: own, options: {
    dist: { type: "string" }, control: { type: "string", default: "positive" }, "csp-file": { type: "string" },
    out: { type: "string" }, "timeout-ms": { type: "string", default: "300000" }, help: { type: "boolean" },
  } });
  if (values.help) return console.log(usage);
  if (!values.dist || !Object.hasOwn(controls, values.control)) throw new Error("Supply --dist and a known --control");
  if (passthrough.some((arg) => ["--out", "--allow-local"].includes(arg) || /^https?:/.test(arg))) {
    throw new Error("The harness sets the URL, --allow-local and --out itself");
  }
  const cspSource = values["csp-file"] ?? join(here, "observed-host-csp.json");
  const cspRecord = JSON.parse(await readFile(cspSource, "utf8"));
  const files = await inventory(values.dist);
  if (!files.has("index.html")) throw new Error("The export has no index.html");
  const { server, served, policy, base } = await startServer({ dist: values.dist, control: values.control, csp: cspRecord.contentSecurityPolicy });
  const scratch = await mkdtemp(join(tmpdir(), "hosted-check-"));
  const out = join(scratch, "check.json");
  let code;
  try {
    code = await new Promise((done, fail) => {
      const child = spawn(process.execPath, [join(here, "check.mjs"), base, "--allow-local", "--out", out, ...passthrough],
        { stdio: ["ignore", "inherit", "inherit"] });
      const timer = setTimeout(() => { child.kill("SIGKILL"); fail(new Error("Harness wall-clock limit reached")); }, Number(values["timeout-ms"]));
      child.on("exit", (status) => { clearTimeout(timer); done(status ?? 2); });
      child.on("error", fail);
    });
  } finally {
    server.close();
  }
  let result;
  try {
    result = JSON.parse(await readFile(out, "utf8"));
  } catch {
    await rm(scratch, { recursive: true, force: true });
    throw new Error(`check.mjs produced no result (exit ${code})`);
  }
  await rm(scratch, { recursive: true, force: true });
  const match = exportMatch(result, files, base);
  result.execution = `local-harness/${result.execution}`;
  result.harness = {
    label: "LOCAL loopback harness - not the hosted site; no hosted pass can be derived from it",
    control: values.control, controlDescription: controls[values.control],
    expectation: values.control === "positive" ? "pass" : "fail",
    servedCsp: policy, cspSource: { file: relative(process.cwd(), cspSource), url: cspRecord.url ?? null, observedAt: cspRecord.observedAt ?? null },
    export: { dir: values.dist, files: Object.fromEntries(files) },
    exportBytes: match,
    alteredResponses: [...new Set(served.filter(({ altered }) => altered).map(({ path, status }) => `${status} ${path}`))],
    checkExitCode: code,
  };
  const json = JSON.stringify(result, null, 2) + "\n";
  if (values.out) await writeFile(values.out, json);
  else process.stdout.write(json);
  // A positive control only passes when every probed same-origin body equals the export bytes.
  process.exitCode = values.control === "positive" && code === 0 && !match.exact ? 1 : code;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    console.error(usage);
    process.exitCode = 2;
  });
}
