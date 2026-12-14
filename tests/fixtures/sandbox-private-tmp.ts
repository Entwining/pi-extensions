import * as fs from 'node:fs';
import { join } from 'node:path';
import { mock } from 'bun:test';

// Mocking replaces the export in every binding, this file's included.
const realFs = { ...fs };
export const tmpRequests = { count: 0 };

// A session makes its private directory in /tmp, which a sandbox around the
// test run, such as Pi's own, does not let it write, so the directory goes
// into `root`; the requests are counted for the test of its path length. The
// mock lasts for the whole run, so it takes only the session's prefix.
export function redirectPrivateTmp(root: string) {
  mock.module('node:fs', () => ({
    ...realFs,
    mkdtempSync: (prefix: string, options?: fs.EncodingOption) => {
      if (prefix !== '/tmp/pi-sandbox-') return realFs.mkdtempSync(prefix, options);
      tmpRequests.count++;
      return realFs.mkdtempSync(join(root, 'pi-sandbox-'), options);
    },
  }));
}
