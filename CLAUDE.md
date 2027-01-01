# songri-2d

Browser DWG/DXF viewer (Angular, zoneless) built on `@mlightcad/cad-simple-viewer`. Files are read locally; nothing is uploaded. Sibling of `songri-3d`.

## Commands

- `bun run start` dev server, `bun run build`, `bun run lint`, `bun run fmt:check`
- `bun run deploy` builds and deploys the Cloudflare Worker to `2d.songri.com` (see `cloudflare.config.ts`)

## Notes

- `src/app/build-info.ts` is generated (gitignored) by `scripts/build-info.mjs`. If you call `ng serve` / `ng build` directly, run `bun run build-info` first.
- The `@mlightcad/*` packages, `three` and `lodash-es` must move together: the viewer pins exact peer versions, and the converter has to match its `data-model`.
- `src/app/viewer/engine.ts` pulls in several MB. Only import it dynamically (type imports are fine). `Viewer.preload` fetches it and the worker files right after the first render.
- `public/_headers` caches the hashed files for good. The files in `workers/` have no hash, so they must keep revalidating. `worker/index.js` only answers requests that match no file, to keep 404s out of that cache; `scripts/cf-output.mjs` bundles it for the deploy.
- LibreDWG is GPL-3.0. It stays in its own worker file, copied to `workers/` with its licence; keep the credit in the footer. This repo is GPL-3.0-or-later and public, and the footer links to it: push before deploying.
- A damaged DWG "opens" as an empty drawing without an error, so `Engine.open` treats an empty drawing as a failure.
- Fonts are fetched at runtime from jsDelivr (`mlightcad/cad-data`). Many are proprietary, so don't copy them into this repo without a licence.
- `#file=<url>` loads a remote file (the host must allow CORS).
- `src/app/viewer/scale.ts` detects the drawing ratio (viewport scale, else the dimensions' DIMLFAC) and scales measurements by patching library internals. It also shows them in metric by default: a non-metric header is relabelled as mm, not converted. Recheck lengths, areas and DXF dimension overrides after upgrading `@mlightcad/*`.
- `src/app/viewer/export-png.ts` replaces the library's PNG export, which came out darker than the screen and with 1px lines. It wraps WebGL draw calls to thicken lines, so compare an export with the screen after upgrading `three` or `@mlightcad/*`.
- `Engine.open` waits for the fallback fonts: the library silently drops text in a missing font if it draws first. `src/app/viewer/line-colors.ts` patches dashed lines, which all took one colour per layer. Recheck both after upgrading `@mlightcad/*`.
- `src/app/viewer/font-init.ts` stops every shape in a line type (e.g. BATTING insulation) from reloading all cached fonts, which crashed the tab. Drop it once `@mlightcad/mtext-renderer` shares `ensureInitialized` between callers.
