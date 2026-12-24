import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Docker is the only target: infra/Dockerfile.web copies .next/standalone and
  // runs server.js, which needs the whole traced dependency set in one place.
  output: 'standalone',
  reactStrictMode: true,
  // `@chat/sequencing` as well as `@chat/shared`: the client's socket hook feeds
  // every inbound message through `ReorderBuffer`, so that package is browser
  // code here even though it is a workspace service everywhere else.
  transpilePackages: ['@chat/shared', '@chat/sequencing'],
  // Both name the repo root. Left to guess, Next takes the nearest lockfile it finds
  // walking up, which can belong to an unrelated parent directory.
  outputFileTracingRoot: root,
  turbopack: { root },
  // Two switches for one file: `next dev` would otherwise write an AGENTS.md here.
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default nextConfig;
