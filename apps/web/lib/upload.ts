import { publicApiBaseUrl } from './config';

/** A file the API has stored and no message has yet. */
export interface UploadedFile {
  id: string;
  filename: string;
  byteSize: number;
}

const FAILED = 'It could not be uploaded. Try again in a moment.';

/**
 * Store one file. Straight to the API, which counts the bytes while they arrive, and with the
 * short-lived token the socket uses. Rejects with the reason to show.
 */
export async function uploadFile(file: File): Promise<UploadedFile> {
  const minted = await fetch('/api/socket-token', { cache: 'no-store' }).catch(() => null);
  if (!minted?.ok) throw new Error(FAILED);
  const { token } = (await minted.json()) as { token: string };

  const body = new FormData();
  body.set('file', file);
  const response = await fetch(`${publicApiBaseUrl}/uploads`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}` },
    body,
  }).catch(() => null);
  const answer = (await response?.json().catch(() => null)) as
    (UploadedFile & { message?: string }) | null | undefined;
  if (!response?.ok || !answer) {
    throw new Error((response && response.status < 500 && answer?.message) || FAILED);
  }
  return answer;
}
