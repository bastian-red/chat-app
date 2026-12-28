/**
 * Recognising a Postgres violation, wherever Prisma puts it.
 *
 * The predicates in `index.ts` are what every `catch` in the write path branches
 * on, and getting one wrong is not a loud failure. A duplicate `clientMessageId`
 * the classifier does not recognise becomes a 500 on somebody's second attempt to
 * send one message; a seq collision it does not recognise becomes a message that
 * vanishes instead of a retry that succeeds.
 *
 * Prisma's own code depends on how the write was made: `P2002` or `P2003` from the
 * typed client, `P2039` for a CHECK, `P2010` for raw SQL. The Postgres error is in
 * the same place under all of them, and that is what the predicates read.
 *
 * The fixtures are real error objects: each constraint was tripped against a real
 * Postgres and the fields the predicates read were copied here.
 */
import { describe, expect, it } from 'vitest';

import {
  CHANNEL_DM_KEY_UNIQUE,
  MESSAGE_CLIENT_ID_UNIQUE,
  MESSAGE_SEQ_UNIQUE,
  isCheckViolation,
  isConflict,
  isDuplicateClientMessage,
  isDuplicateDmKey,
  isForeignKeyViolation,
  isNotFound,
  isSeqCollision,
  isUnavailable,
  isUniqueViolation,
  pingDatabase,
  prismaOptions,
  PrismaClient,
} from './index';

const prismaError = (code: string, originalCode: string, originalMessage: string) => ({
  code,
  message: 'Invalid `prisma.model.create()` invocation',
  meta: { driverAdapterError: { cause: { originalCode, originalMessage } } },
});

const unique = (code: string, index: string) =>
  prismaError(code, '23505', `duplicate key value violates unique constraint "${index}"`);

const check = (code: string, table: string, constraint: string) =>
  prismaError(
    code,
    '23514',
    `new row for relation "${table}" violates check constraint "${constraint}"`,
  );

const TYPED_SEQ_COLLISION = unique('P2002', 'messages_channel_id_seq_key');
const RAW_SEQ_COLLISION = unique('P2010', 'messages_channel_id_seq_key');
const TYPED_CLIENT_ID_DUPLICATE = unique('P2002', 'messages_channel_id_client_message_id_key');
const TYPED_DM_KEY_DUPLICATE = unique('P2002', 'channels_dm_key_key');
const TYPED_MEMBER_DUPLICATE = unique('P2002', 'channel_members_pkey');
const SECOND_OWNER = unique('P2002', 'channel_members_one_owner_per_channel');
const TYPED_BLANK_BODY = check('P2039', 'messages', 'messages_body_not_blank');
const RAW_NEGATIVE_MARKER = check(
  'P2010',
  'channel_members',
  'channel_members_last_read_not_negative',
);

describe('a sequence collision is recognised however it arrives', () => {
  it('recognises it from the typed client', () => {
    expect(isSeqCollision(TYPED_SEQ_COLLISION)).toBe(true);
  });

  it('recognises it from raw SQL', () => {
    // The form the allocator's own `UPDATE ... RETURNING` produces, which is the
    // one path in this project that does not go through the typed client.
    expect(isSeqCollision(RAW_SEQ_COLLISION)).toBe(true);
  });

  it('does not mistake a resent client id for a seq collision', () => {
    // The distinction the send path's retry loop depends on. Retrying a seq
    // collision is correct: the allocator re-reads and takes the next number.
    // Retrying a duplicate client id is wrong in the opposite direction -- that
    // one is the answer, and the caller reads the stored message back instead of
    // writing a second one.
    expect(isSeqCollision(TYPED_CLIENT_ID_DUPLICATE)).toBe(false);
  });

  it('does not mistake a second membership row for a seq collision', () => {
    expect(isSeqCollision(TYPED_MEMBER_DUPLICATE)).toBe(false);
  });
});

describe('a resend is recognised as a resend', () => {
  it('recognises the typed form', () => {
    expect(isDuplicateClientMessage(TYPED_CLIENT_ID_DUPLICATE)).toBe(true);
  });

  it('does not fire on a seq collision', () => {
    expect(isDuplicateClientMessage(TYPED_SEQ_COLLISION)).toBe(false);
  });
});

describe('a DM race is recognised as a DM race', () => {
  it('recognises the typed form', () => {
    // Not an error at the boundary: the loser reads the winner's channel back and
    // both people end up in one conversation. Answering 409 would present as
    // "could not open conversation" for whichever of them clicked second.
    expect(isDuplicateDmKey(TYPED_DM_KEY_DUPLICATE)).toBe(true);
  });

  it('does not fire on any other unique violation', () => {
    expect(isDuplicateDmKey(TYPED_SEQ_COLLISION)).toBe(false);
    expect(isDuplicateDmKey(TYPED_MEMBER_DUPLICATE)).toBe(false);
  });
});

describe('constraint names are matched, never the wording around them', () => {
  it('matches a named unique constraint', () => {
    expect(isUniqueViolation(RAW_SEQ_COLLISION, MESSAGE_SEQ_UNIQUE)).toBe(true);
    expect(isUniqueViolation(RAW_SEQ_COLLISION, MESSAGE_CLIENT_ID_UNIQUE)).toBe(false);
    expect(isUniqueViolation(TYPED_DM_KEY_DUPLICATE, CHANNEL_DM_KEY_UNIQUE)).toBe(true);
  });

  it('recognises the partial one-owner index', () => {
    // Prisma cannot express "at most one row per channel where role = OWNER", so
    // this index exists only in the invariants migration.
    expect(isUniqueViolation(SECOND_OWNER, 'channel_members_one_owner_per_channel')).toBe(true);
  });

  it('recognises a CHECK violation from the typed client and from raw SQL', () => {
    expect(isCheckViolation(TYPED_BLANK_BODY, 'messages_body_not_blank')).toBe(true);
    expect(isCheckViolation(RAW_NEGATIVE_MARKER, 'channel_members_last_read_not_negative')).toBe(
      true,
    );
    expect(isCheckViolation(RAW_NEGATIVE_MARKER, 'messages_body_not_blank')).toBe(false);
  });

  it('does not treat a CHECK violation as a unique violation', () => {
    expect(isUniqueViolation(TYPED_BLANK_BODY)).toBe(false);
    expect(isUniqueViolation(RAW_NEGATIVE_MARKER)).toBe(false);
  });

  it('recognises a foreign key violation', () => {
    expect(
      isForeignKeyViolation(
        prismaError(
          'P2003',
          '23503',
          'insert or update on table "messages" violates foreign key constraint "messages_author_id_fkey"',
        ),
        'messages_author_id_fkey',
      ),
    ).toBe(true);
  });

  it('recognises a missing row', () => {
    expect(
      isNotFound({ code: 'P2025', message: 'An operation failed because it depends on...' }),
    ).toBe(true);
    expect(isNotFound(RAW_SEQ_COLLISION)).toBe(false);
  });

  it('treats every unique violation as a conflict, and nothing else', () => {
    // The HTTP boundary reads this: a conflict is a 409 the user can act on, a
    // malformed request is a 400. Collapsing them into a 500 is how a second
    // person joining a channel becomes a support ticket.
    expect(isConflict(TYPED_SEQ_COLLISION)).toBe(true);
    expect(isConflict(TYPED_MEMBER_DUPLICATE)).toBe(true);
    expect(isConflict(TYPED_BLANK_BODY)).toBe(false);
  });
});

describe('nothing here throws on a value that is not an error', () => {
  it.each([[null], [undefined], ['a string'], [42], [[]], [{}]])('survives %j', (value) => {
    // These predicates run inside catch blocks. A guard that throws while
    // classifying replaces a recoverable collision with an unhandled rejection,
    // which on the gateway takes every socket on the replica down with it.
    expect(() => isUniqueViolation(value)).not.toThrow();
    expect(isUniqueViolation(value)).toBe(false);
    expect(isSeqCollision(value)).toBe(false);
    expect(isDuplicateClientMessage(value)).toBe(false);
    expect(isDuplicateDmKey(value)).toBe(false);
    expect(isCheckViolation(value)).toBe(false);
    expect(isNotFound(value)).toBe(false);
    expect(isConflict(value)).toBe(false);
  });
});

describe('isUnavailable', () => {
  const adapter = (kind: string) => ({
    code: 'P2010',
    message: 'x',
    meta: { driverAdapterError: { cause: { kind } } },
  });

  it.each([
    adapter('DatabaseNotReachable'),
    adapter('ConnectionClosed'),
    prismaError('P2010', '57P01', 'terminating connection due to administrator command'),
    new Error('Connection terminated unexpectedly'),
    new Error('Connection terminated due to connection timeout'),
    Object.assign(new Error('connect'), { code: 'ECONNREFUSED' }),
  ])('knows that Postgres is away: %o', (error) => {
    expect(isUnavailable(error)).toBe(true);
  });

  it.each([TYPED_SEQ_COLLISION, TYPED_BLANK_BODY, new Error('boom'), null, {}])(
    'leaves %o alone',
    (error) => {
      expect(isUnavailable(error)).toBe(false);
    },
  );
});

describe('pingDatabase', () => {
  it('fails, and says why, when nothing is listening', async () => {
    // `$connect()` resolves here: the driver opens no connection until a query needs one.
    const prisma = new PrismaClient(prismaOptions('postgresql://nobody@127.0.0.1:1/none'));
    await expect(pingDatabase(prisma)).rejects.toThrow(
      'Cannot reach Postgres: DatabaseNotReachable',
    );
  });
});
