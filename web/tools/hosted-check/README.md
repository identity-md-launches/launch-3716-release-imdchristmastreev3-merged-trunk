# Hosted Christmas Tree acceptance probe

The probe opens the published HTTPS site in fresh, unsigned Chromium contexts. Each selected viewport visits the default route, the three query fixtures `?fixture=0`, `?fixture=100`, `?fixture=10000`, and the default route with reduced motion. Fixture counts describe synthetic render instances. The default route has its own observation, including the confirmed block number if the UI exposes one.

## Run

From the repository root, install the dependencies pinned in `web/package-lock.json` and the matching Chromium build.

```sh
npm --prefix web ci
web/node_modules/.bin/playwright install chromium
mkdir -p test/scratch/hosted-results
node web/tools/hosted-check/check.mjs "$PUBLISHED_HTTPS_URL" \
  --viewport both --out test/scratch/hosted-results/emulated.json \
  --screenshots test/scratch/hosted-results/initial
```

Use `--viewport desktop` or `--viewport mobile` to isolate each profile. Desktop is 1440×900 CSS px with DPR 1 and mouse input. Mobile is a 390×844 CSS px Chromium touch emulation with requested DPR 3. Actual CSS viewport, DPR, drawing buffer dimensions, touch points, WebGL renderer string and renderer class are recorded per page. Use `--swiftshader` in a separate run to obtain a software-GPU comparison and save it to a separate result file. Otherwise Chromium chooses its backend. A renderer name described as `hardware-reported` is a classification of the WebGL string and does not identify the physical device. The loopback-only `--allow-local` flag is for baseline or mock controls.

Exit codes are 0 for automated pass, 1 for failed or unavailable checks and 2 for invocation or browser startup failure. The CLI writes JSON even when a navigation, asset, or fixture fails. JSON goes to stdout unless `--out` is supplied. See [result.schema.json](result.schema.json) for the result format.

## Evidence and gates

- Each query fixture must visibly read `Fixture: N synthetic ornaments…`. The probe also requires N distinct slot IDs and N instances in every ornament LOD from the app's existing `window.__tree` diagnostic surface. An unpopulated scene with no ornament LODs cannot pass as zero. The adapter reads `renderer`, `treeLod`, `ornamentCounts()`, `soldSlots`, `camera`, `controls`, `slots`, `project()`, and `pickEmpty`. Keep the surface read-only for the probe if the repaired scene changes its internals.
- The probe visits the Hang, Wish and Account tabs through the Sections navigation. It requires visible disabled purchase and wish buttons and checks recognized claim/refund and other transaction controls whenever visible. A signed-out Account panel can explicitly hide its controls. It rechecks the fixture controls after interaction. Connected-wallet and privileged transaction behavior require a separate flow suite. The probe adds no wallet, never uses Connect or a transaction control, and uses no signing or submission methods. Service workers, WebSockets and non-read requests are blocked. Only GET/HEAD and whitelisted JSON-RPC reads can leave a context.
- The sampler uses a 2,000 ms warmup followed by 5,000 ms of foreground `requestAnimationFrame` intervals, with no input. It records raw positive intervals in milliseconds, the elapsed sample time, sample size, the midpoint median and nearest-rank p95. The interval crossing the warmup boundary is excluded. A visibility change or timeout rejects the sample. Browser scheduling and rendering both affect this measurement. It is frame cadence rather than GPU timing. Defaults can be changed with `--warmup-ms` and `--sample-ms`. Record overrides alongside results. There is no prescribed performance threshold.
- Only rows with `measurementQualified: true` provide comparable measurements. A qualified sample has matching state at both boundaries, the expected document/model identity, clean runtime evidence and passing automated interaction checks. A failed run can contain raw intervals for diagnosis. The reduced-motion run checks behavior without a timing sample. Observe the live route in its own row and compare only like-for-like synthetic populations in the fixture table.
- Orbit uses a drag, zoom uses a wheel or two-touch pinch, reset uses an accessible Reset view/Reset camera button, and selection uses a real canvas click/tap followed by visible Slot input feedback. Camera diagnostics confirm changes from the actual inputs. Reset must restore the initial camera azimuth and distance within tolerance. The separate reduced-motion route checks that idle auto-orbit stays off. Manual review covers animation behavior beyond idle orbit.
- The response inventory records URLs, statuses, MIME types, decoded response-body SHA-256 and bytes, including document, scripts, style, model, image/texture and deployment resources. GLB image buffer views and embedded data URIs are hashed alongside their model URL. External image responses are separate entries. A decoded map on each loaded fir LOD adds positive texture evidence. Record the document CSP and report-only CSP headers, captured document `securitypolicyviolation` events, request failures, HTTP errors, page errors and browser console errors/warnings. Report-only events and block attempts still appear as failures for acceptance. A null CSP header records absence. Review the actual policy and compare it with the approved policy during the hosted run. A clean event log alone cannot establish that a policy is appropriately narrow.

## Adapter for the repaired export (launch-3692 child)

The probe accepts both the original surface above and the repaired child export (`identity-md-launches/launch-3692-repair-publish-imd-christmas` at `59c3168f`). Nothing in the original gates was relaxed. The equivalent semantics are:

| Gate | Original surface | Repaired surface (also accepted) |
| --- | --- | --- |
| Fixture label | `Fixture: N synthetic ornaments…` | `Fixture N: N synthetic ornaments, not chain state… Rendered: N` (`[data-testid=fixture-banner]`). Both numbers and the `Rendered:` figure must equal N. An unresolved `Rendered: …` fails. |
| Population | N distinct `soldSlots`, N instances in every ornament LOD | Same, plus `sceneInitialized` (fir LODs, 10,000-slot file and `soldSlots` present). A zero count without an initialized scene fails. |
| Textures | decoded `map` on each fir LOD | Same. External glTF `.bin` buffers and WebP images are linked to their served responses by URL and digest (`model buffers and textures served`). |
| Transaction controls | Hang, Wish and Account tabs | Wish/Account tabs that a fixture page omits are recorded as `hidden: true` and accepted. A missing tab on a non-fixture page still fails. Every other Sections tab is swept, and any visible enabled transaction control fails. |
| Camera | `Reset view`/`Reset camera` button | `Camera view` group: Side (azimuth ≈ π/2), Rear (≈ π) and Close (distance < 0.8 × initial) must each move the camera. Front must restore the initial azimuth and distance (the reset gate). |
| Picking | real canvas click/tap → `Slot` field | Same. |

On a software GPU the input pipeline can starve for seconds per frame. Tab and view buttons then fall back to a DOM `click` on the same element, and every interaction check records `domClickFallbacks`. Orbit, zoom and picking always use real input. `--patience N` multiplies interaction waits and `--interaction-ms N` bounds them. `--routes` selects a subset of `live,0,100,10000,reduced`. A frame-sample failure is recorded in `probeErrors`, and the interaction checks still run. Such a row cannot be measurement-qualified.

## Local harness and tooling regressions

`local-harness.mjs` serves a built export on numeric loopback with the host CSP recorded in `observed-host-csp.json` (observed with `curl -D -` on the published site). It runs `check.mjs --allow-local` against that server and labels the JSON `local-harness/…` with a `harness` block containing the served CSP, the export file digests, `exportBytes` (every probed same-origin body compared with the export file) and the altered responses. A local result is never hosted evidence. A hosted pass needs `check.mjs` against the HTTPS URL, with document/model digests that match the export being certified.

```sh
# the exact export under the observed host CSP (positive control)
node web/tools/hosted-check/local-harness.mjs --dist <checkout>/dist --out test/scratch/local.json -- \
  --viewport desktop --routes 0,100,10000,reduced --patience 8 --interaction-ms 400000
# negative controls; each must trip the gate it targets
node web/tools/hosted-check/regressions.mjs --dist <checkout>/dist --out-dir test/scratch/reg \
  --controls wrong-label,zero-uninitialized,missing-textures,enabled-writes,csp-strict,count-mismatch --patience 8 --interaction-ms 400000
# positive control one route at a time (slow software GPU)
node web/tools/hosted-check/regressions.mjs --dist <checkout>/dist --out-dir test/scratch/reg --controls positive --routes 100 \
  --patience 8 --interaction-ms 400000 --timeout-ms 560000
# pure-function regressions (old and new surfaces, negative cases, outbound filter, byte matching)
node --test web/tools/hosted-check/adapter.test.mjs
```

| Control | What the harness serves | Gate that must fail |
| --- | --- | --- |
| `wrong-label` | banner says "sample ornaments" | visible synthetic label and loaded instance count |
| `zero-uninitialized` | `.gltf` → 404 on `?fixture=0` | decoded fir maps, and label/instance count (zero without a scene) |
| `count-mismatch` | scene repopulated with N−1 after load | label/instance count, or stability at the sample boundary |
| `missing-textures` | `.webp` → 404 | decoded fir maps, model textures served, clean evidence |
| `enabled-writes` | `disabled` stripped from Buy buttons | fixture transaction controls disabled |
| `csp-strict` | observed CSP minus `'wasm-unsafe-eval'` | clean evidence (a `securitypolicyviolation` event) |

## Manual scene inspection

Inspect the same build and profiles shown in JSON. Open a fresh route for the initial view before interacting. Record each check as pass, fail or unavailable, with the URL, viewport and an observation.

1. Check that the trunk and top of the fir fit in the unobstructed initial view. At close range confirm visibly textured needles, natural branches, trunk, lighting and reflective ornaments. Check for texture placeholders, clipping and missing maps at both near and far views.
2. Drag through a full orbit and zoom in and out. Inspect side and rear views, including at the LOD transition. Reset and confirm the whole-tree composition is restored. Identify the stone path, snow-edged planting, lanterns, benches, gifts and distant scenery.
3. Watch long enough to distinguish five activities and note where each occurs. Find one frog walking, one reading the IMD newspaper, one carrying a lantern, one dancing and one arranging gifts. Check foot placement, prop attachments, clipping and whether residents obscure a selectable ornament. Repeat picking at 0, 100 and 10,000 ornaments, including a slot near a resident or prop.
4. Turn on the system/browser reduced-motion preference and reload. Compare auto-orbit, ambient motion and resident animations with the standard-motion run. Confirm manual orbit, zoom and selection still work. Use screenshots as supporting evidence and record movement observations in text.

## Physical-device procedure

1. Open the HTTPS URL on a real phone or tablet in a clean standalone browser with no wallet connected. Keep the target tab visible and awake. Record device model, OS, browser/version, orientation, refresh-rate or power-saving setting, and whether remote debugging is attached. Keep those conditions consistent across all three counts. Leave viewport and DPR at the device's defaults.
2. Open the remote DevTools console and network panel before loading each query fixture. Confirm the count label, decoded scene and disabled transaction controls. Preserve the network and console log. Identify the same served build with document and model digests from the hosted CLI run, or retain matching response bodies from the physical run and hash them separately. Save physical results under the physical-device label.
3. Run `node web/tools/hosted-check/device-console.mjs 0` on the development computer. Review the generated expression, then evaluate it in the remote console of the fixture tab and save the resolved object. Repeat for 100 and 10000 using their corresponding URLs and arguments. The expression uses the same sampler, defaults, renderer classification and fixture checks as the CLI. Leave the page stationary and foregrounded until it resolves. Record blocked loads and any console or policy events separately. If the scene, fixture or disabled-control check fails, record the row as unavailable or failed.
4. Repeat the manual scene checks on the device. The device console supplement measures cadence and scene state. The hosted CLI JSON and the physical-device record are separate evidence. Report software-GPU and emulated results separately from physical-device results even when their viewports match.
