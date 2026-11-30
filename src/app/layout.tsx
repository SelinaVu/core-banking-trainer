import type { Metadata } from "next";
import { JetBrains_Mono, Montserrat, Roboto } from "next/font/google";
import "./globals.css";

const montserrat = Montserrat({
  subsets: ["latin", "vietnamese"],
  weight: ["600", "700", "800"],
  variable: "--font-display",
  display: "swap",
});

const roboto = Roboto({
  subsets: ["latin", "vietnamese"],
  weight: ["400", "500", "700"],
  variable: "--font-sans",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin", "vietnamese"],
  weight: ["400", "500", "700"],
  variable: "--font-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "TDTU Core Banking Trainer | Workstation UI",
  description:
    "Hệ thống mô phỏng Core Banking Trường Đại học Tôn Đức Thắng — Phân quyền 3 cấp Teller/KSV/Giám đốc CN, Sổ cái Kế toán kép, Tài trợ Thương mại MT700 & Instant EOD.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="vi"
      className={`${montserrat.variable} ${roboto.variable} ${jetbrainsMono.variable}`}
    >
      <body className="h-screen overflow-hidden antialiased">{children}</body>
    </html>
  );
}
