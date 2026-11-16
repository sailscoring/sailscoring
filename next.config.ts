import type { NextConfig } from "next";

// Links to published pages, and the URLs written into them, are built on
// NEXT_PUBLIC_APP_URL. A preview has its own database, so its links must lead
// back to the preview: it takes its address from Vercel, whatever the setting
// says. The branch address is the one that stays the same from push to push; a
// deployment made without a git branch has only its own.
const previewHost =
  process.env.VERCEL_ENV === 'preview'
    ? process.env.VERCEL_BRANCH_URL || process.env.VERCEL_URL
    : undefined;

const appUrl = previewHost
  ? `https://${previewHost}`
  : process.env.NEXT_PUBLIC_APP_URL;

if (!appUrl) {
  throw new Error(
    'NEXT_PUBLIC_APP_URL is required. ' +
    'Add it to .env.local for development (e.g. NEXT_PUBLIC_APP_URL=http://localhost:3000).'
  );
}

const nextConfig: NextConfig = {
  env: { NEXT_PUBLIC_APP_URL: appUrl },
  experimental: {
    // Next 16.3 type-checks by spawning `typescript/bin/tsc` by default. The
    // `typescript` package here is aliased to the TS 6.0 API compat package,
    // whose only bin is `tsc6`, so CLI mode reports typescript as missing and
    // the build fails. Keep the compiler-API path until the alias goes away.
    useTypeScriptCli: false,
  },
  // The sign-up hook (auth route) seeds new workspaces from the committed
  // sample `.sailscoring` files, read at runtime via fs from `process.cwd()`
  // (see lib/sample-series/seed.ts). This glob is the *sole* mechanism shipping
  // them into the route's serverless bundle — the seed deliberately avoids a
  // statically-traced module URL so Turbopack's NFT doesn't over-trace — so it
  // must stay in sync with the files seed.ts reads.
  //
  // In-app publishing renders its pages on the server, and a constructed
  // course is drawn on its data set's captured chart (see
  // lib/course-cards/backgrounds-server.ts). Those images are vendored into
  // public/ at build time by scripts/sync-course-cards.ts, and this glob is
  // what puts them in the publish route's serverless bundle. Without it the
  // pages still publish — the drawing falls back to plain ground.
  outputFileTracingIncludes: {
    '/api/auth/[...all]': ['./lib/sample-series/*.sailscoring'],
    '/api/v1/series/[id]/publish': ['./public/course-cards/**/map/*.png'],
  },
  // Any website may show published results in a frame: they are public, and
  // docs/embedding-results.md tells clubs how. Nothing else may be framed, so
  // that no other site can lay the signed-in app under a page of its own and
  // borrow the scorer's clicks. X-Frame-Options says the same to browsers too
  // old for frame-ancestors; it has no value meaning "any site", so /p goes
  // without. The two patterns have to be complements: headers from every
  // matching entry are sent, and one entry can't take back another's.
  async headers() {
    return [
      {
        source: '/p/:path*',
        headers: [{ key: 'Content-Security-Policy', value: 'frame-ancestors *' }],
      },
      {
        source: '/((?!p/|p$).*)',
        headers: [
          { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
          { key: 'X-Frame-Options', value: 'DENY' },
        ],
      },
      {
        // The service worker for finishes by voice lives with the feature's
        // other static files, and controls one page elsewhere: the Record
        // finishes page. A worker may only reach above its own directory
        // when the server says so, and never further than this.
        source: '/voice/sw.js',
        headers: [
          { key: 'Service-Worker-Allowed', value: '/workspace/record' },
          { key: 'Cache-Control', value: 'no-cache' },
        ],
      },
      {
        // The listening engine and its model: 85 MB that never changes under
        // one version's path.
        source: '/voice/engine/:version/:path*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
      },
    ];
  },
  async rewrites() {
    return {
      beforeFiles: [],
      afterFiles: [
        // iOS asks for the touch icon at these two fixed root paths whatever
        // the page's head declares, and Next publishes the app icon as
        // `/apple-icon.png`. Alias them rather than let two guaranteed
        // requests per iOS visitor render the 404 page.
        { source: '/apple-touch-icon.png', destination: '/apple-icon.png' },
        {
          source: '/apple-touch-icon-precomposed.png',
          destination: '/apple-icon.png',
        },
      ],
      fallback: [
        // Anything else file-shaped that reached the end of the routing table
        // is a miss, and a miss on an asset should not cost what a page
        // costs. Fallback rewrites run after the filesystem, the public
        // directory and every dynamic route, so this cannot shadow something
        // that exists. Scanner traffic for paths that were never assets
        // (`/wp-login.php` and the rest) belongs at the firewall instead.
        {
          source:
            '/:path*\\.:ext(ico|png|jpg|jpeg|gif|bmp|svg|webp|avif|css|js|mjs|map|txt|xml|json|webmanifest|woff|woff2|ttf|otf|eot)',
          destination: '/asset-not-found',
        },
      ],
    };
  },
};

export default nextConfig;
