import { describe, expect, it } from 'vitest';

import { registerSchema, sessionUserSchema } from './auth';
import { channelSlugSchema, hasNul, isBlank, messageBodySchema, slugFor } from './primitives';

const account = { email: 'new@chat.test', password: 'a-long-enough-password' };

const BLANK = [
  '',
  '   ',
  '\t\n',
  '\u00a0',
  '\u200b',
  '\u3164',
  '\u2800',
  '\ufeff',
  ' \u200b \u3164 ',
];

describe('text nobody can see', () => {
  it.each(BLANK)('refuses %j as a name, on the field', (name) => {
    const { error } = registerSchema.safeParse({ ...account, name });
    expect(error?.issues.map(({ path, message }) => [path, message])).toEqual([
      [['name'], 'A name cannot be blank'],
    ]);
  });

  it.each(BLANK)('refuses %j as a message', (body) => {
    expect(messageBodySchema.safeParse(body).success).toBe(false);
  });

  it.each(['Ana', 'José', '田中', 'أحمد', '🙂', '👩\u200d💻', '.'])('sees %j', (text) => {
    expect(isBlank(text)).toBe(false);
  });

  it('trims a name, and still reads an invisible one that is already stored', () => {
    expect(registerSchema.parse({ ...account, name: '  Ana  ' }).name).toBe('Ana');
    const stored = {
      id: 'u1',
      email: account.email,
      name: '\u200b',
      initials: '?',
      timeZone: 'UTC',
    };
    expect(sessionUserSchema.safeParse(stored).success).toBe(true);
  });
});

it('finds a NUL character anywhere in a payload', () => {
  expect(hasNul({ a: [{ b: 'x\0y' }] })).toBe(true);
  expect(hasNul({ a: ['x', 1, null] })).toBe(false);
});

it.each([
  ['Diseño y Producto', 'diseno-y-producto'],
  ['  #general!  ', 'general'],
  ['田中', 'channel'],
  [`${'a'.repeat(39)} bc`, 'a'.repeat(39)],
])('turns the name %j into the address %s', (name, slug) => {
  expect(slugFor(name)).toBe(slug);
  expect(channelSlugSchema.safeParse(slug).success).toBe(true);
});
