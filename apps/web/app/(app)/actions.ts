'use server';

import {
  channelNameInputSchema,
  channelTopicSchema,
  channelViewSchema,
  directoryUserSchema,
  memberSchema,
  slugFor,
  type ChannelView,
  type DirectoryUser,
} from '@chat/shared';
import type { TokenUser } from '@chat/shared/server';
import { redirect } from 'next/navigation';
import { z } from 'zod';

import { auth } from '../../auth';
import { ApiError, apiFetch } from '../../lib/api';

/** What the channel form shows after it was sent: a reason, and what was typed. */
export interface ChannelFormState {
  error: string | null;
  field: 'name' | 'topic' | null;
  values: { name: string; topic: string; kind: string };
}

async function caller(): Promise<TokenUser> {
  const session = await auth();
  if (!session?.user) redirect('/login');
  const { id, email, name } = session.user;
  return { id, email, name };
}

/** The API's own sentence when it refused, and a general one when it did not answer. */
function reason(error: unknown): string {
  if (error instanceof ApiError && error.status < 500) return error.message;
  console.error('[web] an action failed', error);
  return 'That did not work. Try again in a moment.';
}

const channelPath = (channelId: string): string => `/channels/${encodeURIComponent(channelId)}`;

export async function createChannel(
  _previous: ChannelFormState,
  form: FormData,
): Promise<ChannelFormState> {
  const text = (name: string): string => String(form.get(name) ?? '').trim();
  const values = { name: text('name'), topic: text('topic'), kind: text('kind') };
  const name = channelNameInputSchema.safeParse(values.name);
  if (!name.success) {
    const tooLong = values.name.length > 80;
    const error = tooLong ? 'A name can have at most 80 characters' : 'A name cannot be blank';
    return { error, field: 'name', values };
  }
  if (!channelTopicSchema.safeParse(values.topic).success) {
    return { error: 'A topic can have at most 200 characters', field: 'topic', values };
  }

  const user = await caller();
  const create = (slug: string): Promise<ChannelView> =>
    apiFetch(user, '/channels', channelViewSchema, {
      method: 'POST',
      body: {
        name: values.name,
        slug,
        kind: values.kind === 'PRIVATE' ? 'PRIVATE' : 'PUBLIC',
        ...(values.topic === '' ? {} : { topic: values.topic }),
      },
    });

  let channel: ChannelView;
  try {
    const slug = slugFor(values.name);
    channel = await create(slug).catch((error: unknown) => {
      if (!(error instanceof ApiError) || error.status !== 409) throw error;
      // The address is taken, maybe by a private channel this person must not hear about.
      // Nobody types addresses here, so another one does as well.
      return create(`${slug}-${crypto.randomUUID().slice(0, 6)}`);
    });
  } catch (error) {
    return { error: reason(error), field: null, values };
  }
  redirect(channelPath(channel.id));
}

/** Resolves to the reason when it was refused. Otherwise the reader is taken to the channel. */
export async function joinChannel(channelId: string): Promise<string> {
  const user = await caller();
  try {
    await apiFetch(user, `${channelPath(channelId)}/join`, channelViewSchema, { method: 'POST' });
  } catch (error) {
    return reason(error);
  }
  redirect(channelPath(channelId));
}

export async function openDirect(userId: string): Promise<string> {
  const user = await caller();
  let channel: ChannelView;
  try {
    channel = await apiFetch(user, '/channels/direct', channelViewSchema, {
      method: 'POST',
      body: { userId },
    });
  } catch (error) {
    return reason(error);
  }
  redirect(channelPath(channel.id));
}

/** Null when the directory cannot be read now. */
export async function findPeople(query: string): Promise<DirectoryUser[] | null> {
  const user = await caller();
  const path = `/auth/directory?q=${encodeURIComponent(query)}`;
  return apiFetch(user, path, z.array(directoryUserSchema)).catch((error: unknown) => {
    reason(error);
    return null;
  });
}

export async function addPerson(channelId: string, userId: string): Promise<string | null> {
  const user = await caller();
  try {
    await apiFetch(user, `${channelPath(channelId)}/members`, z.array(memberSchema), {
      method: 'POST',
      body: { userId },
    });
    return null;
  } catch (error) {
    return reason(error);
  }
}
