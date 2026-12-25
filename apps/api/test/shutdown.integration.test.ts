import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';
import { CLIENT_EVENTS } from '@chat/shared';
import type { Socket } from 'socket.io-client';
import { afterEach, describe, expect, it } from 'vitest';

import { closeAll, connect, emit, expectOk, person, prisma, scratchChannel } from './harness';

const PORT = 4998;
const JOINS_PER_SOCKET = 50;

/** A deploy stops the gateway while people are joining. That is not a crash. */
describe('stopping the gateway', () => {
  let gateway: ChildProcess | undefined;
  let sockets: Socket[] = [];

  afterEach(async () => {
    closeAll(...sockets);
    sockets = [];
    gateway?.kill('SIGKILL');
    await prisma.channel.deleteMany({ where: { slug: { startsWith: 'it-shutdown-' } } });
  });

  it('finishes the joins in progress and exits with 0', async () => {
    const ana = await person('ana@chat.test');
    const { id: channelId } = await scratchChannel('shutdown', [ana.id]);

    let output = '';
    const child = spawn('node', [join(__dirname, '../../realtime/dist/main.js')], {
      env: { ...process.env, PORT: String(PORT) },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    gateway = child;
    const listening = new Promise<void>((resolve) => {
      const read = (chunk: Buffer): void => {
        output += chunk.toString();
        if (output.includes('listening on')) resolve();
      };
      child.stdout.on('data', read);
      child.stderr.on('data', read);
    });
    const exited = once(child, 'exit');
    await listening;

    sockets = await Promise.all(
      Array.from({ length: 4 }, () => connect(`http://localhost:${String(PORT)}`, ana.token)),
    );
    const first = sockets.map((socket) => {
      const answered = emit(socket, CLIENT_EVENTS.channelJoin, { channelId });
      for (let index = 1; index < JOINS_PER_SOCKET; index += 1) {
        socket.emit(CLIENT_EVENTS.channelJoin, { channelId });
      }
      return answered;
    });
    // One answer means the rest have arrived and are still being worked on.
    expectOk(await Promise.race(first), 'join');
    child.kill('SIGTERM');

    const [code] = (await exited) as [number | null];
    expect(output).not.toMatch(/failed|Error/);
    expect(code).toBe(0);
  });
});
