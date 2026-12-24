import { defineConfig } from 'vitest/config';

// Gate lane: fast, deterministic, no network and no database.
// Integration tests live in test/ and run under vitest.integration.config.mts.
export default defineConfig({
  // Vitest takes compiler options from the tsconfig that includes a file, and
  // tsconfig.json leaves the tests out, so Nest's decorators are switched on here.
  oxc: { decorator: { legacy: true } },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
});
