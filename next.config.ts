import type { NextConfig } from "next";

const config: NextConfig = {
  serverExternalPackages: ["postgres", "sharp"],
  // 폰 사진 여러 장을 한 번에 올린다(장당 15MB까지, 10장).
  experimental: { serverActions: { bodySizeLimit: "80mb" } },
};
export default config;
