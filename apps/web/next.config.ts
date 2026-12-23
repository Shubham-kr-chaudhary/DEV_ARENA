import type { NextConfig } from 'next';
import { buildWebSecurityHeaders } from './lib/security-headers';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  async headers() {
    const securityHeaders = buildWebSecurityHeaders({
      isProduction: process.env.NODE_ENV === 'production',
      apiBaseUrl: process.env.NEXT_PUBLIC_API_BASE_URL,
    });

    return [
      {
        source: '/(.*)',
        headers: securityHeaders,
      },
    ];
  },
};

export default nextConfig;
