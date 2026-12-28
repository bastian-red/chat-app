'use client';

import { useActionState, useEffect, useRef } from 'react';

import { createChannel, type ChannelFormState } from '../app/(app)/actions';

const EMPTY: ChannelFormState = {
  error: null,
  field: null,
  values: { name: '', topic: '', kind: 'PUBLIC' },
};

export function ChannelForm() {
  const [{ error, field, values }, submit, busy] = useActionState(createChannel, EMPTY);
  const formRef = useRef<HTMLFormElement>(null);

  // To the field that was refused, whose reason a screen reader then reads.
  useEffect(() => {
    if (field) formRef.current?.querySelector<HTMLInputElement>('[aria-invalid]')?.focus();
  }, [error, field]);

  const invalid = (name: 'name' | 'topic') =>
    field === name ? { 'aria-invalid': true, 'aria-describedby': 'channel-error' } : {};
  const why = error !== null && (
    <span className="field-error" id="channel-error" role={field ? undefined : 'alert'}>
      {error}
    </span>
  );

  return (
    <form className="stack" action={submit} ref={formRef} noValidate>
      <div className="field">
        <label className="field-label" htmlFor="name">
          Name
        </label>
        <input
          className="field-input"
          id="name"
          name="name"
          defaultValue={values.name}
          maxLength={80}
          autoComplete="off"
          required
          {...invalid('name')}
        />
        {field === 'name' && why}
      </div>
      <div className="field">
        <label className="field-label" htmlFor="topic">
          Topic (optional)
        </label>
        <input
          className="field-input"
          id="topic"
          name="topic"
          defaultValue={values.topic}
          maxLength={200}
          autoComplete="off"
          {...invalid('topic')}
        />
        {field === 'topic' && why}
      </div>
      {/* The key makes the choice survive a refusal: React resets the form after an action. */}
      <fieldset className="choices" key={values.kind}>
        <legend className="field-label">Who can open it</legend>
        <label className="choice">
          <input
            type="radio"
            name="kind"
            value="PUBLIC"
            defaultChecked={values.kind !== 'PRIVATE'}
          />
          <span>Everybody. It is listed for anybody to join.</span>
        </label>
        <label className="choice">
          <input
            type="radio"
            name="kind"
            value="PRIVATE"
            defaultChecked={values.kind === 'PRIVATE'}
          />
          <span>Only the people you add. Nobody else sees that it exists.</span>
        </label>
      </fieldset>
      {field === null && why}
      <button className="button button-primary" type="submit" disabled={busy}>
        {busy ? 'Creating' : 'Create channel'}
      </button>
    </form>
  );
}
