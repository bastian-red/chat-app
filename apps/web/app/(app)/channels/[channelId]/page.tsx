import { channelViewSchema } from '@chat/shared';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { cache } from 'react';

import { ApiError, apiFetch } from '../../../../lib/api';
import { channelTitle } from '../../../../lib/channel-title';
import { Conversation } from '../../../../components/conversation';
import { auth } from '../../../../auth';

/** Once per request: the title and the page read the same channel. */
const loadChannel = cache(async (channelId: string) => {
  const session = await auth();
  // The layout redirects too, but a page renders beside its layout, not after it.
  if (!session?.user) redirect('/login');
  const user = session.user;

  try {
    const view = await apiFetch(
      { id: user.id, email: user.email, name: user.name },
      `/channels/${encodeURIComponent(channelId)}`,
      channelViewSchema,
    );
    return { view, user };
  } catch (error) {
    if (error instanceof ApiError && (error.status === 403 || error.status === 404)) notFound();
    throw error;
  }
});

interface Props {
  params: Promise<{ channelId: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { view } = await loadChannel((await params).channelId);
  return { title: channelTitle(view) };
}

/**
 * One channel.
 *
 * The whole view is fetched on the server and handed to the client component as
 * props, so the first paint carries real messages rather than a spinner that
 * fills in after the socket connects. The socket then takes over: everything
 * after this render arrives as a broadcast.
 *
 * A `FORBIDDEN` from the API becomes a 404 here on purpose. The API already
 * refuses to distinguish "no such channel" from "not a member" -- doing otherwise
 * would leak the existence of every private channel to anybody who could guess an
 * id -- and rendering a 403 page would put that distinction back in the browser.
 */
export default async function ChannelPage({ params }: Props) {
  const { view, user } = await loadChannel((await params).channelId);
  return (
    <Conversation
      // Another channel is another conversation: nothing of this one may stay on screen.
      key={view.id}
      view={view}
      viewer={{ id: user.id, name: user.name, timeZone: user.timeZone }}
    />
  );
}
