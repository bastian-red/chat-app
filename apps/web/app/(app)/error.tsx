'use client';

import { useRouter } from 'next/navigation';
import { startTransition } from 'react';

/** A page whose data did not arrive. The bar above it stays, so there is a way out. */
export default function PageError({ reset }: { error: Error; reset: () => void }) {
  const router = useRouter();

  return (
    <div className="stack" role="alert">
      <h1 className="panel-title">This page could not load</h1>
      <p className="lede">
        The server is not answering. No message was lost. Try again in a moment, or see which part
        is down on the Status page.
      </p>
      <p>
        <button
          className="button button-primary"
          type="button"
          onClick={() => {
            startTransition(() => {
              router.refresh();
              reset();
            });
          }}
        >
          Try again
        </button>
      </p>
    </div>
  );
}
