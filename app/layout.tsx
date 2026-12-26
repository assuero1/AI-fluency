import { LanguageProvider } from "@/components/LanguageProvider";
import { getRequestUiLanguage } from "@/lib/i18n/request";
import { interfaceLocaleFor } from "@talkito/contracts";
import type { Metadata, Viewport } from "next";
import { Fredoka, Nunito } from "next/font/google";
import "./globals.css";
import { ButtonFeedback } from "@/components/ButtonFeedback";
import { PwaRegistration } from "@/components/PwaRegistration";

const fredoka = Fredoka({
  subsets: ["latin"],
  weight: ["500", "600", "700"],
  variable: "--font-fredoka",
  display: "swap"
});

const nunito = Nunito({
  subsets: ["latin"],
  weight: ["500", "600", "700", "800"],
  variable: "--font-nunito",
  display: "swap"
});

export const metadata: Metadata = {
  title: "Talkito",
  description: "PWA mobile-first para aprendizado de linguas com IA.",
  icons: {
    icon: [
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icon-512.png", sizes: "512x512", type: "image/png" }
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }]
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Talkito"
  }
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#58cc02"
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const language = await getRequestUiLanguage();
  return (
    <html lang={interfaceLocaleFor(language.nativeLanguageCode)} className={`${fredoka.variable} ${nunito.variable}`}>
      <body className={`${fredoka.variable} ${nunito.variable}`}>
        <LanguageProvider {...language}>
          {children}
          <ButtonFeedback />
          <PwaRegistration />
        </LanguageProvider>
      </body>
    </html>
  );
}
