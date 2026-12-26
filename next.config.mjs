/** @type {import('next').NextConfig} */
const nextConfig = {
  ...(process.env.VERCEL ? {} : { output: "standalone" }),
  reactStrictMode: true,
  allowedDevOrigins: [
    "**.run.app",
    "**.aistudio.google.com",
    "**.vercel.app",
    "localhost",
    "127.0.0.1",
  ],
  serverExternalPackages: ["wreq-js", "@wreq-js/binding-linux-x64-gnu"],
  outputFileTracingIncludes: {
    "/api/**/*": ["./node_modules/@wreq-js/**/*", "./node_modules/wreq-js/**/*"],
  },
  images: {
    unoptimized: true,
    remotePatterns: [
      {
        protocol: "https",
        hostname: "**",
      },
    ],
  },
};

export default nextConfig;
