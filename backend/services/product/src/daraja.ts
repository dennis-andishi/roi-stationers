import { z } from "zod";

const apiIds = z.object({
  MerchantRequestID: z.string().min(1).max(120),
  CheckoutRequestID: z.string().min(1).max(120),
});
const code = z.union([z.int().nonnegative(), z.string().regex(/^\d{1,9}$/).transform(Number)]);
const tokenSchema = z.object({ access_token: z.string().min(1), expires_in: code });
const querySchema = apiIds.partial().extend({ ResponseCode: code, ResultCode: code.optional() });
const loopback = new Set(["127.0.0.1", "localhost", "[::1]"]);
const decisionCodes = new Set([0, 1, 1032, 1037, 2001]);
const fetchTimeout = () => AbortSignal.timeout(5000);

export class DarajaRejected extends Error {}

function baseUrl(value: string | undefined, simulator: boolean) {
  const url = new URL(value ?? "");
  if (url.username || url.password || url.pathname !== "/" || url.search || url.hash ||
    (simulator ? url.protocol !== "http:" || !loopback.has(url.hostname) : url.protocol !== "https:" || loopback.has(url.hostname))) {
    throw new Error("Invalid M-Pesa URL for the selected mode");
  }
  return url;
}

function timestamp(date = new Date()) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Nairobi", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).formatToParts(date)
    .filter(({ type }) => type !== "literal")
    .sort((a, b) => ["year", "month", "day", "hour", "minute", "second"].indexOf(a.type)
      - ["year", "month", "day", "hour", "minute", "second"].indexOf(b.type))
    .map(({ value }) => value).join("");
}

const sandboxSettings = z.object({
  MPESA_CONSUMER_KEY: z.string().min(1),
  MPESA_CONSUMER_SECRET: z.string().min(1),
  MPESA_PASSKEY: z.string().min(1),
  MPESA_SHORTCODE: z.string().regex(/^\d{5,7}$/),
  MPESA_CALLBACK_BASE_URL: z.string().min(1),
});

export function loadDaraja(environment: NodeJS.ProcessEnv, port: number) {
  const mode = environment.MPESA_MODE;
  if (!mode) return null;
  if (mode !== "sandbox" && mode !== "simulator") throw new Error("MPESA_MODE must be sandbox or simulator");
  const simulator = mode === "simulator";
  if (simulator && environment.NODE_ENV === "production") throw new Error("Use a development API with the M-Pesa simulator");
  const settings = simulator ? {
    MPESA_CONSUMER_KEY: "roi-test", MPESA_CONSUMER_SECRET: "roi-test", MPESA_PASSKEY: "roi-test",
    MPESA_SHORTCODE: "174379", MPESA_CALLBACK_BASE_URL: environment.MPESA_CALLBACK_BASE_URL ?? `http://127.0.0.1:${port}`,
  } : sandboxSettings.parse(environment);
  const origin = simulator
    ? baseUrl(environment.MPESA_SIMULATOR_ORIGIN ?? "http://127.0.0.1:4110", true)
    : new URL("https://sandbox.safaricom.co.ke");
  const callback = baseUrl(settings.MPESA_CALLBACK_BASE_URL, simulator);
  const shortcode = settings.MPESA_SHORTCODE;
  let token: { value: string; expiresAt: number } | undefined;

  async function getToken() {
    if (token && token.expiresAt > Date.now()) return token.value;
    const endpoint = new URL("/oauth/v1/generate?grant_type=client_credentials", origin);
    const basic = Buffer.from(`${settings.MPESA_CONSUMER_KEY}:${settings.MPESA_CONSUMER_SECRET}`).toString("base64");
    const response = await fetch(endpoint, {
      headers: { Authorization: `Basic ${basic}` }, redirect: "error", signal: fetchTimeout(),
    });
    if (!response.ok) throw new DarajaRejected();
    const data = tokenSchema.parse(await response.json());
    token = { value: data.access_token, expiresAt: Date.now() + Math.max(0, data.expires_in - 60) * 1000 };
    return token.value;
  }

  async function post(path: string, accessToken: string, body: Record<string, unknown>) {
    const time = timestamp();
    const response = await fetch(new URL(path, origin), {
      method: "POST", redirect: "error", signal: fetchTimeout(),
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        ...body,
        BusinessShortCode: shortcode,
        Password: Buffer.from(shortcode + settings.MPESA_PASSKEY + time).toString("base64"),
        Timestamp: time,
      }),
    });
    if (response.status === 401 || response.status === 403) {
      token = undefined;
      throw new DarajaRejected();
    }
    return response;
  }

  return {
    mode,
    async initiate(input: { id: string; callbackSecret: string; phone: string; account: string; amountMinor: number }) {
      let accessToken: string;
      try { accessToken = await getToken(); }
      catch { throw new DarajaRejected(); }
      const response = await post("/mpesa/stkpush/v1/processrequest", accessToken, {
        TransactionType: "CustomerPayBillOnline",
        Amount: input.amountMinor / 100,
        PartyA: input.phone, PartyB: shortcode, PhoneNumber: input.phone,
        CallBackURL: new URL(`/v1/payments/mpesa/callback/${input.id}/${input.callbackSecret}`, callback).href,
        AccountReference: input.account, TransactionDesc: "Roi order",
      });
      const body: unknown = await response.json();
      const accepted = apiIds.extend({ ResponseCode: code }).safeParse(body);
      if (response.ok && accepted.success && accepted.data.ResponseCode === 0) return accepted.data;
      const rejected = z.object({ errorCode: z.string().min(1) }).safeParse(body);
      if ([400, 422].includes(response.status) && rejected.success && !apiIds.safeParse(body).success) {
        throw new DarajaRejected();
      }
      throw new Error("M-Pesa initiation outcome is unknown");
    },
    async query(merchantId: string, checkoutId: string) {
      const response = await post("/mpesa/stkpushquery/v1/query", await getToken(), { CheckoutRequestID: checkoutId });
      if (!response.ok) return null;
      const parsed = querySchema.safeParse(await response.json());
      if (!parsed.success) return null;
      const result = parsed.data;
      if (result.ResponseCode !== 0 || result.ResultCode === undefined || !decisionCodes.has(result.ResultCode) ||
        (result.MerchantRequestID && result.MerchantRequestID !== merchantId) ||
        (result.CheckoutRequestID && result.CheckoutRequestID !== checkoutId)) return null;
      return {
        code: result.ResultCode,
        matchedIds: result.MerchantRequestID === merchantId && result.CheckoutRequestID === checkoutId,
      };
    },
  };
}

export type Daraja = NonNullable<ReturnType<typeof loadDaraja>>;
