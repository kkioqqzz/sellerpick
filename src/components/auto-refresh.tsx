"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** 상담 화면처럼 상대 답을 기다리는 곳에서 몇 초마다 서버 내용을 다시 받는다. 입력 중인 글은 그대로 남는다. */
export function AutoRefresh({ seconds }: { seconds: number }) {
  const router = useRouter();
  useEffect(() => {
    const t = setInterval(() => router.refresh(), seconds * 1000);
    return () => clearInterval(t);
  }, [router, seconds]);
  return null;
}
