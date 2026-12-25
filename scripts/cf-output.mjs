// Lays out the build for `cf deploy --prebuilt`; `cf deploy <directory>` can't include a Worker script.
// The format is `BuildOutputWorkerConfig` in @cloudflare/build-output-utils.
import {cp, mkdir, rm, writeFile} from 'node:fs/promises';

import config from '../cloudflare.config.ts';

const root = new URL('../', import.meta.url);
const output = new URL('.cloudflare/output/', root);
const worker = new URL('v1/workers/default/', output);

await rm(output, {recursive: true, force: true});
await mkdir(worker, {recursive: true});
await cp(new URL('dist/songri-2d/browser/', root), new URL('assets/', worker), {recursive: true});
await cp(new URL('worker/', root), new URL('bundle/', worker), {recursive: true});
await writeFile(
  new URL('worker.config.json', worker),
  JSON.stringify({
    ...config.worker,
    manifest: {type: 'partial', mainModule: 'index.js', modules: {}},
  }),
);
await writeFile(
  new URL('v1/config.json', output),
  JSON.stringify({buildContext: {isPreview: false}}),
);
