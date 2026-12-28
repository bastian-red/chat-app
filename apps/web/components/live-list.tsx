'use client';

import { SERVER_EVENTS } from '@chat/shared';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

import { useChatSocket } from '../lib/use-chat-socket';

/**
 * Keeps the counts on the channel list right while it is open.
 *
 * The server computes them, so a new message only says when to ask again. The same goes for
 * a reconnect, after which nobody can say what was missed.
 */
export function LiveList(): null {
  const router = useRouter();
  const { state, on } = useChatSocket(true);

  useEffect(() => {
    if (state !== 'connected') return;
    router.refresh();
    let timer: ReturnType<typeof setTimeout> | undefined;
    // One refresh for a burst of messages.
    const refreshSoon = () => {
      timer ??= setTimeout(() => {
        timer = undefined;
        router.refresh();
      }, 500);
    };
    const offs = [
      on(SERVER_EVENTS.messageNew, refreshSoon),
      // Somebody added this person to a channel, or wrote to them for the first time.
      on(SERVER_EVENTS.memberChanged, refreshSoon),
      on(SERVER_EVENTS.resync, refreshSoon),
    ];
    return () => {
      clearTimeout(timer);
      for (const off of offs) off();
    };
  }, [on, router, state]);

  return null;
}
