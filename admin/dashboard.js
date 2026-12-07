(async function adminDashboard() {
  const bootError = (message) => {
    const el = document.getElementById("overview-orders");
    if (el) {
      el.className = "empty-state";
      el.textContent = message;
    }
  };

  let profile;
  try {
    profile = await DataLogsAPI.requireProfile(["admin"], "../index.html");
  } catch (err) {
    bootError(err.message || "Could not load the admin session.");
    return;
  }
  if (!profile) return;

  try {
  const shell = document.getElementById("dash-shell");
  const titles = {
    overview: ["Overview", "Control center"],
    packages: ["Packages & Pricing", "Retail & agent pricing"],
    orders: ["Orders", "Payments and delivery"],
    users: ["Agents & Users", "Account controls and read-only agent dashboards"],
    stores: ["Stores", "Agent mini storefronts"],
    flyer: ["Flyers", "Download a price poster for datalogs.shop"],
    api: ["API", "Keys, access, and live requests"],
    withdrawals: ["Wallet / Payouts", "Approve or decline agent cash-outs"],
    refunds: ["Refunds", "Review and process customer refunds"],
    settings: ["Settings", "WhatsApp, support, and withdrawal threshold"],
  };

  let orderFilter = "all";
  let packageFilter = "mtn";
  let withdrawFilter = "pending";
  let refundFilter = "all";
  let withdrawalsCache = [];
  let refundsCache = [];
  let ordersCache = [];
  let usersCache = [];
  let packagesCache = [];
  const packagePriceDrafts = new Map();
  let storesCache = [];
  let selectedUserId = null;
  let selectedUserView = "details";
  let overviewRange = "all";
  let overviewOrdersCache = null;
  let overviewRequestId = 0;

  document.getElementById("user-name").textContent = profile.full_name || "Admin";
  document.getElementById("user-email").textContent = profile.email || profile.authEmail || "";
  document.getElementById("user-avatar").textContent = (profile.full_name || "A").charAt(0).toUpperCase();

  function setCollapseIcon(collapsed) {
    var btn = document.getElementById("collapse-btn");
    if (!btn) return;
    btn.setAttribute("data-icon", collapsed ? "expand" : "collapse");
    btn.setAttribute("aria-label", collapsed ? "Expand sidebar" : "Collapse sidebar");
    btn.setAttribute("title", collapsed ? "Expand sidebar" : "Collapse sidebar");
    btn.setAttribute("aria-expanded", String(!collapsed));
    window.DashIcons?.paint(btn);
  }

  document.getElementById("collapse-btn").addEventListener("click", () => {
    shell.classList.toggle("collapsed");
    setCollapseIcon(shell.classList.contains("collapsed"));
  });
  const mobileMenuButton = document.getElementById("mobile-menu-btn");
  function setMobileMenuOpen(open) {
    shell.classList.toggle("mobile-open", open);
    mobileMenuButton?.setAttribute("aria-expanded", String(open));
    mobileMenuButton?.setAttribute("aria-label", open ? "Close menu" : "Open menu");
    const label = mobileMenuButton?.querySelector(".mobile-menu-label");
    if (label) label.textContent = open ? "Close" : "Menu";
  }
  mobileMenuButton?.addEventListener("click", () => setMobileMenuOpen(!shell.classList.contains("mobile-open")));
  document.getElementById("dash-scrim")?.addEventListener("click", () => setMobileMenuOpen(false));
  document.getElementById("logout-btn").addEventListener("click", async () => {
    await DataLogsAPI.signOut();
    window.location.href = "../agent/auth.html";
  });

  document.querySelectorAll("[data-panel]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (btn.dataset.panel === "users") selectedUserId = null;
      showPanel(btn.dataset.panel);
    });
  });

  function showPanel(id) {
    document.querySelectorAll("[data-panel]").forEach((btn) => btn.classList.toggle("active", btn.dataset.panel === id));
    document.querySelectorAll("[data-panel-view]").forEach((panel) =>
      panel.classList.toggle("active", panel.dataset.panelView === id)
    );
    const [title, sub] = titles[id];
    document.getElementById("panel-title").textContent = title;
    document.getElementById("panel-sub").textContent = sub;
    setMobileMenuOpen(false);
    if (id === "users") {
      if (selectedUserId) {
        if (selectedUserView === "agent-dashboard") {
          showAgentDashboard(selectedUserId);
        } else {
          showUserDetail(selectedUserId);
        }
      } else {
        showUsersList();
      }
    }
    if (id === "settings") loadSettingsForm();
    if (id === "api") loadApiConsole();
    if (id === "withdrawals") loadWithdrawals();
    if (id === "refunds") loadRefunds();
    if (id === "flyer") populateFlyerStoreSelect();
  }

  function showUsersList() {
    selectedUserId = null;
    selectedUserView = "details";
    document.getElementById("users-list-view").classList.remove("is-hidden");
    document.getElementById("user-detail-view").classList.add("is-hidden");
    document.getElementById("panel-title").textContent = titles.users[0];
    document.getElementById("panel-sub").textContent = titles.users[1];
  }

  function setUserDetailVisible() {
    document.getElementById("users-list-view").classList.add("is-hidden");
    document.getElementById("user-detail-view").classList.remove("is-hidden");
  }

  async function loadPackagesAvailability() {
    const toggle = document.getElementById("packages-available-toggle");
    if (!toggle) return;
    try {
      const settings = await DataLogsAPI.getSiteSettings();
      toggle.checked = settings?.packages_available !== false;
    } catch {
      toggle.checked = true;
    }
  }

  async function savePackagesAvailability(enabled) {
    const error = document.getElementById("packages-availability-error");
    if (error) error.hidden = true;
    const settings = await DataLogsAPI.getSiteSettings().catch(() => ({}));
    await DataLogsAPI.updateSiteSettings({
      whatsappChannelUrl: settings?.whatsapp_channel_url || "",
      supportContact: settings?.support_contact || "",
      supportLabel: settings?.support_label || "Support",
      withdrawalThreshold: settings?.withdrawal_threshold ?? 13,
      agentActivationFeeEnabled: settings?.agent_activation_fee_enabled,
      agentActivationFee: settings?.agent_activation_fee ?? 0,
      packagesAvailable: enabled,
    });
  }

  document.getElementById("packages-available-toggle")?.addEventListener("change", async (event) => {
    const toggle = event.target;
    const error = document.getElementById("packages-availability-error");
    toggle.disabled = true;
    try {
      await savePackagesAvailability(toggle.checked);
    } catch (err) {
      toggle.checked = !toggle.checked;
      if (error) {
        error.hidden = false;
        error.textContent = err.message || "Could not update package sales setting.";
      }
    } finally {
      toggle.disabled = false;
    }
  });

  const form = document.getElementById("package-form");
  form?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const error = document.getElementById("package-error");
    error.hidden = true;
    const data = Object.fromEntries(new FormData(form).entries());
    try {
      const existing = await DataLogsAPI.fetchPackages({ includeInactive: true });
      const sameNetwork = existing.filter((p) => p.network === data.network && p.id !== data.id);
      const sortOrder = Math.round(Number(data.gb) * 10);
      const editing = existing.find((p) => p.id === data.id);
      await DataLogsAPI.upsertPackage({
        id: data.id || undefined,
        network: data.network,
        gb: data.gb,
        size_gb_text: data.size_gb_text,
        retail_price: data.retail_price,
        agent_price: data.agent_price,
        validity: "Non expiry",
        tag: null,
        sort_order: sortOrder || sameNetwork.length + 1,
        active: document.getElementById("package-active")?.checked !== false,
      });
      form.reset();
      document.getElementById("package-id").value = "";
      document.getElementById("package-active").checked = true;
      await refreshAll();
    } catch (err) {
      error.hidden = false;
      error.textContent = err.message || "Could not save package.";
    }
  });

  document.getElementById("package-reset")?.addEventListener("click", () => {
    form?.reset();
    const idInput = document.getElementById("package-id");
    if (idInput) idInput.value = "";
    const activeInput = document.getElementById("package-active");
    if (activeInput) activeInput.checked = true;
  });

  const dataplugNetworks = [
    "mtn",
    "airteltigo",
    "telecel",
    "mtn_express",
    "mashup",
    "mtn_special",
    "telecel_special",
    "atbigtime",
  ];
  const textBundleNetworks = new Set(["mashup", "mtn_special", "telecel_special"]);
  const networkAliases = {
    mtn: "mtn",
    yello: "mtn",
    mtn_ghana: "mtn",
    airteltigo: "airteltigo",
    airtel_tigo: "airteltigo",
    at: "airteltigo",
    at_ishare: "airteltigo",
    telecel: "telecel",
    vodafone: "telecel",
    mtn_express: "mtn_express",
    mashup: "mashup",
    mtn_mashup: "mashup",
    mtn_special: "mtn_special",
    telecel_special: "telecel_special",
    atbigtime: "atbigtime",
    at_bigtime: "atbigtime",
  };

  function normalizeDataPlugNetwork(value) {
    const key = String(value || "")
      .toLowerCase()
      .trim()
      .replace(/[\s-]+/g, "_")
      .replace(/[^a-z0-9_]/g, "")
      .replace(/_+/g, "_");
    return networkAliases[key] || null;
  }

  function normalizeCatalogSizeGb(item) {
    const fields = [
      item.size_gb,
      item.gb,
      item.gb_size,
      item.data_size_gb,
      item.bundle_size_gb,
      item.size,
      item.package_size,
    ];
    for (const value of fields) {
      if (value === undefined || value === null || value === "") continue;
      if (typeof value === "number") return value;
      const match = String(value).trim().match(/^(\d+(?:\.\d+)?)\s*(?:gb)?$/i);
      if (match) return Number(match[1]);
    }
    return NaN;
  }

  function normalizeCatalogCost(item) {
    const fields = [
      item.cost_price,
      item.costPrice,
      item.wholesale_price,
      item.wholesalePrice,
      item.wholesale,
      item.cost,
      item.price,
      item.price_ghs,
      item.package_price,
      item.unit_price,
      item.unitPrice,
    ];
    for (const value of fields) {
      if (value === undefined || value === null || value === "") continue;
      const normalized = typeof value === "number"
        ? value
        : Number(String(value).replace(/,/g, "").replace(/[^\d.+-]/g, ""));
      if (Number.isFinite(normalized)) return normalized;
    }
    return NaN;
  }

  function normalizeCatalogLabel(item) {
    return String(
      item.size_gb_text ??
      item.package_name ??
      item.bundle_name ??
      item.size_label ??
      item.name ??
      item.label ??
      ""
    ).trim() || null;
  }

  document.getElementById("packages-sync-dataplug")?.addEventListener("click", async (event) => {
    const button = event.currentTarget;
    const status = document.getElementById("packages-sync-status");
    let added = 0;
    let updated = 0;
    button.disabled = true;
    button.textContent = "Syncing…";
    status.hidden = true;

    try {
      const [catalog, existing] = await Promise.all([
        DataLogsAPI.fetchDataPlugPackages(),
        DataLogsAPI.fetchPackages({ includeInactive: true, applyCustomPrices: false }),
      ]);
      const catalogsByNetwork = new Map(dataplugNetworks.map((network) => [network, []]));
      for (const item of catalog) {
        const network = normalizeDataPlugNetwork(item.network);
        if (!network || !catalogsByNetwork.has(network)) {
          throw new Error("DataPlug returned a package with an unsupported network.");
        }
        catalogsByNetwork.get(network).push(item);
      }

      const existingPackages = [...existing];
      const seenCatalogKeys = new Set();
      const matchedIds = new Set();
      for (const network of dataplugNetworks) {
        const matchByText = textBundleNetworks.has(network);
        for (const item of catalogsByNetwork.get(network)) {
          const itemNetwork = normalizeDataPlugNetwork(item.network || network);
          if (itemNetwork !== network) {
            throw new Error(`DataPlug returned an unsupported or mismatched network while syncing ${network}.`);
          }
          const sizeGb = normalizeCatalogSizeGb(item);
          const sizeGbText = normalizeCatalogLabel(item);
          const costPrice = normalizeCatalogCost(item);
          if (!Number.isFinite(sizeGb) || sizeGb <= 0) {
            throw new Error(`DataPlug returned an invalid size for a ${network} package.`);
          }
          if (!Number.isFinite(costPrice) || costPrice < 0) {
            throw new Error(`DataPlug returned an invalid cost for a ${network} package.`);
          }
          if (matchByText && !sizeGbText) {
            throw new Error(`DataPlug returned a ${network} package without its bundle label.`);
          }

          const normalizedLabel = sizeGbText?.replace(/\s+/g, " ").toLowerCase() || "";
          const catalogKey = `${network}|${matchByText ? normalizedLabel : sizeGb}`;
          if (seenCatalogKeys.has(catalogKey)) continue;
          seenCatalogKeys.add(catalogKey);

          let match = matchByText
            ? existingPackages.find((pkg) =>
              normalizeDataPlugNetwork(pkg.network) === network &&
              String(pkg.size_gb_text || "").trim().replace(/\s+/g, " ").toLowerCase() === normalizedLabel &&
              !matchedIds.has(pkg.id)
            )
            : existingPackages.find((pkg) =>
              normalizeDataPlugNetwork(pkg.network) === network &&
              Math.abs(Number(pkg.gb) - sizeGb) < 0.00001 &&
              !matchedIds.has(pkg.id)
            );
          if (match) {
            await DataLogsAPI.upsertPackage({
              id: match.id,
              network,
              gb: sizeGb,
              size_gb_text: sizeGbText,
              cost_price: costPrice,
              retail_price: match.retail ?? match.price,
              agent_price: match.defaultAgentPrice ?? match.agentPrice,
              validity: match.validity || "Non expiry",
              tag: match.tag || null,
              sort_order: match.sortOrder ?? match.sort_order ?? Math.round(sizeGb * 10),
              active: match.active !== false,
            });
            matchedIds.add(match.id);
            updated += 1;
          } else {
            await DataLogsAPI.upsertPackage({
              network,
              gb: sizeGb,
              size_gb_text: sizeGbText,
              cost_price: costPrice,
              retail_price: costPrice,
              agent_price: costPrice,
              validity: "Non expiry",
              tag: null,
              sort_order: Math.round(sizeGb * 10),
              active: false,
            });
            added += 1;
          }
        }
      }

      await refreshAll();
      status.hidden = false;
      status.textContent = `DataPlug sync complete: ${added} package${added === 1 ? "" : "s"} added, ${updated} updated.`;
    } catch (err) {
      status.hidden = false;
      status.textContent = `DataPlug sync stopped after ${added} added and ${updated} updated: ${err.message || "Unknown error"}`;
    } finally {
      button.disabled = false;
      button.textContent = "Sync from DataPlug";
    }
  });

  async function loadSettingsForm() {
    try {
      const settings = await DataLogsAPI.getSiteSettings();
      document.getElementById("setting-wa").value = settings?.whatsapp_channel_url || "";
      document.getElementById("setting-support").value = settings?.support_contact || "";
      document.getElementById("setting-support-label").value = settings?.support_label || "Support";
      document.getElementById("setting-withdraw-threshold").value = settings?.withdrawal_threshold ?? 13;
      document.getElementById("setting-activation-enabled").checked = !!settings?.agent_activation_fee_enabled;
      document.getElementById("setting-activation-fee").value = settings?.agent_activation_fee ?? 0;
    } catch {
      /* keep empty */
    }
  }

  document.getElementById("settings-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const error = document.getElementById("settings-error");
    const ok = document.getElementById("settings-ok");
    error.hidden = true;
    ok.hidden = true;
    try {
      await DataLogsAPI.updateSiteSettings({
        whatsappChannelUrl: document.getElementById("setting-wa").value,
        supportContact: document.getElementById("setting-support").value,
        supportLabel: document.getElementById("setting-support-label").value,
        withdrawalThreshold: document.getElementById("setting-withdraw-threshold").value,
        agentActivationFeeEnabled: document.getElementById("setting-activation-enabled").checked,
        agentActivationFee: document.getElementById("setting-activation-fee").value,
      });
      ok.hidden = false;
    } catch (err) {
      error.hidden = false;
      error.textContent = err.message || "Could not save settings.";
    }
  });

  async function loadWithdrawals() {
    const body = document.getElementById("admin-withdraw-body");
    if (!body) return;
    body.innerHTML = `<tr><td colspan="8">Loading…</td></tr>`;
    try {
      withdrawalsCache = await DataLogsAPI.getWithdrawals();
      renderAdminWithdrawals();
    } catch (err) {
      body.innerHTML = `<tr><td colspan="8">${escapeHtml(err.message || "Could not load withdrawals.")}</td></tr>`;
    }
  }

  function renderAdminWithdrawals() {
    const body = document.getElementById("admin-withdraw-body");
    if (!body) return;
    const netName = { mtn: "MTN", telecel: "Telecel", airteltigo: "AT" };
    const list =
      withdrawFilter === "all"
        ? withdrawalsCache
        : withdrawalsCache.filter((w) => w.status === withdrawFilter);
    if (!list.length) {
      body.innerHTML = `<tr><td colspan="8">No ${withdrawFilter === "all" ? "" : withdrawFilter + " "}withdrawals.</td></tr>`;
      return;
    }
    body.innerHTML = list
      .map((w) => {
        const agent = w.profiles || {};
        const agentLabel = escapeHtml(agent.full_name || agent.email || w.agent_id?.slice?.(0, 8) || "Agent");
        const actions =
          w.status === "pending"
            ? `<div class="hero-actions" style="gap:6px;flex-wrap:nowrap">
                <button class="btn btn-ok" type="button" data-wd-approve="${w.id}">Approve</button>
                <button class="btn btn-danger" type="button" data-wd-reject="${w.id}">Decline</button>
              </div>`
            : escapeHtml(w.note || "—");
        return `
        <tr>
          <td>${agentLabel}</td>
          <td>${formatCedi(w.amount)}</td>
          <td>${netName[w.network] || w.network || "—"}</td>
          <td>${escapeHtml(w.momo_number || "")}</td>
          <td>${escapeHtml(w.account_name || "—")}</td>
          <td>${escapeHtml(w.status)}</td>
          <td>${new Date(w.created_at).toLocaleString()}</td>
          <td>${actions}</td>
        </tr>`;
      })
      .join("");
  }

  document.getElementById("withdraw-filters")?.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-wfilter]");
    if (!btn) return;
    withdrawFilter = btn.dataset.wfilter;
    document.querySelectorAll("#withdraw-filters .filter-btn").forEach((el) => {
      el.classList.toggle("active", el === btn);
    });
    renderAdminWithdrawals();
  });

  document.getElementById("admin-withdraw-body")?.addEventListener("click", async (event) => {
    const approve = event.target.closest("[data-wd-approve]");
    const reject = event.target.closest("[data-wd-reject]");
    const id = approve?.dataset.wdApprove || reject?.dataset.wdReject;
    if (!id) return;
    const decision = approve ? "approved" : "rejected";
    const note =
      decision === "rejected" ? window.prompt("Optional note for declining this withdrawal:") || "" : "";
    try {
      await DataLogsAPI.reviewWithdrawal({ id, decision, note });
      await loadWithdrawals();
    } catch (err) {
      window.alert(err.message || "Could not update withdrawal.");
    }
  });

  async function loadRefunds() {
    const body = document.getElementById("admin-refunds-body");
    if (!body) return;
    body.innerHTML = `<tr><td colspan="8">Loading…</td></tr>`;
    try {
      const [rows, stats] = await Promise.all([
        DataLogsAPI.adminListRefunds(refundFilter),
        DataLogsAPI.adminRefundStats(),
      ]);
      refundsCache = rows || [];
      paintRefundStats(stats);
      renderAdminRefunds();
    } catch (err) {
      body.innerHTML = `<tr><td colspan="8">${escapeHtml(err.message || "Could not load refunds.")}</td></tr>`;
    }
  }

  function paintRefundStats(stats) {
    if (!stats) return;
    document.getElementById("refund-stat-total").textContent = String(stats.total_requests ?? 0);
    document.getElementById("refund-stat-pending").textContent = String(stats.pending ?? 0);
    document.getElementById("refund-stat-completed").textContent = String(stats.completed ?? 0);
    document.getElementById("refund-stat-amount").textContent = formatCedi(stats.total_refunded ?? 0);
  }

  function refundStatusLabel(s) {
    return window.DataLogsRefunds?.statusLabel?.(s) || s;
  }

  function refundReasonLabel(id) {
    return window.DataLogsRefunds?.reasonLabel?.(id) || id;
  }

  function renderAdminRefunds() {
    const body = document.getElementById("admin-refunds-body");
    if (!body) return;
    const list =
      refundFilter === "all" ? refundsCache : refundsCache.filter((r) => r.status === refundFilter);
    if (!list.length) {
      body.innerHTML = `<tr><td colspan="8">No ${refundFilter === "all" ? "" : refundFilter.replace(/_/g, " ") + " "}refunds.</td></tr>`;
      return;
    }
    body.innerHTML = list
      .map((r) => {
        const reviewable = ["requested", "under_review", "approved"].includes(r.status);
        const canProcess = r.status === "approved";
        const actions = reviewable
          ? `<div class="hero-actions" style="gap:6px;flex-wrap:wrap">
              ${canProcess ? `<button class="btn btn-primary btn-sm" type="button" data-rf-process="${r.id}">Process</button>` : ""}
              ${r.status !== "approved" ? `<button class="btn btn-ok btn-sm" type="button" data-rf-approve="${r.id}">Approve</button>` : ""}
              <button class="btn btn-danger btn-sm" type="button" data-rf-reject="${r.id}">Reject</button>
              <button class="btn btn-ghost btn-sm" type="button" data-rf-view="${escapeHtml(r.refund_code)}">Details</button>
            </div>`
          : `<button class="btn btn-ghost btn-sm" type="button" data-rf-view="${escapeHtml(r.refund_code)}">Details</button>`;
        return `
        <tr>
          <td>${escapeHtml(r.refund_code)}${r.fraud_flag ? " 🚨" : ""}</td>
          <td>${escapeHtml(r.order_code)}</td>
          <td>${escapeHtml(r.customer_label || "—")}${r.agent_label && r.agent_label !== "—" ? `<br><span class="hint">${escapeHtml(r.agent_label)}</span>` : ""}</td>
          <td>${formatCedi(r.amount)}</td>
          <td>${escapeHtml(refundReasonLabel(r.reason))}</td>
          <td>${refundStatusLabel(r.status)}</td>
          <td>${new Date(r.created_at).toLocaleString()}</td>
          <td>${actions}</td>
        </tr>`;
      })
      .join("");
  }

  document.getElementById("refund-filters")?.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-rfilter]");
    if (!btn) return;
    refundFilter = btn.dataset.rfilter;
    document.querySelectorAll("#refund-filters .filter-btn").forEach((el) => {
      el.classList.toggle("active", el === btn);
    });
    loadRefunds();
  });

  document.getElementById("admin-refunds-body")?.addEventListener("click", async (event) => {
    const approve = event.target.closest("[data-rf-approve]");
    const reject = event.target.closest("[data-rf-reject]");
    const processBtn = event.target.closest("[data-rf-process]");
    const view = event.target.closest("[data-rf-view]");
    if (view) {
      showAdminRefundDetail(view.dataset.rfView);
      return;
    }
    const id = approve?.dataset.rfApprove || reject?.dataset.rfReject || processBtn?.dataset.rfProcess;
    if (!id) return;
    if (processBtn) {
      try {
        await window.DataLogsPay?.refund?.(id);
        window.alert("Refund processing started.");
        await loadRefunds();
      } catch (err) {
        window.alert(err.message || "Could not process refund.");
      }
      return;
    }
    const action = approve ? "approve" : "reject";
    const note =
      action === "reject"
        ? window.prompt("Optional note for rejecting this refund:") || ""
        : window.prompt("Optional admin note:") || "";
    try {
      await DataLogsAPI.adminReviewRefund(id, action, note);
      await loadRefunds();
    } catch (err) {
      window.alert(err.message || "Could not update refund.");
    }
  });

  async function showAdminRefundDetail(code) {
    try {
      const detail = await DataLogsAPI.getRefundDetail(code, null);
      const rf = detail.refund;
      const ord = detail.order;
      const events = detail.events || [];
      const timeline =
        window.DataLogsRefunds?.timelineHtml?.(events) ||
        events.map((e) => `${e.action} · ${e.created_at}`).join("\n");
      window.alert(
        [
          `${rf.refund_code} · ${rf.status}`,
          `Order: ${rf.order_code} · ${formatCedi(rf.amount)}`,
          `Reason: ${refundReasonLabel(rf.reason)}`,
          `Payment: ${ord?.payment_status || "—"} · Delivery: ${ord?.delivery_status || "—"}`,
          rf.support_ticket_code ? `Ticket: ${rf.support_ticket_code}` : "",
          rf.admin_note ? `Admin note: ${rf.admin_note}` : "",
        ]
          .filter(Boolean)
          .join("\n")
      );
    } catch (err) {
      window.alert(err.message || "Could not load refund details.");
    }
  }

  function withTimeout(promise, ms = 12000) {
    return Promise.race([
      promise,
      new Promise((_, reject) => setTimeout(() => reject(new Error("This request took too long.")), ms)),
    ]);
  }

  function mapAdminPackage(row) {
    if (row && row.id && Number.isFinite(Number(row.retail ?? row.price)) && Number.isFinite(Number(row.agentPrice))) {
      return row;
    }
    if (typeof mapPackage === "function") return mapPackage(row);
    const agentPrice = Number(row.agent_price);
    return {
      id: row.id,
      network: row.network,
      gb: Number(row.gb),
      size_gb_text: row.size_gb_text || row.package_name || null,
      costPrice: row.cost_price == null || row.cost_price === "" ? null : Number(row.cost_price),
      price: Number(row.retail_price),
      retail: Number(row.retail_price),
      agentPrice,
      defaultAgentPrice: agentPrice,
      customPriced: false,
      validity: row.validity,
      tag: row.tag || null,
      active: row.active,
      sort_order: row.sort_order,
    };
  }

  function filteredPackages() {
    if (packageFilter === "all") return packagesCache;
    return packagesCache.filter((p) => p.network === packageFilter);
  }

  function packageProfitMarkup(cost, publicPrice, agentPrice) {
    if (cost == null || !Number.isFinite(cost)) {
      return `<span class="markup-profit is-zero">—</span>`;
    }

    const profitLine = (label, rawPrice) => {
      if (rawPrice == null || String(rawPrice).trim() === "") {
        return `<span class="markup-profit is-zero">${label}: —</span>`;
      }
      const price = Number(rawPrice);
      if (!Number.isFinite(price)) {
        return `<span class="markup-profit is-zero">${label}: —</span>`;
      }
      const profit = roundCedi(price - cost);
      const state = profit > 0 ? "is-positive" : profit < 0 ? "is-low" : "is-zero";
      const amount = profit > 0
        ? `+${formatCedi(profit)}`
        : profit < 0
          ? `-${formatCedi(Math.abs(profit))}`
          : formatCedi(0);
      return `<span class="markup-profit ${state}">${label}: ${amount}</span>`;
    };

    return `<div class="package-profit-cell">${profitLine("Public", publicPrice)}${profitLine("Agent", agentPrice)}</div>`;
  }

  function updatePackageProfitCell(row) {
    if (!row) return;
    const id = row.getAttribute("data-package-row");
    const pkg = packagesCache.find((item) => item.id === id);
    const rawCost = pkg?.costPrice ?? pkg?.cost_price;
    const cost = rawCost == null || rawCost === "" ? null : Number(rawCost);
    const publicPrice = row.querySelector(`[data-pkg-retail="${id}"]`)?.value;
    const agentPrice = row.querySelector(`[data-pkg-agent="${id}"]`)?.value;
    const cell = row.querySelector("[data-package-profit]");
    if (cell) cell.innerHTML = packageProfitMarkup(cost, publicPrice, agentPrice);
  }

  function renderPackagesTable() {
    const body = document.getElementById("packages-body");
    if (!body) return;
    const list = filteredPackages();
    if (!packagesCache.length) {
      body.innerHTML = `<tr><td colspan="9">No packages yet.</td></tr>`;
      return;
    }
    if (!list.length) {
      body.innerHTML = `<tr><td colspan="9">No packages for this network filter.</td></tr>`;
      return;
    }
    body.innerHTML = list
      .map((p) => {
        const draft = packagePriceDrafts.get(p.id);
        const agent = draft?.agent ?? Number(p.defaultAgentPrice ?? p.agentPrice);
        const retail = draft?.retail ?? Number(p.retail);
        const rawCost = p.costPrice ?? p.cost_price;
        const cost = rawCost == null || rawCost === "" ? null : Number(rawCost);
        const costLabel = Number.isFinite(cost) ? formatCedi(cost) : "—";
        const profitMarkup = packageProfitMarkup(cost, retail, agent);
        const isActive = p.active !== false;
        const payload = JSON.stringify(p).replace(/'/g, "&#39;");
        return `
      <tr data-package-row="${p.id}" class="${isActive ? "" : "is-inactive-row"}">
        <td>${NETWORKS[p.network]?.name || p.network}</td>
        <td>${p.gb}</td>
        <td>${costLabel}</td>
        <td>
          <input class="price-inline-input" type="number" min="0" step="0.01" data-pkg-retail="${p.id}" value="${retail}">
        </td>
        <td>
          <input class="price-inline-input" type="number" min="0" step="0.01" data-pkg-agent="${p.id}" value="${agent}">
        </td>
        <td data-package-profit>${profitMarkup}</td>
        <td>${p.validity || "Non expiry"}</td>
        <td>
          <label class="checkbox-inline">
            <input type="checkbox" data-toggle-package="${p.id}" ${isActive ? "checked" : ""}>
            ${isActive ? "On" : "Off"}
          </label>
        </td>
        <td>
          <button class="btn btn-ghost" type="button" data-edit-package='${payload}'>Edit</button>
          <button class="btn btn-ghost" type="button" data-delete-package="${p.id}">Delete</button>
        </td>
      </tr>`;
      })
      .join("");
  }

  function showLoadError(message) {
    const text = message || "Could not load dashboard data.";
    const overview = document.getElementById("overview-orders");
    if (overview) overview.innerHTML = `<div class="empty-state">${escapeHtml(text)}</div>`;
    const usersBody = document.getElementById("users-body");
    if (usersBody) usersBody.innerHTML = `<div class="empty-state">${escapeHtml(text)}</div>`;
    const packagesBody = document.getElementById("packages-body");
    if (packagesBody) packagesBody.innerHTML = `<tr><td colspan="9">${escapeHtml(text)}</td></tr>`;
    const ordersBody = document.getElementById("orders-body");
    if (ordersBody) ordersBody.innerHTML = `<tr><td colspan="13">${escapeHtml(text)}</td></tr>`;
    const storesBody = document.getElementById("stores-body");
    if (storesBody) storesBody.innerHTML = `<tr><td colspan="5">${escapeHtml(text)}</td></tr>`;
  }

  function paintPlatformStats(stats) {
    if (!stats) {
      const paid = ordersCache.filter((o) => o.payment_status === "paid");
      stats = {
        platform_earnings: paid.reduce((sum, o) => sum + Number(o.platform_margin || 0), 0),
        order_margins: paid.reduce((sum, o) => sum + Number(o.platform_margin || 0), 0),
        activation_fees: 0,
        refunds: 0,
        gross_customer_payments: paid.reduce((sum, o) => sum + Number(o.amount_paid || 0), 0),
        paid_orders: paid.length,
      };
    }
    const earnings = Number(stats.platform_earnings) || 0;
    const gross = Number(stats.gross_customer_payments) || 0;
    const margins = Number(stats.order_margins) || 0;
    const activation = Number(stats.activation_fees) || 0;
    const refunds = Number(stats.refunds) || 0;
    document.getElementById("stat-platform-earnings").textContent = formatCedi(earnings);
    document.getElementById("stat-gross").textContent = formatCedi(gross);
    document.getElementById("stat-margin").textContent = formatCedi(margins);
    document.getElementById("stat-activation").textContent = formatCedi(activation);
    document.getElementById("stat-refunds").textContent = formatCedi(refunds);
    document.getElementById("stat-paid-orders").textContent = String(stats.paid_orders ?? 0);
  }

  function parseLocalDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value || "")) return null;
    const [year, month, day] = value.split("-").map(Number);
    const date = new Date(year, month - 1, day);
    return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
      ? date
      : null;
  }

  function overviewDateBounds() {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    if (overviewRange === "all") return { label: "All Time" };
    if (overviewRange === "custom") {
      const from = parseLocalDate(document.getElementById("overview-date-from")?.value);
      const through = parseLocalDate(document.getElementById("overview-date-to")?.value);
      if (!from || !through) return { error: "Choose both dates for the custom range." };
      if (from > through) return { error: "The start date must be on or before the end date." };
      const to = new Date(through);
      to.setDate(to.getDate() + 1);
      return {
        from: from.toISOString(),
        to: to.toISOString(),
        label: `${from.toLocaleDateString()} \u2013 ${through.toLocaleDateString()}`,
      };
    }

    if (overviewRange === "today") {
      return { from: today.toISOString(), to: now.toISOString(), label: "Today" };
    }
    if (overviewRange === "yesterday") {
      const from = new Date(today);
      from.setDate(from.getDate() - 1);
      return { from: from.toISOString(), to: today.toISOString(), label: "Yesterday" };
    }
    if (overviewRange === "week") {
      const from = new Date(today);
      from.setDate(from.getDate() - ((from.getDay() + 6) % 7));
      return { from: from.toISOString(), to: now.toISOString(), label: "This Week" };
    }
    const from = new Date(now.getFullYear(), now.getMonth(), 1);
    return { from: from.toISOString(), to: now.toISOString(), label: "This Month" };
  }

  function orderNetProfit(order, packageById) {
    if (String(order.payment_status || "").toLowerCase() !== "paid") return null;
    const pkg = packageById.get(order.package_id);
    const rawCost = order.cost_price ?? order.costPrice ?? pkg?.costPrice ?? pkg?.cost_price;
    const rawSellingPrice = order.amount_paid ?? order.retail_price;
    const cost = Number(rawCost);
    const sellingPrice = Number(rawSellingPrice);
    if (
      rawCost == null ||
      rawCost === "" ||
      rawSellingPrice == null ||
      rawSellingPrice === "" ||
      !Number.isFinite(cost) ||
      !Number.isFinite(sellingPrice)
    ) return null;
    return roundCedi(sellingPrice - cost);
  }

  function renderOverviewMetrics() {
    if (!overviewOrdersCache) return;
    const orders = overviewOrdersCache;
    const paidOrders = orders.filter((order) => String(order.payment_status || "").toLowerCase() === "paid");
    const isComplete = (order) => ["completed", "delivered"].includes(String(order.delivery_status || "").toLowerCase());
    const isTerminal = (order) => ["failed", "cancelled", "refunded"].includes(String(order.delivery_status || "").toLowerCase());
    const completed = orders.filter(isComplete).length;
    const pending = orders.filter((order) => !isComplete(order) && !isTerminal(order)).length;
    const revenue = paidOrders.reduce((sum, order) => sum + (Number(order.amount_paid) || 0), 0);
    const packageById = new Map(packagesCache.map((pkg) => [pkg.id, pkg]));
    let netProfit = 0;
    let publicProfit = 0;
    let agentProfit = 0;
    let missingCost = 0;

    paidOrders.forEach((order) => {
      const profit = orderNetProfit(order, packageById);
      if (profit == null) {
        missingCost += 1;
        return;
      }
      netProfit += profit;
      if (order.pricing_tier === "agent") agentProfit += profit;
      else publicProfit += profit;
    });

    const profitUnavailable = paidOrders.length > 0 && missingCost === paidOrders.length;
    document.getElementById("stat-orders").textContent = String(orders.length);
    document.getElementById("stat-orders-completed").textContent = String(completed);
    document.getElementById("stat-orders-pending").textContent = String(pending);
    document.getElementById("stat-revenue").textContent = formatCedi(roundCedi(revenue));
    document.getElementById("stat-net-profit").textContent = profitUnavailable ? "GH\u20B5 \u2014" : formatCedi(roundCedi(netProfit));
    document.getElementById("stat-public-profit").textContent = profitUnavailable ? "GH\u20B5 \u2014" : formatCedi(roundCedi(publicProfit));
    document.getElementById("stat-agent-profit").textContent = profitUnavailable ? "GH\u20B5 \u2014" : formatCedi(roundCedi(agentProfit));
    document.getElementById("stat-profit-note").textContent = missingCost
      ? `${missingCost} paid order${missingCost === 1 ? "" : "s"} omitted: package cost is unset.`
      : "Paid selling price less current package cost_price.";

    document.getElementById("overview-orders").innerHTML = orders.length
      ? `<div class="table-wrap"><table class="orders-table overview-orders-table"><thead><tr><th>Code</th><th>Source</th><th>Package</th><th>Paid</th><th>Net profit</th><th>Delivery</th><th>Date</th><th>Time</th></tr></thead><tbody>${orders
          .slice(0, 8)
          .map((order) => {
            const when = formatOrderDateTime(order.created_at);
            const network = NETWORKS[order.network]?.name || order.network || "Data";
            const packageLabel = order.size_gb_text || `${order.gb ?? "—"} GB`;
            const profit = orderNetProfit(order, packageById);
            return `<tr><td>${escapeHtml(order.order_code || "—")}</td><td>${escapeHtml(orderSourceLabel(order))}</td><td>${escapeHtml(`${network} ${packageLabel}`)}</td><td>${formatCedi(order.amount_paid)}</td><td>${profit == null ? "—" : formatCedi(profit)}</td><td>${escapeHtml(publicDeliveryLabel(order.delivery_status))}</td><td>${escapeHtml(when.date)}</td><td>${escapeHtml(when.time)}</td></tr>`;
          })
          .join("")}</tbody></table></div>`
      : `<div class="empty-state">No orders in this range.</div>`;
  }

  async function loadOverviewOrders() {
    const requestId = ++overviewRequestId;
    const status = document.getElementById("overview-range-status");
    const error = document.getElementById("overview-date-error");
    const overview = document.getElementById("overview-orders");
    const bounds = overviewDateBounds();
    if (error) error.hidden = true;
    if (bounds.error) {
      if (error) {
        error.hidden = false;
        error.textContent = bounds.error;
      }
      if (overview) overview.removeAttribute("aria-busy");
      if (status) status.textContent = "Set a valid custom date range.";
      return;
    }

    if (status) status.textContent = `Loading ${bounds.label} overview\u2026`;
    if (overview) overview.setAttribute("aria-busy", "true");
    try {
      const orders = await withTimeout(DataLogsAPI.adminOverviewOrders({ from: bounds.from, to: bounds.to }), 20000);
      if (requestId !== overviewRequestId) return;
      overviewOrdersCache = orders;
      renderOverviewMetrics();
      if (status) status.textContent = `${orders.length.toLocaleString()} orders · ${bounds.label}`;
    } catch (err) {
      if (requestId !== overviewRequestId) return;
      overviewOrdersCache = null;
      document.getElementById("stat-orders").textContent = "—";
      document.getElementById("stat-orders-completed").textContent = "—";
      document.getElementById("stat-orders-pending").textContent = "—";
      document.getElementById("stat-revenue").textContent = "GH\u20B5 \u2014";
      document.getElementById("stat-net-profit").textContent = "GH\u20B5 \u2014";
      document.getElementById("stat-public-profit").textContent = "GH\u20B5 \u2014";
      document.getElementById("stat-agent-profit").textContent = "GH\u20B5 \u2014";
      document.getElementById("stat-profit-note").textContent = "Profit is unavailable until Overview data loads.";
      if (overview) overview.innerHTML = `<div class="empty-state">${escapeHtml(err.message || "Could not load Overview orders.")}</div>`;
      if (status) status.textContent = "Overview data could not be refreshed.";
    } finally {
      if (requestId === overviewRequestId && overview) overview.removeAttribute("aria-busy");
    }
  }

  function paintDashboard({ users, packages, orders, stores, platformStats }) {
    usersCache = users || [];
    packagesCache = packages || [];
    ordersCache = orders || [];
    storesCache = stores || [];
    const storeRows = storesCache;

    const activeMembers = usersCache.filter((user) =>
      !user.blocked && ["customer", "member", "user"].includes(String(user.role || "customer").toLowerCase())
    ).length;
    const activeAgents = usersCache.filter((user) =>
      !user.blocked && String(user.role || "").toLowerCase() === "agent"
    ).length;
    document.getElementById("stat-users").textContent = String(activeMembers + activeAgents);
    document.getElementById("stat-members").textContent = String(activeMembers);
    document.getElementById("stat-agents").textContent = String(activeAgents);
    document.getElementById("stat-packages").textContent = String(packagesCache.length);
    paintPlatformStats(platformStats);

    const retryable = ordersCache.filter((o) => o.retryable && o.fail_reason === "low_balance");
    document.getElementById("stat-retry").textContent = String(retryable.length);
    renderAdminOrders();

    renderPackagesTable();

    document.getElementById("users-body").innerHTML = usersCache.length
      ? usersCache
          .map((u) => {
            const blocked = u.blocked ? `<span class="badge-blocked">Blocked</span>` : "";
            const name = escapeHtml(u.full_name || u.email || "Unnamed user");
            const meta = [u.role, u.email, u.phone].filter(Boolean).map(escapeHtml).join(" · ");
            const agentDashboardButton = String(u.role || "").toLowerCase() === "agent"
              ? `<button class="btn btn-ghost" type="button" data-open-agent-dashboard="${u.id}">View agent dashboard</button>`
              : "";
            return `
        <article class="user-card" data-open-user="${u.id}">
          <div>
            <div class="user-card-name">${name} ${blocked}</div>
            <p class="user-card-meta">${meta || "No contact details"}</p>
          </div>
          <div class="user-card-actions">
            <button class="btn btn-primary" type="button" data-open-user="${u.id}">Account details</button>
            ${agentDashboardButton}
          </div>
        </article>`;
          })
          .join("")
      : `<div class="empty-state">No users yet.</div>`;

    document.getElementById("stores-body").innerHTML = storeRows.length
      ? storeRows
          .map((s) => {
            const agent = s.profiles ? s.profiles.full_name || s.profiles.email : "—";
            return `
        <tr>
          <td>${escapeHtml(s.name)}</td>
          <td><a href="../store.html?s=${encodeURIComponent(s.slug)}" target="_blank" rel="noopener">${escapeHtml(s.slug)}</a></td>
          <td>${escapeHtml(agent)}</td>
          <td>${s.published ? "Yes" : "No"}</td>
          <td>${new Date(s.updated_at).toLocaleString()}</td>
        </tr>`;
          })
          .join("")
      : `<tr><td colspan="5">No stores yet.</td></tr>`;

    syncAdminFlyerPackages();
  }

  async function refreshProviderBalance() {
    const button = document.getElementById("refresh-provider-balance");
    const value = document.getElementById("stat-provider");
    const status = document.getElementById("provider-balance-status");
    if (button) {
      button.disabled = true;
      button.textContent = "Refreshing…";
    }
    if (status) status.textContent = "Contacting DataPlug…";
    try {
      const response = await DataLogsAPI.providerBalance();
      const rawBalance = response?.balance ?? response?.data?.balance;
      const balance = Number(rawBalance);
      if (response?.ok === false || rawBalance == null || !Number.isFinite(balance)) {
        throw new Error(response?.message || "DataPlug did not return a valid balance.");
      }
      if (value) value.textContent = formatCedi(balance);
      if (status) status.textContent = "Balance refreshed just now.";
    } catch (err) {
      if (value) value.textContent = "GH\u20B5 \u2014";
      if (status) status.textContent = `Could not load balance: ${err.message || "Unknown error"}`;
    } finally {
      if (button) {
        button.disabled = false;
        button.textContent = "Refresh";
      }
    }
  }

  async function refreshAll() {
    let users = [];
    let packages = [];
    let orders = [];
    let stores = [];
    const rpcP = withTimeout(DataLogsAPI.adminDashboardData(), 8000);
    const statsP = withTimeout(DataLogsAPI.adminPlatformStats(), 8000);
    const usersP = withTimeout(DataLogsAPI.allUsers(), 8000);
    const packagesP = withTimeout(
      DataLogsAPI.fetchPackages({ includeInactive: true, applyCustomPrices: false }),
      8000
    );
    const ordersP = withTimeout(DataLogsAPI.allOrders(), 8000);
    const storesP = withTimeout(DataLogsAPI.allStores(), 8000);
    let platformStats = null;
    try {
      const bundle = await rpcP;
      users = bundle.users || [];
      packages = (bundle.packages || []).map(mapAdminPackage);
      orders = bundle.orders || [];
      stores = bundle.stores || [];
      try {
        platformStats = await statsP;
      } catch {
        platformStats = null;
      }
    } catch (bundleErr) {
      const results = await Promise.allSettled([usersP, packagesP, ordersP, storesP]);
      const [usersRes, packagesRes, ordersRes, storesRes] = results;
      if (usersRes.status === "fulfilled") users = usersRes.value || [];
      if (packagesRes.status === "fulfilled") packages = (packagesRes.value || []).map(mapAdminPackage);
      if (ordersRes.status === "fulfilled") orders = ordersRes.value || [];
      if (storesRes.status === "fulfilled") stores = storesRes.value || [];
      if (!users.length && !packages.length && !orders.length && !stores.length) {
        const failed = results.find((r) => r.status === "rejected");
        showLoadError(bundleErr.message || failed?.reason?.message || "Could not load dashboard data.");
        return;
      }
    }

    try {
      paintDashboard({ users, packages, orders, stores, platformStats });
    } catch (err) {
      showLoadError(err.message || "Could not render dashboard data.");
      return;
    }

    loadPackagesAvailability().catch(() => {});

    if (selectedUserId) {
      try {
        if (selectedUserView === "agent-dashboard") {
          await showAgentDashboard(selectedUserId);
        } else {
          await showUserDetail(selectedUserId);
        }
      } catch (err) {
        const root = document.getElementById("user-detail-root");
        root.innerHTML = `<div class="panel-card"><p class="error">${escapeHtml(err.message || "Could not reload this view.")}</p></div>`;
      }
    }

    loadOverviewOrders();
    refreshProviderBalance();
  }

  document.getElementById("overview-range-controls")?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-overview-range]");
    if (!button) return;
    overviewRange = button.dataset.overviewRange;
    document.querySelectorAll("#overview-range-controls [data-overview-range]").forEach((item) => {
      const active = item === button;
      item.classList.toggle("active", active);
      item.setAttribute("aria-pressed", String(active));
    });
    document.getElementById("overview-custom-range").hidden = overviewRange !== "custom";
    document.getElementById("overview-date-error").hidden = true;
    if (overviewRange === "custom") {
      overviewRequestId += 1;
      document.getElementById("overview-orders").removeAttribute("aria-busy");
      document.getElementById("overview-range-status").textContent = "Choose a start and end date.";
    } else {
      loadOverviewOrders();
    }
  });

  document.getElementById("overview-date-apply")?.addEventListener("click", () => {
    overviewRange = "custom";
    loadOverviewOrders();
  });

  document.getElementById("refresh-provider-balance")?.addEventListener("click", refreshProviderBalance);

  function canRetry(order) {
    return String(order.payment_status) === "paid" && String(order.delivery_status) === "failed";
  }

  function renderAdminOrders() {
    let list = ordersCache;
    if (orderFilter === "retry") list = list.filter(canRetry);
    if (orderFilter === "failed") list = list.filter((o) => o.delivery_status === "failed");
    document.getElementById("orders-body").innerHTML = list.length
      ? list
          .map((o) => {
            const buyer = o.profiles ? o.profiles.full_name || o.profiles.email : "Guest";
            const when = formatOrderDateTime(o.created_at);
            const retryBtn = canRetry(o)
              ? `<button class="btn btn-primary" type="button" data-retry-order="${o.id}">Retry API</button>
                 <button class="btn btn-ghost" type="button" data-mark-retried="${o.id}">Mark retried</button>`
              : "";
            const providerNote = o.fail_reason === "low_balance"
              ? "Low balance"
              : o.provider_status || o.provider_error || "—";
            return `
        <tr>
          <td>${o.order_code}</td>
          <td>${orderSourceLabel(o)}</td>
          <td>${escapeHtml(buyer)}</td>
          <td>${NETWORKS[o.network]?.name || o.network} ${o.gb} GB</td>
          <td>${escapeHtml(o.recipient_number)}</td>
          <td>${formatCedi(o.amount_paid)}</td>
          <td>${formatCedi(o.platform_margin || 0)}</td>
          <td>${o.payment_status}</td>
          <td>
            <select data-delivery="${o.id}">
              ${["pending", "processing", "delivered", "failed"]
                .map((s) => `<option value="${s}" ${o.delivery_status === s ? "selected" : ""}>${s}</option>`)
                .join("")}
            </select>
          </td>
          <td>${escapeHtml(providerNote)}</td>
          <td>${when.date}</td>
          <td>${when.time}</td>
          <td>${retryBtn}</td>
        </tr>`;
          })
          .join("")
      : `<tr><td colspan="13">No orders in this view.</td></tr>`;
  }

  async function showAgentDashboard(userId) {
    const user = usersCache.find((entry) => entry.id === userId);
    const root = document.getElementById("user-detail-root");
    if (!user || String(user.role || "").toLowerCase() !== "agent") {
      showUsersList();
      return;
    }

    selectedUserId = userId;
    selectedUserView = "agent-dashboard";
    setUserDetailVisible();
    document.getElementById("panel-title").textContent = user.full_name || user.email || "Agent";
    document.getElementById("panel-sub").textContent = "Read-only view of this agent's dashboard";
    root.innerHTML = `<div class="panel-card"><p>Loading agent dashboard for ${escapeHtml(user.full_name || user.email || "agent")}…</p></div>`;

    let dashboard;
    try {
      dashboard = await DataLogsAPI.adminAgentDashboard(userId);
    } catch (err) {
      root.innerHTML = `
        <div class="panel-card">
          <div class="user-detail-head">
            <button class="btn btn-ghost" type="button" id="agent-view-back">← All users</button>
            <button class="btn btn-ghost" type="button" id="agent-view-account">Account details</button>
          </div>
          <p class="error">${escapeHtml(err.message || "Could not load this agent dashboard.")}</p>
        </div>`;
      document.getElementById("agent-view-back").addEventListener("click", showUsersList);
      document.getElementById("agent-view-account").addEventListener("click", () => showUserDetail(userId));
      return;
    }

    const { agent, wallet, transactions, store, orders, analytics, analyticsError } = dashboard;
    const storeSales = orders.filter(
      (order) => !!store?.id && order.agent_store_id === store.id && order.pricing_tier === "retail"
    );
    const wholesaleOrders = orders.filter(
      (order) => order.pricing_tier === "agent" && order.buyer_id === agent.id
    );
    const agentOrders = orders.filter(
      (order) =>
        (!!store?.id && order.agent_store_id === store.id && order.pricing_tier === "retail") ||
        (order.pricing_tier === "agent" && order.buyer_id === agent.id)
    );
    const today = new Date().toDateString();
    const todayOrders = agentOrders.filter((order) => new Date(order.created_at).toDateString() === today).length;
    const totalCredits = transactions
      .filter((transaction) => transaction.type === "credit")
      .reduce((sum, transaction) => sum + Number(transaction.amount || 0), 0);
    const uniqueCustomers = new Set(
      storeSales.map((order) => String(order.recipient_number || "").trim()).filter(Boolean)
    ).size;
    const paidStoreSales = storeSales.filter((order) => order.payment_status === "paid");
    const storeRevenue = paidStoreSales.reduce((sum, order) => sum + Number(order.amount_paid || 0), 0);
    const storeViews = analytics?.ok ? Number(analytics.views || 0) : Number(store?.view_count || 0);
    const networkCounts = new Map();
    for (const order of agentOrders) {
      networkCounts.set(order.network, (networkCounts.get(order.network) || 0) + 1);
    }
    const networkSummary = [...networkCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([network, count]) => `<span class="agent-admin-network">${escapeHtml(NETWORKS[network]?.name || network)} <strong>${count}</strong></span>`)
      .join("");
    const storeStatus = store ? (store.published ? "Live" : "Draft") : "Not set";
    const storeLink = store?.slug
      ? `<a href="${escapeHtml(DataLogsAPI.storePublicUrl(store.slug))}" target="_blank" rel="noopener">Open agent store</a>`
      : "";
    const recentOrders = agentOrders.slice(0, 12);
    const recentTransactions = transactions.slice(0, 8);

    root.innerHTML = `
      <div class="agent-dashboard-readonly">
        <div class="panel-card agent-admin-view-head">
          <div class="user-detail-head">
            <div class="agent-admin-view-actions">
              <button class="btn btn-ghost" type="button" id="agent-view-back">← All users</button>
              <button class="btn btn-ghost" type="button" id="agent-view-account">Account details &amp; controls</button>
            </div>
            <span class="agent-admin-readonly-badge">Read-only</span>
          </div>
          <h3>${escapeHtml(agent.full_name || "Unnamed agent")}</h3>
          <p class="user-card-meta">${escapeHtml(agent.email || "No email")} · ${escapeHtml(agent.phone || "No phone")} · ${agent.blocked ? "Blocked" : "Active"}</p>
          <p class="custom-price-hint">This is the agent's dashboard data. No actions are performed as the agent.</p>
          ${storeLink ? `<p class="agent-admin-store-link">${storeLink}</p>` : ""}
        </div>

        <div class="agent-admin-kpi-grid">
          <article class="stat-card"><span>Store views</span><strong>${storeViews.toLocaleString()}</strong><small>public page visits</small></article>
          <article class="stat-card"><span>Store sales</span><strong>${formatCedi(storeRevenue)}</strong><small>${paidStoreSales.length} paid orders</small></article>
          <article class="stat-card"><span>Store status</span><strong>${storeStatus}</strong><small>${store ? escapeHtml(store.name || store.slug) : "No store created"}</small></article>
          <article class="stat-card"><span>Total orders</span><strong>${agentOrders.length.toLocaleString()}</strong><small>${storeSales.length} store · ${wholesaleOrders.length} wholesale</small></article>
          <article class="stat-card"><span>Today</span><strong>${todayOrders.toLocaleString()}</strong><small>orders today</small></article>
          <article class="stat-card"><span>Profit earned</span><strong>${formatCedi(totalCredits)}</strong><small>credited wallet transactions</small></article>
          <article class="stat-card"><span>Wallet</span><strong>${formatCedi(wallet?.balance || 0)}</strong><small>current balance</small></article>
          <article class="stat-card"><span>Customers</span><strong>${uniqueCustomers.toLocaleString()}</strong><small>unique store recipients</small></article>
        </div>

        ${analyticsError ? `<p class="error agent-admin-analytics-error">Store analytics could not be loaded: ${escapeHtml(analyticsError)}</p>` : ""}

        <div class="panel-card">
          <h3>Network orders</h3>
          <div class="agent-admin-network-list">${networkSummary || `<span class="empty-state">No network orders yet.</span>`}</div>
        </div>

        <div class="panel-card">
          <h3>Recent orders</h3>
          ${
            recentOrders.length
              ? `<div class="table-wrap"><table class="orders-table"><thead><tr><th>Type</th><th>Network / bundle</th><th>Recipient</th><th>Paid</th><th>Status</th><th>When</th></tr></thead><tbody>${recentOrders
                  .map((order) => {
                    const when = formatOrderDateTime(order.created_at);
                    const type = order.pricing_tier === "agent" ? "Wholesale" : "Store sale";
                    return `<tr>
                      <td>${type}</td>
                      <td>${escapeHtml(NETWORKS[order.network]?.name || order.network)} ${escapeHtml(order.gb ?? "—")} GB</td>
                      <td>${escapeHtml(order.recipient_number || "—")}</td>
                      <td>${formatCedi(order.amount_paid)}</td>
                      <td>${escapeHtml(order.delivery_status || order.payment_status || "—")}</td>
                      <td>${when.date} ${when.time}</td>
                    </tr>`;
                  })
                  .join("")}</tbody></table></div>`
              : `<div class="empty-state">No agent orders yet.</div>`
          }
        </div>

        <div class="panel-card">
          <h3>Recent wallet activity</h3>
          ${
            recentTransactions.length
              ? `<div class="table-wrap"><table class="orders-table"><thead><tr><th>Type</th><th>Amount</th><th>Note</th><th>When</th></tr></thead><tbody>${recentTransactions
                  .map((transaction) => `<tr>
                    <td>${escapeHtml(transaction.type || "—")}</td>
                    <td>${transaction.type === "credit" ? "+" : "−"}${formatCedi(transaction.amount)}</td>
                    <td>${escapeHtml(transaction.description || transaction.reference || "—")}</td>
                    <td>${new Date(transaction.created_at).toLocaleString()}</td>
                  </tr>`)
                  .join("")}</tbody></table></div>`
              : `<div class="empty-state">No wallet activity yet.</div>`
          }
        </div>
      </div>
    `;

    document.getElementById("agent-view-back").addEventListener("click", showUsersList);
    document.getElementById("agent-view-account").addEventListener("click", () => showUserDetail(agent.id));
  }

  async function showUserDetail(userId) {
    const user = usersCache.find((u) => u.id === userId);
    const root = document.getElementById("user-detail-root");
    if (!user) {
      showUsersList();
      return;
    }
    selectedUserId = userId;
    selectedUserView = "details";
    setUserDetailVisible();
    document.getElementById("panel-title").textContent = user.full_name || user.email || "User";
    document.getElementById("panel-sub").textContent = "Wallet, orders, access, and custom pricing";
    root.innerHTML = `<div class="panel-card"><p>Loading ${escapeHtml(user.full_name || user.email || "user")}…</p></div>`;

    let wallet;
    let txs;
    let orders;
    let customRows;
    try {
      [wallet, txs, orders, customRows] = await Promise.all([
        DataLogsAPI.getWallet(user.id).catch(() => ({ balance: 0 })),
        DataLogsAPI.getWalletTransactions(user.id).catch(() => []),
        DataLogsAPI.ordersForUser(user.id).catch(() => []),
        DataLogsAPI.getUserCustomPrices(user.id).catch(() => []),
      ]);
    } catch (err) {
      root.innerHTML = `<div class="panel-card"><button class="btn btn-ghost" type="button" id="user-back-btn">← All users</button><p class="error">${escapeHtml(err.message || "Could not load this user.")}</p></div>`;
      document.getElementById("user-back-btn").addEventListener("click", () => showUsersList());
      return;
    }
    const customMap = new Map((customRows || []).map((row) => [row.package_id, Number(row.agent_price)]));
    const isSelf = user.id === profile.id;
    const blocked = !!user.blocked;
    const isAgent = String(user.role || "").toLowerCase() === "agent";

    root.innerHTML = `
      <div class="panel-card">
        <div class="user-detail-head">
          <div>
            <button class="btn btn-ghost" type="button" id="user-back-btn">← All users</button>
            ${isAgent ? `<button class="btn btn-ghost" type="button" id="view-agent-dashboard">View agent dashboard</button>` : ""}
          </div>
          ${blocked ? `<span class="badge-blocked">Blocked</span>` : ""}
        </div>
        <h3>${escapeHtml(user.full_name || "Unnamed user")}</h3>
        <div class="user-meta-grid">
          <div><span>Email</span><strong>${escapeHtml(user.email || "—")}</strong></div>
          <div><span>Phone</span><strong>${escapeHtml(user.phone || "—")}</strong></div>
          <div><span>Role</span><strong>${escapeHtml(user.role || "—")}</strong></div>
          <div><span>Joined</span><strong>${new Date(user.created_at).toLocaleDateString()}</strong></div>
        </div>
        <div class="user-actions">
          <label>Promote / change role
            <select id="user-role-select" ${isSelf ? "disabled" : ""}>
              ${["customer", "agent", "admin"]
                .map((r) => `<option value="${r}" ${user.role === r ? "selected" : ""}>${r}</option>`)
                .join("")}
            </select>
          </label>
          ${
            isSelf
              ? ""
              : `<button class="btn ${blocked ? "btn-ok" : "btn-danger"}" type="button" id="user-block-btn">${
                  blocked ? "Unblock account" : "Block account"
                }</button>`
          }
        </div>
        <p class="error" id="user-action-error" hidden></p>
      </div>

      <div class="panel-card">
        <h3>Wallet</h3>
        <div class="user-meta-grid">
          <div><span>Balance</span><strong id="user-wallet-balance">${formatCedi(wallet?.balance || 0)}</strong></div>
          <div><span>Transactions</span><strong>${txs.length}</strong></div>
        </div>
        <form class="form" id="user-credit-form">
          <div class="split" style="grid-template-columns:1fr 1fr;gap:12px">
            <label>Credit amount (GH\u20B5)
              <input type="number" name="amount" min="0.01" step="0.01" required placeholder="50.00">
            </label>
            <label>Note
              <input type="text" name="note" placeholder="Optional reason">
            </label>
          </div>
          <p class="error" id="user-credit-error" hidden></p>
          <button class="btn btn-primary" type="submit" style="margin-top:12px">Credit wallet</button>
        </form>
      </div>

      <div class="panel-card">
        <h3>Wallet transactions</h3>
        ${
          txs.length
            ? `<div class="table-wrap"><table class="orders-table"><thead><tr><th>Type</th><th>Amount</th><th>Balance</th><th>Note</th><th>When</th></tr></thead><tbody>${txs
                .map(
                  (t) => `<tr>
                    <td>${escapeHtml(t.type)}</td>
                    <td>${t.type === "credit" ? "+" : "-"}${formatCedi(t.amount)}</td>
                    <td>${formatCedi(t.balance_after)}</td>
                    <td>${escapeHtml(t.description || t.reference || "—")}</td>
                    <td>${new Date(t.created_at).toLocaleString()}</td>
                  </tr>`
                )
                .join("")}</tbody></table></div>`
            : `<div class="empty-state">No wallet activity yet.</div>`
        }
      </div>

      <div class="panel-card">
        <h3>All orders</h3>
        ${
          orders.length
            ? `<div class="table-wrap"><table class="orders-table"><thead><tr><th>Code</th><th>Package</th><th>Number</th><th>Paid</th><th>Delivery</th><th>When</th></tr></thead><tbody>${orders
                .map((o) => {
                  const when = formatOrderDateTime(o.created_at);
                  return `<tr>
                    <td>${escapeHtml(o.order_code)}</td>
                    <td>${NETWORKS[o.network]?.name || o.network} ${o.gb} GB</td>
                    <td>${escapeHtml(o.recipient_number)}</td>
                    <td>${formatCedi(o.amount_paid)}</td>
                    <td>${escapeHtml(o.delivery_status)}</td>
                    <td>${when.date} ${when.time}</td>
                  </tr>`;
                })
                .join("")}</tbody></table></div>`
            : `<div class="empty-state">No orders for this user.</div>`
        }
      </div>

      <div class="panel-card">
        <h3>Custom wholesale prices</h3>
        <p class="custom-price-hint">Leave a field empty to use the default agent price. These rates apply only to this user.</p>
        <p class="error" id="user-price-error" hidden></p>
        <p class="success" id="user-price-ok" hidden>Prices saved.</p>
        <div class="table-wrap">
          <table class="orders-table">
            <thead>
              <tr><th>Network</th><th>GB</th><th>Default</th><th>Custom price</th></tr>
            </thead>
            <tbody>
              ${packagesCache
                .map((p) => {
                  const custom = customMap.has(p.id) ? customMap.get(p.id) : "";
                  return `<tr>
                    <td>${NETWORKS[p.network]?.name || p.network}</td>
                    <td>${p.gb}</td>
                    <td>${formatCedi(p.defaultAgentPrice ?? p.agentPrice)}</td>
                    <td><input type="number" min="0" step="0.01" data-custom-price="${p.id}" value="${custom}" placeholder="Default"></td>
                  </tr>`;
                })
                .join("")}
            </tbody>
          </table>
        </div>
        <button class="btn btn-primary" type="button" id="user-save-prices" style="margin-top:14px">Save custom prices</button>
      </div>
    `;

    document.getElementById("user-back-btn").addEventListener("click", () => {
      showUsersList();
    });
    document.getElementById("view-agent-dashboard")?.addEventListener("click", () => showAgentDashboard(user.id));

    document.getElementById("user-role-select").addEventListener("change", async (event) => {
      const error = document.getElementById("user-action-error");
      error.hidden = true;
      try {
        await DataLogsAPI.updateUserRole(user.id, event.target.value);
        await refreshAll();
      } catch (err) {
        error.hidden = false;
        error.textContent = err.message || "Could not update role.";
      }
    });

    const blockBtn = document.getElementById("user-block-btn");
    if (blockBtn) {
      blockBtn.addEventListener("click", async () => {
        const error = document.getElementById("user-action-error");
        error.hidden = true;
        const nextBlocked = !blocked;
        const label = nextBlocked ? "block" : "unblock";
        if (!confirm(`${label[0].toUpperCase() + label.slice(1)} ${user.full_name || user.email}?`)) return;
        try {
          await DataLogsAPI.adminSetBlocked(user.id, nextBlocked);
          await refreshAll();
        } catch (err) {
          error.hidden = false;
          error.textContent = err.message || "Could not update account.";
        }
      });
    }

    document.getElementById("user-credit-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      const error = document.getElementById("user-credit-error");
      error.hidden = true;
      const data = Object.fromEntries(new FormData(event.target).entries());
      try {
        await DataLogsAPI.adminCreditWallet(user.id, data.amount, data.note);
        event.target.reset();
        await refreshAll();
      } catch (err) {
        error.hidden = false;
        error.textContent = err.message || "Could not credit wallet.";
      }
    });

    document.getElementById("user-save-prices").addEventListener("click", async () => {
      const error = document.getElementById("user-price-error");
      const ok = document.getElementById("user-price-ok");
      error.hidden = true;
      ok.hidden = true;
      try {
        const inputs = [...root.querySelectorAll("[data-custom-price]")];
        for (const input of inputs) {
          const raw = input.value.trim();
          const previous = customMap.has(input.dataset.customPrice)
            ? String(customMap.get(input.dataset.customPrice))
            : "";
          if (raw === previous) continue;
          await DataLogsAPI.adminSetCustomPrice(user.id, input.dataset.customPrice, raw === "" ? null : raw);
        }
        ok.hidden = false;
        await refreshAll();
      } catch (err) {
        error.hidden = false;
        error.textContent = err.message || "Could not save prices.";
      }
    });
  }

  document.getElementById("admin-order-filters").addEventListener("click", (event) => {
    const btn = event.target.closest("[data-afilter]");
    if (!btn) return;
    orderFilter = btn.dataset.afilter;
    document.querySelectorAll("#admin-order-filters .filter-btn").forEach((el) => {
      el.classList.toggle("active", el === btn);
    });
    renderAdminOrders();
  });

  document.getElementById("package-filters")?.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-pkgfilter]");
    if (!btn) return;
    packageFilter = btn.dataset.pkgfilter;
    document.querySelectorAll("#package-filters .filter-btn").forEach((el) => {
      el.classList.toggle("active", el === btn);
    });
    const warn = document.getElementById("markup-warn");
    if (warn) warn.hidden = true;
    const error = document.getElementById("package-bulk-error");
    const ok = document.getElementById("package-bulk-ok");
    if (error) error.hidden = true;
    if (ok) ok.hidden = true;
    updateAdminMarkupCopy();
    renderPackagesTable();
  });

  function roundCedi(value) {
    return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
  }

  function updateAdminMarkupCopy() {
    const el = document.getElementById("markup-info-copy");
    if (!el) return;
    const name = packageFilter === "all" ? "All Networks" : NETWORKS[packageFilter]?.name || packageFilter;
    el.textContent = `Markup uses DataPlug cost when available, or the current price otherwise. Leave a percentage blank to keep that price unchanged. Target: ${name}. Applied prices are a preview until you click Save Prices.`;
  }
  updateAdminMarkupCopy();

  function markupPercentValue(id) {
    const raw = String(document.getElementById(id)?.value || "")
      .replace("%", "")
      .replace(/\s/g, "")
      .trim();
    if (raw === "") return null;
    const value = Number(raw);
    return Number.isFinite(value) ? value : NaN;
  }

  function savePackagePriceDraft(id, field, value) {
    const draft = packagePriceDrafts.get(id) || {};
    draft[field] = value;
    packagePriceDrafts.set(id, draft);
  }

  document.getElementById("markup-apply")?.addEventListener("click", () => {
    const error = document.getElementById("package-bulk-error");
    const ok = document.getElementById("package-bulk-ok");
    const warn = document.getElementById("markup-warn");
    error.hidden = true;
    ok.hidden = true;
    warn.hidden = true;
    const publicPercent = markupPercentValue("markup-public-percent");
    const agentPercent = markupPercentValue("markup-agent-percent");
    if (Number.isNaN(publicPercent) || Number.isNaN(agentPercent)) {
      error.hidden = false;
      error.textContent = "Enter a valid Public and Agent markup percentage.";
      return;
    }
    if (publicPercent == null && agentPercent == null) {
      error.hidden = false;
      error.textContent = "Enter at least one markup percentage.";
      return;
    }
    const rows = [...document.querySelectorAll("#packages-body [data-package-row]")];
    if (!rows.length) {
      error.hidden = false;
      error.textContent = `No ${packageFilter === "all" ? "packages" : `${NETWORKS[packageFilter]?.name || packageFilter} packages`} to mark up.`;
      return;
    }
    const name = packageFilter === "all" ? "All Networks" : NETWORKS[packageFilter]?.name || packageFilter;
    rows.forEach((row) => {
      const id = row.getAttribute("data-package-row");
      const pkg = packagesCache.find((item) => item.id === id);
      const rawCost = pkg?.costPrice ?? pkg?.cost_price;
      const hasCost = rawCost != null && rawCost !== "";
      const cost = hasCost ? Number(rawCost) : null;
      [
        ["data-pkg-retail", "retail", publicPercent],
        ["data-pkg-agent", "agent", agentPercent],
      ].forEach(([attr, field, percent]) => {
        if (percent == null) return;
        const input = row.querySelector(`[${attr}="${id}"]`);
        if (!input) return;
        const current = Number(input.value);
        const base = hasCost ? cost : current;
        if (!Number.isFinite(base)) return;
        input.value = String(Math.max(0, roundCedi(base + base * percent / 100)).toFixed(2));
        savePackagePriceDraft(id, field, input.value);
      });
      updatePackageProfitCell(row);
    });
    warn.hidden = false;
    const formatPercent = (value) => value == null ? "unchanged" : `${value > 0 ? "+" : ""}${value}%`;
    warn.textContent = `Preview only for ${name}: Public ${formatPercent(publicPercent)}, Agent ${formatPercent(agentPercent)}. Check Available for packages you want live, then click Save Prices.`;
  });

  document.getElementById("packages-body").addEventListener("input", (event) => {
    const input = event.target.closest("[data-pkg-retail], [data-pkg-agent]");
    if (!input) return;
    const id = input.dataset.pkgRetail || input.dataset.pkgAgent;
    const field = input.hasAttribute("data-pkg-retail") ? "retail" : "agent";
    savePackagePriceDraft(id, field, input.value);
    updatePackageProfitCell(input.closest("[data-package-row]"));
  });

  document.getElementById("package-save-all")?.addEventListener("click", async () => {
    const error = document.getElementById("package-bulk-error");
    const ok = document.getElementById("package-bulk-ok");
    error.hidden = true;
    ok.hidden = true;
    const rows = [...document.querySelectorAll("#packages-body [data-package-row]")];
    if (!rows.length) {
      error.hidden = false;
      error.textContent = "No packages to save.";
      return;
    }
    const btn = document.getElementById("package-save-all");
    if (btn) btn.disabled = true;
    try {
      const payloads = rows.map((row) => {
        const id = row.getAttribute("data-package-row");
        const pkg = packagesCache.find((p) => p.id === id);
        if (!pkg) throw new Error("Package list is out of date. Refresh and try again.");
        const retail = Number(row.querySelector(`[data-pkg-retail="${id}"]`)?.value);
        const agent = Number(row.querySelector(`[data-pkg-agent="${id}"]`)?.value);
        if (Number.isNaN(retail) || Number.isNaN(agent) || retail < 0 || agent < 0) {
          throw new Error(`Invalid price for ${NETWORKS[pkg.network]?.name || pkg.network} ${pkg.gb}GB.`);
        }
        return {
          id: pkg.id,
          retail_price: retail,
          agent_price: agent,
          active: row.querySelector(`[data-toggle-package="${id}"]`)?.checked !== false,
        };
      });
      await DataLogsAPI.updatePackagePrices(payloads);
      payloads.forEach(({ id }) => packagePriceDrafts.delete(id));
      ok.hidden = false;
      ok.textContent = `Saved ${payloads.length} package price${payloads.length === 1 ? "" : "s"}.`;
      await refreshAll();
    } catch (err) {
      error.hidden = false;
      error.textContent = err.message || "Could not save package prices.";
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  document.getElementById("packages-body").addEventListener("click", async (event) => {
    const editBtn = event.target.closest("[data-edit-package]");
    if (editBtn) {
      const p = JSON.parse(editBtn.getAttribute("data-edit-package"));
      form.id.value = p.id;
      form.network.value = p.network;
      form.gb.value = p.gb;
      form.size_gb_text.value = p.size_gb_text || "";
      form.retail_price.value = p.retail;
      form.agent_price.value = p.defaultAgentPrice ?? p.agentPrice;
      const activeInput = document.getElementById("package-active");
      if (activeInput) activeInput.checked = p.active !== false;
      showPanel("packages");
      return;
    }
    const delBtn = event.target.closest("[data-delete-package]");
    if (delBtn && confirm("Delete this package?")) {
      await DataLogsAPI.deletePackage(delBtn.dataset.deletePackage);
      await refreshAll();
    }
  });

  document.getElementById("packages-body").addEventListener("change", async (event) => {
    const toggle = event.target.closest("[data-toggle-package]");
    if (!toggle) return;
    const pkg = packagesCache.find((p) => p.id === toggle.dataset.togglePackage);
    if (!pkg) return;
    const error = document.getElementById("package-bulk-error");
    if (error) error.hidden = true;
    toggle.disabled = true;
    try {
      await DataLogsAPI.upsertPackage({
        id: pkg.id,
        network: pkg.network,
        gb: pkg.gb,
        size_gb_text: pkg.size_gb_text || null,
        retail_price: pkg.retail ?? pkg.price,
        agent_price: pkg.defaultAgentPrice ?? pkg.agentPrice,
        validity: pkg.validity || "Non expiry",
        tag: pkg.tag || null,
        sort_order: pkg.sortOrder ?? pkg.sort_order ?? Math.round(Number(pkg.gb) * 10),
        active: toggle.checked,
      });
      pkg.active = toggle.checked;
      renderPackagesTable();
    } catch (err) {
      toggle.checked = !toggle.checked;
      if (error) {
        error.hidden = false;
        error.textContent = err.message || "Could not update package availability.";
      }
    } finally {
      toggle.disabled = false;
    }
  });

  document.getElementById("orders-body").addEventListener("click", async (event) => {
    const markBtn = event.target.closest("[data-mark-retried]");
    if (markBtn) {
      const error = document.getElementById("retry-error");
      error.hidden = true;
      markBtn.disabled = true;
      markBtn.textContent = "Saving…";
      try {
        await DataLogsAPI.recordOrderRetry(markBtn.dataset.markRetried);
        await refreshAll();
      } catch (err) {
        error.hidden = false;
        error.textContent = err.message || "Could not mark order as retried.";
        markBtn.disabled = false;
        markBtn.textContent = "Mark retried";
      }
      return;
    }

    const btn = event.target.closest("[data-retry-order]");
    if (!btn) return;
    const error = document.getElementById("retry-error");
    error.hidden = true;
    btn.disabled = true;
    btn.textContent = "Retrying…";
    try {
      const result = await DataLogsAPI.fulfillOrder(btn.dataset.retryOrder, { retry: true });
      if (!result?.ok) {
        error.hidden = false;
        error.textContent = result?.message || "Retry failed.";
      }
      await refreshAll();
    } catch (err) {
      error.hidden = false;
      error.textContent = err.message || "Retry failed.";
      btn.disabled = false;
      btn.textContent = "Retry API";
    }
  });

  document.getElementById("orders-body").addEventListener("change", async (event) => {
    const select = event.target.closest("[data-delivery]");
    if (!select) return;
    await DataLogsAPI.updateOrder(select.dataset.delivery, { delivery_status: select.value });
    await refreshAll();
  });

  document.getElementById("users-body")?.addEventListener("click", (event) => {
    const agentButton = event.target.closest("[data-open-agent-dashboard]");
    if (agentButton) {
      event.preventDefault();
      event.stopPropagation();
      showAgentDashboard(agentButton.getAttribute("data-open-agent-dashboard"));
      return;
    }
    const btn = event.target.closest("[data-open-user]");
    if (!btn) return;
    event.preventDefault();
    showUserDetail(btn.getAttribute("data-open-user"));
  });

  let apiKeysCache = [];
  let apiRequestsCache = [];
  let apiAgentsCache = [];
  let apiKeyFilter = "active";
  let apiReqFilter = "all";
  let apiSearch = "";

  async function loadApiConsole() {
    const keysBody = document.getElementById("admin-api-keys-body");
    const reqBody = document.getElementById("admin-api-requests-body");
    if (keysBody && !apiKeysCache.length) keysBody.innerHTML = `<tr><td colspan="6">Loading…</td></tr>`;
    if (reqBody && !apiRequestsCache.length) reqBody.innerHTML = `<tr><td colspan="7">Loading…</td></tr>`;
    try {
      const bundle = await withTimeout(DataLogsAPI.adminApiConsole(), 12000);
      const stats = bundle.stats || {};
      apiKeysCache = bundle.keys || [];
      apiRequestsCache = bundle.requests || [];
      apiAgentsCache = bundle.agents || [];
      document.getElementById("api-stat-keys").textContent = String(stats.active_keys || 0);
      document.getElementById("api-stat-users").textContent = String(stats.users_with_keys || 0);
      document.getElementById("api-stat-requests").textContent = String(stats.requests_24h || 0);
      document.getElementById("api-stat-errors").textContent = String(stats.errors_24h || 0);
      document.getElementById("api-stat-orders").textContent = String(stats.api_orders || 0);
      document.getElementById("api-stat-disabled").textContent = String(stats.disabled_users || 0);
      fillApiUserSelect();
      renderApiKeysTable();
      renderApiRequestsTable();
    } catch (err) {
      const message = err.message || "Could not load API data.";
      if (keysBody) keysBody.innerHTML = `<tr><td colspan="6">${escapeHtml(message)}</td></tr>`;
      if (reqBody) reqBody.innerHTML = `<tr><td colspan="7">${escapeHtml(message)}</td></tr>`;
    }
  }

  function fillApiUserSelect() {
    const select = document.getElementById("admin-api-user");
    if (!select) return;
    const current = select.value;
    const options = apiAgentsCache
      .filter((u) => !u.blocked)
      .map((u) => {
        const label = [u.full_name || u.email || "Unnamed", u.role, u.api_disabled ? "API off" : ""]
          .filter(Boolean)
          .join(" · ");
        return `<option value="${u.id}" ${u.api_disabled ? "disabled" : ""}>${escapeHtml(label)}</option>`;
      })
      .join("");
    select.innerHTML = `<option value="">Select an agent</option>${options}`;
    if (current && [...select.options].some((opt) => opt.value === current)) select.value = current;
  }

  function renderApiKeysTable() {
    const body = document.getElementById("admin-api-keys-body");
    if (!body) return;
    const q = apiSearch.trim().toLowerCase();
    let list = apiKeysCache;
    if (apiKeyFilter === "active") list = list.filter((k) => !k.revoked_at);
    if (apiKeyFilter === "revoked") list = list.filter((k) => k.revoked_at);
    if (q) {
      list = list.filter((k) =>
        [k.full_name, k.email, k.phone, k.name, k.key_prefix].some((v) => String(v || "").toLowerCase().includes(q))
      );
    }
    if (!list.length) {
      body.innerHTML = `<tr><td colspan="6">No API keys in this view.</td></tr>`;
      return;
    }
    body.innerHTML = list
      .map((k) => {
        const revoked = !!k.revoked_at;
        const disabled = !!k.api_disabled;
        const user = escapeHtml(k.full_name || k.email || "Unknown user");
        const meta = [k.email, k.role].filter(Boolean).map(escapeHtml).join(" · ");
        const used = k.last_used_at ? new Date(k.last_used_at).toLocaleString() : "Never";
        const status = revoked
          ? `<span class="badge-blocked">Revoked</span>`
          : disabled
            ? `<span class="badge-blocked">API off</span>`
            : `<span class="badge-ok">Active</span>`;
        const actions = [
          revoked
            ? ""
            : `<button class="btn btn-danger" type="button" data-admin-revoke-key="${k.id}">Revoke</button>`,
          `<button class="btn btn-ghost" type="button" data-admin-api-toggle="${k.agent_id}" data-disabled="${disabled ? "0" : "1"}">${
            disabled ? "Enable API" : "Disable API"
          }</button>`,
        ]
          .filter(Boolean)
          .join(" ");
        return `<tr>
          <td><strong>${user}</strong><div class="user-card-meta">${meta}</div></td>
          <td>${escapeHtml(k.name || "Website")}</td>
          <td><code>${escapeHtml(k.key_prefix)}…</code></td>
          <td>${escapeHtml(used)}</td>
          <td>${status}</td>
          <td>${actions}</td>
        </tr>`;
      })
      .join("");
  }

  function renderApiRequestsTable() {
    const body = document.getElementById("admin-api-requests-body");
    if (!body) return;
    let list = apiRequestsCache;
    if (apiReqFilter === "ok") list = list.filter((r) => r.ok);
    if (apiReqFilter === "error") list = list.filter((r) => !r.ok);
    if (apiReqFilter === "orders") list = list.filter((r) => r.method === "POST" && String(r.path || "").includes("order"));
    if (!list.length) {
      body.innerHTML = `<tr><td colspan="7">No API requests in this view yet.</td></tr>`;
      return;
    }
    body.innerHTML = list
      .map((r) => {
        const when = formatOrderDateTime(r.created_at);
        const user = escapeHtml(r.full_name || r.email || "—");
        const call = `${escapeHtml(r.method)} ${escapeHtml(r.path)}`;
        const statusClass = r.ok ? "badge-ok" : "badge-blocked";
        const detail = r.ok ? escapeHtml(r.ip || "") : escapeHtml(r.error_message || "Failed");
        return `<tr>
          <td>${when.date}<div class="user-card-meta">${when.time}</div></td>
          <td>${user}</td>
          <td><code>${call}</code></td>
          <td><span class="${statusClass}">${r.status_code}</span></td>
          <td>${escapeHtml(r.order_code || "—")}</td>
          <td>${r.duration_ms != null ? `${r.duration_ms} ms` : "—"}</td>
          <td>${detail || "—"}</td>
        </tr>`;
      })
      .join("");
  }

  document.getElementById("admin-api-key-filters")?.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-kfilter]");
    if (!btn) return;
    apiKeyFilter = btn.dataset.kfilter;
    document.querySelectorAll("#admin-api-key-filters .filter-btn").forEach((el) => el.classList.toggle("active", el === btn));
    renderApiKeysTable();
  });

  document.getElementById("admin-api-req-filters")?.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-rfilter]");
    if (!btn) return;
    apiReqFilter = btn.dataset.rfilter;
    document.querySelectorAll("#admin-api-req-filters .filter-btn").forEach((el) => el.classList.toggle("active", el === btn));
    renderApiRequestsTable();
  });

  document.getElementById("admin-api-search")?.addEventListener("input", (event) => {
    apiSearch = event.target.value || "";
    renderApiKeysTable();
  });

  document.getElementById("admin-api-refresh")?.addEventListener("click", () => loadApiConsole());

  document.getElementById("admin-api-key-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const error = document.getElementById("admin-api-key-error");
    const reveal = document.getElementById("admin-api-key-reveal");
    error.hidden = true;
    reveal.hidden = true;
    const data = Object.fromEntries(new FormData(event.target).entries());
    if (!data.user_id) {
      error.hidden = false;
      error.textContent = "Select an agent first.";
      return;
    }
    try {
      const created = await DataLogsAPI.adminCreateUserApiKey(data.user_id, data.name);
      reveal.hidden = false;
      reveal.innerHTML = `
        <strong>Copy this key now. It will not be shown again.</strong>
        <code id="admin-new-api-key">${escapeHtml(created.key)}</code>
        <button class="btn btn-primary" type="button" id="admin-copy-api-key">Copy key</button>`;
      document.getElementById("admin-copy-api-key").addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(created.key);
          document.getElementById("admin-copy-api-key").textContent = "Copied";
        } catch {
          document.getElementById("admin-new-api-key").focus();
        }
      });
      await loadApiConsole();
    } catch (err) {
      error.hidden = false;
      error.textContent = err.message || "Could not create key.";
    }
  });

  document.getElementById("admin-api-keys-body")?.addEventListener("click", async (event) => {
    const revokeBtn = event.target.closest("[data-admin-revoke-key]");
    if (revokeBtn) {
      if (!confirm("Revoke this API key? Sites using it will stop working.")) return;
      try {
        await DataLogsAPI.adminRevokeApiKey(revokeBtn.dataset.adminRevokeKey);
        await loadApiConsole();
      } catch (err) {
        alert(err.message || "Could not revoke key.");
      }
      return;
    }
    const toggleBtn = event.target.closest("[data-admin-api-toggle]");
    if (!toggleBtn) return;
    const disable = toggleBtn.dataset.disabled === "1";
    const message = disable
      ? "Disable API access for this user? All of their active keys will be revoked."
      : "Enable API access for this user? They can create new keys afterwards.";
    if (!confirm(message)) return;
    try {
      await DataLogsAPI.adminSetApiDisabled(toggleBtn.dataset.adminApiToggle, disable);
      await loadApiConsole();
    } catch (err) {
      alert(err.message || "Could not update API access.");
    }
  });

  loadSettingsForm();

  let adminFlyerStyle = "shop";
  let adminFlyerPackages = [];
  let adminFlyerPackageSearch = "";
  const adminFlyerShareMessage = document.getElementById("flyer-share-message");
  const adminFlyerSearch = document.getElementById("flyer-search");

  function mainSiteLink() {
    const base = (window.DATALOGS_CONFIG?.siteUrl || "https://datalogs.shop").replace(/\/$/, "");
    return `${base}/packages.html`;
  }

  function syncAdminFlyerPackages() {
    adminFlyerPackages = packagesCache.slice();
    renderAdminFlyerPreview().catch(() => {});
  }

  function prettyPhone(raw) {
    const digits = String(raw || "").replace(/\D/g, "");
    if (digits.length === 10 && digits.startsWith("0")) {
      return `${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6)}`;
    }
    return String(raw || "").trim();
  }

  function intlPhone(raw) {
    const digits = String(raw || "").replace(/\D/g, "");
    if (digits.length === 12 && digits.startsWith("233")) {
      return `+233 (0) ${digits.slice(3, 5)} ${digits.slice(5, 8)} ${digits.slice(8)}`;
    }
    return prettyPhone(raw);
  }

  function adminFlyerPackagesList() {
    const q = adminFlyerPackageSearch.trim().toLowerCase();
    return adminFlyerPackages
      .filter((p) => p.active !== false)
      .map((p) => {
        const retail = roundCedi(Number(p.retail ?? p.price));
        return { network: p.network, gb: p.gb, price: Number.isFinite(retail) ? retail : 0 };
      })
      .filter((p) => p.price > 0)
      .filter((p) => {
        if (!q) return true;
        const net =
          p.network === "mtn"
            ? "mtn"
            : p.network === "airteltigo"
              ? "airteltigo airtel tigo at"
              : "telecel vodafone";
        const hay = `${net} ${p.gb}gb ${p.price}`.toLowerCase();
        return hay.includes(q);
      });
  }

  function adminFlyerShareText() {
    const custom = adminFlyerShareMessage?.value?.trim();
    if (custom) return custom;
    return window.DataLogsFlyer?.buildShareMessage?.(adminFlyerPayload()) || "";
  }

  function updateAdminFlyerShareMessage() {
    if (!adminFlyerShareMessage || !window.DataLogsFlyer?.buildShareMessage) return;
    adminFlyerShareMessage.value = DataLogsFlyer.buildShareMessage(adminFlyerPayload());
  }

  function adminFlyerPayload() {
    const phoneInput = document.getElementById("flyer-phone");
    const hoursInput = document.getElementById("flyer-hours");
    const nameInput = document.getElementById("flyer-name");
    const taglineInput = document.getElementById("flyer-tagline");
    const accentId = document.documentElement.getAttribute("data-accent") || window.DataLogsTheme?.currentAccent?.() || "sea";
    const accentHex =
      window.DataLogsTheme?.ACCENTS?.find((a) => a.id === accentId)?.hex ||
      getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() ||
      "#2ec8e6";
    return {
      name: nameInput?.value?.trim() || "DataLogs GH",
      tagline: taglineInput?.value?.trim() || "Data for Ghana. In one tap.",
      phone: prettyPhone(phoneInput?.value || ""),
      phoneIntl: intlPhone(phoneInput?.value || ""),
      hours: hoursInput?.value || "8am - 9pm Each day",
      url: mainSiteLink(),
      packages: adminFlyerPackagesList(),
      accent: accentHex,
    };
  }

  async function initAdminFlyer() {
    adminFlyerPackages = packagesCache.slice();
    try {
      const settings = await DataLogsAPI.getSiteSettings();
      const phoneInput = document.getElementById("flyer-phone");
      if (phoneInput && !phoneInput.value.trim() && settings?.support_contact) {
        phoneInput.value = settings.support_contact;
      }
    } catch {
      /* optional */
    }
    renderAdminFlyerPreview().catch(() => {});
  }

  async function renderAdminFlyerPreview() {
    const error = document.getElementById("flyer-error");
    const hint = document.getElementById("flyer-url-hint");
    const canvas = document.getElementById("flyer-canvas");
    if (!canvas || !window.DataLogsFlyer) return;
    error.hidden = true;
    if (!adminFlyerPackagesList().length) {
      error.hidden = false;
      error.textContent = "Add active packages with retail prices first.";
      return;
    }
    const data = adminFlyerPayload();
    if (hint) hint.textContent = `Caption: ${data.url.replace(/^https?:\/\//, "")} · MoMo · 1–5 min delivery`;
    try {
      await DataLogsFlyer.render(canvas, adminFlyerStyle, data);
      updateAdminFlyerShareMessage();
    } catch (err) {
      error.hidden = false;
      error.textContent = err.message || "Could not draw the flyer.";
    }
  }

  document.getElementById("flyer-preview-btn")?.addEventListener("click", () => renderAdminFlyerPreview());
  ["flyer-phone", "flyer-hours", "flyer-name", "flyer-tagline"].forEach((id) => {
    document.getElementById(id)?.addEventListener("input", () => renderAdminFlyerPreview());
  });
  adminFlyerSearch?.addEventListener("input", () => {
    adminFlyerPackageSearch = adminFlyerSearch.value || "";
    renderAdminFlyerPreview();
  });

  function adminFlyerShareFeedback(errorEl, mode) {
    if (!errorEl || !mode) return;
    errorEl.hidden = false;
    errorEl.style.color = "var(--accent, #22c55e)";
    if (mode === "shared") {
      errorEl.textContent = "Shared the flyer image with your message. Choose WhatsApp (or any app) in the share sheet.";
    } else if (mode === "shared-file-text-copied") {
      errorEl.textContent =
        "Flyer image shared. Message is copied — paste it in the same chat if the caption did not appear.";
    } else if (mode === "clipboard-whatsapp") {
      errorEl.textContent =
        "WhatsApp has your message. Paste in the chat to add the flyer image too.";
    } else if (mode === "clipboard") {
      errorEl.textContent = "Flyer image and message copied. Paste into a chat to send both.";
    } else if (mode === "copy-download-whatsapp") {
      errorEl.textContent =
        "Message opened in WhatsApp and flyer downloaded. Attach the JPG in the chat to send both.";
    } else if (mode === "copy-download") {
      errorEl.textContent =
        "Message copied and flyer downloaded. Attach the JPG when you send the message.";
    }
  }

  document.getElementById("flyer-share-btn")?.addEventListener("click", async () => {
    const canvas = document.getElementById("flyer-canvas");
    const error = document.getElementById("flyer-error");
    const shareBtn = document.getElementById("flyer-share-btn");
    error.hidden = true;
    if (!adminFlyerPackagesList().length || !canvas || !window.DataLogsFlyer?.share) {
      error.hidden = false;
      error.textContent = "Add active packages with retail prices first.";
      return;
    }
    try {
      shareBtn.disabled = true;
      await renderAdminFlyerPreview();
      const mode = await DataLogsFlyer.share(
        canvas,
        adminFlyerPayload(),
        `datalogs-${adminFlyerStyle}-flyer.jpg`,
        adminFlyerShareText()
      );
      adminFlyerShareFeedback(error, mode);
    } catch (err) {
      if (err?.name !== "AbortError") {
        error.hidden = false;
        error.textContent = err.message || "Could not share the flyer.";
      }
    } finally {
      shareBtn.disabled = false;
    }
  });

  document.getElementById("flyer-whatsapp-btn")?.addEventListener("click", async () => {
    const canvas = document.getElementById("flyer-canvas");
    const error = document.getElementById("flyer-error");
    error.hidden = true;
    if (!adminFlyerPackagesList().length) {
      error.hidden = false;
      error.textContent = "Add active packages with retail prices first.";
      return;
    }
    try {
      await renderAdminFlyerPreview();
      const mode = await DataLogsFlyer.shareWhatsApp(
        canvas,
        adminFlyerShareText(),
        `datalogs-${adminFlyerStyle}-flyer.jpg`
      );
      adminFlyerShareFeedback(error, mode);
    } catch (err) {
      error.hidden = false;
      error.textContent = err.message || "Could not open WhatsApp share.";
    }
  });

  document.getElementById("flyer-copy-message-btn")?.addEventListener("click", async () => {
    const error = document.getElementById("flyer-error");
    const copyBtn = document.getElementById("flyer-copy-message-btn");
    error.hidden = true;
    try {
      copyBtn.disabled = true;
      updateAdminFlyerShareMessage();
      await DataLogsFlyer.copyShareMessage(adminFlyerShareText());
      error.hidden = false;
      error.textContent = "Share message copied.";
    } catch (err) {
      error.hidden = false;
      error.textContent = err.message || "Could not copy message.";
    } finally {
      copyBtn.disabled = false;
    }
  });

  document.getElementById("flyer-styles")?.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-flyer-style]");
    if (!btn) return;
    adminFlyerStyle = btn.dataset.flyerStyle;
    document.querySelectorAll("#flyer-styles .flyer-style").forEach((el) => {
      el.classList.toggle("active", el === btn);
    });
    renderAdminFlyerPreview();
  });

  document.getElementById("flyer-download-btn")?.addEventListener("click", async () => {
    const canvas = document.getElementById("flyer-canvas");
    const error = document.getElementById("flyer-error");
    error.hidden = true;
    if (!adminFlyerPackagesList().length) {
      error.hidden = false;
      error.textContent = "Add active packages with retail prices first.";
      return;
    }
    try {
      await renderAdminFlyerPreview();
      await DataLogsFlyer.download(canvas, `datalogs-${adminFlyerStyle}-flyer.jpg`);
    } catch (err) {
      error.hidden = false;
      error.textContent = err.message || "Could not download the flyer.";
    }
  });

  document.getElementById("reset-platform-revenue")?.addEventListener("click", async () => {
    const msg = document.getElementById("reset-platform-revenue-msg");
    if (msg) msg.hidden = true;
    if (!window.confirm("Clear all logged platform earnings? Orders and payments stay — only the earnings log resets to GH₵ 0.")) {
      return;
    }
    try {
      await DataLogsAPI.resetPlatformRevenue();
      ordersCache = ordersCache.map((o) => ({ ...o, platform_margin: 0 }));
      paintPlatformStats({
        platform_earnings: 0,
        order_margins: 0,
        activation_fees: 0,
        refunds: 0,
        gross_customer_payments: ordersCache
          .filter((o) => o.payment_status === "paid")
          .reduce((sum, o) => sum + Number(o.amount_paid || 0), 0),
        paid_orders: ordersCache.filter((o) => o.payment_status === "paid").length,
      });
      renderAdminOrders();
      if (msg) {
        msg.hidden = false;
        msg.style.color = "var(--success)";
        msg.textContent = "Earnings log reset. Platform earnings are now GH₵ 0.00. New orders will log margin again.";
      }
    } catch (err) {
      if (msg) {
        msg.hidden = false;
        msg.style.color = "var(--danger)";
        msg.textContent = err.message || "Could not reset earnings. Apply the platform revenue SQL first.";
      }
    }
  });

  await refreshAll();
  await initAdminFlyer();
  if (window.DataLogsNotify) DataLogsNotify.init("#dash-topbar-end");

  document.getElementById("announce-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const error = document.getElementById("announce-error");
    const ok = document.getElementById("announce-ok");
    if (error) error.hidden = true;
    if (ok) ok.hidden = true;
    try {
      await DataLogsAPI.adminCreateAnnouncement({
        title: document.getElementById("announce-title").value.trim(),
        body: document.getElementById("announce-body").value.trim(),
        audience: document.getElementById("announce-audience").value,
        priority: document.getElementById("announce-priority").value,
      });
      event.target.reset();
      if (ok) ok.hidden = false;
    } catch (err) {
      if (error) {
        error.hidden = false;
        error.textContent = err.message || "Could not publish announcement.";
      }
    }
  });
  } catch (err) {
    bootError(err.message || "Admin dashboard failed to start.");
  }
})();
