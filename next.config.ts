import type { NextConfig } from "next";
const nextConfig: NextConfig = { serverExternalPackages: ["@prisma/client", "ioredis"] };
export default nextConfig;
