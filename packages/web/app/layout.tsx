import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";

// The same OFL font files the reports embed, so the dashboard never needs the network to render.
const poppins = localFont({ variable: "--font-poppins", display: "swap", src: [
  { path: "../../core/assets/fonts/poppins-500-latin.woff2", weight: "500" },
  { path: "../../core/assets/fonts/poppins-600-latin.woff2", weight: "600" },
  { path: "../../core/assets/fonts/poppins-700-latin.woff2", weight: "700" },
] });
const figtree = localFont({ variable: "--font-figtree", display: "swap", src: "../../core/assets/fonts/figtree-latin.woff2", weight: "300 900" });
const mono = localFont({ variable: "--font-jetbrains", display: "swap", src: "../../core/assets/fonts/jetbrains-mono-latin.woff2", weight: "100 800" });

export const metadata: Metadata = {
  title: { default: "Tripwire QA", template: "%s · Tripwire QA" },
  description: "Your AI QA team: watch it test, break and prove.",
  icons: { icon: "/mark.svg" },
};

// Theme is applied before first paint so a light-theme user never sees a dark flash.
const THEME = `try{var t=localStorage.getItem("tw-theme");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="dark" suppressHydrationWarning className={`${poppins.variable} ${figtree.variable} ${mono.variable}`}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
