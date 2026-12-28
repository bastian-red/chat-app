import { PrismaPg } from '@prisma/adapter-pg';
import type { PrismaClient } from './generated/client';

export * from './generated/client';

/** How long a query waits for a free connection, or for Postgres to answer at all. */
const CONNECTION_TIMEOUT_MS = 10_000;

/**
 * What every PrismaClient in this repo is constructed with.
 *
 * The `pg` driver ignores `schema` and `connection_limit` in the URL, which Prisma's
 * own engine used to read, and waits for a connection forever by default.
 */
export function prismaOptions(url = process.env.DATABASE_URL): { adapter: PrismaPg } {
  if (!url) throw new Error('DATABASE_URL is not set');
  const params = new URL(url).searchParams;
  const limit = Number(params.get('connection_limit'));
  return {
    adapter: new PrismaPg(
      {
        connectionString: url,
        connectionTimeoutMillis: CONNECTION_TIMEOUT_MS,
        // The adapter drops time zone offsets, so the session has to be in UTC.
        options: '-c TimeZone=UTC',
        ...(limit > 0 && { max: limit }),
      },
      { schema: params.get('schema') ?? undefined },
    ),
  };
}

/**
 * Prove Postgres answers, or throw a sentence that says why.
 *
 * `$connect()` does not do this any more: with the `pg` driver it creates a pool and
 * opens nothing, so it succeeds against a database that is not there. And a refused
 * connection arrives as an error with an empty message and only a code.
 */
export async function pingDatabase(prisma: Pick<PrismaClient, '$queryRaw'>): Promise<void> {
  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch (err) {
    const { code, meta } = err as {
      code?: string;
      meta?: { driverAdapterError?: { cause?: { originalMessage?: string; kind?: string } } };
    };
    const cause = meta?.driverAdapterError?.cause;
    throw new Error(
      `Cannot reach Postgres: ${cause?.originalMessage ?? cause?.kind ?? code ?? String(err)}`,
      { cause: err },
    );
  }
}

/** The codes the services branch on: Prisma's own, and Postgres SQLSTATEs. */
export const PRISMA_NOT_FOUND = 'P2025';
export const PG_UNIQUE_VIOLATION = '23505';
export const PG_FOREIGN_KEY_VIOLATION = '23503';
export const PG_CHECK_VIOLATION = '23514';

/**
 * Names of the invariants declared in `20260811090000_chat_invariants` and by
 * Prisma's own `@@unique` attributes.
 *
 * Code that catches a constraint violation looks for these, not for the wording
 * around them. Postgres messages are localised and reworded between versions; the
 * quoted constraint name is the part that does not change.
 *
 * Three of these are load-bearing rather than defensive:
 *
 * - `MESSAGE_SEQ_UNIQUE` is what makes a duplicated sequence number
 *   *observable*. Without it two messages silently share a seq, the order of the
 *   conversation becomes whatever the query planner produced, and every client's
 *   gap detector sees a hole that will never fill.
 * - `MESSAGE_CLIENT_ID_UNIQUE` is the idempotency of a resend. It is caught, not
 *   avoided: checking first and inserting second is a race, and this is the same
 *   check done atomically by the index.
 * - `CHANNEL_DM_KEY_UNIQUE` is how two people who open a DM with each other at
 *   the same instant end up in one conversation instead of two.
 */
export const MESSAGE_SEQ_UNIQUE = 'messages_channel_id_seq_key';
export const MESSAGE_CLIENT_ID_UNIQUE = 'messages_channel_id_client_message_id_key';
export const CHANNEL_DM_KEY_UNIQUE = 'channels_dm_key_key';
export const CHANNEL_SLUG_UNIQUE = 'channels_slug_key';
export const CHANNEL_SEQ_POSITIVE = 'messages_seq_positive';
export const CHANNEL_NEXT_SEQ_POSITIVE = 'channels_next_seq_positive';
export const CHANNEL_DM_SHAPE = 'channels_dm_shape';
export const CHANNEL_NAMED_SHAPE = 'channels_named_shape';
export const MEMBER_LAST_READ_NOT_NEGATIVE = 'channel_members_last_read_not_negative';
export const CHANNEL_ONE_OWNER = 'channel_members_one_owner_per_channel';
export const ATTACHMENT_SIZE_POSITIVE = 'attachments_byte_size_positive';
export const USER_EMAIL_UNIQUE = 'users_email_key';

/**
 * The Postgres error behind a Prisma one.
 *
 * Prisma reports its own code (`P2002` for a unique violation, `P2010` for raw SQL)
 * and keeps the driver's error under `meta`. For this app a guard that reads the wrong
 * one turns the ordinary retry after a dropped ack into a 500.
 */
function pgError(err: unknown): { code?: string; kind?: string; message: string } {
  const e = err as {
    code?: string;
    message?: string;
    meta?: {
      driverAdapterError?: {
        cause?: { originalCode?: string; originalMessage?: string; kind?: string };
      };
    };
  } | null;
  const driver = e?.meta?.driverAdapterError?.cause;
  return {
    code: driver?.originalCode ?? e?.code,
    kind: driver?.kind,
    message: driver?.originalMessage ?? e?.message ?? '',
  };
}

function violates(err: unknown, sqlState: string, constraint = ''): boolean {
  const e = pgError(err);
  return e.code === sqlState && e.message.includes(constraint);
}

export function isUniqueViolation(err: unknown, constraint?: string): boolean {
  return violates(err, PG_UNIQUE_VIOLATION, constraint);
}

export function isForeignKeyViolation(err: unknown, constraint?: string): boolean {
  return violates(err, PG_FOREIGN_KEY_VIOLATION, constraint);
}

export function isCheckViolation(err: unknown, constraint?: string): boolean {
  return violates(err, PG_CHECK_VIOLATION, constraint);
}

/** A write that expected an existing row and did not find one. */
export function isNotFound(err: unknown): boolean {
  return pgError(err).code === PRISMA_NOT_FOUND;
}

/**
 * Postgres did not answer, as opposed to refusing what was asked. A connection that
 * drops under a query arrives as `pg`'s own error, with no code.
 *
 * 57P01 to 57P03 are a server that is stopping or starting; 53300 is one with no
 * connection to spare.
 */
export function isUnavailable(err: unknown): boolean {
  const { code, kind, message } = pgError(err);
  return (
    kind === 'DatabaseNotReachable' ||
    kind === 'ConnectionClosed' ||
    /^(57P0[123]|53300|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EPIPE)$/u.test(code ?? '') ||
    /^(Connection terminated|Client has encountered a connection error|timeout exceeded when trying to connect)/u.test(
      message,
    )
  );
}

/**
 * A sequence collision, specifically.
 *
 * This is the predicate the send path's retry loop is built on, and it is
 * deliberately narrower than `isUniqueViolation`. Retrying is only correct here:
 * the allocator re-reads `next_seq` and the second attempt takes the number the
 * winner did not. Retrying a duplicate `clientMessageId` would be wrong in the
 * opposite direction -- that one is not a collision to resolve, it is the answer,
 * and the caller returns the stored message instead of writing a new one.
 *
 * Under the row lock `UPDATE ... RETURNING next_seq` takes, this should never
 * fire. It exists because "should never" is not an invariant, and because a
 * mistake in the allocator would otherwise present as messages silently vanishing
 * rather than as a retry.
 */
export function isSeqCollision(err: unknown): boolean {
  return isUniqueViolation(err, MESSAGE_SEQ_UNIQUE);
}

/**
 * A resend of a message the server already stored.
 *
 * Not an error at the boundary. `sendMessage` catches exactly this and reads the
 * original row back, so the client's second attempt gets the same id, the same
 * seq and the same body as the first -- which is what makes "the ack never
 * arrived, press send again" safe.
 */
export function isDuplicateClientMessage(err: unknown): boolean {
  return isUniqueViolation(err, MESSAGE_CLIENT_ID_UNIQUE);
}

/**
 * Two people opening the same DM at the same moment.
 *
 * Also not an error. The loser of the INSERT reads the winner's channel back,
 * and both are in one conversation. Answering 409 here would be technically
 * correct and would present as "message failed" for whichever of them clicked
 * second.
 */
export function isDuplicateDmKey(err: unknown): boolean {
  return isUniqueViolation(err, CHANNEL_DM_KEY_UNIQUE);
}

/**
 * Any violation that means "someone else got there first", as opposed to "the
 * request was malformed".
 *
 * The distinction matters at the HTTP boundary: the first is a 409 the user can
 * act on, the second is a 400. Collapsing them into a 500 is how a second person
 * joining a channel becomes a support ticket.
 */
export function isConflict(err: unknown): boolean {
  return isUniqueViolation(err);
}

/**
 * The Prisma adapter for `services/messaging`'s ports.
 *
 * Here rather than in a package of its own, and that placement is forced. The
 * seed writes its conversation through `@chat/messaging` so the messages get real
 * allocated sequence numbers, which means `packages/db` needs the adapter; the
 * adapter needs the generated Prisma client, which lives here. A separate package
 * makes those two facts a cycle, and turbo refuses the task graph outright.
 *
 * Exported last so the constraint-name predicates above are defined before the
 * module that closes over them.
 */
export * from './messaging-repository';
