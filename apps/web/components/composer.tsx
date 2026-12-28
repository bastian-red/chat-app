'use client';

import { fileSize, isBlank } from '@chat/shared';
import { useRef, useState } from 'react';

import { uploadFile, type UploadedFile } from '../lib/upload';

interface Props {
  onChange: (text: string) => void;
  onSend: (text: string, files: readonly UploadedFile[]) => void;
}

/** What `sendMessageSchema` accepts on one message. */
const MAX_FILES = 10;

/** The line to write in, and the files that go with it. They upload as soon as they are chosen. */
export function Composer({ onChange, onSend }: Props) {
  const [draft, setDraft] = useState('');
  const [files, setFiles] = useState<UploadedFile[]>([]);
  const [uploading, setUploading] = useState(0);
  const [problems, setProblems] = useState<string[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLInputElement>(null);

  const attach = async (chosen: File[]): Promise<void> => {
    const room = Math.max(0, MAX_FILES - files.length - uploading);
    const accepted = chosen.slice(0, room);
    setProblems(
      accepted.length < chosen.length
        ? [`A message can carry ${String(MAX_FILES)} files. The rest were left out.`]
        : [],
    );
    setUploading((count) => count + accepted.length);
    // One at a time, so they stay in the order they were chosen.
    for (const file of accepted) {
      try {
        const stored = await uploadFile(file);
        setFiles((current) => [...current, stored]);
      } catch (error) {
        setProblems((current) => [...current, `${file.name}: ${(error as Error).message}`]);
      }
      setUploading((count) => count - 1);
    }
  };

  const ready = uploading === 0 && (files.length > 0 || !isBlank(draft));

  return (
    <form
      className="composer"
      onSubmit={(event) => {
        event.preventDefault();
        if (!ready) return;
        onSend(draft, files);
        setDraft('');
        setFiles([]);
        setProblems([]);
      }}
    >
      {(files.length > 0 || uploading > 0) && (
        <ul className="composer-files" aria-label="Files to send">
          {files.map(({ id, filename, byteSize }) => (
            <li key={id}>
              <span className="composer-file-name">{filename}</span>{' '}
              <span className="message-state">{fileSize(byteSize)}</span>{' '}
              <button
                className="text-button"
                type="button"
                onClick={() => {
                  setFiles((current) => current.filter((file) => file.id !== id));
                  // This button is gone now, and the focus must not go with it.
                  input.current?.focus();
                }}
              >
                Remove<span className="sr-only"> {filename}</span>
              </button>
            </li>
          ))}
          {uploading > 0 && <li>Uploading {uploading}</li>}
        </ul>
      )}
      {problems.length > 0 && (
        <p className="field-error composer-problems" role="alert">
          {problems.join(' ')}
        </p>
      )}
      <input
        className="sr-only"
        type="file"
        aria-label="Choose files to attach"
        tabIndex={-1}
        multiple
        ref={picker}
        onChange={(event) => {
          void attach([...(event.target.files ?? [])]);
          // Choosing the same file again has to count as a change.
          event.target.value = '';
        }}
      />
      <button className="button" type="button" onClick={() => picker.current?.click()}>
        Attach
      </button>
      <label className="sr-only" htmlFor="composer-input">
        Message
      </label>
      <input
        id="composer-input"
        className="composer-input"
        ref={input}
        value={draft}
        onChange={(event) => {
          setDraft(event.target.value);
          onChange(event.target.value);
        }}
        placeholder="Write a message"
        maxLength={4000}
        autoComplete="off"
      />
      <button className="button button-primary" type="submit" disabled={!ready}>
        Send
      </button>
    </form>
  );
}
