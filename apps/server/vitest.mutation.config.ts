import { defineConfig } from 'vitest/config';
import base from './vitest.config';

/**
 * Only the direct unit tests of the files stryker.config.json mutates.
 * Adding a file to `mutate`? Add its test here, or its mutants are reported as "no coverage".
 */
export default defineConfig({
  ...base,
  test: {
    ...base.test,
    include: [
      'src/__tests__/filters.test.ts',
      'src/__tests__/tenant.test.ts',
      'src/__tests__/widget-token.test.ts',
    ],
  },
});
