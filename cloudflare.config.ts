import {defineConfig} from 'cf/config';

export default defineConfig({
  worker: {
    name: 'songri-2d',
    compatibilityDate: '2026-03-12',
    workersDev: false,
    domains: ['2d.songri.com'],
  },
});
