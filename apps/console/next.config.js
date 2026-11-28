// When ORCHESTRATOR_INTERNAL_URL is set at build time, the console proxies /api/* to the
// orchestrator, so the browser talks to one origin: first-party cookies and no CORS. Build
// with NEXT_PUBLIC_API_BASE_URL=/api to use it. Rewrites are resolved at build time, so
// this is a build-time setting. Left unset (local dev), the browser calls the
// orchestrator directly on NEXT_PUBLIC_API_BASE_URL.
const orchestrator = process.env.ORCHESTRATOR_INTERNAL_URL;

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  async rewrites() {
    return orchestrator ? [{ source: '/api/:path*', destination: `${orchestrator.replace(/\/$/, '')}/:path*` }] : [];
  },
};

module.exports = nextConfig;
