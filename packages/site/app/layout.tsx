import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";

const poppins = localFont({ variable: "--font-poppins", display: "swap", src: [
  { path: "../../core/assets/fonts/poppins-500-latin.woff2", weight: "500" },
  { path: "../../core/assets/fonts/poppins-600-latin.woff2", weight: "600" },
  { path: "../../core/assets/fonts/poppins-700-latin.woff2", weight: "700" },
] });
const figtree = localFont({ variable: "--font-figtree", display: "swap", src: "../../core/assets/fonts/figtree-latin.woff2", weight: "300 900" });
const mono = localFont({ variable: "--font-jetbrains", display: "swap", src: "../../core/assets/fonts/jetbrains-mono-latin.woff2", weight: "100 800" });

const base = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

export const metadata: Metadata = {
  title: "Tripwire QA: an AI QA team that proves every bug",
  description: "An open-source AI QA team that tests your product, tries to break it, and proves every bug it finds. Runs on your computer.",
  icons: { icon: `${base}/mark.svg` },
  openGraph: { title: "Tripwire QA", description: "An AI QA team that tests your product, tries to break it, and proves every bug it finds.", type: "website" },
};
export const viewport: Viewport = { themeColor: [{ media: "(prefers-color-scheme: dark)", color: "#090B0F" }, { media: "(prefers-color-scheme: light)", color: "#F6F4EF" }] };

// The saved theme is applied before first paint, so a light-theme visitor never sees a dark flash.
const THEME = `try{var t=localStorage.getItem("tw-theme");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="dark" suppressHydrationWarning className={`${poppins.variable} ${figtree.variable} ${mono.variable}`}>
      <head><script dangerouslySetInnerHTML={{ __html: THEME }} /></head>
      <body>{children}</body>
    </html>
  );
}
