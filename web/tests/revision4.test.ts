// Regression checks for the fourth review: close-up framing size, the frog face's outward-facing
// features, the referral split states and the claim wording in the guide.
import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { kindGeometries } from "../src/scene/ornaments";
import { focusDistance, FOCUS_MIN_PX } from "../src/scene/TreeScene";

vi.hoisted(() => {
  const stub: unknown = new Proxy(function () {}, { get: (_t, k) => (k === "then" ? undefined : stub), apply: () => stub, set: () => true });
  (HTMLCanvasElement.prototype as unknown as { getContext: (t: string) => unknown }).getContext = (t: string) => (t === "2d" ? stub : null);
});

describe("close-up framing", () => {
  it("frames every preview kind at 32 CSS px or more above the open 390 x 844 sheet", () => {
    // the reopened 72dvh sheet starts at y=236 and the camera bar ends at y=116: 120 px are free
    const h = 844, visFrac = Math.max(0.15, (236 - 116) / h), fov = 40;
    const d = focusDistance(h, visFrac, fov);
    const pxPerM = h / (2 * d * Math.tan(THREE.MathUtils.degToRad(fov / 2)));
    for (let k = 1; k <= 7; k++) {
      const g = kindGeometries(k)[0]; g.computeBoundingBox();
      const size = g.boundingBox!.getSize(new THREE.Vector3()).multiplyScalar(1.25); // preview scale
      expect(Math.max(size.x, size.y) * pxPerM, `kind ${k}`).toBeGreaterThanOrEqual(32);
    }
    expect(FOCUS_MIN_PX).toBeGreaterThanOrEqual(32);
  });
  it("keeps the roomy desktop framing when there is space", () => {
    expect(focusDistance(900, 1, 40)).toBeGreaterThan(1.3);
    expect(focusDistance(900, 1, 40)).toBeLessThanOrEqual(4.5);
  });
});

describe("frog face", () => {
  const lin = (hex: number) => new THREE.Color(hex); // the single sRGB -> linear conversion merge() applies
  const LIP = lin(0x8a3a2c), WHITE = lin(0xf7f4ea);
  function firstHits(g: THREE.BufferGeometry, yaw: number) {
    const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ side: THREE.FrontSide }));
    const ray = new THREE.Raycaster(), col = g.attributes.color, counts = { lip: 0, white: 0, all: 0 };
    const dir = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw)), right = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
    const c = new THREE.Color();
    for (let i = -30; i <= 30; i++) for (let j = -30; j <= 30; j++) {
      const o = right.clone().multiplyScalar(i * 0.0012).add(new THREE.Vector3(0, j * 0.0012, 0)).addScaledVector(dir, -0.2);
      ray.set(o, dir);
      const hit = ray.intersectObject(mesh)[0];
      if (!hit) continue;
      counts.all++;
      c.fromBufferAttribute(col, hit.face!.a);
      if (Math.abs(c.r - LIP.r) + Math.abs(c.g - LIP.g) + Math.abs(c.b - LIP.b) < 0.01) counts.lip++;
      if (Math.abs(c.r - WHITE.r) + Math.abs(c.g - WHITE.g) + Math.abs(c.b - WHITE.b) < 0.01) counts.white++;
    }
    return counts;
  }
  it("shows its lips and eye whites from the outward side, front-on and at ±30°, at both LODs", () => {
    const [near, far] = kindGeometries(5);
    for (const [g, name] of [[near, "near"], [far, "far"]] as const) for (const yaw of [0, Math.PI / 6, -Math.PI / 6]) {
      const n = firstHits(g, yaw);
      expect(n.lip / n.all, `${name} lip at ${yaw}`).toBeGreaterThan(0.03);
      expect(n.white / n.all, `${name} whites at ${yaw}`).toBeGreaterThan(0.04);
    }
  });
});

describe("referral split", () => {
  it("quotes 60% or 85% only once eligibility has resolved", async () => {
    const { refSplit } = await import("../src/App");
    const A = "0x48E4E74fE1d0c14404cEB57B9fec5b21329C6ec9";
    expect(refSplit("", null, false)).toEqual({ state: "none", gift: 85 });
    expect(refSplit(A, null, false)).toEqual({ state: "checking", gift: null });
    expect(refSplit(A, { status: "error", message: "x" }, false)).toEqual({ state: "error", gift: null });
    expect(refSplit(A, { status: "eligible", owned: 1, block: 1n }, false)).toEqual({ state: "eligible", gift: 60 });
    expect(refSplit(A, { status: "no-ornament", block: 1n }, false)).toEqual({ state: "ineligible", gift: 85 });
    expect(refSplit(A, { status: "self" }, false)).toEqual({ state: "ineligible", gift: 85 });
    expect(refSplit("incomplete", null, false)).toEqual({ state: "invalid", gift: null });
  });
});
