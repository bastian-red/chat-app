'use client';

import { useActionState, type ReactNode } from 'react';

/** A button that runs one server action, and says why under it when that was refused. */
export function ActionButton({
  action,
  children,
}: {
  action: () => Promise<string | null>;
  children: ReactNode;
}) {
  const [error, run, busy] = useActionState(action, null);
  return (
    <form className="row-action" action={run}>
      <button className="button button-small" type="submit" disabled={busy}>
        {children}
      </button>
      {error !== null && (
        <span className="field-error" role="alert">
          {error}
        </span>
      )}
    </form>
  );
}
