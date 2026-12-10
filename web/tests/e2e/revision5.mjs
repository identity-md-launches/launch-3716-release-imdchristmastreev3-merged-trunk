// Revision 5: the compact camera menu on short landscape screens, against the built export with
// labelled synthetic fixtures (?fixture=N: no chain reads, writes off). For 667x375 and 844x390,
// with the panel closed and open, every camera option must lie between the header and the dock,
// be the element hit at its centre (not the fixture banner or header), and select its view.
// Usage: node tests/e2e/revision5.mjs [outDir]
import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import { join, extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const dist = fileURLToPath(new URL("../../dist/", import.meta.url));
const out = resolve(process.argv[2] ?? "../test/scratch/revision5");
await mkdir(out, { recursive: true });
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".gltf": "model/gltf+json", ".webp": "image/webp", ".bin": "application/octet-stream" };
const server = createServer(async (req, res) => {
  const p = decodeURIComponent(new URL(req.url, "http://x").pathname).replace(/^\/+/, "") || "index.html";
  try { const b = await readFile(join(dist, p)); res.writeHead(200, { "content-type": TYPES[extname(p)] ?? "application/octet-stream" }); res.end(b); }
  catch { res.writeHead(404); res.end(); }
}).listen(0, "127.0.0.1");
await new Promise((r) => server.once("listening", r));
const BASE = `http://127.0.0.1:${server.address().port}/`;
const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
let failed = 0, passed = 0;
const check = (name, ok, detail = "") => { ok ? passed++ : failed++; console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? `: ${detail}` : ""}`); };

// SwiftShader takes minutes per page load on the build machine, so four representative cases
// CASES=2,3 runs a subset (a fresh browser per run keeps SwiftShader from running out of memory)
const CASES = [[667, 375, 100, true], [667, 375, 100, false], [844, 390, 100, true], [844, 390, 0, true]];
const pick = process.env.CASES ? process.env.CASES.split(",").map(Number) : CASES.map((_, i) => i);
for (const [w, h, n, panel] of pick.map((i) => CASES[i])) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.setDefaultTimeout(120000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(`${BASE}?fixture=${n}`);
  await page.waitForFunction(() => window.__tree?.slots, null, { timeout: 90000 });
  const tag = `${w}x${h} fixture=${n} panel ${panel ? "open" : "closed"}`;
  // wider landscape screens start with the panel open; narrower ones open it from the dock
  if (panel && !(await page.locator(".app.is-open").count())) await page.locator(".dock-actions .btn-primary").click({ timeout: 240000 });
  await page.waitForTimeout(400);
  await page.getByTestId("views-toggle").click();
  await page.waitForTimeout(300);
  const labels = await page.$$eval(".views.menu-open .view-list .view", (bs) => bs.map((b) => b.textContent));
  check(`${tag}: menu lists the four views and Reset`, labels.length === 5, labels.join(","));
  const geo = await page.evaluate(() => {
    const r = (s) => document.querySelector(s)?.getBoundingClientRect();
    const list = r(".view-list"), top = r(".top"), dock = r(".dock");
    return { list: { top: list.top, bottom: list.bottom }, headerBottom: top.bottom, dockTop: dock && dock.height ? dock.top : innerHeight, innerHeight };
  });
  check(`${tag}: menu between header and dock`, geo.list.top >= geo.headerBottom && geo.list.bottom <= geo.dockTop && geo.list.top >= 0, JSON.stringify(geo));
  await page.screenshot({ path: join(out, `menu-${w}x${h}-f${n}-${panel ? "open" : "closed"}.png`) });
  for (let i = 0; i < 5; i++) {
    if (i > 0) { await page.getByTestId("views-toggle").click(); await page.waitForTimeout(200); }
    const b = page.locator(".views.menu-open .view-list .view").nth(i);
    await b.scrollIntoViewIfNeeded();
    const hit = await b.evaluate((el) => { const r = el.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2; const at = document.elementFromPoint(x, y); return { ok: at === el || el.contains(at), at: at?.className ?? at?.tagName, y }; });
    check(`${tag}: "${labels[i]}" is hit at its centre`, hit.ok, JSON.stringify(hit));
    await page.mouse.click(...(await b.evaluate((el) => { const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })));
    await page.waitForTimeout(200);
    const shown = await page.getByTestId("views-toggle").textContent();
    const closed = !(await page.locator(".views.menu-open").count());
    check(`${tag}: picking "${labels[i]}" closes the menu${i < 4 ? " and shows it" : ""}`, closed && (i === 4 ? /Front/.test(shown) : shown.includes(labels[i])), shown);
  }
  if (panel) check(`${tag}: panel Close still reachable`, await page.locator(".panel-head button[aria-label^='Close']").first().isVisible());
  check(`${tag}: no page errors`, errors.length === 0, errors.join(" | "));
  await ctx.close();
}
await browser.close(); server.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
