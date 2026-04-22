/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  output: 'standalone',
  outputFileTracingIncludes: {
    '/**': [
      './node_modules/@reduxjs/toolkit/dist/**',
      './node_modules/recharts/es/**',
    ],
  },
};

export default nextConfig;
