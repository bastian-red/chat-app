import { fileSize, type Attachment } from '@chat/shared';

/** The types the API recognises by their first bytes and every browser draws. */
const DRAWN = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];

/** The files of one message. Pictures are shown; everything is a download. */
export function AttachmentList({ attachments }: { attachments: readonly Attachment[] }) {
  if (attachments.length === 0) return null;
  return (
    <ul className="attachments" aria-label="Files">
      {attachments.map(({ id, filename, contentType, byteSize, url }) => {
        const href = `/api${url}`;
        return (
          <li key={id}>
            {/* Named by the link under it, so the picture itself says nothing twice. */}
            {DRAWN.includes(contentType) && (
              <img className="attachment-image" src={href} alt="" loading="lazy" />
            )}
            <a className="attachment-link" href={href} download={filename}>
              {filename}
            </a>{' '}
            <span className="message-state">{fileSize(byteSize)}</span>
          </li>
        );
      })}
    </ul>
  );
}
