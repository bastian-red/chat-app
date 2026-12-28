'use client';

import type { DirectoryUser } from '@chat/shared';
import { useEffect, useRef, useState } from 'react';

import { addPerson, findPeople } from '../app/(app)/actions';

interface Props {
  channelId: string;
  /** Who is in it already. They are left out of the answer. */
  memberIds: readonly string[];
}

/** Find people by name and add them. New members show in the roster above by themselves. */
export function AddPeople({ channelId, memberIds }: Props) {
  const [open, setOpen] = useState(false);
  const [found, setFound] = useState<DirectoryUser[] | null>(null);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) input.current?.focus();
  }, [open]);

  const search = async (query: string): Promise<void> => {
    setBusy(true);
    const people = await findPeople(query).catch(() => null);
    setBusy(false);
    setFound(people);
    setStatus(people ? '' : 'The search did not work. Try again in a moment.');
  };

  const add = async (person: DirectoryUser): Promise<void> => {
    setBusy(true);
    const refused = await addPerson(channelId, person.id).catch(
      () => 'That did not work. Try again in a moment.',
    );
    setBusy(false);
    setStatus(refused ?? `${person.name} was added.`);
    if (refused !== null) return;
    setFound((current) => current?.filter(({ id }) => id !== person.id) ?? null);
    // The button that had the focus is gone.
    input.current?.focus();
  };

  const candidates = found?.filter(({ id }) => !memberIds.includes(id));

  return (
    <div className="add-people">
      <button
        className="text-button"
        type="button"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
          setFound(null);
          setStatus('');
        }}
      >
        {open ? 'Close' : 'Add people'}
      </button>
      {open && (
        <form
          className="search"
          role="search"
          onSubmit={(event) => {
            event.preventDefault();
            void search(input.current!.value);
          }}
        >
          <label className="field-label" htmlFor="add-people">
            Name, or a whole email address
          </label>
          <input
            className="field-input"
            id="add-people"
            type="search"
            ref={input}
            maxLength={254}
          />
          <button className="button button-small" type="submit" disabled={busy}>
            Search
          </button>
        </form>
      )}
      {candidates && candidates.length > 0 && (
        <ul className="candidates" aria-label="People to add">
          {candidates.map((person) => (
            <li key={person.id}>
              <button
                className="button button-small"
                type="button"
                disabled={busy}
                onClick={() => void add(person)}
              >
                Add {person.name}
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="field-hint" role="status">
        {candidates?.length === 0 && status === '' ? 'Nobody else found.' : status}
      </p>
    </div>
  );
}
