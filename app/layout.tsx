import type { Metadata, Viewport } from "next";
import Link from "next/link";
import localFont from "next/font/local";
import { createClient } from "@/lib/supabase/server";
import SiteNav from "@/components/site-nav";
import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";
import "./globals.css";

const archivo = localFont({
  src: "./fonts/archivo.woff2",
  weight: "100 900",
  variable: "--font-archivo",
  declarations: [{ prop: "font-stretch", value: "62% 125%" }],
});

export const viewport: Viewport = { themeColor: "#ffffff" };

export const metadata: Metadata = {
  title: "The Big Board",
  description: "Friendly bets, settled properly. The unbreakable contract for friend groups.",
  icons: {
    icon: "/icons/icon-192.png",
    apple: "/icons/apple-touch-icon.png",
  },
  openGraph: {
    title: "The Big Board",
    description:
      "Bet your friends on anything. Written down, both sides sign off, points live forever.",
    type: "website",
  },
  twitter: {
    card: "summary",
    title: "The Big Board",
    description:
      "Bet your friends on anything. Written down, both sides sign off, points live forever.",
  },
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  return (
    <html lang="en" className={archivo.variable}>
      <body>
        <header className="border-b border-slate-200">
          <div className="mx-auto flex h-14 max-w-3xl items-center justify-between px-4">
            <Link
              href={user ? "/dashboard" : "/"}
              className="font-display text-[1.35rem] font-extrabold leading-none"
            >
              The Big Board
            </Link>
            {user && <SiteNav place="top" />}
          </div>
        </header>
        <main
          className={`mx-auto max-w-3xl px-4 pt-6 ${user ? "pb-28 md:pb-6": "pb-6"}`}
        >
          {children}
        </main>
        <footer className="mx-auto max-w-3xl px-4 pb-6 text-center text-xs text-slate-500">
          <Link href="/privacy" className="underline">
            Privacy Policy
          </Link>
          <span className="mx-2" />
          <Link href="/terms" className="underline">
            Terms of Service
          </Link>
        </footer>
        {user && <SiteNav place="bottom" />}
        <Analytics />
        <SpeedInsights />
      </body>
    </html>
  );
}
