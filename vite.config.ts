import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative base so the build can be served from any static host or subfolder.
  base: './',
  server: { host: true },
  // three.js alone is ~600 kB minified; that's expected for this project.
  build: { target: 'es2022', sourcemap: true, chunkSizeWarningLimit: 1000 },
  test: { environment: 'node' },
});
