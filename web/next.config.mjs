/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  output: 'standalone',
  outputFileTracingIncludes: {
    '/**': [
      './node_modules/@reduxjs/toolkit/dist/**',
      './node_modules/redux/dist/**',
      './node_modules/immer/dist/**',
      './node_modules/reselect/dist/**',
      './node_modules/redux-thunk/dist/**',
      './node_modules/recharts/**',
      './node_modules/recharts-scale/**',
      './node_modules/victory-vendor/**',
      './node_modules/react-smooth/**',
    ],
  },
};

export default nextConfig;
