import type { Metadata } from "next";
import "@fontsource/libertinus-serif-display";
import "@fontsource-variable/nunito";
import "./globals.css";

export const metadata: Metadata = {
  title: "Store operations | Roi Stationer",
  description: "Catalogue and stock operations for Roi Stationer & Electronics.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
