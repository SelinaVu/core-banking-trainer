import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Next-Gen Core Banking Trainer | TDT Banking Simulator",
  description:
    "Hệ thống mô phỏng Core Banking thế hệ mới — Phân quyền 3 cấp Teller/KSV/Giám đốc CN, Sổ cái Kế toán kép, Instant EOD & Tài trợ Thương mại.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="vi">
      <body className="h-screen overflow-hidden antialiased">{children}</body>
    </html>
  );
}
