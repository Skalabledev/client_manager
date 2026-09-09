import type { Metadata } from "next";
import {
  Bricolage_Grotesque,
  Geist_Mono,
  Instrument_Sans,
} from "next/font/google";

import { AppShell } from "@/components/layout/app-shell";
import { Toaster } from "@/components/ui/sonner";
import { cn } from "@/lib/utils";

import "./globals.css";

const heading = Bricolage_Grotesque({
  subsets: ["latin"],
  variable: "--font-heading-src",
});

const sans = Instrument_Sans({
  subsets: ["latin"],
  variable: "--font-sans-src",
});

// globals.css maps --font-mono onto this. Without it loaded, every mono
// class in the design system silently fell back to the sans face.
const mono = Geist_Mono({
  subsets: ["latin"],
  variable: "--font-geist-mono",
});

export const metadata: Metadata = {
  title: "Client Manager · Skalable",
  description: "Suivi des clients, du pipeline et des relances.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="fr">
      <body className={cn(sans.variable, heading.variable, mono.variable)}>
        <AppShell>{children}</AppShell>
        <Toaster position="bottom-right" />
      </body>
    </html>
  );
}
