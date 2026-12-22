import type { NextConfig } from "next";

const config: NextConfig = {
  serverExternalPackages: ["postgres", "sharp"],
  // 폰 사진 여러 장을 한 번에 올린다(장당 15MB까지, 10장).
  experimental: { serverActions: { bodySizeLimit: "80mb" } },
  poweredByHeader: false,
  // 공급사 링크(/s/토큰)·재설정 링크의 토큰이 다른 사이트로 새지 않게 referrer는 도메인만, 남의 사이트 안에 못 띄우게.
  async headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "SAMEORIGIN" },
        { key: "Strict-Transport-Security", value: "max-age=31536000" },
      ],
    }];
  },
};
export default config;
