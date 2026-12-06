(async function initSite() {
  const Theme = window.DataLogsTheme;
  const page = document.body.dataset.page || "home";
  const header = document.getElementById("site-header");
  const footer = document.getElementById("site-footer");
  const assetPrefix = document.body.dataset.assetPrefix || "";
  const logoMark = `<span class="logo-mark" aria-hidden="true"><svg viewBox="0 0 64 64" fill="none"><rect width="64" height="64" rx="16" fill="currentColor"/><path d="M18 40c6.5-6.5 15.5-6.5 22 0" stroke="#0b0b0b" stroke-width="4.5" stroke-linecap="round"/><path d="M13 33c10-10 28-10 38 0" stroke="#0b0b0b" stroke-width="4.5" stroke-linecap="round" opacity="0.72"/><path d="M9 26c13.5-13.5 32.5-13.5 46 0" stroke="#0b0b0b" stroke-width="4.5" stroke-linecap="round" opacity="0.42"/><circle cx="32" cy="46" r="4.2" fill="#0b0b0b"/></svg></span>`;

  if (Theme) {
    Theme.applyTheme(Theme.currentTheme());
    Theme.applyAccent(Theme.currentAccent());
  }

  if (header) {
    header.innerHTML = `
      <a class="skip-link" href="#main">Skip to content</a>
      <header class="site-header">
        <div class="wrap nav">
          <a class="logo" href="${assetPrefix}index.html" aria-label="DataLogs GH home">
            ${logoMark}
            <span class="brand-word">DataLogs</span> <span>GH</span>
          </a>
          <div class="nav-end">
            <nav class="nav-links" id="primary-nav" aria-label="Primary">
              <a href="${assetPrefix}index.html" data-nav="home">Home</a>
              <a href="${assetPrefix}packages.html" data-nav="packages">Buy data</a>
              <a href="${assetPrefix}track.html" data-nav="track">Track order</a>
              <a href="${assetPrefix}how-it-works.html" data-nav="how">How it works</a>
              <a href="${assetPrefix}docs.html" data-nav="docs">API docs</a>
              <a href="${assetPrefix}about.html" data-nav="about">About</a>
              <a href="${assetPrefix}contact.html" data-nav="contact">Contact</a>
              <a href="${assetPrefix}customer/auth.html" data-nav="account">Sign in</a>
              <a href="${assetPrefix}agent/auth.html" data-nav="agent">Agents</a>
              <a class="btn btn-primary" href="${assetPrefix}packages.html">Buy data</a>
            </nav>
            <div class="nav-tools">
              ${Theme ? Theme.toolsHTML() : ""}
              <button class="menu-toggle" type="button" aria-label="Open menu" aria-expanded="false" aria-controls="primary-nav">
                <span class="menu-toggle-bars" aria-hidden="true">
                  <span></span><span></span><span></span>
                </span>
              </button>
            </div>
          </div>
          <div class="nav-scrim" hidden></div>
        </div>
      </header>
    `;

    header.querySelectorAll("[data-nav]").forEach((link) => {
      if (link.dataset.nav === page) link.classList.add("active");
    });

    if (Theme) Theme.bind(header.querySelector(".nav-tools"));

    const toggle = header.querySelector(".menu-toggle");
    const links = header.querySelector(".nav-links");
    const scrim = header.querySelector(".nav-scrim");

    const setMenuOpen = (open) => {
      links.classList.toggle("open", open);
      scrim.classList.toggle("open", open);
      scrim.hidden = !open;
      toggle.setAttribute("aria-expanded", String(open));
      toggle.setAttribute("aria-label", open ? "Close menu" : "Open menu");
      document.body.classList.toggle("nav-open", open);
    };

    toggle.addEventListener("click", () => {
      setMenuOpen(!links.classList.contains("open"));
    });
    scrim.addEventListener("click", () => setMenuOpen(false));
    links.querySelectorAll("a").forEach((link) => {
      link.addEventListener("click", () => setMenuOpen(false));
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") setMenuOpen(false);
    });
  }

  if (footer) {
    footer.innerHTML = `
      <footer class="site-footer">
        <div class="wrap footer-grid">
          <div>
            <div class="logo">${logoMark} DataLogs <span>GH</span></div>
            <p class="intro">Sea blue and black, simple and fast. Buy MTN, AirtelTigo and Telecel data in Ghana without the long queues.</p>
          </div>
          <div>
            <strong>Shop</strong>
            <p><a href="${assetPrefix}mtn.html">MTN bundles</a></p>
            <p><a href="${assetPrefix}airteltigo.html">AirtelTigo bundles</a></p>
            <p><a href="${assetPrefix}telecel.html">Telecel bundles</a></p>
          </div>
          <div>
            <strong>Company</strong>
            <p><a href="${assetPrefix}about.html">About us</a></p>
            <p><a href="${assetPrefix}how-it-works.html">How it works</a></p>
            <p><a href="${assetPrefix}docs.html">Agent API docs</a></p>
            <p><a href="${assetPrefix}contact.html">Support</a></p>
            <p><a href="${assetPrefix}agent/auth.html">Become an agent</a></p>
          </div>
          <div>
            <strong>Hours</strong>
            <p>Orders sync live to DataLogs GH.</p>
            <p>Accra, Ghana</p>
          </div>
        </div>
        <div class="wrap footer-bottom">
          <span>&copy; ${new Date().getFullYear()} DataLogs GH.</span>
          <span class="footer-powered">POWERED BY FSTech</span>
        </div>
      </footer>
    `;
  }

  try {
    const settings = await DataLogsAPI.getSiteSettings();
    window.__PACKAGES_AVAILABLE = settings?.packages_available !== false;
  } catch {
    window.__PACKAGES_AVAILABLE = true;
  }

  try {
    window.__PACKAGES = packagesAvailable() ? await DataLogsAPI.fetchPackages() : [];
  } catch (err) {
    console.error(err);
    window.__PACKAGES = [];
    const filterStatus = document.getElementById("network-filter-status");
    if (filterStatus) filterStatus.textContent = "Live packages could not be loaded.";
    document.querySelectorAll("[data-packages]").forEach((grid) => {
      grid.innerHTML = `<p class="error">Could not load packages. Check your connection.</p>`;
    });
    return;
  }

  let selectedNetwork = "all";
  const searchInput = document.getElementById("package-search");
  const packageGrid = document.getElementById("all-packages");
  const filterGroup = document.querySelector("[data-filter-group]");
  const filterStatus = document.getElementById("network-filter-status");
  const availableNetworks = NETWORK_ORDER.filter((network) => packagesFor(network).length > 0);

  if (filterGroup) {
    const filters = [
      { id: "all", name: "All networks", count: window.__PACKAGES.length },
      ...availableNetworks.map((id) => ({
        id,
        name: NETWORKS[id].name,
        count: packagesFor(id).length,
      })),
    ];
    filterGroup.innerHTML = filters
      .map(
        ({ id, name, count }, index) => `
          <button class="network-filter-pill${index === 0 ? " active" : ""} network-filter-pill--${id}" type="button" data-filter="${id}" aria-pressed="${index === 0}">
            <span class="network-filter-dot" aria-hidden="true"></span>
            <span>${escapeHtml(name)}</span>
            <span class="network-filter-count">${count}</span>
          </button>
        `
      )
      .join("");
  }
  if (filterStatus) {
    filterStatus.textContent = availableNetworks.length
      ? `${availableNetworks.length} network options · ${window.__PACKAGES.length} live bundles`
      : "No bundles are available right now.";
  }

  function renderSelectedPackages() {
    if (!packageGrid) return;
    const query = searchInput?.value.trim().toLowerCase() || "";
    const selected = packagesFor(selectedNetwork);
    if (!query) {
      renderPackages(packageGrid, selectedNetwork, Number(packageGrid.dataset.limit || 0));
      updatePackageCount(selected.length);
      return;
    }

    const filtered = packagesForInDisplayOrder(selectedNetwork).filter((item) => {
      const haystack = [
        NETWORKS[item.network]?.name || item.network,
        packageSizeLabel(item),
        item.validity,
        item.price,
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(query);
    });
    packageGrid.classList.remove("package-groups");
    packageGrid.classList.add("package-grid");
    packageGrid.innerHTML = filtered.length
      ? filtered.map(packageCardHTML).join("")
      : `<p class="hint">No bundles match “${escapeHtml(searchInput.value.trim())}”.</p>`;
    updatePackageCount(filtered.length);
  }

  function updatePackageCount(count) {
    const resultCount = document.getElementById("package-result-count");
    if (!resultCount) return;
    resultCount.textContent = `${count} bundle${count === 1 ? "" : "s"}`;
  }

  document.querySelectorAll("[data-packages]").forEach((grid) => {
    renderPackages(grid, grid.dataset.packages, Number(grid.dataset.limit || 0));
  });
  renderSelectedPackages();

  packageGrid?.addEventListener("click", (event) => {
    const card = event.target.closest(".bundle-card");
    if (!card || !packageGrid.contains(card)) return;
    packageGrid.querySelectorAll(".bundle-card.is-selected").forEach((item) => {
      item.classList.remove("is-selected");
      item.setAttribute("aria-pressed", "false");
    });
    card.classList.add("is-selected");
    card.setAttribute("aria-pressed", "true");
  });

  if (searchInput) {
    searchInput.addEventListener("input", renderSelectedPackages);
  }

  document.querySelectorAll("[data-filter-group]").forEach((group) => {
    group.addEventListener("click", (event) => {
      const btn = event.target.closest("[data-filter]");
      if (!btn || !group.contains(btn)) return;
      selectedNetwork = btn.dataset.filter;
      group.querySelectorAll("[data-filter]").forEach((item) => {
        const active = item === btn;
        item.classList.toggle("active", active);
        item.setAttribute("aria-pressed", String(active));
      });
      renderSelectedPackages();
    });
  });

  const params = new URLSearchParams(window.location.search);
  const networkParam = params.get("network");
  if (NETWORK_ORDER.includes(networkParam) && page === "packages") {
    const filterBtn = filterGroup?.querySelector(`[data-filter="${networkParam}"]`);
    if (filterBtn) {
      filterBtn.click();
      document.getElementById("all-packages")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }
})();

const NETWORK_ORDER = ["mtn", "mtn_express", "mashup", "mtn_special", "airteltigo", "atbigtime", "telecel", "telecel_special"];

function packagesForInDisplayOrder(network) {
  if (network !== "all") return sortPackages(packagesFor(network));
  return NETWORK_ORDER.flatMap((id) => sortPackages(packagesFor(id)));
}

function packageSizeLabel(item) {
  const text = String(item.size_gb_text || "").trim();
  if (text) return text;
  const gb = Number(item.gb);
  return Number.isFinite(gb) && gb > 0 ? `${gb}GB` : "Data bundle";
}

function sortPackages(list) {
  return [...list].sort((a, b) => {
    const orderDiff = (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0);
    if (orderDiff !== 0) return orderDiff;
    return Number(a.gb) - Number(b.gb);
  });
}

function packageCardHTML(item) {
  if (document.body.classList.contains("package-browser-page")) {
    const network = NETWORKS[item.network]?.name || item.network;
    const size = packageSizeLabel(item);
    return `
      <button class="bundle-card bundle-card--${item.network}" type="button" data-buy="${escapeHtml(item.id)}" data-tier="retail" aria-pressed="false" aria-label="Select ${escapeHtml(size)} on ${escapeHtml(network)} for ${formatCedi(item.price)}">
        <span class="bundle-card-topline">
          ${item.tag ? `<span class="bundle-card-tag">${escapeHtml(item.tag)}</span>` : ""}
          <span class="bundle-card-network"><span class="bundle-network-dot" aria-hidden="true"></span>${escapeHtml(network)}</span>
        </span>
        <span class="bundle-card-main">
          <span class="bundle-card-size">${escapeHtml(size)}</span>
          <span class="bundle-card-validity">${escapeHtml(item.validity || "Validity varies")}</span>
        </span>
        <span class="bundle-card-footer">
          <span class="bundle-card-price">${formatCedi(item.price)}<small>one-time</small></span>
          <span class="bundle-card-action">Select &amp; Buy <span aria-hidden="true">→</span></span>
        </span>
      </button>
    `;
  }

  return `
      <button class="card package-card package-card--${item.network}" type="button" data-buy="${item.id}" data-tier="retail">
        ${item.tag ? `<span class="tag">${item.tag}</span>` : ""}
        <div class="pill">${NETWORKS[item.network].name}</div>
        <div class="gb">${item.gb}<span> GB</span></div>
        <div class="meta">${item.validity} &middot; Instant send</div>
        <div class="price">${formatCedi(item.price)}</div>
        <div class="tap-hint">Tap to buy &rarr;</div>
      </button>
    `;
}

function renderPackages(grid, network, limit) {
  if (!packagesAvailable()) {
    grid.classList.remove("package-groups");
    grid.classList.add("package-grid");
    grid.innerHTML = packagesUnavailableHTML();
    return;
  }

  const perNetworkLimit = Number(grid.dataset.limitPerNetwork || 0);
  const useGrouped = network === "all" && grid.dataset.grouped !== undefined;

  if (useGrouped) {
    grid.classList.add("package-groups");
    grid.classList.remove("package-grid");
    const sections = NETWORK_ORDER.map((netId) => {
      let list = sortPackages(packagesFor(netId));
      const cap = perNetworkLimit || limit || 0;
      if (cap > 0) list = list.slice(0, cap);
      if (!list.length) return "";
      const net = NETWORKS[netId];
      return `
        <section class="network-packages-section network-packages-section--${netId}">
          <div class="network-packages-head">
            <span class="pill">${net.name}</span>
            <h3>${net.name} bundles</h3>
            <p class="hint">${net.blurb}</p>
          </div>
          <div class="package-grid">
            ${list.map(packageCardHTML).join("")}
          </div>
        </section>
      `;
    }).filter(Boolean);

    grid.innerHTML = sections.length
      ? sections.join("")
      : `<p class="hint">No packages available right now.</p>`;
    return;
  }

  grid.classList.remove("package-groups");
  grid.classList.add("package-grid");
  let list = packagesForInDisplayOrder(network);
  if (limit > 0) list = list.slice(0, limit);
  if (!list.length) {
    grid.innerHTML = `<p class="hint">No packages available right now.</p>`;
    return;
  }
  grid.innerHTML = list.map(packageCardHTML).join("");
}
