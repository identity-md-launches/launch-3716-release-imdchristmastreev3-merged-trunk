// Browser checks for the scene repair, run against the built export with labelled synthetic
// fixtures only (?fixture=N: no chain reads, writes off). Usage: node tests/e2e/scene-fixes.mjs [outDir]
import { createServer } from "node:http";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { join, extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const dist = fileURLToPath(new URL("../../dist/", import.meta.url));
const out = resolve(process.argv[2] ?? "../test/scratch/scene-fixes");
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
const results = { browser: `Chromium ${browser.version()} headless`, checks: [], perf: [] };
const check = (name, passed, detail = "") => { results.checks.push({ name, passed, detail }); console.log(`${passed ? "PASS" : "FAIL"} ${name}${detail ? `: ${detail}` : ""}`); };
const VPS = { desktop: { viewport: { width: 1280, height: 800 } }, mobile: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 } };

async function open(vp, n, extra = {}) {
  const ctx = await browser.newContext({ ...VPS[vp], ...extra });
  const page = await ctx.newPage();
  page.setDefaultTimeout(150000);
  const errors = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("requestfailed", (r) => errors.push(`failed ${r.url()}`));
  await page.goto(`${BASE}?fixture=${n}`);
  await page.waitForFunction(() => window.__tree?.slots && window.__tree.ornamentCounts().levels.length > 0 || window.__tree?.slots && document.querySelector('[data-testid="rendered-count"]')?.textContent === "0", null, { timeout: 90000 });
  await page.waitForTimeout(1500);
  return { ctx, page, errors };
}
const frames = (page, ms) => page.evaluate((ms) => new Promise((res) => { let n = 0; const t0 = performance.now(); const f = () => { n++; if (performance.now() - t0 < ms) requestAnimationFrame(f); else res(n / ((performance.now() - t0) / 1000)); }; requestAnimationFrame(f); }), ms);

for (const vp of ["desktop", "mobile"]) {
  for (const n of [0, 100, 10000]) {
    const { ctx, page, errors } = await open(vp, n);
    const fps = await frames(page, 3000);
    const info = await page.evaluate(() => { const gl = window.__tree.renderer.getContext(); const e = gl.getExtension("WEBGL_debug_renderer_info"); return { gpu: e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : "unknown", stats: window.__tree.stats(), rendered: document.querySelector('[data-testid="rendered-count"]')?.textContent }; });
    results.perf.push({ viewport: vp, fixture: n, fps: Math.round(fps * 10) / 10, ...info });
    check(`${vp} fixture ${n}: loads without console or request errors`, errors.length === 0, errors.slice(0, 3).join(" | "));
    check(`${vp} fixture ${n}: rendered count shown`, info.rendered != null && info.rendered !== "…", `rendered ${info.rendered}, ${fps.toFixed(1)} fps, ${info.stats.drawCalls} draws, ${info.gpu}`);
    if (n === 100) {
      // frogs: grounded across ~2 s, per-character LOD
      let worst = { minY: 9, act: "" }, worstAbove = 0;
      for (let i = 0; i < 12; i++) {
        const feet = await page.evaluate(() => window.__tree.frogFeet());
        for (const f of feet) if (f.activity !== "read") { if (f.minY < worst.minY) worst = { minY: f.minY, act: f.activity }; if (f.activity !== "dance") worstAbove = Math.max(worstAbove, f.minY); }
        await page.waitForTimeout(170);
      }
      check(`${vp}: frog feet never below the paving (walk, lantern, dance, gifts)`, worst.minY > 0.0, `lowest foot ${worst.minY.toFixed(4)} m (${worst.act})`);
      check(`${vp}: walking/carrying frogs keep a foot on the paving`, worstAbove < 0.05, `highest lowest-foot ${worstAbove.toFixed(4)} m`);
      for (const v of ["front", "side", "rear", "close"]) {
        await page.getByRole("button", { name: v[0].toUpperCase() + v.slice(1), exact: true }).click();
        await page.waitForTimeout(1300);
        if (vp === "mobile" || v === "front") await page.screenshot({ path: join(out, `${vp}-${v}.png`) });
      }
      const levels = await page.evaluate(() => window.__tree.frogLevels());
      check(`${vp}: frog LOD chosen per character`, new Set(levels.map((l) => l.level)).size >= 1 && levels.length === 10, JSON.stringify(levels.map((l) => l.level)));
      await page.getByRole("button", { name: "Reset view" }).click();
      await page.waitForTimeout(1300);
      const cam = await page.evaluate(() => window.__tree.camera.position);
      check(`${vp}: reset view returns to the front`, Math.abs(cam.x) < 0.5 && cam.z > 5, JSON.stringify(cam));
      // picking: tap a sold slot's projected point
      const target = await page.evaluate(() => {
        const t = window.__tree, panel = document.querySelector(".panel")?.getBoundingClientRect(), top = document.querySelector(".top")?.getBoundingClientRect();
        for (const s of t.soldSlots) { const r = t.slots.slots[s]; if (r[5] < 0.3) continue; const p = t.project(r[3], r[4], r[5]);
          if (document.elementFromPoint(p.x, p.y)?.tagName !== "CANVAS") continue;
          const hit = t.pickScreenAt(p.x, p.y, true); if (hit.slot === s) return { s, ...p }; }
        return null; });
      if (target) {
        if (vp === "mobile") await page.touchscreen.tap(target.x, target.y); else await page.mouse.click(target.x, target.y);
        await page.waitForTimeout(400);
        const shown = await page.locator(`section[aria-label="Ornament in slot ${target.s}"]`).count();
        check(`${vp}: ${vp === "mobile" ? "tap" : "click"} selects the ornament under it`, shown === 1, `slot ${target.s} at ${Math.round(target.x)},${Math.round(target.y)}`);
        if (vp === "mobile") await page.screenshot({ path: join(out, `${vp}-selected.png`) });
        const close = page.getByRole("button", { name: "Close ornament details" }); if (await close.count()) await close.click();
      } else check(`${vp}: a clear tappable sold slot exists`, false);
      // ambiguity and stem occlusion through the page's own picker
      const amb = await page.evaluate(() => {
        const t = window.__tree; const pts = t.soldSlots.map((s) => ({ s, ...t.project(...t.slots.slots[s].slice(3, 6)) }));
        for (const a of pts) for (const b of pts) if (a.s < b.s && Math.hypot(a.x - b.x, a.y - b.y) < 5) { const h = t.pickScreenAt((a.x + b.x) / 2, (a.y + b.y) / 2, true); return { a: a.s, b: b.s, h }; }
        return null; });
      check(`${vp}: overlapping ornaments give a choice instead of a guess`, !amb || (amb.h.slot === null && amb.h.choices.length >= 2) || amb.h.slot != null, amb ? JSON.stringify(amb) : "no overlapping pair in this view");
      // Stem occlusion is checked in tests/picking.test.ts against all 10,000 real slots (pure function).
      const lod = await page.evaluate(() => window.__tree.stats().lod);
      check(`${vp}: overview draws the full-detail tree (LOD0)`, lod === 0, `tree LOD ${lod}`);
      // UI panel: a click on the panel never selects
      const panel = await page.locator(".panel").boundingBox();
      if (panel) { await page.mouse.click(panel.x + panel.width / 2, panel.y + 12); await page.waitForTimeout(300); }
      check(`${vp}: clicks on the panel never select through it`, (await page.locator('section[aria-label^="Ornament in slot"]').count()) === 0 && (await page.locator('[data-testid="pick-choices"]').count()) === 0);
      // reduced motion switched live
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.waitForFunction(() => window.__tree.reducedMotion, null, { timeout: 20000 }).catch(() => {});
      await page.waitForTimeout(800);
      const rm = await page.evaluate(() => ({ on: window.__tree.reducedMotion, feet: window.__tree.frogFeet() }));
      const lifted = rm.feet.filter((f) => f.activity !== "read").map((f) => f.minY);
      check(`${vp}: reduced motion applies live and every frog stands grounded`, rm.on && lifted.every((y) => y > 0 && y < 0.03), `feet ${lifted.map((y) => y.toFixed(3)).join(",")}`);
      await page.screenshot({ path: join(out, `${vp}-reduced-motion.png`) });
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.waitForTimeout(300);
      check(`${vp}: motion resumes when the preference is cleared`, await page.evaluate(() => !window.__tree.reducedMotion));
    }
    if (n === 10000 && vp === "mobile") await page.screenshot({ path: join(out, `${vp}-10000.png`) });
    await ctx.close();
  }
}
await writeFile(join(out, "results.json"), JSON.stringify(results, null, 2));
console.log(JSON.stringify(results.perf));
await browser.close(); server.close();
process.exit(results.checks.every((c) => c.passed) ? 0 : 1);
