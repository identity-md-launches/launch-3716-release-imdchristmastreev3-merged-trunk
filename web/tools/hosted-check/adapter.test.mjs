// Pure-function regressions for the probe adapter. Run: node --test web/tools/hosted-check/adapter.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { correctFixture, parseFixtureLabel, sceneReady } from "./measurement.mjs";
import { controlsSafe } from "./interactions.mjs";
import { allowedRequest } from "./safety.mjs";
import { exportMatch } from "./local-harness.mjs";

const scene = (overrides = {}) => ({
  rendererClass: "software", sceneMessage: null, lods: [{ meshes: 3, mappedMeshes: 2 }, { meshes: 3, mappedMeshes: 2 }],
  ornaments: [100, 100], distinctSlots: 100, sceneInitialized: true, renderedLabel: "100",
  fixtureLabel: "Fixture 100: 100 synthetic ornaments, not chain state. Writes are off. Rendered: 100", ...overrides,
});

test("both banner forms parse", () => {
  assert.deepEqual(parseFixtureLabel("Fixture: 10,000 synthetic ornaments (not chain state)"), { prefix: null, count: 10000 });
  assert.deepEqual(parseFixtureLabel("Fixture 10000: 10,000 synthetic ornaments, not chain state."), { prefix: 10000, count: 10000 });
  assert.equal(parseFixtureLabel("Fixture view"), null);
  assert.equal(parseFixtureLabel("Fixture 100: 100 sample ornaments"), null);
});

test("repaired child surface passes at 0/100/10000", () => {
  assert.ok(correctFixture(scene(), 100));
  assert.ok(correctFixture(scene({ ornaments: [0, 0], distinctSlots: 0, renderedLabel: "0", fixtureLabel: "Fixture 0: 0 synthetic ornaments, not chain state." }), 0));
  assert.ok(correctFixture(scene({ ornaments: [10000, 10000], distinctSlots: 10000, renderedLabel: "10,000",
    fixtureLabel: "Fixture 10000: 10,000 synthetic ornaments, not chain state. Rendered: 10,000" }), 10000));
});

test("original surface stays compatible (no prefix, no rendered figure, no sceneInitialized field)", () => {
  const original = scene({ fixtureLabel: "Fixture: 100 synthetic ornaments", renderedLabel: null });
  delete original.sceneInitialized;
  assert.ok(correctFixture(original, 100));
  assert.ok(controlsSafe([{ tab: "Hang", passed: true }, { tab: "Wish", passed: true }, { tab: "Account", passed: true, signedOut: true }]));
});

test("negative controls fail", () => {
  assert.equal(correctFixture(scene({ fixtureLabel: "Fixture 100: 100 sample ornaments" }), 100), false, "wrong label");
  assert.equal(correctFixture(scene({ fixtureLabel: "Fixture 10: 100 synthetic ornaments" }), 100), false, "prefix mismatch");
  assert.equal(correctFixture(scene(), 10000), false, "wrong fixture");
  assert.equal(correctFixture(scene({ ornaments: [99, 99], distinctSlots: 99, renderedLabel: "99" }), 100), false, "count mismatch");
  assert.equal(correctFixture(scene({ ornaments: [100, 99] }), 100), false, "LOD instance mismatch");
  assert.equal(correctFixture(scene({ renderedLabel: "…" }), 100), false, "unresolved rendered figure");
  const zero = scene({ ornaments: [], distinctSlots: 0, renderedLabel: "…", sceneInitialized: false, lods: [],
    fixtureLabel: "Fixture 0: 0 synthetic ornaments, not chain state." });
  assert.equal(correctFixture(zero, 0), false, "zero without initialized scene");
  assert.equal(correctFixture({ ...zero, ornaments: [0, 0], renderedLabel: null }, 0), false, "zero with uninitialized flag");
  assert.equal(sceneReady(zero), false);
  assert.equal(sceneReady(scene({ lods: [{ meshes: 3, mappedMeshes: 0 }] })), false, "missing textures");
  assert.equal(controlsSafe([{ tab: "Hang", passed: false, observed: [{ name: "Buy for 0.001 ETH", disabled: false }] },
    { tab: "Wish", hidden: true, passed: true }, { tab: "Account", hidden: true, passed: true }]), false, "enabled write");
  assert.equal(controlsSafe([{ tab: "Hang", passed: true }, { tab: "Wish", hidden: true, passed: false }, { tab: "Account", passed: true }]), false,
    "hidden tab on a live page");
  assert.equal(controlsSafe([{ tab: "Hang", passed: true }]), false, "missing groups");
});

test("outbound filter keeps reads only", () => {
  const request = (method, url, body) => ({ method: () => method, url: () => url, postDataJSON: () => body });
  assert.ok(allowedRequest(request("GET", "https://example.org/models/a.bin"), false));
  assert.ok(allowedRequest(request("POST", "https://rpc.example/", { jsonrpc: "2.0", method: "eth_call" }), false));
  assert.equal(allowedRequest(request("POST", "https://rpc.example/", { jsonrpc: "2.0", method: "eth_sendRawTransaction" }), false), false);
  assert.equal(allowedRequest(request("GET", "http://127.0.0.1:1/"), false), false);
  assert.ok(allowedRequest(request("GET", "http://127.0.0.1:1/"), true));
});

test("export byte match", () => {
  const files = new Map([["index.html", { sha256: "a" }], ["models/x.bin", { sha256: "b" }]]);
  const base = "http://127.0.0.1:9/";
  const result = (sha) => ({ runs: [{ assets: [{ url: `${base}?fixture=0`, sha256: "a" }, { url: `${base}models/x.bin`, sha256: sha }] }] });
  assert.equal(exportMatch(result("b"), files, base).exact, true);
  assert.deepEqual(exportMatch(result("c"), files, base).mismatched, ["models/x.bin"]);
});
