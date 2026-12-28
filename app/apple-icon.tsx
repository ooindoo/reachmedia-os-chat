import { ImageResponse } from "next/og";

export const runtime = "edge";
export const size = { width: 180, height: 180 };
export const contentType = "image/png";

// Brand mark from reachmedia.it (public/favicon.svg): lime sheet with a folded corner, on black like the site's apple-touch-icon.
export default function AppleIcon() {
  return new ImageResponse(
    <div style={{ width: 180, height: 180, background: "#0B0C0E", display: "flex", alignItems: "center", justifyContent: "center" }}>
      <svg width={94} height={94} viewBox="0 0 100 100">
        <path d="M28 6H66L94 34V72A22 22 0 0 1 72 94H28A22 22 0 0 1 6 72V28A22 22 0 0 1 28 6Z" fill="#E8FF47" stroke="#0B0C0E" strokeOpacity="0.3" strokeWidth="4" strokeLinejoin="round" />
        <path d="M66 6V26A8 8 0 0 0 74 34H94Z" fill="#B9CC2E" />
      </svg>
    </div>,
    { ...size }
  );
}
