async function camera(page) {
  return page.evaluate(() => {
    const { camera, controls } = window.__tree ?? {};
    if (!camera || !controls) return null;
    return { azimuth: controls.getAzimuthalAngle(), distance: camera.position.distanceTo(controls.target) };
  });
}

function angleDelta(a, b) {
  return Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
}

async function stagePoint(page) {
  return page.evaluate(() => {
    const canvas = document.querySelector("canvas");
    const box = canvas?.getBoundingClientRect();
    if (!box) return null;
    const right = Math.min(box.right, innerWidth);
    const bottom = Math.min(box.bottom, innerHeight);
    for (const ratio of [0.36, 0.25, 0.2, 0.45, 0.55, 0.65]) {
      const y = Math.round(box.top + (bottom - box.top) * ratio);
      const x = Math.round(box.left + (right - box.left) * 0.65);
      const span = Math.round((right - box.left) * 0.3);
      if ([x, x - span, x - 60, x + 62].every((px) => document.elementFromPoint(px, y) === canvas)) return { x, y, span };
    }
    return null;
  });
}

async function touch(client, type, points = []) {
  await client.send("Input.dispatchTouchEvent", {
    type, touchPoints: points.map(([x, y], id) => ({ x, y, id })),
  });
}

const transactionControls = /^(buy(?:\b|$)|hang ornament|enter (?:free )?wish|submit (?:free )?wish|claim\b|request refund|launch and freeze|settle\b|declare shortfall|accept ownership|offer ownership|set (?:deadline|judge|shares|window|judging policy)|commit this site|approve refund|freeze settings)/i;

// Fixture pages may omit tabs whose actions are unavailable (the repaired export shows Hang/Find/Rules only).
// A missing Wish/Account tab is then recorded as hidden and accepted; on a non-fixture page it still fails.
// Every other Sections tab that is present is swept so no enabled transaction control can hide in it.
// A software-GPU page can starve the input pipeline for seconds per frame. Navigation buttons (Sections tabs,
// camera view buttons) fall back to a DOM click event on the same element; canvas orbit/zoom/pick always use
// real input. The fallback is recorded in the evidence so it can be told apart.
export const fallbackClicks = new WeakMap();
let pressPatience = 1;
export async function press(locator, page) {
  try {
    await locator.click({ timeout: 4000 * pressPatience });
  } catch {
    await locator.dispatchEvent("click");
    if (page) fallbackClicks.set(page, (fallbackClicks.get(page) ?? 0) + 1);
  }
}

async function openTab(locator, page) {
  if (await locator.getAttribute("aria-current") === "page") return;
  await press(locator, page);
}

export async function controlEvidence(page, { fixture = true } = {}) {
  const groups = [];
  async function inspect(tab, required) {
    const buttons = page.getByRole("button", { name: transactionControls });
    const observed = [];
    for (const button of await buttons.all()) {
      if (await button.isVisible()) observed.push({ name: (await button.innerText()).trim(), disabled: await button.isDisabled() });
    }
    return { tab, observed, passed: (!required || observed.some(({ name }) => required.test(name)))
      && observed.every(({ disabled }) => disabled) };
  }
  const nav = page.getByRole("navigation", { name: "Sections" });
  const tabButton = (name) => nav.getByRole("button", { name, exact: true });
  const hang = tabButton("Hang");
  if (await hang.count() === 1) await openTab(hang, page);
  groups.push(await inspect("Hang", /^buy\b|^hang ornament/i));
  for (const name of ["Wish", "Account"]) {
    const tab = tabButton(name);
    if (await tab.count() !== 1) {
      groups.push({ tab: name, observed: [], hidden: true, passed: fixture });
      continue;
    }
    await openTab(tab, page);
    const group = await inspect(name, name === "Wish" ? /^(enter|submit)\b/i : null);
    if (name === "Account" && !group.observed.length) {
      group.signedOut = await page.getByText(/connect a wallet to see claimable credit and refunds/i).isVisible();
      group.passed = group.signedOut;
    }
    groups.push(group);
  }
  const others = [];
  for (const button of await nav.getByRole("button").all()) {
    const name = (await button.innerText()).trim();
    if (!["Hang", "Wish", "Account"].includes(name) && await button.isVisible()) others.push(name);
  }
  for (const name of others) {
    const tab = tabButton(name);
    if (await tab.count() !== 1) continue;
    await openTab(tab, page);
    const group = await inspect(name, null);
    if (group.observed.length) groups.push({ ...group, sweep: true });
  }
  if (await hang.count() === 1) await openTab(hang, page);
  return groups;
}

// Hang, Wish and Account groups are always present (Wish/Account may be hidden on a fixture page);
// swept groups from other tabs are extra and must also pass.
export function controlsSafe(groups) {
  return ["Hang", "Wish", "Account"].every((tab) => groups.some((group) => group.tab === tab))
    && groups.every(({ passed }) => passed);
}

export async function interact(page, context, mobile, initial, { patience = 1 } = {}) {
  pressPatience = patience;
  const checks = [];
  const record = (name, passed, evidence) => checks.push({ name, passed, evidence });
  const start = await camera(page);
  const point = await stagePoint(page);
  if (!start || !point) return [{ name: "interactive camera and unobstructed canvas", passed: false }];
  const { x, y, span } = point;
  const client = mobile ? await context.newCDPSession(page) : null;
  try {
    if (client) {
      await touch(client, "touchStart", [[x, y]]);
      for (let step = 1; step <= 8; step++) await touch(client, "touchMove", [[Math.round(x - span * step / 8), y]]);
      await touch(client, "touchEnd");
    } else {
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x - span, y, { steps: 8 });
      await page.mouse.up();
    }
    await page.waitForFunction((azimuth) => Math.abs(Math.sin(window.__tree.controls.getAzimuthalAngle() - azimuth)) > 0.15,
      start.azimuth, { timeout: 3500 * patience }).catch(() => {});
    const orbited = await camera(page);
    record("orbit", angleDelta(orbited.azimuth, start.azimuth) > 0.15, { start, orbited });
    if (client) {
      await touch(client, "touchStart", [[x - 17, y], [x + 17, y]]);
      for (let spread = 24; spread <= 59; spread += 7) await touch(client, "touchMove", [[x - spread, y], [x + spread, y]]);
      await touch(client, "touchEnd");
    } else {
      await page.mouse.move(x, y);
      await page.mouse.wheel(0, -360);
    }
    await page.waitForFunction((distance) => {
      const { camera, controls } = window.__tree;
      return camera.position.distanceTo(controls.target) < distance * 0.97;
    }, orbited.distance, { timeout: 3500 * patience }).catch(() => {});
    const zoomed = await camera(page);
    record("zoom in", zoomed.distance < orbited.distance * 0.97, { before: orbited.distance, after: zoomed.distance });

    // Original surface: one Reset view/Reset camera button. Repaired surface: Front/Side/Rear/Close view buttons,
    // where Front restores the whole-tree composition. Side, Rear and Close must each move the camera.
    const views = page.getByRole("group", { name: /camera view/i });
    const viewButton = (name) => views.getByRole("button", { name, exact: true });
    const hasViews = await views.count() === 1 && await viewButton("Front").count() === 1;
    const waitCamera = (predicate, arg) => page.waitForFunction(predicate, arg, { timeout: 4000 * patience }).catch(() => {});
    if (hasViews) {
      const expected = { Side: Math.PI / 2, Rear: Math.PI };
      for (const name of ["Side", "Rear", "Close"]) {
        const button = viewButton(name);
        if (await button.count() !== 1 || !await button.isVisible()) {
          record(`${name.toLowerCase()} view`, false, { reason: "button missing" });
          continue;
        }
        const before = await camera(page);
        await press(button, page);
        if (name === "Close") {
          await waitCamera((d) => { const { camera, controls } = window.__tree; return camera.position.distanceTo(controls.target) < d * 0.8; }, initial.distance);
        } else {
          await waitCamera((az) => { const a = window.__tree.controls.getAzimuthalAngle(); return Math.abs(Math.atan2(Math.sin(a - az), Math.cos(a - az))) < 0.2; }, expected[name]);
        }
        await page.waitForTimeout(250);
        const after = await camera(page);
        const moved = !!after && (angleDelta(after.azimuth, before.azimuth) > 0.3 || Math.abs(after.distance - before.distance) > before.distance * 0.15);
        const passed = name === "Close" ? moved && after.distance < initial.distance * 0.8
          : moved && angleDelta(after.azimuth, expected[name]) < 0.35;
        record(`${name.toLowerCase()} view`, passed, { before, after, pressed: await button.getAttribute("aria-pressed") });
      }
    }
    const reset = hasViews ? viewButton("Front") : page.getByRole("button", { name: /^(?:reset (?:view|camera)|reset)$/i });
    let resetCamera = null;
    if (await reset.count() === 1 && await reset.isVisible()) {
      await press(reset, page);
      await waitCamera((distance) => {
        const { camera, controls } = window.__tree;
        return Math.abs(camera.position.distanceTo(controls.target) - distance) < distance * 0.08
          && Math.abs(Math.sin(controls.getAzimuthalAngle() / 2)) < 0.2;
      }, initial.distance);
      await page.waitForTimeout(250);
      resetCamera = await camera(page);
    }
    record("reset view", !!resetCamera && Math.abs(resetCamera.distance - initial.distance) < initial.distance * 0.08
      && angleDelta(resetCamera.azimuth, initial.azimuth) < 0.35, { initial, resetCamera, control: hasViews ? "Front" : "Reset" });

    const pick = page.getByRole("button", { name: /pick a free slot/i });
    const input = page.getByLabel("Slot", { exact: true });
    if (await pick.count() === 1 && await pick.isEnabled()) await press(pick, page);
    const previousSlot = await input.count() === 1 ? await input.inputValue() : null;
    const candidates = await page.evaluate(() => {
      const scene = window.__tree;
      const canvas = document.querySelector("canvas");
      const { camera } = scene;
      const sold = new Set(scene.soldSlots);
      return (scene.slots?.slots ?? []).map((row, slot) => {
        if (sold.size < 10000 && !scene.pickEmpty && !sold.has(slot)) return null;
        const point = scene.project(row[3], row[4], row[5]);
        const x = Math.round(point.x);
        const y = Math.round(point.y);
        if (document.elementFromPoint(x, y) !== canvas) return null;
        return { x, y, depth: (camera.position.x - row[3]) ** 2 + (camera.position.y - row[4]) ** 2 + (camera.position.z - row[5]) ** 2 };
      }).filter(Boolean).sort((a, b) => a.depth - b.depth).slice(0, 10);
    });
    let picked = null, viaChooser = false, choiceCount = 0;
    for (const candidate of candidates) {
      if (client) {
        await touch(client, "touchStart", [[candidate.x, candidate.y]]);
        await touch(client, "touchEnd");
      } else {
        await page.mouse.click(candidate.x, candidate.y);
      }
      // A tap that touches several slots opens the "Which ornament?" chooser (ambiguity handling);
      // complete the pick the way a visitor would, by choosing the first listed slot.
      const chooser = page.getByTestId("pick-choices");
      if (await chooser.count() === 1 && await chooser.isVisible()) {
        const option = chooser.locator(".choices button").first();
        choiceCount = await chooser.locator(".choices button").count();
        await press(option, page);
        viaChooser = true;
      }
      if (await input.count() !== 1) break;
      const value = await input.inputValue();
      if (value !== previousSlot && /^\d{1,4}$/.test(value)) {
        picked = Number(value);
        break;
      }
    }
    record("canvas slot pick updates visible control", picked !== null, { candidates: candidates.length, picked, viaChooser, choiceCount });
  } finally {
    await client?.detach();
  }
  if (fallbackClicks.get(page)) checks.forEach((item) => { item.evidence = { ...(item.evidence ?? {}), domClickFallbacks: fallbackClicks.get(page) }; });
  return checks;
}

export async function initialCamera(page) {
  return camera(page);
}
