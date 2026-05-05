/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  async rewrites() {
    return [
      {
        source: "/api/gras/:path*",
        destination: "http://localhost:5000/api/gras/:path*",
      },
    ];
  },
};

export default nextConfig;
