import { CLIENT_EVENTS } from '@chat/shared';
import type { Socket } from 'socket.io-client';
import { afterEach, describe, expect, it } from 'vitest';

import {
  closeAll,
  connect,
  emit,
  expectOk,
  person,
  prisma,
  scratchChannel,
  startGateway,
  type GatewayProcess,
} from './harness';

const JOINS_PER_SOCKET = 50;

/** A deploy stops the gateway while people are joining. That is not a crash. */
describe('stopping the gateway', () => {
  let gateway: GatewayProcess | undefined;
  let sockets: Socket[] = [];

  afterEach(async () => {
    closeAll(...sockets);
    sockets = [];
    gateway?.child.kill('SIGKILL');
    await prisma.channel.deleteMany({ where: { slug: { startsWith: 'it-shutdown-' } } });
  });

  it('finishes the joins in progress and exits with 0', async () => {
    const ana = await person('ana@chat.test');
    const { id: channelId } = await scratchChannel('shutdown', [ana.id]);
    const running = await startGateway(4998);
    gateway = running;

    sockets = await Promise.all(Array.from({ length: 4 }, () => connect(running.url, ana.token)));
    const first = sockets.map((socket) => {
      const answered = emit(socket, CLIENT_EVENTS.channelJoin, { channelId });
      for (let index = 1; index < JOINS_PER_SOCKET; index += 1) {
        socket.emit(CLIENT_EVENTS.channelJoin, { channelId });
      }
      return answered;
    });
    // One answer means the rest have arrived and are still being worked on.
    expectOk(await Promise.race(first), 'join');
    running.child.kill('SIGTERM');

    const code = await running.exited;
    expect(running.output()).not.toMatch(/failed|Error/);
    expect(code).toBe(0);
  });
});
