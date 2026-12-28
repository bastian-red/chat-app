import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = { title: 'Not found' };

/** Also the answer for a channel the reader is not in, so the text covers both. */
export default function NotFound() {
  return (
    <main className="page" id="main">
      <div className="panel stack">
        <h1 className="panel-title">This page could not be found</h1>
        <p className="lede">
          The address may be wrong, or it is a conversation you are not part of.
        </p>
        <p>
          <Link className="button button-primary" href="/channels">
            Go to your channels
          </Link>
        </p>
      </div>
    </main>
  );
}
