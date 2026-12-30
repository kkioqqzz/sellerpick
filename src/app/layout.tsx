import "./globals.css";
import "./theme-b.css"; // B 위젯 타일 디자인(globals 위에 덮음)
// 상세페이지 제목 글꼴 (FONTS in lib/detail-design). 쓰는 글자 조각만 그때그때 내려받는다.
import "@fontsource/black-han-sans/400.css";
import "@fontsource/jua/400.css";
import "@fontsource/do-hyeon/400.css";
import "@fontsource/gowun-batang/700.css";
import "@fontsource/nanum-myeongjo/800.css";
import "@fontsource/poppins/700.css"; // 레퍼런스 안의 큰 영문 제목
import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { IconSprite } from "@/components/icons";

export const metadata: Metadata = { title: "셀러픽", description: "전국 위탁판매 셀러들의 어시스턴트", appleWebApp: { capable: true, title: "셀러픽", statusBarStyle: "default" }, icons: { icon: "/logo.svg", apple: "/icon-180.png" } };
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#f2f2f7" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ko">
      <head>
        <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/pretendard@1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css" />
      </head>
      <body><IconSprite />{children}</body>
    </html>
  );
}
