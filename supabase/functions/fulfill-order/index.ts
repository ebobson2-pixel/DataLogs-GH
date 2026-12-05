import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const DATAPLUG_BASE = "https://api.dataplug.store/functions/v1";
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
};

const DATAPLUG_NETWORKS = new Set([
  "mtn",
  "airteltigo",
  "telecel",
  "mtn_express",
  "mashup",
  "mtn_special",
  "telecel_special",
  "atbigtime",
]);

const TEXT_PACKAGE_NETWORKS = new Set([
  "mashup",
  "mtn_special",
  "telecel_special",
]);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });

  const url = new URL(req.url);
  const pathname = url.pathname.replace(/^\/functions\/v1/, "").replace(/\/+$/, "") || "/";

  try {
    const admin = createAdmin();

    if (req.method === "GET" && (pathname.endsWith("/get-packages") || pathname === "/get-packages")) {
      const net = url.searchParams.get("network");
      const query = net ? `/get-packages?network=${encodeURIComponent(net)}` : "/get-packages";
      return await proxyDataplugGet(query);
    }

    if (req.method === "GET" && (pathname.endsWith("/get-balance") || pathname === "/get-balance")) {
      return await proxyDataplugGet("/get-balance");
    }

    if (req.method === "GET" && (pathname.endsWith("/track-order") || pathname === "/track-order")) {
      const ref = url.searchParams.get("reference") || url.searchParams.get("orderId") || "";
      if (!ref) return json({ ok: false, message: "Missing reference" }, 400);
      return await proxyDataplugGet(`/track-order?reference=${encodeURIComponent(ref)}`);
    }

    if (req.method !== "POST") {
      return json({ ok: false, message: "Method not allowed" }, 405);
    }

    const body = await req.json().catch(() => ({}));
    const action = String(body.action || "fulfill");

    if (action === "get-packages" || action === "packages") {
      const net = body.network ? String(body.network) : "";
      const query = net ? `/get-packages?network=${encodeURIComponent(net)}` : "/get-packages";
      return await proxyDataplugGet(query);
    }

    if (action === "balance" || action === "get-balance") {
      await requireAdmin(req, admin);
      return await proxyDataplugGet("/get-balance");
    }

    if (action === "track-order" || action === "track") {
      const ref = body.reference || body.orderId || body.order_id || "";
      if (!ref) return json({ ok: false, message: "Missing reference" }, 400);
      return await proxyDataplugGet(`/track-order?reference=${encodeURIComponent(String(ref))}`);
    }

    if (action === "sync_status" || action === "sync") {
      const synced = await syncOrderStatus(admin, body);
      return json(synced, 200);
    }

    if (action === "record_retry") {
      await requireAdmin(req, admin);
      const orderId = body.orderId || body.order_id;
      if (!orderId) return json({ ok: false, message: "Missing orderId" }, 400);
      const { data: order, error } = await admin.from("orders").select("*").eq("id", orderId).maybeSingle();
      if (error) throw error;
      if (!order) return json({ ok: false, message: "Order not found" }, 404);
      if (String(order.payment_status) !== "paid" || String(order.delivery_status) !== "failed") {
        return json({ ok: false, message: "Only failed paid orders can be marked as retried." }, 400);
      }
      const { data, error: updErr } = await admin
        .from("orders")
        .update({
          delivery_status: "processing",
          fail_reason: null,
          retryable: false,
          provider_error: null,
          retry_count: Number(order.retry_count || 0) + 1,
          last_retry_at: new Date().toISOString(),
        })
        .eq("id", order.id)
        .select()
        .single();
      if (updErr) throw updErr;
      return json({ ok: true, order: data, message: "Retry recorded — customer can track progress now." });
    }

    const orderId = body.orderId || body.order_id;
    if (!orderId) return json({ ok: false, message: "Missing orderId" }, 400);

    const { data: order, error } = await admin.from("orders").select("*").eq("id", orderId).maybeSingle();
    if (error) throw error;
    if (!order) return json({ ok: false, message: "Order not found" }, 404);

    await authorizeFulfill(req, admin, order, action);

    if (action === "retry") {
      await requireAdmin(req, admin);
      if (String(order.payment_status) !== "paid" || String(order.delivery_status) !== "failed") {
        return json({ ok: false, message: "Only failed paid orders can be retried." }, 400);
      }
    } else if (order.delivery_status === "delivered") {
      return json({ ok: true, order, skipped: true, message: "Already delivered" });
    } else if (order.provider_ref && order.fail_reason !== "low_balance") {
      const polled = await pollAndStore(admin, order);
      return json({ ok: true, order: polled || order });
    }

    const result = await buyAndStore(admin, order, action === "retry");
    return json(result, 200);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err || "Fulfillment failed");
    return json({ ok: false, message: msg }, 400);
  }
});

async function proxyDataplugGet(path: string) {
  const payload = await dataplugJson(path, { method: "GET" });
  const status = Number(payload._http) || 200;
  const { _http, _ok, ...clean } = payload;
  const data = clean.data && typeof clean.data === "object"
    ? clean.data as Record<string, unknown>
    : null;
  const balance = path === "/get-balance" ? data?.balance : undefined;
  const response = {
    ok: Boolean(_ok && clean.success !== false),
    ...clean,
    ...(balance !== undefined ? { balance } : {}),
  };
  return json(response, status);
}

async function syncOrderStatus(admin: ReturnType<typeof createClient>, body: Record<string, unknown>) {
  const orderId = body.orderId || body.order_id;
  const rawCode = String(body.orderCode || body.order_code || body.code || "").trim();
  let order: Record<string, unknown> | null = null;

  if (orderId) {
    const { data, error } = await admin.from("orders").select("*").eq("id", orderId).maybeSingle();
    if (error) throw error;
    order = data;
  } else if (rawCode) {
    const code = normalizeOrderCode(rawCode);
    const { data, error } = await admin
      .from("orders")
      .select("*")
      .ilike("order_code", code)
      .maybeSingle();
    if (error) throw error;
    order = data;
  } else {
    return { ok: false, message: "Missing order code" };
  }

  if (!order) return { ok: false, message: "Order not found" };
  if (String(order.payment_status) !== "paid") {
    return { ok: true, order, message: "Payment not confirmed yet" };
  }
  if (String(order.delivery_status) === "delivered") {
    return { ok: true, order, skipped: true, message: "Already delivered" };
  }

  const polled = await pollProviderOrder(admin, order);
  if (polled && String(polled.delivery_status) !== "failed") {
    return { ok: true, order: polled, synced: true };
  }
  if (polled) order = polled;

  if (String(order.delivery_status) === "failed") {
    if (order.retryable && order.fail_reason === "low_balance") {
      const result = await buyAndStore(admin, order, true);
      return { ...result, synced: true };
    }
    return {
      ok: true,
      order,
      synced: true,
      message: "Delivery failed",
    };
  }

  if (!order.provider_ref) {
    const result = await buyAndStore(admin, order, false);
    return { ...result, synced: true };
  }

  return {
    ok: true,
    order,
    synced: true,
    message: "Status unchanged",
  };
}

function normalizeOrderCode(raw: string) {
  let code = String(raw || "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
  if (!code) return "";
  if (/^[0-9A-F]{8}$/.test(code)) code = "DL" + code;
  if (/^DL[0-9A-F]{8}$/.test(code)) return "DL-" + code.slice(2);
  if (code.startsWith("DL") && code.length > 2) return "DL-" + code.slice(2);
  return code;
}

function isServiceRole(req: Request) {
  const header = req.headers.get("Authorization") || "";
  const jwt = header.replace(/^Bearer\s+/i, "");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  return !!(serviceKey && jwt && jwt === serviceKey);
}

async function getRequestUser(req: Request) {
  const header = req.headers.get("Authorization") || "";
  const jwt = header.replace(/^Bearer\s+/i, "");
  if (!jwt || jwt.length < 40) return null;
  if (isServiceRole(req)) return null;
  const url = Deno.env.get("SUPABASE_URL")!;
  const anon = Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("SUPABASE_PUBLISHABLE_KEY") || "";
  const userClient = createClient(url, anon || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    global: { headers: { Authorization: header } },
    auth: { persistSession: false },
  });
  const { data, error } = await userClient.auth.getUser(jwt);
  if (error || !data.user) return null;
  return data.user;
}

async function authorizeFulfill(
  req: Request,
  admin: ReturnType<typeof createClient>,
  order: Record<string, unknown>,
  action: string,
) {
  if (isServiceRole(req)) return;

  if (action !== "retry" && order.payment_status !== "paid") {
    throw new Error("Order is not paid");
  }

  const user = await getRequestUser(req);
  if (!user) throw new Error("Sign-in required to fulfill this order");

  const { data: profile } = await admin.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (profile?.role === "admin") return;

  if (action === "retry") throw new Error("Admins only");

  if (order.buyer_id && order.buyer_id === user.id) return;

  if (!order.buyer_id) {
    const { data: pay } = await admin
      .from("payments")
      .select("user_id, status")
      .eq("order_id", order.id)
      .eq("status", "success")
      .maybeSingle();
    if (pay?.user_id && pay.user_id === user.id) return;
  }

  throw new Error("Not allowed to fulfill this order");
}

function json(payload: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

function createAdmin() {
  const url = Deno.env.get("SUPABASE_URL")!;
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  return createClient(url, key, { auth: { persistSession: false } });
}

async function requireAdmin(req: Request, admin: ReturnType<typeof createClient>) {
  const header = req.headers.get("Authorization") || "";
  const jwt = header.replace(/^Bearer\s+/i, "");
  if (!jwt || jwt.length < 40) throw new Error("Admin sign-in required");
  const url = Deno.env.get("SUPABASE_URL")!;
  const anon = Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("SUPABASE_PUBLISHABLE_KEY") || "";
  const userClient = createClient(url, anon || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    global: { headers: { Authorization: header } },
    auth: { persistSession: false },
  });
  const { data, error } = await userClient.auth.getUser(jwt);
  if (error || !data.user) throw new Error("Admin sign-in required");
  const { data: profile } = await admin.from("profiles").select("role").eq("id", data.user.id).maybeSingle();
  if (profile?.role !== "admin") throw new Error("Admins only");
  return data.user;
}

function normalizeDataplugNetwork(local: string) {
  const n = String(local || "").toLowerCase().trim();
  if (DATAPLUG_NETWORKS.has(n)) return n;
  if (n === "yello" || n === "mtn_ghana") return "mtn";
  if (n === "at" || n === "at_ishare" || n === "at_bigtime" || n === "airtel_tigo") return "airteltigo";
  if (n === "vodafone") return "telecel";
  if (n === "telecel_mashup") return "mashup";
  return n;
}

function buildDataplugPurchaseBody(phone: string, order: Record<string, unknown>) {
  const network = normalizeDataplugNetwork(String(order.network || ""));
  const gb = Number(order.gb);

  if (TEXT_PACKAGE_NETWORKS.has(network)) {
    const rawText = String(order.size_gb_text || "").trim();

    return {
      network,
      phone,
      size_gb_text: rawText,
    };
  }

  return {
    network,
    phone,
    size_gb: gb,
  };
}

function localPhone(raw: string) {
  let digits = String(raw || "").replace(/\D/g, "");
  if (digits.startsWith("233") && digits.length === 12) digits = "0" + digits.slice(3);
  if (digits.length === 9) digits = "0" + digits;
  return digits;
}

function isLowBalance(status: number, payload: unknown) {
  const blob = `${status} ${JSON.stringify(payload || {})}`.toLowerCase();
  return (
    status === 402 ||
    /insufficient/.test(blob) ||
    /low[_\s-]?balance/.test(blob) ||
    /not enough (funds|balance|credit)/.test(blob) ||
    /(wallet|balance).*(empty|low|insufficient)/.test(blob)
  );
}

function mapDelivery(status: string | undefined) {
  const s = String(status || "").toLowerCase().trim();
  if (
    s === "completed" ||
    s === "complete" ||
    s === "success" ||
    s === "successful" ||
    s === "delivered" ||
    s === "sent" ||
    s === "done"
  ) {
    return "delivered";
  }
  if (
    s === "failed" ||
    s === "error" ||
    s === "cancelled" ||
    s === "canceled" ||
    s === "rejected" ||
    s === "refunded"
  ) {
    return "failed";
  }
  return "processing";
}

async function dataplugJson(path: string, init: RequestInit = {}) {
  const key = Deno.env.get("DATAPLUG_API_KEY");
  if (!key) throw new Error("DATAPLUG_API_KEY is not configured in Supabase Edge Function Secrets");
  const res = await fetch(`${DATAPLUG_BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      ...(init.headers || {}),
    },
  });
  const text = await res.text();
  let payload: Record<string, unknown> = {};
  try {
    payload = text ? JSON.parse(text) : {};
  } catch {
    payload = { raw: text };
  }
  return { ...payload, _http: res.status, _ok: res.ok };
}

async function buyAndStore(admin: ReturnType<typeof createClient>, order: Record<string, unknown>, isRetry: boolean) {
  const phone = localPhone(String(order.recipient_number || ""));
  if (!/^0\d{9}$/.test(phone)) {
    return saveFailure(admin, order, "Invalid recipient number", "provider_error", false);
  }

  const network = normalizeDataplugNetwork(String(order.network || ""));
  if (TEXT_PACKAGE_NETWORKS.has(network) && !String(order.size_gb_text || "").trim()) {
    return saveFailure(
      admin,
      order,
      "Missing saved DataPlug catalog bundle label",
      "provider_error",
      false,
      network,
      isRetry,
    );
  }

  const purchaseBody = buildDataplugPurchaseBody(phone, order);
  const payload = await dataplugJson("/purchase", {
    method: "POST",
    body: JSON.stringify(purchaseBody),
  });

  if (!payload._ok || payload.success === false) {
    const http = Number(payload._http);
    const low = isLowBalance(http, payload);
    const retryable = low || http === 429 || http >= 500;
    const failReason = low
      ? "low_balance"
      : http === 429
      ? "rate_limited"
      : http === 404
      ? "package_not_found"
      : "provider_error";
    const message =
      http === 429
        ? "DataPlug rate limit: wait 65 seconds before reordering the same number and bundle."
        : String(payload.error || payload.message || payload.raw || "DataPlug rejected the order");
    return saveFailure(admin, order, message, failReason, retryable, network, isRetry);
  }

  const innerData = (payload.data as Record<string, unknown>) || {};
  const rawStatus = innerData.status ?? payload.status ?? "processing";
  const providerStatus = String(rawStatus);
  const providerRef = String(
    innerData.order_id || innerData.reference || payload.order_id || order.order_code || ""
  );

  const patch = {
    provider_ref: providerRef,
    provider_status: providerStatus,
    provider_network: network,
    provider_error: null,
    fail_reason: null,
    retryable: false,
    delivery_status: mapDelivery(providerStatus),
    last_retry_at: isRetry ? new Date().toISOString() : order.last_retry_at,
    retry_count: isRetry ? Number(order.retry_count || 0) + 1 : order.retry_count,
  };

  const { data, error } = await admin.from("orders").update(patch).eq("id", order.id).select().single();
  if (error) throw error;
  return {
    ok: true,
    retryable: false,
    fail_reason: null,
    message: patch.delivery_status === "delivered" ? "Delivered" : "Sent to DataPlug",
    order: data,
  };
}

async function pollAndStore(admin: ReturnType<typeof createClient>, order: Record<string, unknown>) {
  const ref = String(order.provider_ref || "");
  if (!ref) return order;

  const polled = await dataplugJson(`/track-order?reference=${encodeURIComponent(ref)}`, { method: "GET" });
  if (!polled._ok && Number(polled._http) === 404) return null;

  const innerData = (polled.data as Record<string, unknown>) || polled;
  if (!innerData.status && !polled._ok) return null;

  const wasFailed = String(order.delivery_status) === "failed";
  const status = String(innerData.status || order.provider_status || "processing");
  const delivery = mapDelivery(status);
  const failMessage =
    status.toLowerCase() === "refunded"
      ? "Order refunded to DataPlug API wallet"
      : String(innerData.message || innerData.error || order.provider_error || "Delivery failed");

  const patch: Record<string, unknown> = {
    provider_ref: String(innerData.order_id || order.provider_ref || ref),
    provider_status: status,
    delivery_status: delivery,
    provider_error: delivery === "failed" ? failMessage : null,
    fail_reason: delivery === "failed" ? order.fail_reason || "provider_error" : null,
    retryable: delivery === "failed" ? Boolean(order.retryable) : false,
  };

  if (wasFailed && delivery !== "failed") {
    patch.last_retry_at = new Date().toISOString();
    patch.retry_count = Number(order.retry_count || 0) + 1;
    patch.fail_reason = null;
    patch.provider_error = null;
    patch.retryable = false;
  }

  const { data, error } = await admin
    .from("orders")
    .update(patch)
    .eq("id", order.id)
    .select()
    .single();
  if (error) throw error;
  return data;
}

async function pollProviderOrder(admin: ReturnType<typeof createClient>, order: Record<string, unknown>) {
  const ref = String(order.provider_ref || "");
  if (!ref) return null;
  try {
    return await pollAndStore(admin, order);
  } catch {
    return null;
  }
}

async function saveFailure(
  admin: ReturnType<typeof createClient>,
  order: Record<string, unknown>,
  message: string,
  failReason: string,
  retryable: boolean,
  network?: string,
  isRetry = false,
) {
  const { data, error } = await admin
    .from("orders")
    .update({
      delivery_status: "failed",
      provider_error: message.slice(0, 500),
      fail_reason: failReason,
      retryable,
      provider_network: network || order.provider_network || null,
      last_retry_at: isRetry ? new Date().toISOString() : order.last_retry_at,
      retry_count: isRetry ? Number(order.retry_count || 0) + 1 : order.retry_count,
    })
    .eq("id", order.id)
    .select()
    .single();
  if (error) throw error;
  return {
    ok: false,
    retryable,
    fail_reason: failReason,
    message,
    order: data,
  };
}