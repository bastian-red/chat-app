import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import type { ReactNode } from 'react';

import './globals.css';

/**
 * The document, the three typefaces, and the one keyboard escape hatch.
 *
 * **`auth()` is not called here, and must not be.** A root layout that awaits the
 * session opts every route in the app into dynamic rendering, including the
 * landing page and `/status`, which have no session to read and are the two pages
 * that most want to be static. The session is read per route instead, off the same
 * request-scoped cookie, so a second read costs a cookie parse rather than a round
 * trip. A sibling repo lost static rendering on every route this way and the only
 * symptom was a slower cold page nobody could attribute.
 *
 * The three faces are chosen for what a chat is: a body of prose somebody reads for
 * hours, wrapped in chrome they never look at directly.
 *
 * - **Literata** carries message prose and headings. It is a text serif drawn for
 *   long-form screen reading, with a large x-height and open counters, which is the
 *   difference between an hour of messages and forty minutes of messages plus
 *   twenty of eye strain.
 * - **Figtree** is the interface face: channel names, buttons, the roster. A
 *   humanist sans whose `l`, `1` and `I` stay separable at 14px, which is where
 *   every piece of chrome in this app lives.
 * - **Azeret Mono** carries timestamps, unread counts and code spans. Tabular by
 *   default, so a column of times does not shuffle sideways as the minute changes.
 *
 * The faces are self-hosted latin-subset woff2 files, committed in
 * `app/fonts/<Face>/` beside their SIL Open Font License. `next/font/google`
 * downloads them during `next build` instead, and CI failed on that fetch
 * intermittently: a build that depends on a third party is not reproducible.
 * `lib/identity.test.ts` and `web/scripts/identity-distinct.mjs` read the face
 * names from the single-quoted `./fonts/<Face>/` paths below, so keep that shape.
 */
const prose = localFont({
  src: [
    {
      path: './fonts/Literata/literata-latin-wght-normal.woff2',
      weight: '200 900',
      style: 'normal',
    },
  ],
  display: 'swap',
  variable: '--font-prose',
  // A serif, so its metric-matched fallback is one too.
  adjustFontFallback: 'Times New Roman',
});

const ui = localFont({
  src: [
    { path: './fonts/Figtree/figtree-latin-wght-normal.woff2', weight: '300 900', style: 'normal' },
  ],
  display: 'swap',
  variable: '--font-ui',
});

const mono = localFont({
  src: [
    {
      path: './fonts/Azeret_Mono/azeret-mono-latin-wght-normal.woff2',
      weight: '100 900',
      style: 'normal',
    },
  ],
  display: 'swap',
  variable: '--font-mono',
});

export const metadata: Metadata = {
  title: {
    default: 'Chat',
    template: '%s | Chat',
  },
  description:
    'A real-time chat with channels and direct messages: presence, typing indicators, read state, ' +
    'and a gateway that scales past one process because every broadcast goes through Redis pub/sub.',
};

/**
 * `color-scheme` is what makes the browser paint its own furniture, meaning
 * scrollbars, form controls and the address bar on mobile, in the scheme the
 * stylesheet is using. Without it a dark page keeps a white scrollbar, which is
 * the one part of the page CSS cannot reach.
 */
export const viewport: Viewport = {
  colorScheme: 'light dark',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f4f1e8' },
    { media: '(prefers-color-scheme: dark)', color: '#15191c' },
  ],
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${prose.variable} ${ui.variable} ${mono.variable}`}>
      <body>
        {/* First focusable element on every page. Every page below renders a
            `<main id="main">`, so the target always exists. A skip link pointing
            at nothing is worse than none: it moves focus to the document root and
            the reader loses their place with no way to tell what happened. */}
        <a className="skip-link" href="#main">
          Skip to main content
        </a>
        {children}
      </body>
    </html>
  );
}
