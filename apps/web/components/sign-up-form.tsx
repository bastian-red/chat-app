'use client';

import { signIn } from 'next-auth/react';
import { registerSchema } from '@chat/shared';
import { useEffect, useRef, useState, type InputHTMLAttributes } from 'react';
import { useRouter } from 'next/navigation';

import { publicApiBaseUrl } from '../lib/config';

/**
 * Register, then sign in with the same credentials.
 *
 * Two calls rather than one, and deliberately: the API's register route returns a
 * session shape and no token, because minting is the web app's job (one minter,
 * two verifiers). Signing in immediately afterwards is what turns that into a
 * cookie, and it also means the sign-in path is exercised on every new account
 * rather than only by returning readers.
 *
 * The time zone is read from the browser and sent once, at registration. It is
 * stored on the user row from then on, because the conversation's day dividers
 * are computed against the reader's *stored* zone: deriving it per render would
 * move every divider the moment somebody travelled, including on messages they
 * had already read.
 */
export function SignUpForm() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<Record<string, string>>({});
  const formRef = useRef<HTMLFormElement>(null);

  // To the first field that was refused, whose reason a screen reader then reads.
  useEffect(() => {
    formRef.current?.querySelector<HTMLInputElement>('[aria-invalid]')?.focus();
  }, [refused]);

  return (
    <form
      className="stack"
      ref={formRef}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        // The rules the API applies, so each reason can be shown on its own field.
        const parsed = registerSchema.safeParse({
          email: form.get('email'),
          password: form.get('password'),
          name: form.get('name'),
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        });
        setError(null);
        setRefused(
          Object.fromEntries(
            parsed.error?.issues.map(({ path, message }) => [String(path[0]), message]) ?? [],
          ),
        );
        if (!parsed.success) return;
        const { email, password } = parsed.data;
        setBusy(true);

        void (async () => {
          const response = await fetch(`${publicApiBaseUrl}/auth/register`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(parsed.data),
          }).catch(() => null);

          if (!response) {
            setBusy(false);
            setError('The server is not answering. Try again in a moment.');
            return;
          }

          if (!response.ok) {
            const body = (await response.json().catch(() => null)) as { message?: string } | null;
            setBusy(false);
            setError(body?.message ?? 'That account could not be created.');
            return;
          }

          const result = await signIn('credentials', { email, password, redirect: false });
          setBusy(false);
          if (result?.error) {
            setError('The account was created but signing in failed. Try signing in.');
            return;
          }
          router.push('/channels');
          router.refresh();
        })();
      }}
    >
      <Field label="Name" name="name" autoComplete="name" maxLength={80} error={refused.name} />
      <Field
        label="Email"
        name="email"
        type="email"
        autoComplete="username"
        error={refused.email}
      />
      {/* The rule, stated before the request rather than after it. A length
          requirement discovered by being refused is a form somebody fills in
          twice. */}
      <Field
        label="Password"
        name="password"
        type="password"
        autoComplete="new-password"
        hint="At least 12 characters. Length is what actually helps."
        error={refused.password}
      />
      {error === null ? null : (
        <p className="notice" role="alert">
          {error}
        </p>
      )}
      <button className="button button-primary" type="submit" disabled={busy}>
        {busy ? 'Creating' : 'Create account'}
      </button>
    </form>
  );
}

function Field({
  label,
  hint,
  error,
  ...input
}: {
  label: string;
  name: string;
  hint?: string;
  error?: string;
} & InputHTMLAttributes<HTMLInputElement>) {
  const describedBy = [error && `${input.name}-error`, hint && `${input.name}-hint`];
  return (
    <div className="field">
      <label className="field-label" htmlFor={input.name}>
        {label}
      </label>
      <input
        className="field-input"
        id={input.name}
        required
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy.filter(Boolean).join(' ') || undefined}
        {...input}
      />
      {error && (
        <span className="field-error" id={`${input.name}-error`}>
          {error}
        </span>
      )}
      {hint && (
        <span className="field-hint" id={`${input.name}-hint`}>
          {hint}
        </span>
      )}
    </div>
  );
}
