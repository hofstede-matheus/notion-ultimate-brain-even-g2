import { defineConfig } from 'vitest/config';
import base from './vitest.config';

/**
 * Only the direct unit tests of the files stryker.config.json mutates. Stryker runs every
 * included test once before mutating anything, and the full suite takes minutes there.
 * Adding a file to `mutate`? Add its test here, or its mutants are reported as "no coverage".
 */
export default defineConfig({
  ...base,
  test: {
    ...base.test,
    include: [
      'src/__tests__/glasses/_shared/pagination.test.ts',
      'src/__tests__/glasses/tasks/calendar/month-grid.test.ts',
      'src/__tests__/logging/redact.test.ts',
      'src/__tests__/web/dbSelection.test.ts',
    ],
  },
});
