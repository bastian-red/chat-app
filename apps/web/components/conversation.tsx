'use client';

/**
 * The conversation: the message list, the composer, and the one socket that feeds
 * both.
 *
 * Four behaviours here are the product rather than the chrome.
 *
 * **The optimistic send.** A `clientMessageId` is generated before the request
 * leaves, the line renders immediately, and `reconcile` replaces it with the
 * stored message when the ack or the broadcast arrives. The id is what makes a
 * retry after a dropped ack return the original row rather than posting twice.
 *
 * **The gap detector.** `contiguousSeq` says how far this client has everything. When
 * a newer seq exists, frames were dropped -- a reconnect, a slow tab -- and it asks for
 * a `channel.catchup` from there. The newest seq comes from the messages, and from the
 * answer to a join and to every heartbeat, because nothing newer may ever arrive after a
 * reconnect, or after a message got lost between two gateways. `complete: false`
 * in the answer means the gap was wider than `CATCHUP_MAX_MESSAGES` and the correct
 * response is a channel reload, not a splice.
 *
 * **Day dividers against the reader's stored zone**, not the browser's. Two people
 * in Madrid and Santiago reading one conversation must each see their own day
 * boundaries, and a browser-derived zone would make the divider move when somebody
 * travels. The E2E suite pins `timezoneId: 'UTC'` precisely so a spec cannot pass
 * by the browser agreeing with the database.
 *
 * **The read marker follows what is on screen.** It only ever moves forward, and
 * the server clamps it; the ack carries what was actually stored, so a stale tab
 * corrects itself rather than un-reading anything. A tab nobody is looking at reads
 * nothing: this page stays open in the background all day.
 *
 * **The reader's place is theirs.** The page opens at the first unread message, earlier
 * messages are added above without moving the text, and a new one scrolls the list only
 * when the reader was already at the end of it.
 */
import {
  CLIENT_EVENTS,
  SERVER_EVENTS,
  can,
  filesOnlyBody,
  formatDay,
  isBlank,
  today,
} from '@chat/shared';
import Link from 'next/link';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type UIEvent,
} from 'react';
import type {
  Changes,
  ChannelView,
  JoinAck,
  MemberChanged,
  Message,
  MessageSendAck,
} from '@chat/shared';

import { loadEarlier } from '../app/(app)/channels/[channelId]/actions';
import { channelTitle } from '../lib/channel-title';
import { AddPeople } from './add-people';
import { Composer } from './composer';
import { MessageRow } from './message-row';
import { PresenceChip } from './presence-chip';
import {
  addPending,
  contiguousSeq,
  discard,
  highestSeq,
  lowestSeq,
  markFailed,
  reconcile,
  refresh,
  replace,
  type Line,
} from '../lib/reconcile';
import type { UploadedFile } from '../lib/upload';
import { useChatSocket } from '../lib/use-chat-socket';

interface Props {
  view: ChannelView;
  viewer: { id: string; name: string; timeZone: string };
}

/** Matches `PRESENCE_HEARTBEAT_SECONDS`: a roster entry expires 25 seconds after the last one. */
const HEARTBEAT_MS = 10_000;

const MOVED_ON = 'This conversation moved on a long way. Reload to catch up.';

/** Who is typing, as the complete set the server sends. */
interface TypingEntry {
  userId: string;
  name: string;
}

export function Conversation({ view, viewer }: Props) {
  const [lines, setLines] = useState<Line[]>(() =>
    view.messages.map((message) => ({ kind: 'stored', message })),
  );
  const [members, setMembers] = useState(view.members);
  const [typing, setTyping] = useState<TypingEntry[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [hasEarlier, setHasEarlier] = useState(view.hasMore);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [newBelow, setNewBelow] = useState(false);
  /** What was unread when the reader arrived. It stays marked while they read it. */
  const [unread, setUnread] = useState({ after: view.lastReadSeq, upTo: view.lastSeq });
  const [elsewhere, setElsewhere] = useState<'new' | 'mention' | null>(null);
  const visible = useVisible();
  const [lastReadSeq, setLastReadSeq] = useState(view.lastReadSeq);
  const [serverSeq, setServerSeq] = useState(view.lastSeq);

  const title = channelTitle(view);
  const socket = useChatSocket(true);
  const listRef = useRef<HTMLOListElement | null>(null);
  const atEnd = useRef(true);
  /** The height of the list before earlier messages were put above it. */
  const heightBefore = useRef<number | null>(null);
  const typingSentAt = useRef(0);

  const linesRef = useRef(lines);
  useEffect(() => {
    linesRef.current = lines;
  }, [lines]);

  // --- socket wiring --------------------------------------------------------

  useEffect(() => {
    if (socket.state !== 'connected') return;

    // Whatever was edited or deleted before this join was never broadcast here, and any
    // message on the page can be one of them.
    const catchUpOnChanges = async (): Promise<void> => {
      let afterSeq = (lowestSeq(linesRef.current) ?? 1) - 1;
      for (;;) {
        const ack = await socket.send<Changes>(CLIENT_EVENTS.channelChanges, {
          channelId: view.id,
          afterSeq,
        });
        const last = ack.ok ? ack.data.messages.at(-1) : undefined;
        if (!ack.ok || !last) return;
        setLines((current) => refresh(current, ack.data.messages));
        if (ack.data.complete) return;
        afterSeq = last.seq;
      }
    };

    const join = (): void => {
      void socket.send<JoinAck>(CLIENT_EVENTS.channelJoin, { channelId: view.id }).then((ack) => {
        if (!ack.ok) return;
        setServerSeq(ack.data.lastSeq);
        void catchUpOnChanges();
      });
    };
    join();
    // The gateways lost each other for a while with this socket still open.
    const offResync = socket.on(SERVER_EVENTS.resync, join);

    const offNew = socket.on(SERVER_EVENTS.messageNew, (payload: { message: Message }) => {
      const { channelId, author, mentions } = payload.message;
      if (channelId !== view.id) {
        // This person's own room carries every channel they are in.
        if (author?.id !== viewer.id) {
          setElsewhere((was) =>
            was === 'mention' || mentions.includes(viewer.id) ? 'mention' : 'new',
          );
        }
        return;
      }
      setLines((current) => reconcile(current, payload.message));
    });
    const offUpdated = socket.on(SERVER_EVENTS.messageUpdated, (payload: { message: Message }) => {
      setLines((current) => replace(current, payload.message));
    });
    const offDeleted = socket.on(SERVER_EVENTS.messageDeleted, (payload: { message: Message }) => {
      setLines((current) => replace(current, payload.message));
    });
    const offTyping = socket.on(
      SERVER_EVENTS.typingChanged,
      (payload: { channelId: string; typing: TypingEntry[] }) => {
        if (payload.channelId !== view.id) return;
        // The complete set, always. Holding a delta is what leaves somebody
        // typing forever after one missed "stopped".
        setTyping(payload.typing.filter((entry) => entry.userId !== viewer.id));
      },
    );
    const offPresence = socket.on(
      SERVER_EVENTS.presenceChanged,
      (payload: { channelId: string; members: { userId: string; state: string }[] }) => {
        if (payload.channelId !== view.id) return;
        setMembers((current) =>
          current.map((member) => {
            const entry = payload.members.find((row) => row.userId === member.userId);
            return entry === undefined
              ? { ...member, presence: 'offline' as const }
              : { ...member, presence: entry.state as typeof member.presence };
          }),
        );
      },
    );

    const offMembers = socket.on(SERVER_EVENTS.memberChanged, (payload: MemberChanged) => {
      if (payload.channelId === view.id) setMembers(payload.members);
    });

    return () => {
      offResync();
      offMembers();
      offNew();
      offUpdated();
      offDeleted();
      offTyping();
      offPresence();
    };
  }, [socket, socket.state, view.id, viewer.id]);

  // --- the heartbeat --------------------------------------------------------

  useEffect(() => {
    if (socket.state !== 'connected') return;

    const timer = setInterval(() => {
      void socket
        .send<JoinAck>(CLIENT_EVENTS.presencePing, { channelId: view.id, activity: 'viewing' })
        .then((ack) => {
          if (ack.ok) setServerSeq(ack.data.lastSeq);
        });
    }, HEARTBEAT_MS);
    return () => {
      clearInterval(timer);
    };
  }, [socket, view.id]);

  // --- the gap detector -----------------------------------------------------

  const contiguous = contiguousSeq(lines);
  const newest = Math.max(highestSeq(lines), serverSeq);

  useEffect(() => {
    if (socket.state !== 'connected' || contiguous >= newest) return;

    void (async () => {
      const ack = await socket.send<{ messages: Message[]; complete: boolean }>(
        CLIENT_EVENTS.channelCatchUp,
        { channelId: view.id, afterSeq: contiguous },
      );
      if (!ack.ok) {
        if (ack.error.code === 'TOO_FAR_BEHIND') {
          // Reload, never splice. Streaming a week of backlog through a socket
          // to a client that renders forty lines of it is how a reconnect storm
          // takes a gateway down.
          setNotice(MOVED_ON);
        }
        return;
      }

      if (!ack.data.complete) {
        setNotice(MOVED_ON);
        return;
      }
      setLines((current) => ack.data.messages.reduce(reconcile, current));
    })();
  }, [contiguous, newest, socket, socket.state, view.id]);

  // --- the read marker ------------------------------------------------------

  // Up to the first hole, not past it: what never arrived has not been read.
  useEffect(() => {
    if (!visible || socket.state !== 'connected' || contiguous <= lastReadSeq) return;

    void (async () => {
      const ack = await socket.send<{ seq: number }>(CLIENT_EVENTS.messageRead, {
        channelId: view.id,
        seq: contiguous,
      });
      // What the server stored, which can be lower than what was asked for. The
      // marker only moves forward, so a stale tab corrects itself here rather
      // than rolling anybody's marker back.
      if (ack.ok) setLastReadSeq(ack.data.seq);
    })();
  }, [contiguous, lastReadSeq, socket, socket.state, view.id, visible]);

  // Back at a tab that was in the background: what arrived meanwhile is what is new.
  const wasVisible = useRef(visible);
  useEffect(() => {
    if (visible && !wasVisible.current && contiguous > lastReadSeq) {
      setUnread({ after: lastReadSeq, upTo: contiguous });
    }
    wasVisible.current = visible;
  }, [contiguous, lastReadSeq, visible]);

  // The tab's title says how much is waiting while nobody is looking at the page.
  const waiting = visible ? 0 : contiguous - lastReadSeq;
  useEffect(() => {
    document.title = `${waiting > 0 ? `(${String(waiting)}) ` : ''}${title} | Chat`;
  }, [title, waiting]);

  // --- the reader's place ---------------------------------------------------

  // The list is scrolled, never the page: `.shell` gives this element the overflow.
  const toEnd = useCallback(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
    setNewBelow(false);
  }, []);

  useLayoutEffect(() => {
    const list = listRef.current!;
    const divider = list.querySelector<HTMLElement>('.unread-divider');
    list.scrollTop = divider ? divider.offsetTop - list.offsetTop : list.scrollHeight;
    atEnd.current = isAtEnd(list);
  }, []);

  const last = lines.at(-1);
  const lastKey = last && rowKey(last);
  const previousLast = useRef(lastKey);
  useLayoutEffect(() => {
    if (lastKey === previousLast.current) return;
    previousLast.current = lastKey;
    // Somebody who scrolled up is reading. Their own message is the exception.
    if (atEnd.current || last?.kind === 'pending') toEnd();
    else if (last?.message.author?.id !== viewer.id) setNewBelow(true);
  }, [last, lastKey, toEnd, viewer.id]);

  useLayoutEffect(() => {
    if (heightBefore.current === null) return;
    listRef.current!.scrollTop += listRef.current!.scrollHeight - heightBefore.current;
    heightBefore.current = null;
  }, [lines]);

  const onScroll = (event: UIEvent<HTMLOListElement>): void => {
    atEnd.current = isAtEnd(event.currentTarget);
    if (atEnd.current) setNewBelow(false);
  };

  const showEarlier = async (): Promise<void> => {
    const before = lowestSeq(lines);
    if (before === null) return;
    setLoadingEarlier(true);
    const page = await loadEarlier(view.id, before).catch(() => null);
    setLoadingEarlier(false);
    if (page === null) {
      setNotice('The earlier messages could not be loaded. Try again in a moment.');
      return;
    }
    setNotice(null);
    setHasEarlier(page.hasMore);
    heightBefore.current = listRef.current!.scrollHeight;
    setLines((current) => page.messages.reduce(reconcile, current));
    // The button may be gone now, and the focus must not go with it.
    listRef.current!.focus({ preventScroll: true });
  };

  // --- sending --------------------------------------------------------------

  /** Safe to repeat: the server answers a second send of one id with the first message. */
  const deliver = useCallback(
    async (clientMessageId: string, body: string, files: readonly UploadedFile[] = []) => {
      const ack = await socket.send<MessageSendAck>(CLIENT_EVENTS.messageSend, {
        channelId: view.id,
        clientMessageId,
        body,
        ...(files.length === 0 ? {} : { attachmentIds: files.map(({ id }) => id) }),
      });
      setLines((current) =>
        ack.ok
          ? reconcile(current, ack.data.message)
          : markFailed(current, clientMessageId, ack.error.message),
      );
    },
    [socket, view.id],
  );

  const send = useCallback(
    (text: string, files: readonly UploadedFile[]) => {
      const body = isBlank(text) ? filesOnlyBody(files.length) : text.trim();

      // Generated before the send and reused by every retry. This is the whole
      // idempotency mechanism: `@@unique([channelId, clientMessageId])` is what
      // makes a retry after a dropped ack return the original row.
      const clientMessageId = crypto.randomUUID();

      setLines((current) =>
        addPending(current, {
          kind: 'pending',
          clientMessageId,
          body,
          files,
          authorId: viewer.id,
          authorName: viewer.name,
          createdAt: new Date().toISOString(),
        }),
      );
      void deliver(clientMessageId, body, files);
    },
    [deliver, viewer.id, viewer.name],
  );

  /** Resolves to the reason when it was refused. The new text arrives as a broadcast. */
  const change = async (event: string, messageId: string, body?: string) => {
    const ack = await socket.send(event, { channelId: view.id, messageId, body });
    return ack.ok ? null : ack.error.message;
  };

  /**
   * Typing, throttled.
   *
   * One event every two seconds rather than one per keystroke. The TTL is five
   * seconds, so two is comfortably inside it, and the alternative is 240 events a
   * minute from one person typing normally, which is the entire per-socket budget
   * spent on an indicator.
   */
  const onDraftChange = useCallback(
    (value: string) => {
      const now = Date.now();
      if (value !== '' && now - typingSentAt.current > 2000) {
        typingSentAt.current = now;
        void socket.send(CLIENT_EVENTS.typingStart, { channelId: view.id });
      }
      if (value === '') {
        typingSentAt.current = 0;
        void socket.send(CLIENT_EVENTS.typingStop, { channelId: view.id });
      }
    },
    [socket, view.id],
  );

  // --- rendering ------------------------------------------------------------

  const rows = useMemo(() => withDividers(lines, viewer, unread), [lines, viewer, unread]);

  return (
    <div className="conversation">
      <header className="conversation-header">
        <h1 className="conversation-title">{title}</h1>
        {view.topic === null ? null : <p className="conversation-topic">{view.topic}</p>}
        <ul className="roster" aria-label="Members">
          {members.map((member) => (
            <li className="roster-row" key={member.userId}>
              <span className="roster-name">{member.name}</span>
              <PresenceChip name={member.name} state={member.presence} />
            </li>
          ))}
        </ul>
        {view.kind !== 'DM' && can(view.role, 'channel.manageMembers') && (
          <AddPeople channelId={view.id} memberIds={members.map(({ userId }) => userId)} />
        )}
      </header>

      {/*
        A live region, so a screen-reader user is told the connection dropped.
        `polite` rather than `assertive`: it must not interrupt somebody
        mid-sentence, and a reconnect that resolves in a second should not
        announce twice.
      */}
      <p className="connection" role="status" data-state={socket.state}>
        {socket.state === 'connected' ? 'Live' : 'Reconnecting'}
      </p>

      {elsewhere && (
        <p className="elsewhere" role="status">
          <Link href="/channels">
            {elsewhere === 'mention'
              ? 'Somebody mentioned you in another channel'
              : 'New messages in another channel'}
          </Link>
        </p>
      )}

      {notice === null ? null : (
        <p className="notice" role="alert">
          {notice}
          {notice === MOVED_ON && (
            <button
              className="button button-small"
              type="button"
              onClick={() => {
                window.location.reload();
              }}
            >
              Reload
            </button>
          )}
        </p>
      )}

      {/*
        `tabIndex={0}` on a scrollable region, and it is not decoration.
        A region that scrolls but cannot be focused is unreachable to anybody
        driving the page from the keyboard: there is no way to put the caret
        inside it, so there is no way to page through the conversation without a
        mouse. axe reports it as `scrollable-region-focusable`, impact serious,
        and it is a WCAG 2.1.1 failure.
        It appeared the moment `.shell` stopped letting the page scroll and made
        this element the scroll container instead, which is why the fix and the
        layout change belong together.
        The `aria-label` is what stops the focusable element being an unnamed
        stop in the tab order.
      */}
      <div className="messages-frame">
        <ol
          className="messages"
          aria-label="Conversation"
          tabIndex={0}
          ref={listRef}
          onScroll={onScroll}
        >
          {hasEarlier && (
            <li className="earlier">
              <button
                className="button button-small"
                type="button"
                disabled={loadingEarlier}
                onClick={() => void showEarlier()}
              >
                {loadingEarlier ? 'Loading' : 'Show earlier messages'}
              </button>
            </li>
          )}
          {rows.length === 0 && (
            <li className="empty">Nothing here yet. Write the first message.</li>
          )}
          {rows.map((row) =>
            row.kind === 'divider' ? (
              <li className="day-divider" key={`day-${row.label}`}>
                {row.label}
              </li>
            ) : row.kind === 'unread' ? (
              <li className="unread-divider" key="unread">
                New messages
              </li>
            ) : (
              <MessageRow
                key={rowKey(row.line)}
                line={row.line}
                viewer={viewer}
                role={view.role}
                onRetry={(line) => {
                  setLines((current) => markFailed(current, line.clientMessageId, undefined));
                  void deliver(line.clientMessageId, line.body, line.files);
                }}
                onDiscard={(line) => {
                  setLines((current) => discard(current, line.clientMessageId));
                }}
                onEdit={(id, body) => change(CLIENT_EVENTS.messageEdit, id, body)}
                onDelete={(id) => change(CLIENT_EVENTS.messageDelete, id)}
              />
            ),
          )}
        </ol>
        {newBelow && (
          <button className="button button-small new-below" type="button" onClick={toEnd}>
            New messages below
          </button>
        )}
      </div>

      {/*
        The typing indicator carries names, not a count. "Somebody is typing" is
        the version that tells a reader nothing they can act on.
      */}
      <p className="typing" role="status">
        {/*
          An empty string, not a spacer character. `.typing` reserves the line
          with `min-height`, so nothing has to be rendered to hold it open, and
          the no-break space that was here originally is exactly what
          `scripts/invisible-chars.mjs` exists to refuse: it is
          indistinguishable from a plain space in every editor and every diff.
        */}
        {typing.length === 0
          ? ''
          : `${typing.map((entry) => entry.name).join(', ')} ${typing.length === 1 ? 'is' : 'are'} typing`}
      </p>

      <Composer onChange={onDraftChange} onSend={send} />
    </div>
  );
}

type Row =
  { kind: 'divider'; label: string } | { kind: 'unread' } | { kind: 'message'; line: Line };

/**
 * Interleave day dividers and the unread marker into the list.
 *
 * The day is computed **in the reader's stored zone**, not the browser's. A
 * conversation open on a laptop in Madrid and a phone in Santiago must put the
 * dividers where each reader's calendar says, and deriving the zone from the
 * browser would move them when somebody travels.
 */
function withDividers(
  lines: readonly Line[],
  { id, timeZone }: Props['viewer'],
  unread: { after: number; upTo: number },
): Row[] {
  const rows: Row[] = [];
  let previousDay: string | null = null;
  let unreadPlaced = false;

  for (const line of lines) {
    if (line.kind === 'stored') {
      // `today(instant, zone)` is "which calendar day is this instant, there".
      // The reader's stored zone, never the browser's: two people in Madrid and
      // Santiago must each see their own day boundaries, and a browser-derived
      // zone would move the dividers when somebody travels.
      const day = today(new Date(line.message.createdAt), timeZone);
      if (day !== previousDay) {
        rows.push({ kind: 'divider', label: formatDay(day, 'en-GB') });
        previousDay = day;
      }
      // Nothing read at all is a new member, and to them everything is new.
      const { seq, author } = line.message;
      if (
        !unreadPlaced &&
        unread.after > 0 &&
        seq > unread.after &&
        seq <= unread.upTo &&
        author?.id !== id
      ) {
        rows.push({ kind: 'unread' });
        unreadPlaced = true;
      }
    }
    rows.push({ kind: 'message', line });
  }

  return rows;
}

const rowKey = (line: Line): string =>
  line.kind === 'stored' ? line.message.id : `pending-${line.clientMessageId}`;

/** Within a line or two of the end counts as being there. */
const isAtEnd = (list: HTMLElement): boolean =>
  list.scrollHeight - list.scrollTop - list.clientHeight < 80;

/** Whether this tab is the one on screen. */
function useVisible(): boolean {
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const update = (): void => {
      setVisible(document.visibilityState === 'visible');
    };
    update();
    document.addEventListener('visibilitychange', update);
    return () => {
      document.removeEventListener('visibilitychange', update);
    };
  }, []);
  return visible;
}
