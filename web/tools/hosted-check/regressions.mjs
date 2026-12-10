#!/usr/bin/env node
// Persistent tooling regression: run the local harness once per control against a built export and assert that
// the positive control clears every adapter gate and each negative control trips the gate it targets.
// Results are LOCAL harness evidence (loopback, observed host CSP), never hosted evidence.
import { spawn } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const here = dirname(fileURLToPath(import.meta.url));
const failed = (row, name) => row.checks.some((check) => check.name === name && !check.passed);
const passed = (row, name) => row.checks.some((check) => check.name === name && check.passed);
const gates = ["expected route and HTTP success", "WebGL fir LODs have decoded material maps",
  "visible synthetic label and loaded instance count", "fixture transaction controls disabled",
  "served document and model digests captured", "model buffers and textures served"];
const interactions = ["orbit", "zoom in", "side view", "rear view", "close view", "reset view",
  "canvas slot pick updates visible control", "fixture controls still disabled after input"];

// Each expectation inspects the fixture rows (or the reduced row) of one harness result.
export const plan = {
  positive: {
    routes: "0,100,10000,reduced",
    expect: (rows, result) => {
      const problems = [];
      if (!result.harness.exportBytes.exact) problems.push("served bytes differ from the export");
      for (const row of rows) {
        const id = row.mode === "reduced-motion-live" ? "reduced" : `fixture=${row.fixture}`;
        if (row.cspEvents.length) problems.push(`${id}: CSP events`);
        if (row.console.some(({ type }) => type === "error")) problems.push(`${id}: console errors`);
        if (row.pageErrors.length || row.failedRequests.length || row.httpErrors.length || row.blockedRequests.length) problems.push(`${id}: network/page errors`);
        if (row.mode === "reduced-motion-live") {
          if (!passed(row, "reduced-motion preference suppresses idle orbit")) problems.push("reduced: idle orbit not suppressed");
          continue;
        }
        for (const gate of [...gates, ...interactions]) if (!passed(row, gate)) problems.push(`${id}: ${gate}`);
      }
      return problems;
    },
  },
  "wrong-label": { routes: "100", expect: ([row]) => failed(row, gates[2]) ? [] : ["label gate did not fail"] },
  "zero-uninitialized": {
    routes: "0",
    expect: ([row]) => [failed(row, gates[1]) ? null : "scene gate did not fail", failed(row, gates[2]) ? null : "zero passed without a scene",
      row.scene?.sceneInitialized === false ? null : "scene reported initialized"].filter(Boolean),
  },
  "count-mismatch": {
    routes: "100",
    expect: ([row]) => failed(row, gates[2]) || failed(row, "scene and population stable at sample boundaries") ? [] : ["count gate did not fail"],
  },
  "missing-textures": {
    routes: "100",
    expect: ([row]) => [failed(row, gates[1]) ? null : "decoded-texture gate did not fail", failed(row, gates[5]) ? null : "served-texture gate did not fail",
      failed(row, "clean network, page, console and CSP evidence") ? null : "health gate did not fail"].filter(Boolean),
  },
  "enabled-writes": { routes: "100", expect: ([row]) => failed(row, gates[3]) && !row.measurementQualified ? [] : ["write gate did not fail"] },
  "csp-strict": {
    routes: "100",
    expect: ([row]) => row.cspEvents.length > 0 && failed(row, "clean network, page, console and CSP evidence") ? [] : ["CSP gate did not fail"],
  },
};

function harness(args) {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [join(here, "local-harness.mjs"), ...args], { stdio: ["ignore", "inherit", "inherit"] });
    child.on("exit", (code) => done(code ?? 2));
    child.on("error", fail);
  });
}

async function main() {
  const { values } = parseArgs({ options: {
    dist: { type: "string" }, "out-dir": { type: "string" }, controls: { type: "string", default: Object.keys(plan).join(",") },
    viewport: { type: "string", default: "desktop" }, "warmup-ms": { type: "string", default: "500" }, "sample-ms": { type: "string", default: "3000" },
    swiftshader: { type: "boolean" }, patience: { type: "string", default: "1" }, "interaction-ms": { type: "string", default: "40000" },
    "timeout-ms": { type: "string", default: "300000" }, routes: { type: "string" },
  } });
  if (!values.dist || !values["out-dir"]) throw new Error("Usage: node regressions.mjs --dist DIR --out-dir DIR [--controls a,b] [--viewport desktop|mobile|both]");
  const selected = values.controls.split(",");
  // A --routes override lets a slow software-GPU machine run the positive control one route per invocation.
  if (selected.some((name) => !plan[name])) throw new Error("Unknown control");
  await mkdir(values["out-dir"], { recursive: true });
  const summary = { label: "LOCAL loopback harness regressions (not hosted evidence)", testedAt: new Date().toISOString(),
    dist: values.dist, viewport: values.viewport, patience: Number(values.patience), interactionMs: Number(values["interaction-ms"]), warmupMs: Number(values["warmup-ms"]), sampleMs: Number(values["sample-ms"]), controls: [] };
  for (const control of selected) {
    const out = join(values["out-dir"], `${control}${values.routes ? `-${values.routes.replaceAll(",", "+")}` : ""}.json`);
    const started = Date.now();
    const code = await harness(["--dist", values.dist, "--control", control, "--out", out, "--timeout-ms", values["timeout-ms"],
      "--", "--viewport", values.viewport, "--patience", values.patience, "--interaction-ms", values["interaction-ms"],
      "--routes", values.routes ?? plan[control].routes, "--warmup-ms", values["warmup-ms"], "--sample-ms", values["sample-ms"],
      ...(values.swiftshader ? ["--swiftshader"] : [])]);
    let problems;
    let result = null;
    try {
      result = JSON.parse(await readFile(out, "utf8"));
      problems = plan[control].expect(result.runs, result);
    } catch (error) {
      problems = [`no usable result: ${error.message}`];
    }
    const entry = { control, exitCode: code, seconds: Math.round((Date.now() - started) / 1000), expectationMet: problems.length === 0, problems,
      rows: (result?.runs ?? []).map((row) => ({ profile: row.profile, route: row.mode === "reduced-motion-live" ? "reduced" : row.fixture,
        pass: row.pass, measurementQualified: row.measurementQualified, renderer: row.scene?.rendererClass ?? null,
        failedChecks: row.checks.filter((check) => !check.passed).map((check) => check.name), cspEvents: row.cspEvents.length,
        consoleErrors: row.console.filter(({ type }) => type === "error").length, probeErrors: row.probeErrors,
        medianMs: row.frameSample?.medianMs ?? null, p95Ms: row.frameSample?.p95Ms ?? null, intervals: row.frameSample?.sampleSize ?? null })) };
    summary.controls.push(entry);
    console.error(`${control}: ${entry.expectationMet ? "EXPECTED" : "UNEXPECTED"} (exit ${code}, ${entry.seconds}s)${problems.length ? ` ${problems.join("; ")}` : ""}`);
  }
  summary.allExpectationsMet = summary.controls.every(({ expectationMet }) => expectationMet);
  await writeFile(join(values["out-dir"], `summary-${selected.join("+")}${values.routes ? `-${values.routes.replaceAll(",", "+")}` : ""}.json`), JSON.stringify(summary, null, 2) + "\n");
  process.exitCode = summary.allExpectationsMet ? 0 : 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch((error) => { console.error(error.message); process.exitCode = 2; });
}
