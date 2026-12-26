// Disposable GhostAudit fixture. distDir is chosen per build copy so that the
// broken and repaired variants never share a build cache.
/** @type {import('next').NextConfig} */
const nextConfig = {
  distDir: process.env.GHOST_DIST_DIR || '.next',
  reactStrictMode: true,
  poweredByHeader: false,
  productionBrowserSourceMaps: false,
}
export default nextConfig
