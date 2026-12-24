import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * A process that cannot reach its database must exit with a reason. One that starts
 * anyway looks healthy to a container runtime and fails on somebody's first message.
 */
describe('boot without a database', () => {
  it.each(['api', 'realtime'])('%s exits and says why', (app) => {
    const result = spawnSync('node', [join(__dirname, `../../${app}/dist/main.js`)], {
      env: {
        ...process.env,
        PORT: '4999',
        DATABASE_URL: 'postgresql://nobody@127.0.0.1:1/none',
      },
      encoding: 'utf8',
      timeout: 30_000,
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Cannot reach Postgres: DatabaseNotReachable');
  });
});
