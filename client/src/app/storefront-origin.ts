export function getStorefrontOrigin(value = process.env.STOREFRONT_URL) {
  if (!value) return undefined;
  const url = new URL(value);
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if ((url.protocol !== "https:" && !(loopback && url.protocol === "http:")) ||
    url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("STOREFRONT_URL must be an HTTPS origin, or an HTTP loopback origin for local development");
  }
  return url;
}
