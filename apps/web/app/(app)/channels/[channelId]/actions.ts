'use server';

import { historyPageSchema, type HistoryPage } from '@chat/shared';

import { auth } from '../../../../auth';
import { apiFetch } from '../../../../lib/api';

/** The page of messages before `beforeSeq`, or null when it cannot be read now. */
export async function loadEarlier(
  channelId: string,
  beforeSeq: number,
): Promise<HistoryPage | null> {
  const session = await auth();
  if (!session?.user) return null;
  const { id, email, name } = session.user;
  try {
    return await apiFetch(
      { id, email, name },
      `/channels/${encodeURIComponent(channelId)}/messages?beforeSeq=${String(beforeSeq)}`,
      historyPageSchema,
    );
  } catch (error) {
    console.error('[web] earlier messages could not be loaded', error);
    return null;
  }
}
