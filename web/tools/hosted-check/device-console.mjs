import { correctFixture, measureFrames, parseFixtureLabel, sceneEvidence, sceneReady } from "./measurement.mjs";

// Emit a self-contained expression for the remote console of a physically attached phone.
const fixture = process.argv[2];
if (!["0", "100", "10000"].includes(fixture) || process.argv.length !== 3) {
  console.error("Usage: node web/tools/hosted-check/device-console.mjs <0|100|10000>");
  process.exitCode = 2;
} else {
  console.log(`(async () => {
    const count = ${fixture};
    const measureFrames = ${measureFrames};
    const sceneEvidence = ${sceneEvidence};
    const sceneReady = ${sceneReady};
    const parseFixtureLabel = ${parseFixtureLabel};
    const correctFixture = ${correctFixture};
    const url = new URL(location.href);
    if (url.protocol !== "https:" || url.hash || url.searchParams.getAll("fixture").join(",") !== String(count)) {
      throw new Error("Open the requested HTTPS fixture first");
    }
    const before = sceneEvidence();
    if (!sceneReady(before) || !correctFixture(before, count) || before.reducedMotion) {
      throw new Error("Fixture, textured scene, or standard-motion setting unavailable");
    }
    const frames = await measureFrames();
    const after = sceneEvidence();
    if (location.href !== url.href || !sceneReady(after) || !correctFixture(after, count) || after.reducedMotion) {
      throw new Error("Fixture changed during the run");
    }
    return {
      mode: "synthetic-fixture", evidence: "physical-device (operator must confirm)", fixture: count,
      url: url.href, testedAt: new Date().toISOString(), userAgent: navigator.userAgent, before, after, frames,
    };
  })()`);
}
