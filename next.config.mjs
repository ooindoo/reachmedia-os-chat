/** @type {import('next').NextConfig} */
const nextConfig = {
  // Increase serverless function timeout for AI calls
  experimental: {
    serverComponentsExternalPackages: ["@notionhq/client", "@composio/core"],
  },
  // The CRM is one static page (public/crm.html), served at /crm.
  // middleware.ts asks for the Google login on both /crm and /crm.html.
  async rewrites() {
    return [{ source: "/crm", destination: "/crm.html" }];
  },
};

export default nextConfig;
