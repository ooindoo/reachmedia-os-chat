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
  // Never keep an old copy of the CRM page in the browser.
  async headers() {
    return ["/crm", "/crm.html"].map((source) => ({
      source,
      headers: [{ key: "Cache-Control", value: "no-store, max-age=0" }],
    }));
  },
};

export default nextConfig;
