'use client';

import { canActOnMessage, formatTimeOfDay, isBlank, type ChannelRole } from '@chat/shared';
import { useEffect, useRef, useState } from 'react';

import { AttachmentList } from './attachment-list';
import type { Line, PendingMessage } from '../lib/reconcile';

interface Props {
  line: Line;
  viewer: { id: string; timeZone: string };
  role: ChannelRole;
  onRetry: (line: PendingMessage) => void;
  onDiscard: (line: PendingMessage) => void;
  /** Both resolve to the reason when the server refused, and to null when it did not. */
  onEdit: (messageId: string, body: string) => Promise<string | null>;
  onDelete: (messageId: string) => Promise<string | null>;
}

export function MessageRow({ line, onRetry, onDiscard, ...rest }: Props) {
  if (line.kind === 'stored') return <StoredRow message={line.message} {...rest} />;

  return (
    <li className="message message-pending" data-failed={line.failed ? 'true' : undefined}>
      <span className="message-author">{line.authorName}</span>
      <span className="message-body">
        {line.body}
        {line.files?.map(({ id, filename }) => (
          <span className="attachment-pending" key={id}>
            {filename}
          </span>
        ))}
      </span>
      {/* A word, not a spinner: "sending" and "not sent" have to be tellable
          apart without colour and without motion. */}
      {line.failed === undefined ? (
        <span className="message-state">Sending</span>
      ) : (
        <span className="message-actions">
          <span className="message-state" role="alert">
            Not sent. {line.failed}
          </span>
          <button className="text-button" type="button" onClick={() => onRetry(line)}>
            Try again
          </button>
          <button className="text-button" type="button" onClick={() => onDiscard(line)}>
            Discard
          </button>
        </span>
      )}
    </li>
  );
}

function StoredRow({
  message,
  viewer,
  role,
  onEdit,
  onDelete,
}: Omit<Props, 'line' | 'onRetry' | 'onDiscard'> & {
  message: Extract<Line, { kind: 'stored' }>['message'];
}) {
  const [mode, setMode] = useState<'read' | 'edit' | 'delete'>('read');
  const [error, setError] = useState<string | null>(null);
  const actions = useRef<HTMLSpanElement>(null);
  const wasReading = useRef(true);

  // The form or the question took the focus. It goes back to the buttons that opened them.
  useEffect(() => {
    if (mode === 'read' && !wasReading.current) actions.current?.querySelector('button')?.focus();
    wasReading.current = mode === 'read';
  }, [mode]);

  const deleted = message.deletedAt !== null;
  const time = formatTimeOfDay(new Date(message.createdAt), viewer.timeZone);
  const mine = message.author?.id === viewer.id;
  const mentioned = !deleted && message.mentions.includes(viewer.id);
  const canDelete = canActOnMessage(role, 'delete', viewer.id, message.author?.id ?? null);

  const run = async (work: Promise<string | null>): Promise<void> => {
    const refused = await work;
    setError(refused);
    if (refused === null) setMode('read');
  };

  return (
    <li
      className="message"
      data-deleted={deleted ? 'true' : undefined}
      onKeyDown={(event) => {
        if (event.key === 'Escape') setMode('read');
      }}
    >
      <span className="message-author">{message.author?.name ?? 'Deleted account'}</span>
      <time className="message-time mono" dateTime={message.createdAt}>
        {time}
      </time>
      {mode === 'edit' && !deleted ? (
        <form
          className="message-edit"
          onSubmit={(event) => {
            event.preventDefault();
            const body = String(new FormData(event.currentTarget).get('body')).trim();
            if (isBlank(body)) setError('A message needs something in it.');
            else void run(body === message.body ? Promise.resolve(null) : onEdit(message.id, body));
          }}
        >
          <input
            className="composer-input"
            name="body"
            aria-label="Correct the text"
            defaultValue={message.body}
            maxLength={4000}
            autoComplete="off"
            autoFocus
          />
          <button className="text-button" type="submit">
            Save
          </button>
          <button className="text-button" type="button" onClick={() => setMode('read')}>
            Cancel
          </button>
        </form>
      ) : (
        <div className="message-body">
          {deleted ? 'This message was deleted' : message.body}
          <AttachmentList attachments={message.attachments} />
        </div>
      )}
      {mentioned && <span className="mention-marker">Mentions you</span>}
      {/* "edited" as a word rather than a tint. Same rule as presence: state is
          never carried by colour alone. */}
      {message.editedAt === null || deleted ? null : <span className="message-state">edited</span>}

      {deleted || mode === 'edit' ? null : mode === 'delete' ? (
        <span className="message-actions" role="group" aria-label="Delete this message?">
          <span>Delete this message for everyone?</span>
          <button
            className="text-button"
            type="button"
            onClick={() => void run(onDelete(message.id))}
          >
            Yes, delete
          </button>
          <button className="text-button" type="button" autoFocus onClick={() => setMode('read')}>
            Keep
          </button>
        </span>
      ) : mine || canDelete ? (
        <span className="message-actions message-tools" ref={actions}>
          {mine && (
            <button className="text-button" type="button" onClick={() => setMode('edit')}>
              Edit<span className="sr-only"> what you wrote at {time}</span>
            </button>
          )}
          <button className="text-button" type="button" onClick={() => setMode('delete')}>
            Delete
            <span className="sr-only">
              {' '}
              what {mine ? 'you' : (message.author?.name ?? 'a deleted account')} wrote at {time}
            </span>
          </button>
        </span>
      ) : null}
      {error !== null && (
        <span className="message-state message-error" role="alert">
          {error}
        </span>
      )}
    </li>
  );
}
