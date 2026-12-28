import Link from 'next/link';
import type { Metadata } from 'next';
import { channelSummarySchema, openChannelSchema, unreadBadge } from '@chat/shared';
import { redirect } from 'next/navigation';
import { z } from 'zod';

import { apiFetch } from '../../../lib/api';
import { channelTitle } from '../../../lib/channel-title';
import { ActionButton } from '../../../components/action-button';
import { LiveList } from '../../../components/live-list';
import { auth } from '../../../auth';
import { joinChannel } from '../actions';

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

  const caller = { id: user.id, email: user.email, name: user.name };
  const [channels, open] = await Promise.all([
    apiFetch(caller, '/channels', z.array(channelSummarySchema)),
    apiFetch(caller, '/channels/open', z.array(openChannelSchema)),
  ]);

  return (
    <div className="stack">
      <h1 className="panel-title">Channels</h1>
      <LiveList />
      {channels.length === 0 && (
        <p className="lede">
          You are not in any channel yet. Create one, join one, or write to somebody. When a person
          adds you to a channel, it appears here.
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
      <div className="actions">
        <Link className="button" href="/channels/new">
          New channel
        </Link>
        <Link className="button" href="/people">
          Write to somebody
        </Link>
      </div>
      {open.length > 0 && (
        <section className="stack" aria-labelledby="open-channels">
          <h2 className="panel-title" id="open-channels">
            Channels you can join
          </h2>
          <ul className="channel-list">
            {open.map((channel) => (
              <li className="channel-row" key={channel.id}>
                <span className="channel-text">
                  <span className="person-name">{channel.name}</span>
                  <span className="channel-topic">
                    {channel.memberCount} {channel.memberCount === 1 ? 'member' : 'members'}
                    {channel.topic && `. ${channel.topic}`}
                  </span>
                </span>
                <ActionButton action={joinChannel.bind(null, channel.id)}>
                  Join<span className="sr-only"> {channel.name}</span>
                </ActionButton>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
