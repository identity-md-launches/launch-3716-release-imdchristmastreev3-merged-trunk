// Revision 6: the phone header shows the whole site name. Renders the header markup from App.tsx
// (brand, h1, Guide link, Connect button) with the built stylesheet from dist/assets, without the
// WebGL scene, and measures the heading at phone, landscape and desktop widths.
// Usage: node tests/e2e/revision6-header.mjs   (from web/, after `npm run build`; needs Playwright Chromium)
import { chromium } from "@playwright/test";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const assets = fileURLToPath(new URL("../../dist/assets/", import.meta.url));
const css = readFileSync(assets + readdirSync(assets).find((f) => f.endsWith(".css")), "utf8");
const html = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head><body><div id="root"><div class="app is-closed"><header class="top"><div class="brand"><img src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E" width="28" height="28" alt=""><h1>IMD Christmas Tree</h1></div><div class="top-actions"><a class="btn btn-ghost guide-link" href="#guide">Guide</a><button class="btn btn-primary">Connect</button></div></header></div></div></body></html>`;
const browser = await chromium.launch();
let failed = 0;
for (const [w, h] of [[320, 640], [360, 800], [390, 844], [667, 375], [844, 390], [1440, 900]]) {
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  await page.setContent(html);
  await page.evaluate(() => document.fonts.ready);
  const m = await page.evaluate(() => {
    const h1 = document.querySelector(".top h1"), r = (e) => e.getBoundingClientRect();
    const g = r(document.querySelector(".guide-link")), c = r(document.querySelector(".btn-primary"));
    return { clipped: h1.scrollWidth > h1.clientWidth, lines: Math.round(r(h1).height / parseFloat(getComputedStyle(h1).lineHeight)), h1Right: Math.round(r(h1).right), guide: [Math.round(g.left), Math.round(g.right)], connect: [Math.round(c.left), Math.round(c.right)], docW: document.documentElement.scrollWidth };
  });
  const ok = !m.clipped && m.h1Right <= m.guide[0] && m.guide[1] <= m.connect[0] && m.connect[1] <= w && m.docW <= w;
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"} ${w}x${h} ${JSON.stringify(m)}`);
  await page.close();
}
await browser.close();
process.exit(failed ? 1 : 0);
