const DataLogsAPI = (() => {
  const client = window.supabase.createClient(
    window.DATALOGS_CONFIG.supabaseUrl,
    window.DATALOGS_CONFIG.supabaseAnonKey
  );

  async function getSession() {
    const { data } = await client.auth.getSession();
    return data.session;
  }

  async function getUser() {
    const session = await getSession();
    return session?.user || null;
  }

  async function getProfile() {
    const user = await getUser();
    if (!user) return null;
    const { data, error } = await client.from("profiles").select("*").eq("id", user.id).maybeSingle();
    if (error) throw error;
    if (!data) return null;
    return { ...data, authEmail: user.email };
  }

  async function requireProfile(roles, loginUrl) {
    const session = await getSession();
    if (!session) {
      window.location.href = loginUrl;
      return null;
    }
    const profile = await getProfile();
    if (!profile) {
      window.location.href = loginUrl;
      return null;
    }
    if (profile.blocked) {
      await signOut();
      const blockedUrl = loginUrl.includes("?") ? `${loginUrl}&blocked=1` : `${loginUrl}?blocked=1`;
      window.location.href = blockedUrl;
      return null;
    }
    if (roles && !roles.includes(profile.role)) {
      window.location.href = loginUrl;
      return null;
    }
    return profile;
  }

  async function syncAgentActivation() {
    const { data, error } = await client.rpc("sync_agent_activation");
    if (error) throw error;
    const payload = typeof data === "string" ? JSON.parse(data) : data;
    return payload || { ok: true, required: false, activated: true, fee: 0 };
  }

  async function routeAgentAfterAuth() {
    const profile = await getProfile();
    if (!profile) return "auth.html";
    if (profile.role === "admin") return "../admin/dashboard.html";
    if (profile.role !== "agent") return "auth.html";
    try {
      const access = await syncAgentActivation();
      if (access.required && !access.activated) return "activate.html";
    } catch {
      /* if sync fails, try dashboard and let it re-check */
    }
    return "dashboard.html";
  }

  async function signUp({ name, email, phone, password, role, parentAgentId }) {
    const meta = {
      full_name: name.trim(),
      phone: phone.trim(),
      role: role === "agent" ? "agent" : "customer",
    };
    if (role === "agent" && parentAgentId) {
      meta.parent_agent_id = parentAgentId;
    }
    const { data, error } = await client.auth.signUp({
      email: email.trim(),
      password,
      options: { data: meta },
    });
    if (error) return { ok: false, message: error.message };
    return { ok: true, data };
  }

  async function signIn({ email, password }) {
    const { data, error } = await client.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    if (error) return { ok: false, message: error.message };
    try {
      const profile = await getProfile();
      if (profile?.blocked) {
        await client.auth.signOut();
        return { ok: false, message: "This account has been blocked. Contact DataLogs GH support." };
      }
    } catch {
      /* continue */
    }
    return { ok: true, data };
  }

  async function signOut() {
    await client.auth.signOut();
  }

  async function fetchPackages({ includeInactive = false, applyCustomPrices } = {}) {
    let query = client.from("packages").select("*").order("sort_order", { ascending: true });
    if (!includeInactive) query = query.eq("active", true);
    const { data, error } = await query;
    if (error) throw error;
    const rows = data || [];
    const useCustom = applyCustomPrices ?? !includeInactive;
    let customMap = new Map();
    let profile = null;
    if (useCustom) {
      try {
        const user = await getUser();
        if (user) {
          profile = await getProfile().catch(() => null);
          if (profile?.parent_agent_id) {
            const [{ data: subPrices }, { data: parentCustom }] = await Promise.all([
              client
                .from("subagent_package_prices")
                .select("package_id, agent_price")
                .eq("parent_id", profile.parent_agent_id),
              client
                .from("user_custom_prices")
                .select("package_id, agent_price")
                .eq("user_id", profile.parent_agent_id),
            ]);
            const parentMap = new Map((parentCustom || []).map((row) => [row.package_id, Number(row.agent_price)]));
            customMap = new Map((subPrices || []).map((row) => [row.package_id, Number(row.agent_price)]));
            rows.forEach((row) => {
              if (!customMap.has(row.id) && parentMap.has(row.id)) {
                customMap.set(row.id, parentMap.get(row.id));
              }
            });
          } else {
            const { data: custom } = await client
              .from("user_custom_prices")
              .select("package_id, agent_price")
              .eq("user_id", user.id);
            customMap = new Map((custom || []).map((row) => [row.package_id, Number(row.agent_price)]));
          }
        }
      } catch {
        /* guests have no custom prices */
      }
    }
    return rows.map((row) => {
      const mapped = mapPackage(row);
      if (customMap.has(row.id)) {
        mapped.agentPrice = customMap.get(row.id);
        mapped.customPriced = true;
        if (profile?.parent_agent_id) mapped.subagentPriced = true;
      }
      return mapped;
    });
  }

  async function fetchDataPlugPackages(network) {
    const supportedNetworks = [
      "mtn",
      "airteltigo",
      "telecel",
      "mtn_express",
      "mashup",
      "mtn_special",
      "telecel_special",
      "atbigtime",
    ];
    if (network && !supportedNetworks.includes(network)) {
      throw new Error(`Unsupported DataPlug network: ${network}`);
    }

    const { data, error } = await client.functions.invoke("fulfill-order", {
      body: { action: "get-packages", ...(network ? { network } : {}) },
    });
    if (error) throw error;
    if (!data || data.ok === false || data.success === false) {
      throw new Error(data?.message || `Could not fetch DataPlug packages for ${network || "all networks"}`);
    }

    function findPackageRows(value) {
      if (Array.isArray(value)) return value;
      if (!value || typeof value !== "object") return null;
      for (const key of ["packages", "data", "results"]) {
        const rows = findPackageRows(value[key]);
        if (rows) return rows;
      }
      return null;
    }

    const rows = findPackageRows(data.data) || findPackageRows(data.packages);
    if (!rows) throw new Error(`DataPlug returned an unexpected package list for ${network || "all networks"}`);
    return rows.map((row) => ({
      ...row,
      ...(!row.network && network ? { network } : {}),
    }));
  }

  async function upsertPackage(payload) {
    const row = {
      network: payload.network,
      gb: Number(payload.gb),
      size_gb_text: String(payload.size_gb_text || "").trim() || null,
      retail_price: Number(payload.retail_price),
      agent_price: Number(payload.agent_price),
      validity: payload.validity || "Non expiry",
      tag: payload.tag || null,
      active: payload.active !== false,
      sort_order: Number(payload.sort_order || 0),
    };
    if (payload.cost_price !== undefined && payload.cost_price !== null && payload.cost_price !== "") {
      row.cost_price = Number(payload.cost_price);
    }
    if (payload.id) row.id = payload.id;
    const { data, error } = await client.from("packages").upsert(row).select().single();
    if (error) throw error;
    return mapPackage(data);
  }

  async function deletePackage(id) {
    const { error } = await client.from("packages").delete().eq("id", id);
    if (error) throw error;
  }

  async function getStoreByAgent(agentId) {
    const { data, error } = await client.from("agent_stores").select("*").eq("agent_id", agentId).maybeSingle();
    if (error) throw error;
    return data;
  }

  async function getStoreBySlug(slug) {
    const { data, error } = await client.rpc("get_public_store_by_slug", { p_slug: slug });
    if (!error && data) return data;

    const { data: legacy, error: legacyError } = await client
      .from("agent_stores")
      .select("*")
      .eq("slug", slug)
      .maybeSingle();
    if (legacyError) throw legacyError;
    if (!legacy) return null;
    return { ...legacy, has_contact: false, contact_tel: null, contact_wa: null };
  }

  async function getStoreCatalog(slug) {
    const { data, error } = await client.rpc("get_store_catalog", { p_slug: slug });
    if (error) throw error;
    return data;
  }

  async function recordStoreView(slug) {
    const { error } = await client.rpc("record_store_view", { p_slug: slug });
    if (error) throw error;
  }

  async function getAgentStoreAnalytics(agentId) {
    const { data, error } = await client.rpc("get_agent_store_analytics", {
      p_agent_id: agentId || null,
    });
    if (error) throw error;
    return data;
  }

  async function saveStore(agentId, payload) {
    let slug = slugify(payload.slug || payload.name);
    if (!slug) throw new Error("Give your store a name first.");

    const existing = await getStoreByAgent(agentId);
    const row = {
      agent_id: agentId,
      name: payload.name.trim(),
      slug,
      tagline: (payload.tagline || "").trim(),
      description: (payload.description || "").trim() || null,
      logo_url: (payload.logo_url || "").trim() || null,
      banner_url: (payload.banner_url || "").trim() || null,
      promo_message: (payload.promo_message || "").trim() || null,
      location: (payload.location || "").trim() || null,
      contact_email: (payload.contact_email || "").trim() || null,
      theme: String(payload.theme || "classic").trim() || "classic",
      accent_color: String(payload.accent_color || "sea").trim() || "sea",
      networks: payload.networks,
      published: payload.published !== false,
      opening_hours: payload.opening_hours || undefined,
      delivery_notes: payload.delivery_notes || undefined,
    };

    if (existing) {
      const { data, error } = await client
        .from("agent_stores")
        .update(row)
        .eq("agent_id", agentId)
        .select()
        .single();
      if (error) throw error;
      return data;
    }

    const { data, error } = await client.from("agent_stores").insert(row).select().single();
    if (error) {
      if (String(error.message).includes("duplicate") || error.code === "23505") {
        row.slug = `${slug}-${Math.random().toString(36).slice(2, 5)}`;
        const retry = await client.from("agent_stores").insert(row).select().single();
        if (retry.error) throw retry.error;
        return retry.data;
      }
      throw error;
    }
    return data;
  }

  async function placeOrder() {
    throw new Error("Direct orders are disabled. Pay with MoMo/card or wallet checkout.");
  }

  async function placeOrderWithWallet({ packageId, recipientNumber, sizeGbText }) {
    const { data, error } = await client.rpc("place_order_with_wallet", {
      p_package_id: packageId,
      p_recipient_number: recipientNumber,
      p_size_gb_text: sizeGbText || null,
    });
    if (error) throw error;
    // Start provider send immediately; checkout may also await fulfill (idempotent).
    if (data?.id) {
      fulfillOrder(data.id).catch(() => {});
    }
    return data;
  }

  async function fulfillOrder(orderId, { retry = false } = {}) {
    const { data, error } = await client.functions.invoke("fulfill-order", {
      body: { action: retry ? "retry" : "fulfill", orderId },
    });
    if (data && typeof data === "object") return data;
    if (error) throw error;
    return data;
  }

  async function recordOrderRetry(orderId) {
    const { data, error } = await client.rpc("admin_record_order_retry", {
      p_order_id: orderId,
    });
    if (error) throw error;
    return data;
  }

  async function syncOrderDelivery(orderCode) {
    const cfg = window.DATALOGS_CONFIG;
    if (!cfg?.supabaseUrl || !cfg?.supabaseAnonKey) throw new Error("Tracking sync unavailable");
    const session = await getSession();
    const token = session?.access_token || cfg.supabaseAnonKey;
    const res = await fetch(`${cfg.supabaseUrl}/functions/v1/fulfill-order`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: cfg.supabaseAnonKey,
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ action: "sync_status", orderCode }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.ok === false) throw new Error(data.message || "Could not refresh delivery status");
    return data;
  }

  async function providerBalance() {
    const invoke = client.functions.invoke("fulfill-order", {
      body: { action: "balance" },
    });
    const timeout = new Promise((_, reject) => {
      setTimeout(() => reject(new Error("Provider balance timed out")), 8000);
    });
    const { data, error } = await Promise.race([invoke, timeout]);
    if (data && typeof data === "object") return data;
    if (error) throw error;
    return data;
  }

  function publicDeliveryStatus(status) {
    return status === "delivered" || status === "completed" ? "completed" : "processing";
  }

  function maskPublicOrder(order) {
    if (!order) return order;
    return {
      ...order,
      delivery_status: publicDeliveryStatus(order.delivery_status),
      fail_reason: null,
      provider_error: null,
      provider_status: null,
      retryable: false,
    };
  }

  async function myOrders() {
    const { data, error } = await client
      .from("orders")
      .select("*, agent_stores(name, slug)")
      .order("created_at", { ascending: false });
    if (error) throw error;
    return (data || []).map(maskPublicOrder);
  }

  async function customerOrders() {
    const profile = await getProfile();
    if (!profile || profile.role !== "customer") {
      throw new Error("A signed-in member account is required to view order history.");
    }
    const pageSize = 1000;
    const rows = [];
    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await client
        .from("orders")
        .select("id, order_code, package_id, network, gb, recipient_number, amount_paid, payment_status, delivery_status, pricing_tier, created_at, updated_at")
        .eq("buyer_id", profile.id)
        .order("created_at", { ascending: false })
        .order("id", { ascending: true })
        .range(offset, offset + pageSize - 1);
      if (error) throw error;
      const page = data || [];
      rows.push(...page);
      if (page.length < pageSize) return rows;
    }
  }

  async function allOrders() {
    const { data, error } = await client
      .from("orders")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(400);
    if (error) throw error;
    return data || [];
  }

  async function adminOverviewOrders({ from, to } = {}) {
    const pageSize = 1000;
    const rows = [];
    for (let offset = 0; ; offset += pageSize) {
      let query = client
        .from("orders")
        .select("*")
        .order("created_at", { ascending: false })
        .range(offset, offset + pageSize - 1);
      if (from) query = query.gte("created_at", from);
      if (to) query = query.lt("created_at", to);
      const { data, error } = await query;
      if (error) throw error;
      const page = data || [];
      rows.push(...page);
      if (page.length < pageSize) return rows;
    }
  }

  async function updateOrder(id, patch) {
    const { data, error } = await client.from("orders").update(patch).eq("id", id).select().single();
    if (error) throw error;
    return data;
  }

  async function allUsers() {
    const { data, error } = await client
      .from("profiles")
      .select("*")
      .order("created_at", { ascending: false });
    if (error) throw error;
    return data || [];
  }

  async function updateUserRole(id, role) {
    const { data, error } = await client.from("profiles").update({ role }).eq("id", id).select().single();
    if (error) throw error;
    return data;
  }

  async function allStores() {
    const { data, error } = await client
      .from("agent_stores")
      .select("*")
      .order("updated_at", { ascending: false });
    if (error) throw error;
    return data || [];
  }

  async function adminDashboardData() {
    const { data, error } = await client.rpc("admin_dashboard_data");
    if (error) throw error;
    const payload = typeof data === "string" ? JSON.parse(data) : data;
    return payload || { users: [], packages: [], orders: [], stores: [] };
  }

  async function adminPlatformStats() {
    const { data, error } = await client.rpc("admin_platform_stats");
    if (error) throw error;
    return typeof data === "string" ? JSON.parse(data) : data || {};
  }

  async function resetPlatformRevenue() {
    const { data, error } = await client.rpc("reset_platform_revenue");
    if (error) throw error;
    return typeof data === "string" ? JSON.parse(data) : data || {};
  }

  async function getWallet(agentId) {
    const id = agentId || (await getProfile())?.id;
    if (!id) return null;
    const { data, error } = await client.from("wallets").select("*").eq("agent_id", id).maybeSingle();
    if (error) throw error;
    return data || { agent_id: id, balance: 0 };
  }

  async function getWalletTransactions(agentId) {
    let query = client.from("wallet_transactions").select("*").order("created_at", { ascending: false }).limit(80);
    if (agentId) query = query.eq("agent_id", agentId);
    const { data, error } = await query;
    if (error) throw error;
    return data || [];
  }

  async function getWithdrawals() {
    const { data, error } = await client
      .from("withdrawals")
      .select("*, profiles:agent_id(full_name, email)")
      .order("created_at", { ascending: false });
    if (error) throw error;
    return data || [];
  }

  async function requestWithdrawal({ amount, momoNumber, accountName, network }) {
    const { data, error } = await client.rpc("request_withdrawal", {
      p_amount: Number(amount),
      p_momo_number: momoNumber,
      p_account_name: accountName || null,
      p_network: network,
      p_method: "momo",
    });
    if (error) throw error;
    return data;
  }

  async function reviewWithdrawal({ id, decision, note }) {
    const { data, error } = await client.rpc("review_withdrawal", {
      p_withdrawal_id: id,
      p_decision: decision,
      p_note: note || null,
    });
    if (error) throw error;
    return data;
  }

  async function getAgentStorePrices(agentId) {
    let query = client.from("agent_store_prices").select("*");
    if (agentId) query = query.eq("agent_id", agentId);
    const { data, error } = await query;
    if (error) throw error;
    return data || [];
  }

  async function setAgentPackageProfit(packageId, profit) {
    const { data, error } = await client.rpc("set_agent_package_profit", {
      p_package_id: packageId,
      p_profit: Number(profit),
    });
    if (error) throw error;
    return data;
  }

  async function setAgentPackageProfits(items) {
    const list = Array.isArray(items) ? items : [];
    const results = [];
    for (const item of list) {
      const row = await setAgentPackageProfit(item.packageId, item.profit);
      results.push(row);
    }
    return results;
  }

  async function setAgentSubagentsEnabled(enabled) {
    const { data, error } = await client.rpc("set_agent_subagents_enabled", {
      p_enabled: !!enabled,
    });
    if (error) throw error;
    return data;
  }

  async function setSubagentPackagePrice(packageId, agentPrice) {
    const { data, error } = await client.rpc("set_subagent_package_price", {
      p_package_id: packageId,
      p_agent_price: Number(agentPrice),
    });
    if (error) throw error;
    return data;
  }

  async function setSubagentPackagePrices(items) {
    const list = Array.isArray(items) ? items : [];
    const results = [];
    for (const item of list) {
      results.push(await setSubagentPackagePrice(item.packageId, item.agentPrice));
    }
    return results;
  }

  async function getSubagentPackagePrices(parentId) {
    const id = parentId || (await getProfile())?.id;
    if (!id) return [];
    const { data, error } = await client
      .from("subagent_package_prices")
      .select("*")
      .eq("parent_id", id);
    if (error) throw error;
    return data || [];
  }

  async function listMySubagents() {
    const { data, error } = await client.rpc("list_my_subagents");
    if (error) throw error;
    return typeof data === "string" ? JSON.parse(data) : data || [];
  }

  async function resolveSubagentInvite(ref) {
    const { data, error } = await client.rpc("resolve_subagent_invite", {
      p_ref: String(ref || "").trim(),
    });
    if (error) throw error;
    return typeof data === "string" ? JSON.parse(data) : data;
  }

  async function updatePackagePrices(payloads) {
    const list = Array.isArray(payloads) ? payloads : [];
    const results = [];
    for (const payload of list) {
      const retailPrice = Number(payload.retail_price);
      const agentPrice = Number(payload.agent_price);
      if (!payload.id || !Number.isFinite(retailPrice) || !Number.isFinite(agentPrice)) {
        throw new Error("Package price update requires an id and valid selling prices");
      }
      const { data, error } = await client
        .from("packages")
        .update({
          retail_price: retailPrice,
          agent_price: agentPrice,
          active: payload.active !== false,
        })
        .eq("id", payload.id)
        .select("id")
        .single();
      if (error) throw error;
      results.push(data);
    }
    return results;
  }

  async function trackOrdersByPhone(phone) {
    const { data, error } = await client.rpc("track_orders_by_phone", {
      p_phone: phone,
    });
    if (error) throw error;
    return data || [];
  }

  async function trackOrderByCode(code) {
    const { data, error } = await client.rpc("track_order_by_code", { p_code: code });
    if (error) throw error;
    return data || [];
  }

  async function trendingPackages(limit = 6) {
    const { data, error } = await client.rpc("trending_packages", { p_limit: limit });
    if (error) throw error;
    return data || [];
  }

  async function checkRefundEligibility(orderCode, reason, phone) {
    const { data, error } = await client.rpc("check_refund_eligibility", {
      p_order_code: orderCode,
      p_reason: reason,
      p_phone: phone || null,
    });
    if (error) throw error;
    return data;
  }

  async function createRefundRequest(orderCode, reason, detail, phone) {
    const { data, error } = await client.rpc("create_refund_request", {
      p_order_code: orderCode,
      p_reason: reason,
      p_reason_detail: detail || null,
      p_phone: phone || null,
    });
    if (error) throw error;
    return data;
  }

  async function confirmRefundRequest(refundId) {
    const { data, error } = await client.rpc("confirm_refund_request", { p_refund_id: refundId });
    if (error) throw error;
    return data;
  }

  async function getRefundDetail(refundCode, phone) {
    const { data, error } = await client.rpc("get_refund_detail", {
      p_refund_code: refundCode,
      p_phone: phone || null,
    });
    if (error) throw error;
    return data;
  }

  async function listMyRefunds(phone) {
    const { data, error } = await client.rpc("list_my_refunds", { p_phone: phone || null });
    if (error) throw error;
    return data || [];
  }

  async function adminListRefunds(status = "all") {
    const { data, error } = await client.rpc("admin_list_refunds", { p_status: status });
    if (error) throw error;
    return data || [];
  }

  async function adminReviewRefund(refundId, action, note) {
    const { data, error } = await client.rpc("admin_review_refund", {
      p_refund_id: refundId,
      p_action: action,
      p_note: note || null,
    });
    if (error) throw error;
    return data;
  }

  async function adminRefundStats() {
    const { data, error } = await client.rpc("admin_refund_stats");
    if (error) throw error;
    return data;
  }

  async function routeCustomerAfterAuth() {
    const profile = await getProfile();
    if (!profile) return "../customer/auth.html";
    if (profile.role === "admin") return "../admin/dashboard.html";
    if (profile.role === "agent") return "../agent/dashboard.html";
    return "dashboard.html";
  }

  async function getSiteSettings() {
    const { data, error } = await client.from("site_settings").select("*").eq("id", 1).maybeSingle();
    if (error) throw error;
    return data || { whatsapp_channel_url: "", support_contact: "", support_label: "Support" };
  }

  async function updateSiteSettings({
    whatsappChannelUrl,
    supportContact,
    supportLabel,
    withdrawalThreshold,
    agentActivationFeeEnabled,
    agentActivationFee,
    packagesAvailable,
  }) {
    const { data, error } = await client.rpc("update_site_settings", {
      p_whatsapp_channel_url: whatsappChannelUrl || "",
      p_support_contact: supportContact || "",
      p_support_label: supportLabel || "Support",
      p_withdrawal_threshold:
        withdrawalThreshold == null || withdrawalThreshold === "" ? null : Number(withdrawalThreshold),
      p_agent_activation_fee_enabled:
        agentActivationFeeEnabled == null ? null : !!agentActivationFeeEnabled,
      p_agent_activation_fee:
        agentActivationFee == null || agentActivationFee === "" ? null : Number(agentActivationFee),
      p_packages_available: packagesAvailable == null ? null : !!packagesAvailable,
    });
    if (error) throw error;
    return data;
  }

  async function adminCreditWallet(userId, amount, note) {
    const { data, error } = await client.rpc("admin_credit_wallet", {
      p_user_id: userId,
      p_amount: Number(amount),
      p_note: note || null,
    });
    if (error) throw error;
    return data;
  }

  async function adminSetBlocked(userId, blocked) {
    const { data, error } = await client.rpc("admin_set_blocked", {
      p_user_id: userId,
      p_blocked: !!blocked,
    });
    if (error) throw error;
    return data;
  }

  async function getUserCustomPrices(userId) {
    const { data, error } = await client.from("user_custom_prices").select("*").eq("user_id", userId);
    if (error) throw error;
    return data || [];
  }

  async function adminSetCustomPrice(userId, packageId, agentPrice) {
    const { data, error } = await client.rpc("admin_set_custom_price", {
      p_user_id: userId,
      p_package_id: packageId,
      p_agent_price: agentPrice == null || agentPrice === "" ? null : Number(agentPrice),
    });
    if (error) throw error;
    return data;
  }

  async function ordersForUser(userId) {
    const { data, error } = await client
      .from("orders")
      .select("*, agent_stores(name, slug)")
      .eq("buyer_id", userId)
      .order("created_at", { ascending: false });
    if (error) throw error;
    return data || [];
  }

  async function adminAgentDashboard(agentId) {
    const viewer = await getProfile();
    if (viewer?.role !== "admin") {
      throw new Error("Administrator access is required to view agent dashboards.");
    }
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(agentId || ""))) {
      throw new Error("Choose a valid agent account.");
    }

    const { data: agent, error: agentError } = await client
      .from("profiles")
      .select("id, full_name, email, phone, role, blocked, created_at")
      .eq("id", agentId)
      .maybeSingle();
    if (agentError) throw agentError;
    if (!agent || agent.role !== "agent") {
      throw new Error("This account is not a registered agent.");
    }

    const [wallet, transactions, store] = await Promise.all([
      getWallet(agent.id),
      getWalletTransactions(agent.id),
      getStoreByAgent(agent.id),
    ]);

    const pageSize = 1000;
    const orders = [];
    for (let offset = 0; ; offset += pageSize) {
      let query = client
        .from("orders")
        .select("id, order_code, buyer_id, agent_store_id, package_id, network, gb, recipient_number, amount_paid, pricing_tier, payment_status, delivery_status, created_at")
        .order("created_at", { ascending: false })
        .order("id", { ascending: true });
      if (store?.id) {
        query = query.or(`buyer_id.eq.${agent.id},agent_store_id.eq.${store.id}`);
      } else {
        query = query.eq("buyer_id", agent.id);
      }
      const { data, error } = await query.range(offset, offset + pageSize - 1);
      if (error) throw error;
      const page = data || [];
      orders.push(...page);
      if (page.length < pageSize) break;
    }

    let analytics = null;
    let analyticsError = null;
    if (store) {
      try {
        analytics = await getAgentStoreAnalytics(agent.id);
      } catch (error) {
        analyticsError = error.message || "Store analytics could not be loaded.";
      }
    }

    return { agent, wallet, transactions, store, orders, analytics, analyticsError };
  }

  async function listApiKeys() {
    const { data, error } = await client.rpc("list_agent_api_keys");
    if (error) throw error;
    return data || [];
  }

  async function createApiKey(name) {
    const { data, error } = await client.rpc("create_agent_api_key", { p_name: name || "Website" });
    if (error) throw error;
    return data;
  }

    async function revokeApiKey(id) {
    const { data, error } = await client.rpc("revoke_agent_api_key", { p_id: id });
    if (error) throw error;
    return data;
  }

  async function adminApiConsole() {
    const { data, error } = await client.rpc("admin_api_console");
    if (error) throw error;
    const payload = typeof data === "string" ? JSON.parse(data) : data;
    return payload || { stats: {}, agents: [], keys: [], requests: [] };
  }

  async function adminCreateUserApiKey(userId, name) {
    const { data, error } = await client.rpc("admin_create_user_api_key", {
      p_user_id: userId,
      p_name: name || "Website",
    });
    if (error) throw error;
    return data;
  }

  async function adminRevokeApiKey(id) {
    const { data, error } = await client.rpc("admin_revoke_api_key", { p_id: id });
    if (error) throw error;
    return data;
  }

  async function adminSetApiDisabled(userId, disabled) {
    const { data, error } = await client.rpc("admin_set_api_disabled", {
      p_user_id: userId,
      p_disabled: disabled,
    });
    if (error) throw error;
    return data;
  }

  function storePublicUrl(slug) {
    if (window.location.pathname.includes("/agent/") || window.location.pathname.includes("/admin/")) {
      return new URL(`../store.html?s=${encodeURIComponent(slug)}`, window.location.href).href;
    }
    return new URL(`store.html?s=${encodeURIComponent(slug)}`, window.location.href).href;
  }

  async function listNotifications({ limit = 30, offset = 0, category = null, unreadOnly = false } = {}) {
    const { data, error } = await client.rpc("list_my_notifications", {
      p_limit: limit,
      p_offset: offset,
      p_category: category,
      p_unread_only: unreadOnly,
    });
    if (error) throw error;
    const payload = typeof data === "string" ? JSON.parse(data) : data;
    return payload || { ok: true, unread: 0, items: [] };
  }

  async function unreadNotificationCount() {
    const { data, error } = await client.rpc("unread_notification_count");
    if (error) throw error;
    return Number(data || 0);
  }

  async function markNotificationRead(id, source = "personal") {
    const { data, error } = await client.rpc("mark_notification_read", {
      p_id: id,
      p_source: source || "personal",
    });
    if (error) throw error;
    return typeof data === "string" ? JSON.parse(data) : data;
  }

  async function markAllNotificationsRead() {
    const { data, error } = await client.rpc("mark_all_notifications_read");
    if (error) throw error;
    return typeof data === "string" ? JSON.parse(data) : data;
  }

  async function archiveNotification(id) {
    const { data, error } = await client.rpc("archive_notification", { p_id: id });
    if (error) throw error;
    return typeof data === "string" ? JSON.parse(data) : data;
  }

  async function getNotificationPreferences() {
    const { data, error } = await client.rpc("get_notification_preferences");
    if (error) throw error;
    return data;
  }

  async function updateNotificationPreferences(prefs) {
    const { data, error } = await client.rpc("update_notification_preferences", {
      p_order_updates: prefs.order_updates ?? null,
      p_payment_updates: prefs.payment_updates ?? null,
      p_wallet_activity: prefs.wallet_activity ?? null,
      p_refund_updates: prefs.refund_updates ?? null,
      p_dispute_updates: prefs.dispute_updates ?? null,
      p_promotional: prefs.promotional ?? null,
    });
    if (error) throw error;
    return data;
  }

  async function adminCreateAnnouncement({ title, body, audience = "all", priority = "normal", actionUrl = null }) {
    const { data, error } = await client.rpc("admin_create_announcement", {
      p_title: title,
      p_body: body,
      p_audience: audience,
      p_priority: priority,
      p_action_url: actionUrl,
    });
    if (error) throw error;
    return data;
  }

  async function adminListNotifications({ limit = 50, offset = 0 } = {}) {
    const { data, error } = await client.rpc("admin_list_notifications", {
      p_limit: limit,
      p_offset: offset,
    });
    if (error) throw error;
    return typeof data === "string" ? JSON.parse(data) : data || [];
  }

  return {
    client,
    getSession,
    getUser,
    getProfile,
    requireProfile,
    syncAgentActivation,
    routeAgentAfterAuth,
    routeCustomerAfterAuth,
    signUp,
    signIn,
    signOut,
    fetchPackages,
    fetchDataPlugPackages,
    upsertPackage,
    updatePackagePrices,
    deletePackage,
    getStoreByAgent,
    getStoreBySlug,
    getStoreCatalog,
    recordStoreView,
    getAgentStoreAnalytics,
    saveStore,
    placeOrder,
    placeOrderWithWallet,
    fulfillOrder,
    recordOrderRetry,
    syncOrderDelivery,
    providerBalance,
    myOrders,
    customerOrders,
    allOrders,
    adminOverviewOrders,
    updateOrder,
    allUsers,
    updateUserRole,
    allStores,
    adminDashboardData,
    adminPlatformStats,
    resetPlatformRevenue,
    getWallet,
    getWalletTransactions,
    getWithdrawals,
    requestWithdrawal,
    reviewWithdrawal,
    getAgentStorePrices,
    setAgentPackageProfit,
    setAgentPackageProfits,
    setAgentSubagentsEnabled,
    setSubagentPackagePrice,
    setSubagentPackagePrices,
    getSubagentPackagePrices,
    listMySubagents,
    resolveSubagentInvite,
    trackOrdersByPhone,
    trackOrderByCode,
    trendingPackages,
    checkRefundEligibility,
    createRefundRequest,
    confirmRefundRequest,
    getRefundDetail,
    listMyRefunds,
    adminListRefunds,
    adminReviewRefund,
    adminRefundStats,
    getSiteSettings,
    updateSiteSettings,
    adminCreditWallet,
    adminSetBlocked,
    getUserCustomPrices,
    adminSetCustomPrice,
    ordersForUser,
    adminAgentDashboard,
    listApiKeys,
    createApiKey,
    revokeApiKey,
    adminApiConsole,
    adminCreateUserApiKey,
    adminRevokeApiKey,
    adminSetApiDisabled,
    storePublicUrl,
    listNotifications,
    unreadNotificationCount,
    markNotificationRead,
    markAllNotificationsRead,
    archiveNotification,
    getNotificationPreferences,
    updateNotificationPreferences,
    adminCreateAnnouncement,
    adminListNotifications,
  };
})();
