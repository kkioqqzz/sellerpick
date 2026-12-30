import type { MetadataRoute } from "next";

// 홈 화면에 추가하면 주소창 없이 앱처럼 열린다.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "셀러픽", short_name: "셀러픽", description: "전국 위탁판매 셀러들의 어시스턴트", lang: "ko",
    start_url: "/", display: "standalone", background_color: "#f2f2f7", theme_color: "#f2f2f7",
    icons: [192, 512].flatMap((n) => [
      { src: `/icon-${n}.png`, sizes: `${n}x${n}`, type: "image/png", purpose: "any" as const },
      { src: `/icon-${n}.png`, sizes: `${n}x${n}`, type: "image/png", purpose: "maskable" as const }]),
  };
}
