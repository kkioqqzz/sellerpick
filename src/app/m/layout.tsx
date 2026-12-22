import type { ReactNode } from "react";
import "./marketer.css";

export const metadata = { title: "셀러픽 마케터", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default function MarketerRoot({ children }: { children: ReactNode }) {
  return <div className="mk">{children}</div>;
}
