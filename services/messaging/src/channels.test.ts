import { describe, expect, it } from 'vitest';

import { joinChannel } from './channels';
import { sendMessage } from './messages';
import { InMemoryMessagingRepository } from './test-repository';

const classify = { isDuplicateClientMessage: () => false, isSeqCollision: () => false };

const withChannels = () =>
  new InMemoryMessagingRepository()
    .seedChannel({ id: 'open', kind: 'PUBLIC', members: [{ userId: 'ana', role: 'OWNER' }] })
    .seedChannel({ id: 'closed', kind: 'PRIVATE', members: [{ userId: 'ana', role: 'OWNER' }] });

describe('joining', () => {
  it('lets anybody into a public channel, as a member, once', async () => {
    const repository = withChannels();
    await joinChannel(repository, { channelId: 'open', userId: 'dana' });
    await joinChannel(repository, { channelId: 'open', userId: 'dana' });
    expect((await repository.member('open', 'dana'))?.role).toBe('MEMBER');
    expect(await repository.members('open')).toHaveLength(2);
  });

  it('keeps the role of somebody who is in it already', async () => {
    const repository = withChannels();
    await joinChannel(repository, { channelId: 'open', userId: 'ana' });
    expect((await repository.member('open', 'ana'))?.role).toBe('OWNER');
  });

  it('answers the same for a private channel and for none at all', async () => {
    const repository = withChannels();
    const refusal = async (channelId: string) =>
      joinChannel(repository, { channelId, userId: 'dana' }).catch((error: unknown) => error);
    expect(await refusal('closed')).toEqual(await refusal('no-such-channel'));
    expect(await refusal('closed')).toMatchObject({ code: 'NOT_FOUND' });
    expect(await repository.member('closed', 'dana')).toBeNull();
  });
});

it('refuses a message whose files are not all there', async () => {
  const repository = withChannels();
  const file = { id: 'f1', filename: 'a.txt', contentType: 'text/plain', byteSize: 1 };
  repository.attachment({ ...file, storageKey: 'k' });
  const send = (attachmentIds: string[]) =>
    sendMessage(
      repository,
      { channelId: 'open', authorId: 'ana', clientMessageId: 'client-1', body: 'x', attachmentIds },
      { classify, attempts: 1 },
    );
  await expect(send(['f1', 'gone'])).rejects.toMatchObject({ code: 'INVALID' });
});
