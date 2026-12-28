import Link from 'next/link';
import type { Metadata } from 'next';
import { channelSummarySchema, unreadBadge } from '@chat/shared';
import { redirect } from 'next/navigation';
import { z } from 'zod';

import { apiFetch } from '../../../lib/api';
import { channelTitle } from '../../../lib/channel-title';
import { LiveList } from '../../../components/live-list';
import { auth } from '../../../auth';

export const metadata: Metadata = { title: 'Channels' };

/**
 * The sidebar, as a page.
 *
 * `unread` and `unreadMentions` are computed by the API on every read rather than
 * stored, which is why they can be trusted here: storing them would mean two
 * writers for one fact, and every unread-counter bug in every chat product is
 * those two disagreeing.
 *
 * A DM has no name. Its label is whoever else is in it, resolved per reader,
 * because "Ana Ruiz" is the wrong title for Ana's own window.
 */
export default async function ChannelsPage() {
  const session = await auth();
  // The layout redirects too, but a page renders beside its layout, not after it.
  if (!session?.user) redirect('/login');
  const user = session.user;

  const channels = await apiFetch(
    { id: user.id, email: user.email, name: user.name },
    '/channels',
    z.array(channelSummarySchema),
  );

  return (
    <div className="stack">
      <h1 className="panel-title">Channels</h1>
      <LiveList />
      {channels.length === 0 && (
        <p className="lede">
          You are not in any channel yet. The person who looks after a channel can add you, and it
          appears here.
        </p>
      )}
      <ul className="channel-list">
        {channels.map((channel) => {
          const badge = unreadBadge(channel.unread);
          return (
            <li className="channel-row" key={channel.id}>
              <span className="channel-text">
                <Link className="channel-link" href={`/channels/${channel.id}`}>
                  {channelTitle(channel)}
                </Link>
                {channel.topic && <span className="channel-topic">{channel.topic}</span>}
              </span>
              {/* A count and a word, never a tint. Same rule as presence: state
                  is never carried by colour alone. */}
              {badge === null ? null : (
                <span className="unread-badge" aria-label={badge.label}>
                  {badge.text}
                </span>
              )}
              {channel.unreadMentions === 0 ? null : (
                <span
                  className="mention-marker"
                  aria-label={`${String(channel.unreadMentions)} mentioning you`}
                >
                  Mention
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
