import { WORKSPACE_STYLE_BOOTSTRAP } from "@/lib/ui/workspace-style";
import type { Metadata } from "next";
import "./globals.css";
import "katex/dist/katex.min.css";
import { ActiveSessionProvider } from "@/stores/active-session";
import { ToastProvider } from "@/stores/toast";
import { ThemeProvider } from "@/components/theme/theme-provider";
import { LanguageProvider } from "@/components/i18n/LanguageProvider";

export const metadata: Metadata = {
  title: "Codex Web UI",
  description: "Local web interface for OpenAI Codex CLI",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    // suppressHydrationWarning：next-themes 在 html 上注入 class，SSR/Client 必然不同
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Restore the palette before the first paint, independently of dark/light mode. */}
        <script dangerouslySetInnerHTML={{ __html: WORKSPACE_STYLE_BOOTSTRAP }} />
      </head>
      <body className="antialiased min-h-screen">
        <ThemeProvider
          attribute="class"
          defaultTheme="system"
          enableSystem
          disableTransitionOnChange
        >
          <LanguageProvider>
            <ToastProvider>
              <ActiveSessionProvider>{children}</ActiveSessionProvider>
            </ToastProvider>
          </LanguageProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
