# IMD Christmas Tree web app

Install: `npm ci` in web/. Rebuild assets (model LODs + slot file): `npm run slots`. Build: `npm run build` (typecheck, Vite export to dist, then dist/imd-deployment.json). Tests: `npm test`; browser checks: `node tests/e2e/run.mjs <outDir>`. Preview: `npm run preview` or any static server over dist/.

Configuration: deployment values come only from deployments/handoff.json and deployments/network.json, emitted into dist/imd-deployment.json, which the app fetches at runtime. Presentation constants are in src/config.ts. No keys or private RPCs. Fixtures: append `#fixture=0|100|10000` (labelled synthetic data). Validation notes: ../docs/frontend-validation.md; design: ../DESIGN.md.

Assets: the committed release models in public/models/ are balsam-fir-lod{0,1}.gltf with .bin buffers: meshopt geometry, external same-origin WebP textures (fir-bark.webp, fir-bark-normal.webp, fir-needles.webp); LOD1 keeps the Trunk unsimplified. No transcoder is needed. `npm run slots` (scripts/build-assets.mjs) verifies these files and slots-v1.json against their pinned SHA-256 digests and generates nothing. The 10,000 slot coordinates in slots-v1.json are immutable; changing them would change the digest that the owner commits on chain.

Checks: `npm run typecheck`, `npx vitest run` (includes per-LOD branch contact on the exported glTF LODs, picking, cancellation), and the browser suite `node tests/e2e/run.mjs <outDir> [flows,perf,og]` (set `IMD_VP=desktop` or `mobile` to run one fixture viewport), plus `node tests/e2e/review-fixture.mjs`, which replays the revision-3 review findings against a fully mocked launched-contract RPC (no live chain, no signing). Results are recorded in docs/frontend-validation.md.
