/**
 * A file, for a browser that has a session cookie and no token.
 *
 * The API decides who may read it. This route only asks on the reader's behalf, and passes
 * on the headers that keep a stored file from becoming a page.
 */
import { mintServiceToken } from '@chat/shared/server';

import { auth } from '../../../../auth';
import { apiBaseUrl, authSecret } from '../../../../lib/config';

const PASSED_ON = [
  'content-type',
  'content-length',
  'content-disposition',
  'x-content-type-options',
];

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ attachmentId: string }> },
): Promise<Response> {
  const session = await auth();
  if (!session?.user) return new Response('Not signed in.', { status: 401 });
  const { id, email, name } = session.user;
  const { attachmentId } = await params;

  const file = await fetch(`${apiBaseUrl}/attachments/${encodeURIComponent(attachmentId)}`, {
    headers: { authorization: `Bearer ${mintServiceToken({ id, email, name }, authSecret())}` },
    cache: 'no-store',
  }).catch(() => null);
  if (!file) return new Response('The server is not answering.', { status: 503 });
  if (!file.ok) {
    await file.body?.cancel();
    return new Response('This file is not available.', { status: file.status });
  }

  const headers = new Headers({ 'cache-control': 'private, no-store' });
  for (const header of PASSED_ON) {
    const value = file.headers.get(header);
    if (value !== null) headers.set(header, value);
  }
  return new Response(file.body, { headers });
}
