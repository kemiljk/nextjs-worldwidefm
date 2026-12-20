let userConfig = undefined;
try {
  userConfig = await import('./v0-user-next.config');
} catch (e) {
  // ignore error
}

const discoveries = [
  {
    type: 'host',
    value:
      process.env.NODE_ENV === 'development'
        ? 'discoveries\\.(?:worldwidefm\\.net|localhost)'
        : 'discoveries\\.worldwidefm\\.net',
  },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Vercel disables require(ESM) for external server dependencies. Bundle jsdom's ESM imports.
  transpilePackages: ['jsdom'],
  turbopack: { root: import.meta.dirname },
  cacheComponents: true,
  // Keep existing link prefetch behaviour during the Next 16.5 upgrade.
  partialPrefetching: false,
  cacheLife: {
    // Hero changes weekly - 15min revalidate ensures updates show within reasonable time
    hero: { stale: 60, revalidate: 900, expire: 3600 },
    // Latest episodes update daily - 5min revalidate for fresh content
    latest: { stale: 30, revalidate: 300, expire: 1800 },
    // Schedule updates throughout the week
    schedule: { stale: 60, revalidate: 300, expire: 3600 },
    // Archive content rarely changes - aggressive caching (1 week expire)
    archive: { stale: 300, revalidate: 86400, expire: 604800 },
    // Editorial updates occasionally
    editorial: { stale: 300, revalidate: 3600, expire: 86400 },
    // General homepage sections
    homepage: { stale: 60, revalidate: 600, expire: 3600 },
  },
  typescript: {
    ignoreBuildErrors: false,
  },
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'thumbnailer.mixcloud.com',
      },
      {
        protocol: 'https',
        hostname: 'i1.wp.com',
      },
      {
        protocol: 'https',
        hostname: 'imgix.cosmicjs.com',
      },
      {
        protocol: 'https',
        hostname: 'cdn.cosmicjs.com',
      },
      {
        protocol: 'https',
        hostname: '*.public.blob.vercel-storage.com',
      },
      {
        protocol: 'https',
        hostname: 'img.youtube.com',
      },
      {
        protocol: 'https',
        hostname: 'i.ytimg.com',
      },
      {
        protocol: 'https',
        hostname: 'vumbnail.com',
      },
    ],
  },
  experimental: {
    webpackBuildWorker: true,
    parallelServerBuildTraces: true,
    parallelServerCompiles: true,
    serverActions: {
      bodySizeLimit: '700mb',
      // Apex and www both serve the site. A browser on worldwidefm.net posts
      // actions through the www host, and Next aborts that mismatch otherwise.
      allowedOrigins: ['worldwidefm.net', 'www.worldwidefm.net'],
    },
    staleTimes: {
      dynamic: 0,
      static: 180,
    },
  },
  // Blob's OIDC dependency loads CLI path discovery. Bundling it changes
  // require.main and can crash upload routes before they can return JSON.
  serverExternalPackages: ['prettier', '@react-email/render', '@vercel/blob'],
  async redirects() {
    return [
      {
        source: '/discoveries',
        missing: discoveries,
        destination: '/discoveries/index.html',
        permanent: false,
      },
    ];
  },
  async rewrites() {
    return {
      beforeFiles: [
        {
          source: '/:slug([a-zA-Z0-9-]+)',
          has: discoveries,
          destination: '/discoveries/index.html',
        },
        { source: '/index.html', has: discoveries, destination: '/discoveries/index.html' },
        {
          source: '/card-assets/:path*',
          has: discoveries,
          destination: '/discoveries/card-assets/:path*',
        },
        { source: '/', has: discoveries, destination: '/discoveries/index.html' },
        { source: '/assets/:path*', has: discoveries, destination: '/discoveries/assets/:path*' },
      ],
    };
  },
  async headers() {
    const policy = isDiscoveries =>
      [
        "default-src 'self'",
        "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://widget.mixcloud.com https://player-widget.mixcloud.com https://static.cloudflareinsights.com https://connect.facebook.net https://www.googletagmanager.com https://cdn.socket.io https://plausible.io https://va.vercel-scripts.com" +
          (isDiscoveries ? ' https://www.youtube.com' : ''),
        "frame-src 'self' https://www.mixcloud.com https://widget.mixcloud.com https://player-widget.mixcloud.com https://www.youtube.com https://player.vimeo.com https://w.soundcloud.com" +
          (isDiscoveries ? ' https://bandcamp.com https://www.youtube-nocookie.com' : ''),
        "child-src 'self' https://www.mixcloud.com https://widget.mixcloud.com https://player-widget.mixcloud.com https://www.youtube.com https://player.vimeo.com https://w.soundcloud.com" +
          (isDiscoveries ? ' https://bandcamp.com https://www.youtube-nocookie.com' : ''),
        "connect-src 'self' https://api.mixcloud.com https://widget.mixcloud.com https://player-widget.mixcloud.com https://api.radiocult.fm https://stream.radiocult.fm https://worldwide-fm.radiocult.fm wss://api.radiocult.fm https://static.cloudflareinsights.com https://api.cosmicjs.com https://*.mixcloud.com https://plausible.io https://vercel.com https://*.blob.vercel-storage.com https://va.vercel-scripts.com",
        "img-src 'self' data: https: blob:",
        "media-src 'self' https://worldwide-fm.radiocult.fm http://worldwide-fm.radiocult.fm https: blob:",
        "style-src 'self' 'unsafe-inline' https:",
        "font-src 'self' https: data:",
      ].join('; ');
    const csp = enabled => ({ key: 'Content-Security-Policy', value: policy(enabled) });
    return [
      { source: '/(.*)', missing: discoveries, headers: [csp(false)] },
      {
        source: '/(.*)',
        has: discoveries,
        headers: [
          csp(true),
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        ],
      },
      ...['assets', 'card-assets'].map(folder => ({
        source: '/' + folder + '/:path*',
        has: discoveries,
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=86400, stale-while-revalidate=604800' },
        ],
      })),
    ];
  },
};

mergeConfig(nextConfig, userConfig);

function mergeConfig(nextConfig, userConfig) {
  if (!userConfig) {
    return;
  }

  for (const key in userConfig) {
    if (typeof nextConfig[key] === 'object' && !Array.isArray(nextConfig[key])) {
      nextConfig[key] = {
        ...nextConfig[key],
        ...userConfig[key],
      };
    } else {
      nextConfig[key] = userConfig[key];
    }
  }
}

export default nextConfig;
