import type { Metadata } from 'next';

import { ActionButton } from '../../../components/action-button';
import { findPeople, openDirect } from '../actions';

export const metadata: Metadata = { title: 'People' };

/** What the API answers at most. */
const PAGE = 20;

/** Everybody with an account, to write to one of them. */
export default async function PeoplePage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string | string[] }>;
}) {
  const { q } = await searchParams;
  const query = (Array.isArray(q) ? q[0] : q)?.trim() ?? '';
  const people = await findPeople(query);

  return (
    <div className="stack">
      <h1 className="panel-title">People</h1>
      <form className="search" role="search">
        <label className="field-label" htmlFor="q">
          Name, or a whole email address
        </label>
        <input
          className="field-input"
          id="q"
          name="q"
          type="search"
          defaultValue={query}
          maxLength={254}
        />
        <button className="button" type="submit">
          Search
        </button>
      </form>
      {people === null ? (
        <p className="notice" role="alert">
          The list of people could not be loaded. Try again in a moment.
        </p>
      ) : people.length === 0 ? (
        <p className="lede">
          {query === '' ? 'Nobody else has an account yet.' : `Nobody found for “${query}”.`}
        </p>
      ) : (
        <ul className="channel-list">
          {people.map((person) => (
            <li className="channel-row" key={person.id}>
              <span className="channel-text person-name">{person.name}</span>
              <ActionButton action={openDirect.bind(null, person.id)}>
                Message<span className="sr-only"> {person.name}</span>
              </ActionButton>
            </li>
          ))}
        </ul>
      )}
      {people?.length === PAGE && (
        <p className="field-hint">These are the first {PAGE}. Search to find somebody else.</p>
      )}
    </div>
  );
}
