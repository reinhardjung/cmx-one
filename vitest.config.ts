import { defineConfig } from 'vitest/config';

export default defineConfig({
  define: { __CMX_ADAPTER__: JSON.stringify('mock'), __CMX_VERSION__: JSON.stringify('test') },
  test: {
    include: ['tests/unit/**/*.test.ts', 'tests/unit/**/*.test.tsx'],
    environment: 'jsdom',
    setupFiles: ['tests/unit/setup.ts'],
  },
});
