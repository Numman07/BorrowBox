import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

// Vitest runs without globals here, so @testing-library/react's
// automatic cleanup does not register itself. Without this, each
// test's rendered page stays in the document and later queries
// find duplicate elements.
afterEach(() => {
  cleanup();
});
