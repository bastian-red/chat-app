import { CLIENT_EVENTS, SERVER_EVENTS, type Message } from '@chat/shared';
import type { Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  closeAll,
  connect,
  emit,
  expectOk,
  person,
  prisma,
  redisProxy,
  scratchChannel,
  startGateway,
  waitFor,
  type AppProcess,
  type Person,
  type Proxy,
} from './harness';

const health = async (gateway: AppProcess): Promise<number> =>
  (await fetch(`${gateway.url}/health`)).status;

const count = (gateway: AppProcess, text: string): number =>
  gateway.output().split(text).length - 1;

/** Two gateways lose Redis while Ana is on one, Bruno is on the other, and both are talking. */
describe('Redis goes away while the gateways are running', () => {
  let redis: Proxy;
  let gateways: AppProcess[] = [];
  let ana: Person;
  let bruno: Person;
  let anas: Socket;
  let brunos: Socket;
  let channelId: string;
  const extra: Socket[] = [];

  const say = async (body: string): Promise<Message> => {
    const ack = await emit<{ message: Message }>(anas, CLIENT_EVENTS.messageSend, {
      channelId,
      clientMessageId: `outage-${body}-${String(Date.now())}`,
      body,
    });
    return expectOk(ack, `send ${body}`).message;
  };

  beforeAll(async () => {
    ana = await person('ana@chat.test');
    bruno = await person('bruno@chat.test');
    channelId = (await scratchChannel('outage', [ana.id, bruno.id])).id;
    redis = await redisProxy();
    gateways = await Promise.all(
      [4998, 4997].map((port) => startGateway(port, { REDIS_URL: redis.url })),
    );
    anas = await connect(gateways[0]!.url, ana.token);
    brunos = await connect(gateways[1]!.url, bruno.token);
    expectOk(await emit(anas, CLIENT_EVENTS.channelJoin, { channelId }), 'ana joins');
    expectOk(await emit(brunos, CLIENT_EVENTS.channelJoin, { channelId }), 'bruno joins');
  });

  afterAll(async () => {
    closeAll(anas, brunos, ...extra);
    for (const gateway of gateways) gateway.child.kill('SIGKILL');
    await redis.cut();
    await prisma.channel.deleteMany({ where: { id: channelId } });
  });

  it('keeps every gateway up, and tells nobody that a stored message was lost', async () => {
    await redis.cut();
    await vi.waitFor(async () => {
      expect(await Promise.all(gateways.map(health))).toEqual([503, 503]);
    });

    const kept = await say('during the outage');
    const edited = await say('edit me');
    const event = { channelId, messageId: edited.id };
    expectOk(await emit(anas, CLIENT_EVENTS.messageEdit, { ...event, body: 'edited' }), 'edit');
    expectOk(await emit(anas, CLIENT_EVENTS.messageDelete, event), 'delete');
    expectOk(await emit(anas, CLIENT_EVENTS.messageRead, { channelId, seq: kept.seq }), 'read');
    expectOk(await emit(anas, CLIENT_EVENTS.typingStart, { channelId }), 'typing starts');
    expectOk(await emit(anas, CLIENT_EVENTS.typingStop, { channelId }), 'typing stops');

    // Somebody arrives and somebody leaves.
    const late = await connect(gateways[0]!.url, bruno.token);
    extra.push(late);
    expect(
      expectOk(await emit(late, CLIENT_EVENTS.channelJoin, { channelId }), 'late join'),
    ).toEqual({ lastSeq: edited.seq });
    late.close();

    // Bruno's gateway heard nothing. His next heartbeat says what he is missing.
    const ping = await emit(brunos, CLIENT_EVENTS.presencePing, { channelId, activity: 'viewing' });
    expect(expectOk(ping, 'heartbeat')).toEqual({ lastSeq: edited.seq });
    const missed = expectOk(
      await emit<{ messages: Message[] }>(brunos, CLIENT_EVENTS.channelCatchUp, {
        channelId,
        afterSeq: kept.seq - 1,
      }),
      'catch-up',
    );
    expect(missed.messages.map((message) => message.id)).toEqual([kept.id, edited.id]);

    for (const gateway of gateways) {
      expect(gateway.child.exitCode, gateway.output()).toBeNull();
      expect(count(gateway, 'Redis is not answering')).toBe(1);
    }
  });

  it('recovers by itself when Redis returns, and tells every open page to ask again', async () => {
    // Their sockets never closed, so this is the only thing that brings back an edit.
    const told = Promise.all(
      [anas, brunos].map((socket) => waitFor(socket, SERVER_EVENTS.resync, () => true, 20_000)),
    );
    await redis.restore();
    await told;
    await vi.waitFor(
      async () => {
        expect(await Promise.all(gateways.map(health))).toEqual([200, 200]);
      },
      { timeout: 20_000, interval: 250 },
    );

    const arrival = waitFor<{ message: Message }>(
      brunos,
      SERVER_EVENTS.messageNew,
      ({ message }) => message.body === 'after the outage',
    );
    await say('after the outage');
    await arrival;

    for (const gateway of gateways) {
      expect(gateway.output()).not.toMatch(/failed|Error/);
      expect(count(gateway, 'Redis is not answering')).toBe(1);
      expect(count(gateway, 'Redis is back')).toBe(1);
    }
  });

  it('reports a second outage, and still stops cleanly during it', async () => {
    await redis.cut();
    await vi.waitFor(() => {
      for (const gateway of gateways) expect(count(gateway, 'Redis is not answering')).toBe(2);
    });

    for (const gateway of gateways) gateway.child.kill('SIGTERM');

    expect(await Promise.all(gateways.map((gateway) => gateway.exited))).toEqual([0, 0]);
  });
});
