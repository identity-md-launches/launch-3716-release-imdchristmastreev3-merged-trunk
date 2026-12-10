#!/usr/bin/env node
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { chromium } from "@playwright/test";
import { measureFrames, sceneEvidence, sceneReady, correctFixture } from "./measurement.mjs";
import { initialCamera, controlEvidence, controlsSafe, interact } from "./interactions.mjs";
import { observePage } from "./evidence.mjs";
import { installSafety } from "./safety.mjs";

const usage = `Usage: node web/tools/hosted-check/check.mjs <https-url> [options]
  --viewport both|desktop|mobile  default both
  --warmup-ms N                   default 2000
  --sample-ms N                   default 5000 (minimum 1000)
  --swiftshader                   force software WebGL
  --out FILE                      JSON destination (default stdout)
  --screenshots DIR               capture initial views for manual inspection
  --allow-local                   permit HTTP on numeric loopback for a local control
  --patience N                    multiply interaction waits for slow software GPUs (1-20, default 1)
  --interaction-ms N              wall-clock bound for the interaction checks (default 40000)
  --routes LIST                   subset of live,0,100,10000,reduced (default all, in that order)
  --help                          show this usage
Exit 0: automated checks passed. 1: failed or unavailable checks. 2: invocation/runtime failure.`;

const profiles = {
  desktop: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
  mobile: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true },
};

function options() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      viewport: { type: "string", default: "both" },
      "warmup-ms": { type: "string", default: "2000" },
      "sample-ms": { type: "string", default: "5000" },
      swiftshader: { type: "boolean" }, out: { type: "string" }, screenshots: { type: "string" },
      "allow-local": { type: "boolean" }, help: { type: "boolean" },
      routes: { type: "string", default: "live,0,100,10000,reduced" },
      patience: { type: "string", default: "1" }, "interaction-ms": { type: "string", default: "40000" },
    },
  });
  if (values.help) return null;
  if (positionals.length !== 1) throw new Error("Supply one site URL");
  const base = new URL(positionals[0]);
  if (base.username || base.password || base.searchParams.has("fixture") || base.hash) {
    throw new Error("Supply the default route without credentials, a fixture parameter or a hash");
  }
  const local = values["allow-local"] === true && base.protocol === "http:" && base.hostname === "127.0.0.1";
  if (base.protocol !== "https:" && !local) throw new Error("HTTPS required, except for explicit loopback smoke tests");
  const selectedProfiles = values.viewport === "both" ? Object.keys(profiles) : [values.viewport];
  if (selectedProfiles.some((profile) => !Object.hasOwn(profiles, profile))) throw new Error("Unknown viewport");
  function milliseconds(value, minimum) {
    if (!/^\d+$/.test(value) || Number(value) < minimum || Number(value) > 120000) throw new Error("Invalid duration");
    return Number(value);
  }
  const known = { live: [null, false], 0: [0, false], 100: [100, false], 10000: [10000, false], reduced: [null, true] };
  const routes = values.routes.split(",").map((route) => route.trim());
  if (!routes.length || routes.some((route) => !Object.hasOwn(known, route)) || new Set(routes).size !== routes.length) {
    throw new Error("Unknown or repeated route");
  }
  return {
    routes: routes.map((route) => known[route]), routeNames: routes, base, local, selectedProfiles, swiftshader: values.swiftshader === true, out: values.out,
    screenshots: values.screenshots, warmupMs: milliseconds(values["warmup-ms"], 0),
    sampleMs: milliseconds(values["sample-ms"], 1000),
    patience: (() => { const n = Number(values.patience); if (!Number.isInteger(n) || n < 1 || n > 20) throw new Error("Invalid patience"); return n; })(),
    interactionMs: (() => { const n = Number(values["interaction-ms"]); if (!Number.isInteger(n) || n < 10000 || n > 900000) throw new Error("Invalid interaction bound"); return n; })(),
  };
}

async function limit(promise, ms, message) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); })]);
  } finally {
    clearTimeout(timer);
  }
}

async function run(browser, config, profile, fixture, reduced = false) {
  const url = new URL(config.base);
  if (fixture !== null) url.searchParams.set("fixture", String(fixture));
  const row = {
    profile, mode: reduced ? "reduced-motion-live" : fixture === null ? "live-route" : "synthetic-fixture",
    fixture, requestedUrl: url.href, finalUrl: null, navigationStatus: null,
    checks: [], assets: [], failedRequests: [], httpErrors: [], blockedRequests: [], cspEvents: [], console: [],
    pageErrors: [], probeErrors: [], scene: null, sceneAfterSample: null, controls: [],
    frameSample: null, measurementQualified: false, screenshot: null, pass: false,
  };
  const check = (name, passed, evidence) => row.checks.push({ name, passed, evidence });
  const context = await browser.newContext({
    ...profiles[profile], serviceWorkers: "block", reducedMotion: reduced ? "reduce" : "no-preference",
  });
  let finishAssets;
  let sampled = false;
  try {
    await installSafety(context, row.blockedRequests, config.local);
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    finishAssets = await observePage(page, row);
    const response = await page.goto(url.href, { waitUntil: "domcontentloaded", timeout: 25000 });
    row.finalUrl = page.url();
    row.navigationStatus = response?.status() ?? null;
    const finalUrl = new URL(row.finalUrl);
    const routeMatches = finalUrl.origin === url.origin && finalUrl.pathname === url.pathname
      && (fixture === null ? !finalUrl.searchParams.has("fixture") : finalUrl.searchParams.getAll("fixture").join(",") === String(fixture))
      && !finalUrl.hash;
    check("expected route and HTTP success", routeMatches && !!response?.ok());
    await page.waitForFunction(() => {
      const scene = window.__tree;
      const message = document.querySelector(".scene-msg")?.textContent ?? "";
      return (scene?.treeLod?.levels?.length > 0 && scene.slots && !message)
        || /did not load|could not start WebGL/i.test(message);
    }, null, { timeout: 25000 }).catch(() => {});
    // The repaired banner fills "Rendered: N" one React commit after the scene; wait briefly for it to resolve.
    await page.waitForFunction(() => {
      const figure = document.querySelector('[data-testid="fixture-banner"] [data-testid="rendered-count"]');
      return !figure || /^[\d,]+$/.test(figure.textContent.trim());
    }, null, { timeout: 3000 }).catch(() => {});
    row.scene = await page.evaluate(sceneEvidence);
    const ready = sceneReady(row.scene);
    check("WebGL fir LODs have decoded material maps", ready);
    const matchingPopulation = fixture === null ? row.scene.visibleFixtureLabels === 0 : correctFixture(row.scene, fixture);
    check(fixture === null ? "no synthetic fixture label" : "visible synthetic label and loaded instance count", matchingPopulation);
    const initial = await initialCamera(page);
    if (config.screenshots) {
      const path = join(config.screenshots, `${profile}-${reduced ? "reduced" : fixture ?? "live"}.png`);
      try {
        await page.screenshot({ path, timeout: 15000 });
        row.screenshot = path;
      } catch (error) {
        row.probeErrors.push(error.message);
      }
    }
    if (reduced) {
      await page.waitForTimeout(800);
      const after = await initialCamera(page);
      const drift = initial && after ? Math.abs(Math.atan2(Math.sin(after.azimuth - initial.azimuth), Math.cos(after.azimuth - initial.azimuth))) : null;
      check("reduced-motion preference suppresses idle orbit", row.scene.reducedMotion && row.scene.autoRotate === false
        && drift !== null && drift < 0.01, { driftRadians: drift });
    } else {
      if (fixture !== null && matchingPopulation && routeMatches) {
        row.controls = await controlEvidence(page, { fixture: true });
        check("fixture transaction controls disabled", controlsSafe(row.controls));
      }
      const safeControls = fixture === null || controlsSafe(row.controls);
      if (routeMatches && response?.ok() && ready && matchingPopulation && safeControls) {
        try {
          row.frameSample = await limit(page.evaluate(measureFrames, { warmupMs: config.warmupMs, sampleMs: config.sampleMs }),
            config.warmupMs + config.sampleMs + 12000, "Frame collection exceeded the wall-clock limit");
        } catch (error) {
          // Record the sampling failure (the row cannot qualify) but still run the interaction checks.
          row.probeErrors.push(`frame sample: ${error.message}`);
        }
        row.sceneAfterSample = await page.evaluate(sceneEvidence);
        sampled = !!row.frameSample && sceneReady(row.sceneAfterSample)
          && (fixture === null ? row.sceneAfterSample.visibleFixtureLabels === 0 : correctFixture(row.sceneAfterSample, fixture));
        check("scene and population stable at sample boundaries", sampled);
      }
      // Use the live route for baseline input checks even when the imported site has no query fixtures.
      if (routeMatches && ready && initial && matchingPopulation && safeControls) {
        row.checks.push(...await limit(interact(page, context, profile === "mobile", initial, { patience: config.patience }), config.interactionMs,
          "Scene interactions exceeded the wall-clock limit"));
        if (fixture !== null) {
          const finalControls = await controlEvidence(page, { fixture: true });
          row.controls.push(...finalControls.map((group) => ({ ...group, afterInteractions: true })));
          check("fixture controls still disabled after input", controlsSafe(finalControls));
        }
      }
    }
  } catch (error) {
    row.probeErrors.push(error.message);
  } finally {
    try {
      await finishAssets?.();
    } catch (error) {
      row.probeErrors.push(error.message);
    }
    const identity = row.assets.some((asset) => asset.kind === "document" && asset.url === row.finalUrl && asset.sha256)
      && row.assets.some((asset) => asset.kind === "model" && asset.sha256);
    check("served document and model digests captured", identity);
    const models = row.assets.filter((asset) => asset.kind === "model" && Array.isArray(asset.images));
    const linked = (item) => item.source !== "external" || (item.servedSha256 && item.servedStatus < 300);
    check("model buffers and textures served", models.length > 0
      && models.every((model) => model.images.every(linked) && (model.buffers ?? []).every(linked)),
    models.map(({ url, images, buffers = [] }) => ({ url, missing: [...images, ...buffers].filter((item) => !linked(item)).map((item) => item.url ?? item.uri) })));
    const healthy = row.probeErrors.length === 0 && row.pageErrors.length === 0 && row.httpErrors.length === 0
      && row.failedRequests.length === 0 && row.blockedRequests.length === 0 && row.cspEvents.length === 0
      && row.assets.every((asset) => !asset.error) && row.console.every(({ type }) => type !== "error");
    check("clean network, page, console and CSP evidence", healthy);
    const checksPassed = row.checks.every(({ passed }) => passed);
    row.measurementQualified = !reduced && sampled && checksPassed;
    row.pass = reduced ? checksPassed : row.measurementQualified;
    await context.close();
  }
  return row;
}

async function main() {
  const config = options();
  if (!config) {
    console.log(usage);
    return;
  }
  if (config.screenshots) await mkdir(config.screenshots, { recursive: true });
  const browser = await chromium.launch({
    args: config.swiftshader ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] : [],
  });
  const result = {
    schemaVersion: 1, adapter: "hosted-check/2 (original + launch-3692 child surfaces)", testedAt: new Date().toISOString(), baseUrl: config.base.href,
    target: config.local ? "local-control" : "https-site", execution: "headless-chromium-emulation",
    browserVersion: browser.version(), requestedSoftwareGpu: config.swiftshader,
    sampling: { source: "requestAnimationFrame", warmupMs: config.warmupMs, sampleMs: config.sampleMs },
    interactionBounds: { patience: config.patience, interactionMs: config.interactionMs },
    routes: config.routeNames, manualReview: "pending", runs: [], automatedPass: false,
  };
  try {
    for (const profile of config.selectedProfiles) {
      for (const [fixture, reduced] of config.routes) {
        const row = await run(browser, config, profile, fixture, reduced);
        result.runs.push(row);
        const route = row.fixture === null ? row.mode : `fixture=${row.fixture}`;
        console.error(`${profile} ${route} ${row.pass ? "PASS" : "FAIL"}`);
      }
    }
  } finally {
    await browser.close();
  }
  result.automatedPass = result.runs.every((row) => row.pass);
  const json = JSON.stringify(result, null, 2) + "\n";
  if (config.out) await writeFile(config.out, json);
  else process.stdout.write(json);
  process.exitCode = result.automatedPass ? 0 : 1;
}

main().catch((error) => {
  console.error(error.message);
  console.error(usage);
  process.exitCode = 2;
});
