/**
 * What people can do beyond talking in a channel they were seeded into: open one, join one,
 * be added to one, write to somebody, and send a file.
 */
import { CLIENT_EVENTS, SERVER_EVENTS, type MemberChanged, type Message } from '@chat/shared';
import { mintServiceToken } from '@chat/shared/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  AUTH_SECRET,
  connect,
  emit,
  expectOk,
  GATEWAY_1,
  prisma,
  waitFor,
  type Person,
} from './harness';

const API = process.env.API_BASE_URL ?? 'http://localhost:4000';
const run = Date.now().toString(36);

let owner: Person;
let guest: Person;
let stranger: Person;

const newPerson = async (name: string): Promise<Person> => {
  const email = `${name}-${run}@people.test`;
  const { id } = await prisma.user.create({ data: { email, name, passwordHash: 'x' } });
  return { id, email, name, token: mintServiceToken({ id, email, name }, AUTH_SECRET) };
};

beforeAll(async () => {
  owner = await newPerson('Olga');
  guest = await newPerson('Gael');
  stranger = await newPerson('Sofia');
});

afterAll(async () => {
  const ids = [owner, guest, stranger].map(({ id }) => id);
  await prisma.attachment.deleteMany({ where: { uploadedById: { in: ids } } });
  await prisma.channel.deleteMany({ where: { createdById: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
});

async function call(who: Person, path: string, body?: unknown) {
  const response = await fetch(`${API}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      authorization: `Bearer ${who.token}`,
      ...(body instanceof FormData ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: body instanceof FormData ? body : JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, text, body: text.startsWith('<') ? null : safeJson(text) };
}

const safeJson = (text: string): any => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

let made = 0;
const newChannel = async (kind: 'PUBLIC' | 'PRIVATE'): Promise<string> => {
  made += 1;
  const input = { name: `Room ${String(made)}`, slug: `room-${run}-${String(made)}`, kind };
  const answer = await call(owner, '/channels', input);
  expect(answer.status).toBe(201);
  expect(answer.body.role).toBe('OWNER');
  return answer.body.id;
};

describe('public channels', () => {
  it('are listed for whoever is not in them, and nobody hears of a private one', async () => {
    const open = await newChannel('PUBLIC');
    const closed = await newChannel('PRIVATE');
    const listed = async (who: Person): Promise<string[]> =>
      (await call(who, '/channels/open')).body.map(({ id }: { id: string }) => id);

    expect(await listed(guest)).toContain(open);
    expect(await listed(guest)).not.toContain(closed);
    expect(await listed(owner)).not.toContain(open);

    const joined = await call(guest, `/channels/${open}/join`, {});
    expect(joined.body).toMatchObject({ id: open, role: 'MEMBER' });
    expect(await listed(guest)).not.toContain(open);

    const refused = await call(guest, `/channels/${closed}/join`, {});
    const missing = await call(guest, '/channels/no-such-channel/join', {});
    expect(refused).toEqual(missing);
    expect(refused.status).toBe(404);
  });

  it('take somebody once, however many clicks it was', async () => {
    const open = await newChannel('PUBLIC');
    const answers = await Promise.all(
      Array.from({ length: 5 }, () => call(guest, `/channels/${open}/join`, {})),
    );
    expect(answers.map(({ status }) => status)).toEqual([201, 201, 201, 201, 201]);
    expect(await prisma.channelMember.count({ where: { channelId: open } })).toBe(2);
  });
});

describe('adding people', () => {
  it('tells the one who was added, wherever they are, and lets only the owner do it', async () => {
    const closed = await newChannel('PRIVATE');
    const socket = await connect(GATEWAY_1, guest.token);
    const heard = waitFor<MemberChanged>(
      socket,
      SERVER_EVENTS.memberChanged,
      ({ channelId }) => channelId === closed,
    );

    const added = await call(owner, `/channels/${closed}/members`, { userId: guest.id });
    expect(added.status).toBe(201);
    expect((await heard).members.map(({ name }) => name)).toEqual(['Olga', 'Gael']);
    socket.close();

    const byGuest = await call(guest, `/channels/${closed}/members`, { userId: stranger.id });
    expect(byGuest.status).toBe(403);
    const nobody = await call(owner, `/channels/${closed}/members`, { userId: 'gone' });
    expect(nobody).toMatchObject({ status: 404, body: { code: 'NOT_FOUND' } });
  });

  it('refuses a direct message to oneself and to nobody', async () => {
    const self = await call(owner, '/channels/direct', { userId: owner.id });
    expect(self).toMatchObject({ status: 400, body: { code: 'INVALID' } });
    const gone = await call(owner, '/channels/direct', { userId: 'gone' });
    expect(gone).toMatchObject({ status: 404, body: { code: 'NOT_FOUND' } });
  });

  it('finds a person by part of the name or the whole address, never by part of it', async () => {
    const found = async (q: string): Promise<string[]> =>
      (await call(owner, `/auth/directory?q=${encodeURIComponent(q)}`)).body.map(
        ({ id }: { id: string }) => id,
      );
    expect(await found('gae')).toContain(guest.id);
    expect(await found(guest.email.toUpperCase())).toEqual([guest.id]);
    expect(await found(`${run}@people`)).toEqual([]);
  });
});

describe('files on a message', () => {
  const upload = async (who: Person, text: string): Promise<string> => {
    const form = new FormData();
    form.append('file', new Blob([text]), 'notes.txt');
    const answer = await call(who, '/uploads', form);
    expect(answer.status).toBe(201);
    return answer.body.id;
  };
  const send = (who: Person, channelId: string, attachmentIds: string[]) =>
    call(who, `/channels/${channelId}/messages`, {
      channelId,
      clientMessageId: crypto.randomUUID(),
      body: 'with a file',
      attachmentIds,
    });

  it('reach the others through the socket, and only the members can open them', async () => {
    const channelId = await newChannel('PUBLIC');
    await call(guest, `/channels/${channelId}/join`, {});
    const [author, reader] = await Promise.all([
      connect(GATEWAY_1, owner.token),
      connect(GATEWAY_1, guest.token),
    ]);
    const id = await upload(owner, 'the notes');
    const arrived = waitFor<{ message: Message }>(
      reader,
      SERVER_EVENTS.messageNew,
      ({ message }) => message.channelId === channelId,
    );
    expectOk(
      await emit(author, CLIENT_EVENTS.messageSend, {
        channelId,
        clientMessageId: crypto.randomUUID(),
        body: 'here',
        attachmentIds: [id, id],
      }),
      'the send',
    );
    expect((await arrived).message.attachments).toMatchObject([
      { id, filename: 'notes.txt', byteSize: 9, url: `/attachments/${id}` },
    ]);
    author.close();
    reader.close();

    expect((await call(guest, `/attachments/${id}`)).text).toBe('the notes');
    expect((await call(stranger, `/attachments/${id}`)).status).toBe(404);
  });

  it('cannot be taken from somebody else, sent or not', async () => {
    const theirs = await newChannel('PUBLIC');
    await call(guest, `/channels/${theirs}/join`, {});
    const unsent = await upload(owner, 'not sent yet');
    const sent = await upload(owner, 'sent');
    expect((await send(owner, theirs, [sent])).status).toBe(201);

    for (const id of [unsent, sent]) {
      const taken = await send(guest, theirs, [id]);
      expect(taken).toMatchObject({ status: 400, body: { code: 'INVALID' } });
    }
    // Nor used twice by its own author, which would empty the first message.
    expect((await send(owner, theirs, [sent])).status).toBe(400);

    const { body } = await call(owner, `/channels/${theirs}/messages`);
    // The refused sends left no message and used up no number.
    expect(body.messages.map(({ seq }: Message) => seq)).toEqual([1]);
    expect(body.messages[0].attachments).toMatchObject([{ id: sent }]);
  });
});
