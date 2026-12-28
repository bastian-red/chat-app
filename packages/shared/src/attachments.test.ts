import { expect, it } from 'vitest';

import { filesOnlyBody, fileSize } from './attachments';

it.each([
  [1, '1 byte'],
  [1023, '1023 bytes'],
  [1024, '1 KB'],
  [3482, '3.4 KB'],
  [1024 * 1024 - 1, '1 MB'],
  [10 * 1024 * 1024, '10 MB'],
])('says %d bytes as %s', (bytes, text) => {
  expect(fileSize(bytes)).toBe(text);
});

it('counts the files of a message that has no text', () => {
  expect([1, 3].map(filesOnlyBody)).toEqual(['Sent a file', 'Sent 3 files']);
});
