/** @type {import('@stryker-mutator/api/core').PartialStrykerOptions} */
export default {
  plugins: ['@stryker-mutator/vitest-runner'],
  testRunner: 'vitest',
  mutate: [
    'core/engine/status.ts',
    'core/engine/sarif.ts',
    'core/adapters/jp-invoice.ts',
    'core/adapters/jp-pint-xml.ts',
    'core/adapters/jp-issuer.ts',
  ],
  ignorePatterns: ['.isolated', 'reports', 'dist', 'coverage'],
  vitest: {
    configFile: 'vitest.stryker.config.ts',
  },
  reporters: ['clear-text', 'json'],
  jsonReporter: {
    fileName: 'reports/stryker-mutation-report.json',
  },
  concurrency: 2,
  timeoutMS: 10000,
  thresholds: { high: 80, low: 60, break: null },
};
