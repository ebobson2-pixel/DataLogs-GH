(function memberDashboard() {
  const shell = document.getElementById("member-shell");
  const memberNav = document.querySelector(".member-nav");
  const profileName = document.getElementById("member-name");
  const profileEmail = document.getElementById("member-email");
  const rangeLabels = {
    all: "All Time",
    today: "Today",
    week: "This Week",
    month: "This Month",
  };
  const panelDetails = {
    overview: ["Overview", "A clear view of your purchases and account."],
    buy: ["Buy Data", "Choose an available bundle for yourself or a saved recipient."],
    orders: ["My Orders", "Search purchases and check their latest delivery status."],
    saved: ["Saved Numbers", "Manage the recipients you use most often."],
    account: ["Account", "Profile details, notifications, and account tools."],
  };
  const networkOrder = ["mtn", "mtn_express", "mashup", "mtn_special", "airteltigo", "atbigtime", "telecel", "telecel_special"];
  let profile = null;
  let orders = [];
  let packages = [];
  let activeRange = "all";
  let activeNetwork = "all";
  let ordersLoaded = false;
  let orderRefreshTimer = 0;

  function syncMemberNavOrientation() {
    memberNav?.setAttribute(
      "aria-orientation",
      window.matchMedia("(max-width: 980px)").matches ? "vertical" : "horizontal"
    );
  }
  syncMemberNavOrientation();
  window.addEventListener("resize", syncMemberNavOrientation);

  function showAlert(message, kind) {
    const alertBox = document.getElementById("member-alert");
    if (!alertBox) return;
    alertBox.textContent = message;
    alertBox.dataset.kind = kind || "error";
    alertBox.hidden = !message;
  }

  function getSavedNumbers() {
    return window.DataLogsCustomer?.getBeneficiaries?.() || [];
  }

  function updateWalletSummary() {
    const savedCount = getSavedNumbers().length;
    const walletBalance = profile?.wallet_balance ?? profile?.walletBalance;
    const hasWalletBalance = walletBalance !== null && walletBalance !== undefined && walletBalance !== "";
    const value = document.getElementById("member-wallet-value");
    const title = document.getElementById("member-wallet-title");
    const status = document.getElementById("member-wallet-status");
    const accountNote = document.getElementById("member-account-wallet-note");

    if (hasWalletBalance && Number.isFinite(Number(walletBalance))) {
      const balance = Number(walletBalance);
      title.textContent = "Wallet balance";
      value.textContent = formatCedi(balance);
      status.textContent = balance > 0
        ? `${savedCount} saved number${savedCount === 1 ? "" : "s"} · available for eligible checkout`
        : `${savedCount} saved number${savedCount === 1 ? "" : "s"} · no wallet funds available`;
      accountNote.textContent = balance > 0
        ? "Your profile wallet has funds available for eligible checkout."
        : "Your profile wallet currently has no funds available.";
      return;
    }

    title.textContent = "Saved recipients";
    value.textContent = String(savedCount);
    status.textContent = "Member wallet balance is not enabled on this profile.";
    accountNote.textContent = "A member wallet balance is not available on this profile. Saved recipients remain available in checkout.";
  }

  function setPanel(name) {
    if (!panelDetails[name]) return;
    document.querySelectorAll("[data-member-tab]").forEach((tab) => {
      const active = tab.dataset.memberTab === name;
      tab.classList.toggle("active", active);
      tab.setAttribute("aria-selected", String(active));
      tab.tabIndex = active ? 0 : -1;
    });
    document.querySelectorAll("[data-member-panel]").forEach((panel) => {
      const active = panel.dataset.memberPanel === name;
      panel.hidden = !active;
      panel.classList.toggle("active", active);
    });
    document.getElementById("member-page-title").textContent = panelDetails[name][0];
    document.getElementById("member-page-subtitle").textContent = panelDetails[name][1];
    setMenuOpen(false);
  }

  function setMenuOpen(open) {
    shell.classList.toggle("menu-open", open);
    document.body.classList.toggle("member-menu-open", open);
    const scrim = document.getElementById("member-scrim");
    const toggle = document.getElementById("member-menu-toggle");
    scrim.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
    toggle.setAttribute("aria-label", open ? "Close dashboard menu" : "Open dashboard menu");
  }

  document.querySelector(".member-nav")?.addEventListener("click", (event) => {
    const tab = event.target.closest("[data-member-tab]");
    if (tab) setPanel(tab.dataset.memberTab);
  });

  document.querySelectorAll("[data-open-member-tab]").forEach((button) => {
    button.addEventListener("click", () => setPanel(button.dataset.openMemberTab));
  });

  document.getElementById("member-menu-toggle")?.addEventListener("click", () => {
    setMenuOpen(!shell.classList.contains("menu-open"));
  });
  document.getElementById("member-scrim")?.addEventListener("click", () => setMenuOpen(false));
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") setMenuOpen(false);
  });

  async function signOut() {
    const buttons = document.querySelectorAll("#member-signout, #member-signout-account");
    buttons.forEach((button) => {
      button.disabled = true;
      button.textContent = "Signing out…";
    });
    try {
      await DataLogsAPI.signOut();
      window.location.href = "auth.html";
    } catch (error) {
      buttons.forEach((button) => {
        button.disabled = false;
        button.textContent = "Sign out";
      });
      showAlert(`Could not sign out: ${error.message || "Please try again."}`);
    }
  }
  document.getElementById("member-signout")?.addEventListener("click", signOut);
  document.getElementById("member-signout-account")?.addEventListener("click", signOut);

  function localDayStart(date) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate());
  }

  function inActiveRange(order) {
    if (activeRange === "all") return true;
    const createdAt = new Date(order.created_at);
    if (!Number.isFinite(createdAt.getTime())) return false;
    const now = new Date();
    const start = localDayStart(now);
    if (activeRange === "week") start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
    if (activeRange === "month") start.setDate(1);
    return createdAt >= start && createdAt <= now;
  }

  function isCompletedOrder(order) {
    return String(order.payment_status || "").toLowerCase() === "paid" &&
      ["delivered", "completed"].includes(String(order.delivery_status || "").toLowerCase());
  }

  function formatVolume(gbValue) {
    const gb = Number(gbValue);
    if (!Number.isFinite(gb) || gb <= 0) return "—";
    if (gb < 1) return `${Math.round(gb * 1000).toLocaleString()} MB`;
    return `${gb.toLocaleString(undefined, { maximumFractionDigits: 2 })} GB`;
  }

  function bundleLabel(order) {
    const pkg = packages.find((item) => item.id === order.package_id);
    return pkg?.size_gb_text || formatVolume(order.gb);
  }

  function renderMetrics() {
    if (!ordersLoaded) return;
    const rangeOrders = orders.filter(inActiveRange);
    const completed = rangeOrders.filter(isCompletedOrder);
    const spent = completed.reduce((sum, order) => sum + (Number(order.amount_paid) || 0), 0);
    const totalGb = completed.reduce((sum, order) => sum + (Number(order.gb) || 0), 0);
    document.getElementById("member-total-spent").textContent = formatCedi(roundCedi(spent));
    document.getElementById("member-bundles-bought").textContent = completed.length.toLocaleString();
    document.getElementById("member-data-purchased").textContent = formatVolume(totalGb) === "—" ? "0 GB" : formatVolume(totalGb);
    document.getElementById("member-range-status").textContent =
      `${rangeOrders.length.toLocaleString()} order${rangeOrders.length === 1 ? "" : "s"} · ${rangeLabels[activeRange]}`;
    renderRecentOrders(rangeOrders);
  }

  function orderStatus(order) {
    const paymentStatus = String(order.payment_status || "").toLowerCase();
    const deliveryStatus = String(order.delivery_status || "").toLowerCase();
    if (paymentStatus === "refunded") return { key: "refunded", label: "Refunded" };
    if (paymentStatus === "failed") return { key: "failed", label: "Payment failed" };
    if (deliveryStatus === "delivered" || deliveryStatus === "completed") return { key: "delivered", label: "Delivered" };
    if (deliveryStatus === "failed") return { key: "failed", label: "Delivery failed" };
    if (paymentStatus === "pending" || deliveryStatus === "pending") return { key: "pending", label: "Pending" };
    return { key: "processing", label: "Processing" };
  }

  function renderOrderCard(order) {
    const network = NETWORKS[order.network]?.name || order.network || "Data";
    const status = orderStatus(order);
    const dateTime = formatOrderDateTime(order.created_at);
    const packageAvailable = order.package_id && packages.some((pkg) => pkg.id === order.package_id);
    const packageId = escapeHtml(order.package_id || "");
    const recipient = escapeHtml(order.recipient_number || "");
    const code = escapeHtml(order.order_code || "—");
    const networkKey = escapeHtml(order.network || "");
    const size = escapeHtml(bundleLabel(order));
    const date = escapeHtml(`${dateTime.date} · ${dateTime.time}`);
    return `
      <article class="member-order-card">
        <div class="member-order-main">
          <div class="member-order-heading">
            <div class="member-order-package">
              <span class="member-network-badge" data-network="${networkKey}">${escapeHtml(network)}</span>
              <strong>${size}</strong>
              <span class="member-order-code">${code}</span>
            </div>
            <span class="member-status-badge" data-status="${status.key}">${status.label}</span>
          </div>
          <div class="member-order-details">
            <span><small>Recipient</small><strong>${recipient || "—"}</strong></span>
            <span><small>Amount paid</small><strong>${formatCedi(order.amount_paid)}</strong></span>
            <span><small>Order date</small><strong>${date}</strong></span>
          </div>
        </div>
        <div class="member-order-actions">
          ${
            packageAvailable
              ? `<button class="btn btn-primary btn-sm" type="button" data-reorder="${packageId}" data-recipient="${recipient}">Buy again</button>`
              : `<button class="btn btn-ghost btn-sm" type="button" disabled title="This package is no longer available">Unavailable</button>`
          }
          <a class="btn btn-ghost btn-sm" href="../track.html">Track</a>
        </div>
      </article>`;
  }

  function renderRecentOrders(rangeOrders) {
    const target = document.getElementById("member-recent-orders");
    const recent = rangeOrders.slice(0, 5);
    target.innerHTML = recent.length
      ? recent.map(renderOrderCard).join("")
      : `<div class="member-empty"><strong>No orders in this range.</strong><span>Choose another date range or buy your first bundle.</span></div>`;
  }

  function renderOrderHistory() {
    if (!ordersLoaded) return;
    const target = document.getElementById("member-order-history");
    const query = document.getElementById("member-order-search").value.trim().toLowerCase();
    const network = document.getElementById("member-order-network").value;
    const status = document.getElementById("member-order-status-filter").value;
    const filtered = orders.filter((order) => {
      const currentStatus = orderStatus(order);
      const searchable = [
        order.order_code,
        order.recipient_number,
        NETWORKS[order.network]?.name,
        order.network,
        bundleLabel(order),
      ].join(" ").toLowerCase();
      return (!query || searchable.includes(query)) &&
        (network === "all" || order.network === network) &&
        (status === "all" || currentStatus.key === status);
    });
    target.innerHTML = filtered.length
      ? filtered.map(renderOrderCard).join("")
      : `<div class="member-empty"><strong>No matching orders.</strong><span>Try changing your search or filters.</span></div>`;
    document.getElementById("member-history-status").textContent =
      `${filtered.length.toLocaleString()} of ${orders.length.toLocaleString()} orders`;
  }

  function renderOrderFilters() {
    const knownNetworks = new Set([...packages.map((pkg) => pkg.network), ...orders.map((order) => order.network)]);
    const availableNetworks = networkOrder.filter((network) => knownNetworks.has(network));
    const networkSelect = document.getElementById("member-order-network");
    const selectedNetwork = networkSelect.value;
    networkSelect.innerHTML = `<option value="all">All networks</option>${availableNetworks
      .map((network) => `<option value="${escapeHtml(network)}">${escapeHtml(NETWORKS[network]?.name || network)}</option>`)
      .join("")}`;
    if (availableNetworks.includes(selectedNetwork)) networkSelect.value = selectedNetwork;
  }

  async function refreshOrders(silent) {
    const status = document.getElementById("member-orders-status");
    const buttons = document.querySelectorAll("#member-refresh-orders, [data-refresh-orders]");
    buttons.forEach((button) => {
      button.disabled = true;
      if (!silent) button.textContent = "Refreshing…";
    });
    if (!silent) status.textContent = "Refreshing your order history…";
    try {
      orders = await DataLogsAPI.customerOrders();
      ordersLoaded = true;
      renderMetrics();
      renderOrderFilters();
      renderOrderHistory();
      status.textContent = `Updated just now · ${orders.length.toLocaleString()} orders`;
    } catch (error) {
      const message = error.message || "Could not load your order history.";
      status.textContent = ordersLoaded
        ? `Could not refresh order statuses: ${message}. Showing the last loaded data.`
        : message;
      document.getElementById("member-history-status").textContent = message;
      if (!ordersLoaded) {
        document.getElementById("member-total-spent").textContent = "GH₵ —";
        document.getElementById("member-bundles-bought").textContent = "—";
        document.getElementById("member-data-purchased").textContent = "—";
        document.getElementById("member-range-status").textContent = "Purchase metrics are unavailable until your orders load.";
        document.getElementById("member-recent-orders").innerHTML =
          `<div class="member-empty"><strong>Order history is unavailable.</strong><span>${escapeHtml(message)}</span></div>`;
        document.getElementById("member-order-history").innerHTML =
          `<div class="member-empty"><strong>Order history is unavailable.</strong><span>${escapeHtml(message)}</span></div>`;
      }
    } finally {
      buttons.forEach((button) => {
        button.disabled = false;
        if (!silent) button.textContent = button.hasAttribute("data-refresh-orders") ? "Refresh orders" : "Refresh";
      });
    }
  }

  function renderNetworkOptions(select, includeAny) {
    const networks = networkOrder.filter((network) => NETWORKS[network]);
    select.innerHTML = `${includeAny ? '<option value="">Any network</option>' : ""}${networks
      .map((network) => `<option value="${network}">${escapeHtml(NETWORKS[network].name)}</option>`)
      .join("")}`;
  }

  function renderPackageFilters() {
    const presentNetworks = new Set(packages.map((pkg) => pkg.network));
    const activeNetworks = networkOrder.filter((network) => presentNetworks.has(network));
    if (activeNetwork !== "all" && !presentNetworks.has(activeNetwork)) activeNetwork = "all";
    const filters = document.getElementById("member-network-filters");
    filters.innerHTML = [
      `<button class="member-network-filter ${activeNetwork === "all" ? "active" : ""}" type="button" data-member-network="all" aria-pressed="${activeNetwork === "all"}">All bundles</button>`,
      ...activeNetworks.map((network) => `
        <button class="member-network-filter ${activeNetwork === network ? "active" : ""}" type="button" data-member-network="${network}" aria-pressed="${activeNetwork === network}">
          <span class="member-network-dot" data-network="${network}" aria-hidden="true"></span>${escapeHtml(NETWORKS[network]?.name || network)}
        </button>`),
    ].join("");
    renderPackages();
  }

  function renderPackages() {
    const target = document.getElementById("member-package-grid");
    const visible = activeNetwork === "all"
      ? packages
      : packages.filter((pkg) => pkg.network === activeNetwork);
    target.innerHTML = visible.length
      ? visible.map((pkg) => {
          const network = NETWORKS[pkg.network]?.name || pkg.network || "Data";
          const size = pkg.size_gb_text || formatVolume(pkg.gb);
          return `
            <article class="member-package-card">
              <span class="member-network-badge" data-network="${escapeHtml(pkg.network)}">${escapeHtml(network)}</span>
              <strong class="member-package-size">${escapeHtml(size)}</strong>
              <span class="member-package-validity">${escapeHtml(pkg.validity || "Non-expiry")}</span>
              <strong class="member-package-price">${formatCedi(pkg.retail ?? pkg.price)}</strong>
              <button class="btn btn-primary btn-sm" type="button" data-buy="${escapeHtml(pkg.id)}">Select &amp; buy</button>
            </article>`;
        }).join("")
      : `<div class="member-empty"><strong>No available bundles found.</strong><span>Try another network or open the full package browser.</span></div>`;
  }

  async function loadPackages() {
    const status = document.getElementById("member-packages-status");
    try {
      packages = await DataLogsAPI.fetchPackages();
      window.__PACKAGES = packages;
      window.__PACKAGES_AVAILABLE = true;
      status.textContent = `${packages.length.toLocaleString()} available bundles`;
      renderPackageFilters();
      renderOrderFilters();
      renderMetrics();
      renderOrderHistory();
    } catch (error) {
      window.__PACKAGES = [];
      window.__PACKAGES_AVAILABLE = false;
      packages = [];
      status.textContent = `Could not load packages: ${error.message || "Please try again."}`;
      renderPackageFilters();
      renderOrderFilters();
      renderOrderHistory();
    }
  }

  document.getElementById("member-network-filters")?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-member-network]");
    if (!button) return;
    activeNetwork = button.dataset.memberNetwork;
    renderPackageFilters();
  });

  function statusPhoneError(phone, network) {
    const validation = validateGhanaNumber(phone, network || undefined);
    return validation.ok ? null : validation.message;
  }

  function renderSavedNumbers() {
    const list = document.getElementById("member-saved-list");
    const beneficiaries = getSavedNumbers();
    document.getElementById("member-saved-count").textContent =
      `${beneficiaries.length} saved number${beneficiaries.length === 1 ? "" : "s"}`;
    list.innerHTML = beneficiaries.length
      ? beneficiaries.map((beneficiary) => {
          const network = beneficiary.network ? NETWORKS[beneficiary.network]?.name || beneficiary.network : "Any network";
          const id = escapeHtml(beneficiary.id);
          const networkOptions = `<option value="">Any network</option>${networkOrder.map((key) =>
            `<option value="${key}" ${beneficiary.network === key ? "selected" : ""}>${escapeHtml(NETWORKS[key].name)}</option>`
          ).join("")}`;
          return `
            <article class="member-saved-card" data-saved-row="${id}">
              <div class="member-saved-summary">
                <div>
                  <strong>${escapeHtml(beneficiary.label || "Saved number")}</strong>
                  <span>${escapeHtml(beneficiary.phone || "")}</span>
                  <small>${escapeHtml(network)}</small>
                </div>
                <div class="member-saved-actions">
                  <button class="btn btn-ghost btn-sm" type="button" data-edit-saved>Edit</button>
                  <button class="btn btn-ghost btn-sm" type="button" data-delete-saved>Delete</button>
                </div>
              </div>
              <form class="member-saved-edit" data-edit-saved-form hidden novalidate>
                <label>Label<input name="label" required maxlength="40" value="${escapeHtml(beneficiary.label || "")}"></label>
                <label>Phone<input name="phone" type="tel" inputmode="tel" required value="${escapeHtml(beneficiary.phone || "")}"></label>
                <label>Network<select name="network">${networkOptions}</select></label>
                <p class="member-form-error" data-edit-error role="alert" hidden></p>
                <div class="member-saved-actions">
                  <button class="btn btn-primary btn-sm" type="submit">Save changes</button>
                  <button class="btn btn-ghost btn-sm" type="button" data-cancel-edit>Cancel</button>
                </div>
              </form>
            </article>`;
        }).join("")
      : `<div class="member-empty"><strong>No saved numbers yet.</strong><span>Add recipients here to select them quickly in checkout.</span></div>`;
    updateWalletSummary();
  }

  function readFormValue(form, name) {
    return String(new FormData(form).get(name) || "").trim();
  }

  document.getElementById("member-saved-form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const error = document.getElementById("member-saved-error");
    error.hidden = true;
    const label = readFormValue(form, "label");
    const phone = readFormValue(form, "phone");
    const network = readFormValue(form, "network");
    const phoneError = statusPhoneError(phone, network);
    if (!label || phoneError) {
      error.textContent = !label ? "Enter a label for this number." : phoneError;
      error.hidden = false;
      return;
    }
    try {
      if (getSavedNumbers().length >= 20) {
        error.textContent = "You can save up to 20 numbers.";
        error.hidden = false;
        return;
      }
      DataLogsCustomer.saveBeneficiary({ label, phone, network: network || null });
      form.reset();
      renderSavedNumbers();
      showAlert("Saved number added.", "success");
    } catch (saveError) {
      error.textContent = saveError.message || "Could not save this number.";
      error.hidden = false;
    }
  });

  const savedList = document.getElementById("member-saved-list");
  savedList.addEventListener("click", (event) => {
    const row = event.target.closest("[data-saved-row]");
    if (!row) return;
    if (event.target.closest("[data-edit-saved]")) {
      row.querySelector(".member-saved-summary").hidden = true;
      row.querySelector("[data-edit-saved-form]").hidden = false;
      row.querySelector('[name="label"]').focus();
    } else if (event.target.closest("[data-cancel-edit]")) {
      row.querySelector(".member-saved-summary").hidden = false;
      row.querySelector("[data-edit-saved-form]").hidden = true;
    } else if (event.target.closest("[data-delete-saved]")) {
      const entry = getSavedNumbers().find((item) => item.id === row.dataset.savedRow);
      if (!entry || !window.confirm(`Delete the saved number "${entry.label}"?`)) return;
      try {
        DataLogsCustomer.deleteBeneficiary(entry.id);
        renderSavedNumbers();
        showAlert("Saved number deleted.", "success");
      } catch (error) {
        showAlert(`Could not delete the saved number: ${error.message || "Please try again."}`);
      }
    }
  });

  savedList.addEventListener("submit", (event) => {
    const form = event.target.closest("[data-edit-saved-form]");
    if (!form) return;
    event.preventDefault();
    const row = form.closest("[data-saved-row]");
    const error = form.querySelector("[data-edit-error]");
    error.hidden = true;
    const label = readFormValue(form, "label");
    const phone = readFormValue(form, "phone");
    const network = readFormValue(form, "network");
    const phoneError = statusPhoneError(phone, network);
    if (!label || phoneError) {
      error.textContent = !label ? "Enter a label for this number." : phoneError;
      error.hidden = false;
      return;
    }
    try {
      const updated = DataLogsCustomer.updateBeneficiary(row.dataset.savedRow, {
        label,
        phone,
        network: network || null,
      });
      if (!updated) throw new Error("This saved number could not be found.");
      renderSavedNumbers();
      showAlert("Saved number updated.", "success");
    } catch (updateError) {
      error.textContent = updateError.message || "Could not update this number.";
      error.hidden = false;
    }
  });

  document.querySelector(".member-range-filters")?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-member-range]");
    if (!button) return;
    activeRange = button.dataset.memberRange;
    document.querySelectorAll("[data-member-range]").forEach((item) => {
      const active = item === button;
      item.classList.toggle("active", active);
      item.setAttribute("aria-pressed", String(active));
    });
    renderMetrics();
  });

  document.getElementById("member-order-search")?.addEventListener("input", renderOrderHistory);
  document.getElementById("member-order-network")?.addEventListener("change", renderOrderHistory);
  document.getElementById("member-order-status-filter")?.addEventListener("change", renderOrderHistory);
  document.getElementById("member-order-history")?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-reorder]");
    if (!button) return;
    DataLogsCustomer.buyAgain({
      packageId: button.dataset.reorder,
      recipient: button.dataset.recipient,
    });
  });
  document.getElementById("member-recent-orders")?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-reorder]");
    if (!button) return;
    DataLogsCustomer.buyAgain({
      packageId: button.dataset.reorder,
      recipient: button.dataset.recipient,
    });
  });
  document.getElementById("member-refresh-orders")?.addEventListener("click", () => refreshOrders(false));
  document.querySelectorAll("[data-refresh-orders]").forEach((button) => {
    button.addEventListener("click", () => refreshOrders(false));
  });

  const preferenceLabels = [
    ["order_updates", "Order updates"],
    ["payment_updates", "Payment updates"],
    ["wallet_activity", "Wallet activity"],
    ["refund_updates", "Refund updates"],
    ["dispute_updates", "Dispute updates"],
    ["promotional", "Promotional notifications"],
  ];

  async function paintPreferences() {
    const box = document.getElementById("customer-notify-prefs");
    const status = document.getElementById("member-prefs-status");
    try {
      const preferences = await DataLogsAPI.getNotificationPreferences();
      box.innerHTML = preferenceLabels.map(([key, label]) => `
        <label class="dl-notify-pref-row">
          <span>${label}</span>
          <input type="checkbox" data-pref="${key}" ${preferences?.[key] ? "checked" : ""}>
        </label>`).join("") +
        `<button class="btn btn-primary btn-sm" type="button" id="member-prefs-save">Save preferences</button>`;
      box.querySelector("#member-prefs-save").addEventListener("click", async () => {
        const next = {};
        box.querySelectorAll("[data-pref]").forEach((input) => {
          next[input.dataset.pref] = input.checked;
        });
        const saveButton = box.querySelector("#member-prefs-save");
        saveButton.disabled = true;
        status.textContent = "Saving preferences…";
        try {
          await DataLogsAPI.updateNotificationPreferences(next);
          status.textContent = "Notification preferences saved.";
        } catch (error) {
          status.textContent = `Could not save preferences: ${error.message || "Please try again."}`;
        } finally {
          saveButton.disabled = false;
        }
      });
    } catch (error) {
      box.innerHTML = `<p class="member-muted">Notification preferences could not be loaded.</p>`;
      status.textContent = error.message || "Could not load notification preferences.";
    }
  }

  async function initialize() {
    try {
      profile = await DataLogsAPI.requireProfile(["customer"], "auth.html");
      if (!profile) return;
      const name = profile.full_name || "Member";
      const email = profile.email || profile.authEmail || "";
      profileName.textContent = name;
      profileEmail.textContent = email;
      document.getElementById("member-welcome-name").textContent = `Welcome back, ${name.split(/\s+/)[0]}.`;
      document.getElementById("member-avatar").textContent = name.trim().charAt(0).toUpperCase() || "M";
      document.getElementById("member-profile-name").textContent = name;
      document.getElementById("member-profile-email").textContent = email || "—";
      document.getElementById("member-profile-phone").textContent = profile.phone || "—";

      renderNetworkOptions(document.getElementById("member-saved-network"), true);
      renderSavedNumbers();
      updateWalletSummary();
      window.DataLogsNotify?.init("#member-account-actions");
      paintPreferences();
      await Promise.all([refreshOrders(true), loadPackages()]);
      renderMetrics();
      renderSavedNumbers();
      orderRefreshTimer = window.setInterval(() => {
        if (document.visibilityState === "visible") refreshOrders(true);
      }, 45000);
      window.addEventListener("beforeunload", () => window.clearInterval(orderRefreshTimer), { once: true });
    } catch (error) {
      showAlert(`Could not load your member dashboard: ${error.message || "Please sign in again."}`);
    }
  }

  initialize();
})();
