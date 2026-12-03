import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { ReduxProvider } from "@/redux/provider";
import { Toaster } from "react-hot-toast";
import { initializeSiteTheme } from "@/utils/siteTheme";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: `${process.env.NEXT_PUBLIC_PROJECT_NAME}`,
  description: `${process.env.NEXT_PUBLIC_PROJECT_Description}`,
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <head><script dangerouslySetInnerHTML={{ __html: initializeSiteTheme }} /></head>
      <body className="min-h-full flex flex-col text-txpri bg-bgpri">
        <Toaster position="top-center" toastOptions={{ style: {
          background: "var(--color-bgsec)", color: "var(--color-txpri)", border: "1px solid var(--color-borderhl)",
        } }} />
        <ReduxProvider>{children}</ReduxProvider>
      </body>
    </html>
  );
}
