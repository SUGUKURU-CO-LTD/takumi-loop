import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/unit/**/*.test.ts', 'tests/regression/**/*.test.ts'],
    exclude: ['node_modules', 'dist', '.isolated', '.stryker-tmp'],
    testTimeout: 10000,
  },
});
