import "./globals.css";
import type { ReactNode } from "react";
import { IconSprite } from "@/components/icons";

export const metadata = { title: "셀러픽", description: "전국 위탁판매 셀러들의 어시스턴트" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ko">
      <head>
        <link rel="icon" href="/logo.svg" />
        <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/pretendard@1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css" />
      </head>
      <body><IconSprite />{children}</body>
    </html>
  );
}
