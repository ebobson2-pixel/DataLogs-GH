(function homeMotion() {
  if (!document.body.classList.contains("home-page")) return;

  const defaultAnnouncements = [
    {
      id: "network-match",
      title: "Choose the matching network",
      body: "Check the recipient's SIM before you confirm a bundle.",
    },
    {
      id: "delivery-tracking",
      title: "Follow every delivery",
      body: "Track an order with its code or the recipient number.",
    },
    {
      id: "current-packages",
      title: "See current bundle offers",
      body: "Open Buy data to compare live package sizes and prices.",
    },
  ];
  const announcementBanner = document.getElementById("home-announcement");
  const announcementCopy = announcementBanner?.querySelector(".home-announcement-copy");
  const announcementTitle = document.getElementById("home-announcement-title");
  const announcementBody = document.getElementById("home-announcement-body");
  const announcementCount = document.getElementById("home-announcement-count");
  const nextAnnouncementButton = document.getElementById("home-announcement-next");
  let announcements = defaultAnnouncements;
  let announcementIndex = 0;
  let announcementSwapTimer = 0;

  function paintAnnouncement(animate = false) {
    if (!announcementBanner || !announcementCopy || !announcementTitle || !announcementBody) return;
    const announcement = announcements[announcementIndex];
    if (!announcement) return;

    const update = () => {
      announcementTitle.textContent = announcement.title;
      announcementBody.textContent = announcement.body;
      if (announcementCount) {
        announcementCount.textContent = `${announcementIndex + 1} / ${announcements.length}`;
      }
      if (nextAnnouncementButton) {
        nextAnnouncementButton.hidden = announcements.length < 2;
      }
      announcementCopy.classList.remove("is-changing");
    };

    window.clearTimeout(announcementSwapTimer);
    if (!animate) {
      update();
      return;
    }

    announcementCopy.classList.add("is-changing");
    announcementSwapTimer = window.setTimeout(update, 150);
  }

  function setAnnouncements(rows) {
    const normalized = Array.isArray(rows)
      ? rows
          .map((row, index) => ({
            id: String(row.id || `live-${index}`),
            title: typeof row.title === "string" ? row.title.trim() : "",
            body: typeof row.body === "string" ? row.body.trim() : "",
          }))
          .filter((row) => row.title && row.body)
      : [];
    const currentId = announcements[announcementIndex]?.id;
    announcements = normalized.length ? normalized : defaultAnnouncements;
    const retainedIndex = announcements.findIndex((item) => item.id === currentId);
    announcementIndex = retainedIndex >= 0 ? retainedIndex : 0;
    paintAnnouncement(true);
  }

  async function refreshAnnouncements() {
    try {
      const api = typeof DataLogsAPI === "undefined" ? null : DataLogsAPI;
      if (!api?.client) throw new Error("DataLogsAPI client is unavailable.");
      const { data, error } = await api.client.rpc("list_public_announcements", { p_limit: 6 });
      if (error) throw error;
      if (!Array.isArray(data)) throw new Error("Unexpected homepage announcement response.");
      setAnnouncements(data);
    } catch (error) {
      console.error("Could not load homepage announcements.", error);
      setAnnouncements(defaultAnnouncements);
    }
  }

  if (announcementBanner) {
    paintAnnouncement();
    nextAnnouncementButton?.addEventListener("click", () => {
      if (announcements.length < 2) return;
      announcementIndex = (announcementIndex + 1) % announcements.length;
      paintAnnouncement(true);
    });
    refreshAnnouncements();
    window.setInterval(() => {
      if (document.visibilityState === "visible") refreshAnnouncements();
    }, 60000);
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      window.setInterval(() => {
        if (announcements.length < 2 || document.visibilityState !== "visible") return;
        announcementIndex = (announcementIndex + 1) % announcements.length;
        paintAnnouncement(true);
      }, 7000);
    }
  }

  const walkthrough = document.getElementById("home-walkthrough");
  if (walkthrough?.showModal) {
    const walkthroughSteps = [...walkthrough.querySelectorAll("[data-walkthrough-step]")];
    const walkthroughDots = [...walkthrough.querySelectorAll(".home-walkthrough-dots span")];
    const walkthroughCount = document.getElementById("home-walkthrough-count");
    const walkthroughBack = document.getElementById("home-walkthrough-back");
    const walkthroughNext = document.getElementById("home-walkthrough-next");
    const walkthroughSkip = document.getElementById("home-walkthrough-skip");
    const hideWalkthrough = document.getElementById("home-walkthrough-hide");
    const walkthroughKey = "datalogs_hide_walkthrough";
    let walkthroughStep = 0;

    function shouldHideWalkthrough() {
      try {
        return window.localStorage.getItem(walkthroughKey) === "true";
      } catch (error) {
        console.error("Could not read the walkthrough preference.", error);
        return false;
      }
    }

    function saveWalkthroughPreference() {
      try {
        if (hideWalkthrough.checked) {
          window.localStorage.setItem(walkthroughKey, "true");
        } else {
          window.localStorage.removeItem(walkthroughKey);
        }
      } catch (error) {
        console.error("Could not save the walkthrough preference.", error);
      }
    }

    function renderWalkthroughStep() {
      walkthroughSteps.forEach((step, index) => {
        step.hidden = index !== walkthroughStep;
      });
      walkthroughDots.forEach((dot, index) => {
        dot.classList.toggle("is-active", index === walkthroughStep);
      });
      walkthroughCount.textContent = `Step ${walkthroughStep + 1} of ${walkthroughSteps.length}`;
      walkthroughBack.hidden = walkthroughStep === 0;
      walkthroughNext.textContent =
        walkthroughStep === walkthroughSteps.length - 1 ? "Get Started" : "Next";
    }

    function openWalkthrough() {
      if (walkthrough.open) return;
      walkthroughStep = 0;
      hideWalkthrough.checked = shouldHideWalkthrough();
      renderWalkthroughStep();
      walkthrough.showModal();
    }

    walkthroughSkip.addEventListener("click", () => walkthrough.close());
    walkthroughBack.addEventListener("click", () => {
      if (walkthroughStep === 0) return;
      walkthroughStep -= 1;
      renderWalkthroughStep();
    });
    walkthroughNext.addEventListener("click", () => {
      if (walkthroughStep < walkthroughSteps.length - 1) {
        walkthroughStep += 1;
        renderWalkthroughStep();
      } else {
        walkthrough.close();
      }
    });
    walkthrough.addEventListener("close", saveWalkthroughPreference);
    document.getElementById("site-header")?.addEventListener("click", (event) => {
      const target = event.target;
      const link = target instanceof Element ? target.closest('#primary-nav a[data-nav="how"]') : null;
      if (!link) return;
      event.preventDefault();
      openWalkthrough();
    });

    window.setTimeout(() => {
      if (!shouldHideWalkthrough()) openWalkthrough();
    }, 600);
  }

  const nodes = document.querySelectorAll(
    ".home-tools .reveal, .home-networks .reveal, .home-about .reveal, .home-buy-data .reveal, .home-features .reveal, .home-how .reveal, .home-guide .reveal, .home-expect .reveal, .home-why .reveal, .home-faq .reveal, .home-cta-section .reveal, .home-buy-again .reveal"
  );
  if ("IntersectionObserver" in window) {
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          entry.target.classList.add("in-view");
          io.unobserve(entry.target);
        });
      },
      { threshold: 0.16, rootMargin: "0px 0px -40px 0px" }
    );
    nodes.forEach((el) => io.observe(el));
  } else {
    nodes.forEach((el) => el.classList.add("in-view"));
  }

  const floatingWidgets = [
    document.getElementById("whatsapp-fab-root"),
    document.getElementById("order-tracker-root"),
  ].filter(Boolean);
  const quickToolsHeading = document.querySelector("#quick-tools h2");
  if (floatingWidgets.length && quickToolsHeading) {
    const updateFloatingWidgetClearance = () => {
      const mobile = window.matchMedia("(max-width: 560px)").matches;
      const headingRect = quickToolsHeading.getBoundingClientRect();
      floatingWidgets.forEach((widget) => {
        const widgetRect = widget.getBoundingClientRect();
        const overlaps =
          widgetRect.left < headingRect.right &&
          widgetRect.right > headingRect.left &&
          widgetRect.top < headingRect.bottom &&
          widgetRect.bottom > headingRect.top;
        widget.classList.toggle("is-heading-obscured", mobile && overlaps);
      });
    };

    window.addEventListener("scroll", updateFloatingWidgetClearance, { passive: true });
    window.addEventListener("resize", updateFloatingWidgetClearance, { passive: true });
    updateFloatingWidgetClearance();
    if ("ResizeObserver" in window) {
      const headingResizeObserver = new ResizeObserver(updateFloatingWidgetClearance);
      headingResizeObserver.observe(quickToolsHeading);
      floatingWidgets.forEach((widget) => headingResizeObserver.observe(widget));
    }
  }

  document.getElementById("home-track-btn")?.addEventListener("click", () => {
    window.DataLogsTrack?.open?.();
  });
  document.getElementById("home-track-tool-btn")?.addEventListener("click", () => {
    window.DataLogsTrack?.open?.();
  });

  function recentCard(item) {
    const net = NETWORKS[item.network]?.name || item.network;
    return `
      <button class="card package-card package-card--${item.network} buy-again-card" type="button" data-buy-again-card="${item.packageId}" data-recipient="${escapeHtml(item.recipient || "")}" data-tier="${escapeHtml(item.tier || "retail")}" data-store="${item.storeId || ""}">
        <div class="pill">${net}</div>
        <div class="gb">${item.gb}<span> GB</span></div>
        <div class="meta">${escapeHtml(item.recipient || "Saved order")}</div>
        <div class="price">${formatCedi(item.price)}</div>
        <div class="tap-hint">Buy again &rarr;</div>
      </button>`;
  }

  function paintRecent() {
    const section = document.getElementById("home-buy-again");
    const grid = document.getElementById("home-recent-orders");
    const recent = window.DataLogsCustomer?.getRecentOrders?.() || [];
    if (!section || !grid || !recent.length) return;
    section.hidden = false;
    grid.innerHTML = recent.slice(0, 4).map(recentCard).join("");
    grid.querySelectorAll("[data-buy-again-card]").forEach((btn) => {
      btn.addEventListener("click", () => {
        window.DataLogsCustomer?.buyAgain?.({
          packageId: btn.dataset.buyAgainCard,
          recipient: btn.dataset.recipient,
          tier: btn.dataset.tier,
          storeId: btn.dataset.store || null,
        });
      });
    });
  }

  async function waitForPackages() {
    for (let i = 0; i < 40; i++) {
      if (window.__PACKAGES?.length) return window.__PACKAGES;
      await new Promise((r) => setTimeout(r, 100));
    }
    return window.__PACKAGES || [];
  }

  async function paintPackageTeaser() {
    const el = document.getElementById("home-package-teaser");
    if (!el) return;
    const pkgs = await waitForPackages();
    if (!pkgs.length) {
      el.innerHTML = `<p class="hint">Data packages are available on the Buy data page.</p>`;
      return;
    }
    const nets = NETWORK_ORDER;
    el.innerHTML = nets
      .map((netId) => {
        const list = pkgs.filter((p) => p.network === netId);
        if (!list.length) return "";
        const from = Math.min(...list.map((p) => Number(p.price)));
        const maxGb = Math.max(...list.map((p) => Number(p.gb)).filter((gb) => Number.isFinite(gb)));
        const net = NETWORKS[netId]?.name || netId;
        const range = maxGb > 0 ? `Up to ${maxGb}GB` : "Text bundle options";
        return `
          <a class="home-teaser-card home-teaser-card--${netId}" href="packages.html?network=${netId}">
            <span class="pill">${net}</span>
            <strong>${list.length} package${list.length === 1 ? "" : "s"}</strong>
            <span class="hint">From ${formatCedi(from)} · ${range}</span>
            <span class="tap-hint">View on Buy data &rarr;</span>
          </a>`;
      })
      .filter(Boolean)
      .join("");
    if (!el.innerHTML.trim()) {
      el.innerHTML = `<p class="hint">Packages are listed on the Buy data page.</p>`;
    }
  }

  paintRecent();
  paintPackageTeaser();
  window.addEventListener("datalogs:order-placed", paintRecent);
})();
