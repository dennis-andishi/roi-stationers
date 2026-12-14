import type { Metadata } from "next";
import "@fontsource/libertinus-serif-display";
import "@fontsource-variable/nunito";
import "@fontsource-variable/lilex";
import "@fontsource/lilex";
import "@fontsource/lekton/latin-400.css";
import "@fontsource/lekton/latin-700.css";
import Navbar from "./components/Navbar";
import Footer from "./components/Footer";
import { CartProvider } from "./components/products/cart-store";
import { WishlistProvider } from "./components/products/wishlist-store";
import { CatalogueProvider } from "./components/products/catalogue-context";
import { getCatalogue } from "./components/products/catalogue-data";
import { getStorefrontOrigin } from "./storefront-origin";
import "./globals.css";

export const dynamic = "force-dynamic";

export function generateMetadata(): Metadata {
  return {
    metadataBase: getStorefrontOrigin(),
    title: "Roi Stationer & Electronics | Nairobi office supplies and electronics",
    description:
      "Nairobi office supplies, printers, scanners, laptops and practical workspace equipment. All prices are in Kenyan shillings.",
    applicationName: "Roi Stationer & Electronics",
    authors: [{ name: "Roi Stationer & Electronics" }],
    creator: "Roi Stationer & Electronics",
    publisher: "Roi Stationer & Electronics",
  };
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const catalogue = await getCatalogue();
  return (
    <html lang="en-KE">
      <body
        className="min-h-dvh text-neutral-950 antialiased selection:bg-neutral-950 selection:text-white"
        suppressHydrationWarning
      >
        {/* Basket and saved items wrap the whole tree: the header badge, the
            product cards and the cart drawer all read the same state. */}
        <CatalogueProvider products={catalogue?.products ?? null}>
          <CartProvider>
          <WishlistProvider>
            {/* Navbar: fixed, renders above everything at z-40. It also owns the
                skip link and publishes its measured height as --nav-h. */}
            <Navbar />
            {/* Main content: full-width, no max-w constraint here — individual
                sections self-manage their layout */}
            <div className="relative flex min-h-dvh flex-col">
              <main id="main-content" tabIndex={-1} className="w-full flex-1">
                {children}
              </main>
              <div className="page-bounded">
                <Footer />
              </div>
            </div>
          </WishlistProvider>
          </CartProvider>
        </CatalogueProvider>
      </body>
    </html>
  );
}
