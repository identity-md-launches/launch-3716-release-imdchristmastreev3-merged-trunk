// Also callable from a device's remote console. This function has no module dependencies.
export async function measureFrames({ warmupMs = 2000, sampleMs = 5000 } = {}) {
  if (!Number.isFinite(warmupMs) || warmupMs < 0 || !Number.isFinite(sampleMs) || sampleMs < 1000) {
    throw new Error("Invalid warmup or sample duration");
  }
  if (document.visibilityState !== "visible") throw new Error("The document must be foregrounded");
  const intervalsMs = [];
  let warmupStart;
  let sampleStart;
  let previous;
  let interrupted = false;
  const visibility = () => { interrupted ||= document.visibilityState !== "visible"; };
  document.addEventListener("visibilitychange", visibility);
  try {
    const elapsedMs = await new Promise((resolve, reject) => {
      let frame;
      const timer = setTimeout(() => {
        cancelAnimationFrame(frame);
        reject(new Error("Animation frame sampling timed out"));
      }, warmupMs + sampleMs + 10000);
      const tick = (timestamp) => {
        if (interrupted || document.visibilityState !== "visible") {
          clearTimeout(timer);
          reject(new Error("Document visibility changed during sampling"));
          return;
        }
        warmupStart ??= timestamp;
        if (timestamp - warmupStart >= warmupMs) {
          sampleStart ??= timestamp;
          if (previous !== undefined && timestamp > previous) intervalsMs.push(timestamp - previous);
          previous = timestamp;
          if (timestamp - sampleStart >= sampleMs) {
            clearTimeout(timer);
            resolve(timestamp - sampleStart);
            return;
          }
        }
        frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    });
    const sorted = [...intervalsMs].sort((a, b) => a - b);
    if (sorted.length < 2) throw new Error("Fewer than two frame intervals");
    const middle = Math.floor(sorted.length / 2);
    return {
      warmupMs, sampleMs, elapsedMs, intervalsMs, sampleSize: sorted.length,
      medianMs: sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2,
      p95Ms: sorted[Math.ceil(sorted.length * 0.95) - 1],
    };
  } finally {
    document.removeEventListener("visibilitychange", visibility);
  }
}

export function sceneEvidence() {
  const scene = window.__tree;
  const canvas = document.querySelector("canvas");
  const gl = scene?.renderer?.getContext();
  const extension = gl?.getExtension("WEBGL_debug_renderer_info");
  const renderer = extension ? gl.getParameter(extension.UNMASKED_RENDERER_WEBGL) : null;
  const rendererClass = !gl ? "no-webgl" : gl.isContextLost() ? "context-lost"
    : !renderer ? "unknown" : /swiftshader|llvmpipe|softpipe|software|warp/i.test(renderer)
      ? "software" : /apple|nvidia|intel|amd|radeon|adreno|mali|powervr|qualcomm|tegra|vivante/i.test(renderer)
        ? "hardware-reported" : "unknown";
  const lods = (scene?.treeLod?.levels ?? []).map(({ object }) => {
    let meshes = 0;
    let mappedMeshes = 0;
    const maps = new Set();
    object.traverse((mesh) => {
      if (!mesh.isMesh) return;
      meshes++;
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const decoded = materials.filter((material) => material?.map?.image?.width > 0 && material.map.image.height > 0);
      if (decoded.length) mappedMeshes++;
      for (const { map } of decoded) maps.add(`${map.image.width}x${map.image.height}${map.isCompressedTexture ? " compressed" : ""}`);
    });
    return { meshes, mappedMeshes, maps: [...maps] };
  });
  // Accept the original banner ("Fixture: N synthetic ornaments") and the repaired one
  // ("Fixture N: N synthetic ornaments, … Rendered: N") from either selector.
  const labels = [...new Set(document.querySelectorAll('[role="status"], .fixture, [data-testid="fixture-banner"]'))].filter((element) => {
    if (!/^\s*Fixture(?:\s+[\d,]+)?\s*:/i.test(element.textContent) || !element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    const bounds = element.getBoundingClientRect();
    return bounds.width > 0 && bounds.height > 0 && bounds.left < innerWidth && bounds.right > 0
      && bounds.top < innerHeight && bounds.bottom > 0;
  });
  const label = labels.length === 1 ? labels[0].textContent.trim() : null;
  const renderedText = labels.length === 1
    ? labels[0].querySelector('[data-testid="rendered-count"]')?.textContent.trim() ?? null : null;
  const ornaments = scene?.ornamentCounts?.()?.levels ?? [];
  const slots = scene?.soldSlots;
  const confirmed = [...document.querySelectorAll('a[href*="/block/"]')].find((a) => /^\d+$/.test(a.textContent.trim()));
  return {
    viewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio, canvasWidth: canvas?.width ?? null,
      canvasHeight: canvas?.height ?? null, touchPoints: navigator.maxTouchPoints },
    renderer, rendererClass, lods, ornaments,
    distinctSlots: Array.isArray(slots) ? new Set(slots).size : null,
    fixtureLabel: label, visibleFixtureLabels: labels.length, renderedLabel: renderedText,
    sceneInitialized: !!scene && (scene.treeLod?.levels?.length ?? 0) > 0 && (scene.slots?.count ?? scene.slots?.slots?.length ?? 0) > 0
      && Array.isArray(slots),
    sceneMessage: document.querySelector(".scene-msg")?.textContent ?? null,
    stats: scene?.stats?.() ?? null,
    confirmedBlock: confirmed?.textContent.trim() ?? null,
    saleState: document.querySelector(".status .pill")?.textContent.trim() ?? null,
    chainReadError: document.querySelector(".panel [role=alert].err")?.textContent.trim() ?? null,
    reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches,
    autoRotate: scene?.controls?.autoRotate ?? null,
  };
}

export function sceneReady(evidence) {
  return !["no-webgl", "context-lost"].includes(evidence.rendererClass)
    && !evidence.sceneMessage && evidence.lods.length > 0
    && evidence.lods.every(({ meshes, mappedMeshes }) => meshes > 0 && mappedMeshes > 0);
}

// Parses both banner forms. Returns null when the text is not a synthetic fixture label.
export function parseFixtureLabel(text) {
  const match = /^\s*Fixture(?:\s+([\d,]+))?\s*:\s*([\d,]+)\s+synthetic ornaments\b/i.exec(text ?? "");
  if (!match) return null;
  const number = (value) => value === undefined ? null : /^\d{1,3}(?:,\d{3})*$|^\d+$/.test(value) ? Number(value.replaceAll(",", "")) : NaN;
  return { prefix: number(match[1]), count: number(match[2]) };
}

export function correctFixture(evidence, count) {
  const label = parseFixtureLabel(evidence.fixtureLabel);
  // A "Rendered:" figure inside the banner, when present, must have resolved to the same count.
  const rendered = evidence.renderedLabel === undefined || evidence.renderedLabel === null ? true
    : /^[\d,]+$/.test(evidence.renderedLabel) && Number(evidence.renderedLabel.replaceAll(",", "")) === count;
  return !!label && label.count === count && (label.prefix === null || label.prefix === count) && rendered
    && evidence.sceneInitialized !== false
    && evidence.ornaments.length > 0 && evidence.ornaments.every((n) => n === count)
    && evidence.distinctSlots === count;
}
