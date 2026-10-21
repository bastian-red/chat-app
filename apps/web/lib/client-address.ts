/**
 * The browser's address as this server received it: the first entry of an
 * incoming `x-forwarded-for` (a proxy in front of Next), else `x-real-ip`.
 *
 * Null when neither exists, which is local development, where the API then sees
 * this server's address -- correct, since there is only one browser. Only the
 * first entry, because each proxy appends the address it received from, and the
 * left-most one is the client.
 */
export function clientAddress(request: Pick<Request, 'headers'> | undefined): string | null {
  const forwarded = request?.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return forwarded || request?.headers.get('x-real-ip') || null;
}
