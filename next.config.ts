import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const nextConfig: NextConfig = {
  output: "standalone",
  async redirects() {
    return [
      {
        source: "/accounts/:accountId/transactions",
        destination: "/transactions?accountId=:accountId",
        permanent: false,
      },
    ];
  },
  experimental: {
    serverActions: {
      // Transaction imports are capped at 5 MiB plus multipart overhead.
      bodySizeLimit: "6mb",
    },
  },
};

const withNextIntl = createNextIntlPlugin();

export default withNextIntl(nextConfig);
