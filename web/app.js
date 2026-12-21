(() => {
  "use strict";

  const TOKEN_KEY = "ja_ui_token";
  let TOKEN = null;
  {

    const params = new URLSearchParams(window.location.search);
    const queryToken = params.get("token");
    if (queryToken) {
      TOKEN = queryToken;
      try {
        window.sessionStorage.setItem(TOKEN_KEY, queryToken);
      } catch {
        // storage may be disabled
      }
      params.delete("token");
      const remaining = params.toString();
      window.history.replaceState({}, "", window.location.pathname + (remaining ? `?${remaining}` : ""));
    } else {
      try {
        TOKEN = window.sessionStorage.getItem(TOKEN_KEY);
      } catch {
        TOKEN = null;
      }
    }
  }

  const STATUS_LABELS = {
    pending: "Pending",
    processing: "Processing",
    applied: "Applied",
    failed: "Failed",
    requires_action: "Requires Action",
    skipped: "Skipped",
    cancelled: "Đã hủy",
  };

  const QUEUE_FILTERS = ["all", "pending", "requires_action", "applied", "failed", "skipped", "processing"];

  const state = {
    view: "dashboard",
    overview: null,
    jobs: {
      items: [],
      loaded: false,
      loading: false,
      error: null,
      query: "",
      source: "",
      location: "",
      limit: 20,
      page: 1,
      total: 0,
      hasMore: false,
    },
    jobsTab: "search",
    recommend: {
      mode: "deterministic",
      minScore: "0",
      limit: "15",
      aiLimit: "10",
      query: "",
      source: "",
      location: "",
      loading: false,
      results: null,
      method: null,
      warnings: [],
      error: null,
    },
    queue: {
      data: null,
      loading: false,
      error: null,
      filter: "all",
      selected: new Set(),
    },
    runForm: {
      scope: "all",
      dryRun: true,
      autoSubmit: false,
      allowResubmit: false,
      max: "",
      cv: "",
    },
    run: null,
    browser: null,
    settings: null,
    settingsError: null,
    lastCvAttachment: null,
    modal: null,
    pendingAuthorizeUrl: null,
    confirmBusy: false,
    sseConnected: false,
    busy: new Set(),
  };

  const ICONS = {
    dashboard: "grid_view",
    briefcase: "work_outline",
    queue: "format_list_bulleted",
    firefox: "public",
    settings: "tune",
    refresh: "refresh",
    search: "search",
    sparkles: "auto_awesome",
    play: "play_arrow",
    x: "close",
    check: "check",
    alert: "warning",
    external: "open_in_new",
    file: "description",
    key: "key",
    lock: "lock",
    trash: "delete",
    clock: "schedule",
    arrow: "arrow_forward",
    login: "login",
    logout: "logout",
    monitor: "monitoring",
  };

  function icon(name, extraClass = "") {
    const glyph = ICONS[name] || name;
    return `<span class="material-symbols-outlined${extraClass ? ` ${extraClass}` : ""}" aria-hidden="true">${esc(glyph)}</span>`;
  }

  function esc(value) {
    return String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
  }

  function safeUrl(value) {
    try {
      const url = new URL(String(value));
      return url.protocol === "http:" || url.protocol === "https:" ? url.href : "#";
    } catch {
      return "#";
    }
  }

  function fmtDate(iso) {
    if (!iso) return "—";
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return String(iso);
    return new Intl.DateTimeFormat("vi-VN", { dateStyle: "short", timeStyle: "short" }).format(date);
  }

  function fmtTime(iso) {
    if (!iso) return "";
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return "";
    return new Intl.DateTimeFormat("vi-VN", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).format(date);
  }

  function fmtBytes(bytes) {
    const value = Number(bytes) || 0;
    if (value < 1024) return `${value} B`;
    if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
    return `${(value / (1024 * 1024)).toFixed(2)} MB`;
  }

  function apiUrl(path) {
    if (!TOKEN) return path;
    return `${path}${path.includes("?") ? "&" : "?"}token=${encodeURIComponent(TOKEN)}`;
  }

  async function apiFetch(path, options = {}) {
    const method = options.method || "GET";
    const headers = { Accept: "application/json" };
    if (options.body !== undefined) headers["Content-Type"] = "application/json";
    if (TOKEN) headers["X-Job-Agent-Token"] = TOKEN;
    let response;
    try {
      response = await fetch(path, {
        method,
        headers,
        credentials: "same-origin",
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      });
    } catch (error) {
      throw new Error(`Không kết nối được tới tool: ${error.message}`);
    }
    const text = await response.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    if (!response.ok) {
      const error = new Error(data?.error?.message || `Yêu cầu thất bại (HTTP ${response.status})`);
      error.code = data?.error?.code || "HTTP_ERROR";
      throw error;
    }
    return data;
  }

  function showToast(message, type = "info") {
    const root = document.getElementById("toast-root");
    if (!root) return;
    const toast = document.createElement("div");
    toast.className = `toast ${type}`;
    toast.textContent = message;
    root.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = "0";
      toast.style.transform = "translateY(6px)";
      toast.style.transition = "opacity .18s ease, transform .18s ease";
      setTimeout(() => toast.remove(), 220);
    }, type === "error" ? 6500 : 4200);
  }

  const STATUS_TONES = {
    pending: "warning",
    processing: "info",
    applied: "success",
    failed: "error",
    requires_action: "primary",
    skipped: "neutral",
    cancelled: "neutral",
  };

  function statusBadge(status, extraClass = "") {
    const label = STATUS_LABELS[status] || status || "—";
    const tone = STATUS_TONES[status] || "neutral";
    return `<span class="badge badge-${esc(tone)}${extraClass ? ` ${esc(extraClass)}` : ""}"><span class="badge-dot" aria-hidden="true"></span>${esc(label)}</span>`;
  }

  function levelBadge(level) {
    return `<span class="badge badge-neutral">Mức ${esc(level || "?")}</span>`;
  }

  function platformById(id) {
    return (state.overview?.platforms || []).find((item) => item.id === id) || null;
  }

  function platformName(id) {
    return platformById(id)?.label || id || "—";
  }

  function sourceOptionsHtml(selected) {
    const map = new Map();
    for (const adapter of state.overview?.platforms || []) {
      for (const source of adapter.sources || []) {
        if (!map.has(source)) map.set(source, adapter.label);
      }
    }
    const entries = [...map.entries()].sort((left, right) => left[1].localeCompare(right[1]));
    return `<option value="">Tất cả nguồn</option>${entries
      .map(
        ([source, label]) =>
          `<option value="${esc(source)}" ${selected === source ? "selected" : ""}>${esc(label)} (${esc(source)})</option>`,
      )
      .join("")}`;
  }

  function isRunActive(run) {
    return Boolean(run && (run.status === "running" || run.status === "awaiting_confirmation"));
  }

  function isRunFinished(run) {
    return Boolean(run && ["completed", "cancelled", "failed"].includes(run.status));
  }

  const BROWSER_LABELS = {
    firefox: "Firefox (Playwright)",
    chrome: "Google Chrome",
    brave: "Brave",
  };

  function browserEngineName(engine) {
    return BROWSER_LABELS[engine] || "Firefox";
  }

  function currentBrowserEngine() {
    return state.overview?.browserEngine || state.browser?.engine || state.settings?.browser?.engine || "firefox";
  }

  function shortBrowserName(engine = currentBrowserEngine()) {
    if (engine === "chrome") return "Google Chrome";
    if (engine === "brave") return "Brave";
    return "Firefox";
  }

  function currentBrowserLabel() {
    return browserEngineName(currentBrowserEngine());
  }

  // ---------------------------------------------------------------------------
  // Data loaders
  // ---------------------------------------------------------------------------

  async function loadOverview() {
    const data = await apiFetch("/api/overview");
    state.overview = data;
    if (data.run !== undefined) state.run = data.run;
    if (data.browser !== undefined) state.browser = data.browser;
  }

  async function loadQueue() {
    try {
      const data = await apiFetch("/api/queue");
      state.queue.data = data;
      state.queue.error = null;
      const pendingIds = new Set((data.applications || []).filter((item) => item.status === "pending").map((item) => item.id));
      for (const ref of [...state.queue.selected]) {
        if (!pendingIds.has(ref)) state.queue.selected.delete(ref);
      }
    } catch (error) {
      state.queue.error = error.message;
    }
  }

  async function loadSettings() {
    try {
      const data = await apiFetch("/api/settings");
      state.settings = data;
      state.settingsError = null;
    } catch (error) {
      state.settingsError = error.message;
    }
  }

  async function loadJobs(options = {}) {
    if (options.page !== undefined) {
      const parsed = Number(options.page);
      state.jobs.page = Number.isFinite(parsed) ? Math.max(1, Math.trunc(parsed)) : 1;
    }
    state.jobs.loading = true;
    state.jobs.error = null;
    try {
      const limit = state.jobs.limit || 20;
      const qs = new URLSearchParams();
      if (state.jobs.query.trim()) qs.set("query", state.jobs.query.trim());
      if (state.jobs.source.trim()) qs.set("source", state.jobs.source.trim());
      if (state.jobs.location.trim()) qs.set("location", state.jobs.location.trim());
      qs.set("limit", String(limit));
      qs.set("offset", String((state.jobs.page - 1) * limit));
      const data = await apiFetch(`/api/jobs?${qs.toString()}`);
      const fetched = data.jobs || [];
      const total = typeof data.total === "number" ? data.total : fetched.length;
      if (fetched.length === 0 && total > 0 && state.jobs.page > 1) {
        const lastPage = Math.max(1, Math.ceil(total / limit));
        if (state.jobs.page > lastPage) {
          state.jobs.page = lastPage;
          state.jobs.loading = false;
          await loadJobs();
          return;
        }
      }
      state.jobs.items = fetched;
      state.jobs.total = total;
      state.jobs.hasMore = typeof data.hasMore === "boolean" ? data.hasMore : state.jobs.page * limit < total;
      state.jobs.loaded = true;
    } catch (error) {
      state.jobs.error = error.message;
    } finally {
      state.jobs.loading = false;
    }
  }

  async function refreshLocal(options = {}) {
    const tasks = [loadOverview(), loadQueue()];
    if (options.jobs) tasks.push(loadJobs());
    if (options.settings) tasks.push(loadSettings());
    await Promise.allSettled(tasks);
    renderView();
    updateShell();
  }

  // ---------------------------------------------------------------------------
  // Shell
  // ---------------------------------------------------------------------------

  const PAGE_META = {
    dashboard: {
      icon: "grid_view",
      title: "Tổng quan",
      sub: "Bảng điều khiển cá nhân cho tìm việc và ứng tuyển có xác nhận.",
    },
    jobs: {
      icon: "work_outline",
      title: "Việc làm",
      sub: "Tìm việc từ dữ liệu Wenji jobs và để AI xếp hạng mức độ phù hợp.",
    },
    queue: {
      icon: "format_list_bulleted",
      title: "Hàng đợi ứng tuyển",
      sub: "Chọn việc, chạy tự động trên trình duyệt và theo dõi kết quả kèm bằng chứng.",
    },
    firefox: {
      icon: "public",
      title: "Trình duyệt & đăng nhập",
      sub: "Mở trình duyệt hiển thị để đăng nhập thủ công; phiên được lưu trong profile bền.",
    },
    settings: {
      icon: "tune",
      title: "Cài đặt",
      sub: "Hồ sơ, LLM, CV, câu trả lời và giới hạn an toàn của tool.",
    },
  };

  function renderShell() {
    const app = document.getElementById("app");
    const meta = PAGE_META[state.view] || PAGE_META.dashboard;
    const version = state.overview?.app?.version || "1.2.0";
    const active = (view) => (state.view === view ? ' active" aria-current="page' : "");
    app.className = "";
    app.innerHTML = `
      <div class="shell">
        <div class="ambient-orbs" aria-hidden="true">
          <span class="orb orb-primary"></span>
          <span class="orb orb-secondary"></span>
          <span class="orb orb-info"></span>
        </div>
        <svg class="doodle-wallpaper" aria-hidden="true">
          <defs>
            <pattern id="doodle-wallpaper" width="160" height="160" patternUnits="userSpaceOnUse">
              <circle cx="28" cy="28" r="8" fill="none" stroke="currentColor" stroke-width="1.4"></circle>
              <path d="M96 20 L102 32 L114 34 L105 42 L107 54 L96 48 L85 54 L87 42 L78 34 L90 32 Z" fill="none" stroke="currentColor" stroke-width="1.3"></path>
              <rect x="24" y="96" width="22" height="16" rx="4" fill="none" stroke="currentColor" stroke-width="1.3"></rect>
              <path d="M110 108 C110 98 126 98 126 108 C126 118 110 122 110 122 C110 122 94 118 94 108 C94 98 110 98 110 108 Z" fill="none" stroke="currentColor" stroke-width="1.3"></path>
              <path d="M62 72 Q70 60 78 72 T94 72" fill="none" stroke="currentColor" stroke-width="1.3"></path>
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#doodle-wallpaper)"></rect>
        </svg>
        <aside class="sidebar">
          <div class="sidebar-top">
            <div class="sidebar-header">
              <div class="window-controls" aria-hidden="true">
                <span class="window-dot dot-error"></span>
                <span class="window-dot dot-warning"></span>
                <span class="window-dot dot-success"></span>
              </div>
              <div class="brand">
                <div class="brand-mark brand-logo"><img src="/icon.png" alt="" width="40" height="40" /></div>
                <div class="brand-text">
                  <p class="brand-name">Wenji Jobs</p>
                  <p class="brand-sub">Personal AI Tool · v${esc(version)}</p>
                </div>
              </div>
            </div>
            <nav aria-label="Điều hướng chính" class="nav-groups">
              <div class="nav-group">
                <p class="nav-label">Làm việc</p>
                <div class="nav" id="main-nav">
                  <button type="button" class="nav-item${active("dashboard")}" data-action="navigate" data-view="dashboard">
                    <span class="nav-item-main">${icon("grid_view")}<span class="nav-item-label">Tổng quan</span></span>
                  </button>
                  <button type="button" class="nav-item${active("jobs")}" data-action="navigate" data-view="jobs">
                    <span class="nav-item-main">${icon("work_outline")}<span class="nav-item-label">Việc làm &amp; gợi ý</span></span>
                  </button>
                  <button type="button" class="nav-item${active("queue")}" data-action="navigate" data-view="queue">
                    <span class="nav-item-main">${icon("format_list_bulleted")}<span class="nav-item-label">Hàng đợi</span></span>
                    <span class="nav-trailing"><span class="nav-count" id="nav-queue-count" style="display:none"></span><span class="nav-dot" id="nav-run-dot" style="display:none"></span></span>
                  </button>
                  <button type="button" class="nav-item${active("firefox")}" data-action="navigate" data-view="firefox">
                    <span class="nav-item-main">${icon("public")}<span class="nav-item-label" id="nav-browser-label">${esc(shortBrowserName())} &amp; đăng nhập</span></span>
                  </button>
                </div>
              </div>
              <div class="nav-group">
                <p class="nav-label">Hệ thống</p>
                <div class="nav">
                  <button type="button" class="nav-item${active("settings")}" data-action="navigate" data-view="settings">
                    <span class="nav-item-main">${icon("tune")}<span class="nav-item-label">Cài đặt</span></span>
                  </button>
                </div>
              </div>
            </nav>
          </div>
          <div class="profile-card">
            <div class="profile-main">
              <div class="profile-avatar" id="sidebar-avatar">?</div>
              <div class="profile-text">
                <p class="profile-name" id="sidebar-account">Chưa kết nối</p>
                <p class="profile-role" id="sidebar-role">Tài khoản cá nhân</p>
              </div>
              <button type="button" class="profile-logout" id="sidebar-logout" data-action="account-logout" style="display:none" aria-label="Đăng xuất tài khoản" title="Đăng xuất">${icon("logout")}</button>
            </div>
            <p class="profile-footer">Dữ liệu đồng bộ từ website Wenji jobs · v${esc(version)}</p>
          </div>
        </aside>
        <main class="main view-${esc(state.view)}" data-view="${esc(state.view)}">
          <header class="page-header">
            <div class="page-header-left">
              <span class="page-title-icon" id="page-icon">${icon(meta.icon)}</span>
              <div>
                <h1 class="page-title" id="page-title">${esc(meta.title)}</h1>
                <p class="page-sub" id="page-sub">${esc(meta.sub)}</p>
              </div>
            </div>
            <div class="header-actions" id="topbar-actions"></div>
          </header>
          <div id="view-root" class="view-root"></div>
        </main>
      </div>`;
  }

  function updateShell() {
    const meta = PAGE_META[state.view] || PAGE_META.dashboard;
    const title = document.getElementById("page-title");
    const sub = document.getElementById("page-sub");
    if (title) title.textContent = meta.title;
    if (sub) sub.textContent = meta.sub;
    if (sub && state.view === "firefox") sub.textContent = `Đang dùng: ${currentBrowserLabel()}`;
    document.title = `${meta.title} — Wenji Jobs`;
    const pageIcon = document.getElementById("page-icon");
    if (pageIcon) pageIcon.innerHTML = icon(meta.icon);
    const mainEl = document.querySelector(".main");
    if (mainEl) {
      mainEl.className = `main view-${state.view}`;
      mainEl.setAttribute("data-view", state.view);
    }
    document.querySelectorAll(".sidebar .nav .nav-item").forEach((button) => {
      const isActive = button.dataset.view === state.view;
      button.classList.toggle("active", isActive);
      if (isActive) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    });
    const browserLabel = document.getElementById("nav-browser-label");
    if (browserLabel) browserLabel.textContent = `${shortBrowserName()} & đăng nhập`;
    const counts = state.overview?.counts || {};
    const queueCount = (counts.pending || 0) + (counts.requires_action || 0);
    const queueBadge = document.getElementById("nav-queue-count");
    if (queueBadge) {
      queueBadge.textContent = String(queueCount);
      queueBadge.style.display = queueCount > 0 ? "" : "none";
    }
    const runDot = document.getElementById("nav-run-dot");
    if (runDot) runDot.style.display = isRunActive(state.run) ? "" : "none";

    const overview = state.overview;
    const profile = overview?.profile;
    const account = overview?.account?.account;
    const accountName = profile?.name || account?.name || account?.email || "Chưa kết nối";
    const accountEl = document.getElementById("sidebar-account");
    if (accountEl) accountEl.textContent = accountName;
    const roleEl = document.getElementById("sidebar-role");
    if (roleEl) roleEl.textContent = profile?.targetRole || (overview?.account?.hasToken ? "Đã kết nối website" : "Vào Cài đặt để kết nối");
    const avatar = document.getElementById("sidebar-avatar");
    if (avatar) avatar.textContent = (accountName || "?").trim().charAt(0).toUpperCase();
    const sidebarLogout = document.getElementById("sidebar-logout");
    if (sidebarLogout) sidebarLogout.style.display = overview?.account?.hasToken ? "" : "none";

    const actions = document.getElementById("topbar-actions");
    if (!actions || !overview) return;
    const llm = overview.llm;
    const siteCheck = (overview.doctor?.checks || []).find((check) => check.name === "site");
    const browserActive = Boolean(state.browser?.active);
    actions.innerHTML = `
      ${browserActive ? `<button type="button" class="status-pill status-pill-info" data-action="navigate" data-view="firefox" title="Trình duyệt đang mở phiên thủ công"><span class="status-dot" aria-hidden="true"></span><span>${esc(shortBrowserName())} đang mở</span></button>` : ""}
      ${isRunActive(state.run) ? `<button type="button" class="status-pill status-pill-info" data-action="navigate" data-view="queue" title="Tiến trình ứng tuyển đang chạy"><span class="status-dot" aria-hidden="true"></span><span>Đang chạy ứng tuyển</span></button>` : ""}
      <button type="button" class="status-pill ${llm?.configured ? "status-pill-success" : "status-pill-warning"}" data-action="navigate" data-view="settings" title="Kiểm tra key tồn tại (chưa xác thực với provider)">
        <span class="status-dot" aria-hidden="true"></span>
        <span>${llm?.configured ? "Đã cấu hình LLM" : "Chưa có LLM key"}</span>
      </button>
      <button type="button" class="status-pill ${
        siteCheck?.status === "ok" ? "status-pill-success" : siteCheck?.status === "warn" ? "status-pill-warning" : "status-pill-error"
      }" data-action="navigate" data-view="dashboard" title="Trạng thái hệ thống">
        <span class="status-dot" aria-hidden="true"></span>
        <span>${siteCheck?.status === "ok" ? "Site OK" : siteCheck?.status === "warn" ? "Chưa kiểm tra site" : "Site lỗi"}</span>
      </button>
      <button type="button" class="icon-btn" data-action="refresh" title="Làm mới dữ liệu" aria-label="Làm mới bảng điều khiển">${icon("refresh")}</button>`;
  }

  // ---------------------------------------------------------------------------
  // Dashboard
  // ---------------------------------------------------------------------------

  function renderDashboard() {
    const overview = state.overview;
    if (!overview) return `<div class="glass-card"><div class="empty">Đang tải dữ liệu…</div></div>`;
    const profile = overview.profile;
    const counts = overview.counts || {};
    const rate = overview.rate || {};
    const recent = (state.queue.data?.applications || []).slice(0, 5);
    const checks = overview.doctor?.checks || [];
    const accountStatus = overview.account || {};
    const account = accountStatus.account;
    const connected = Boolean(accountStatus.hasToken);
    const name = profile?.name || account?.name || account?.email || "Chưa kết nối";
    const accountNotice = accountStatus.syncWarning || accountStatus.error || "";
    const rateText = rate.allowed
      ? `${rate.usedLastDay || 0}/${rate.maxPerDay || "?"} hôm nay · ${rate.usedLastHour || 0}/${rate.maxPerHour || "?"} giờ qua`
      : `Đã chạm giới hạn · mở lại ${fmtDate(rate.resetAt)}`;
    const browserShort = shortBrowserName();
    const browserStatus = state.browser?.active
      ? "Đang mở phiên thủ công"
      : browserShort === "Firefox"
        ? "Sẵn sàng (Playwright)"
        : "Sẵn sàng";
    const goals = profile
      ? `Mục tiêu: <strong>${esc(profile.targetRole || "chưa đặt")}</strong> · ${esc(profile.targetLocation || "chưa đặt địa điểm")}${
          profile.skills ? ` · ${esc(String(profile.skills.confirmed))}/${esc(String(profile.skills.total))} kỹ năng đã xác nhận` : ""
        }. Công cụ điền form trên ${esc(browserShort)} hiển thị và luôn dừng lại để bạn xác nhận trước khi gửi.`
      : esc(overview.profileError || "Vào Cài đặt để đăng nhập website và đồng bộ dữ liệu.");
    return `
      <div class="view-stack-lg">
        <section aria-label="Giới thiệu và trạng thái nhanh" class="glass-card hero-card">
          <div class="hero-grid">
            <div class="hero-left">
              <div class="hero-eyebrow">${icon("auto_awesome")}<span>Wenji Jobs · Personal AI Tool</span></div>
              <div class="hero-copy">
                <h2 class="hero-title">${
                  profile
                    ? `Chào ${esc(name)}, bắt đầu tìm việc thôi.`
                    : connected
                      ? `Chào ${esc(name)}, hồ sơ của bạn chưa sẵn sàng.`
                      : "Kết nối tài khoản website để bắt đầu"
                }</h2>
                <p class="hero-text">${goals}</p>
              </div>
              <div class="hero-actions">
                ${!connected ? `<button type="button" class="btn btn-primary btn-pad btn-wide-gap" data-action="navigate" data-view="settings">${icon("login")}<span>Kết nối tài khoản website</span></button>` : ""}
                <button type="button" class="btn btn-primary btn-pad btn-wide-gap" data-action="navigate" data-view="jobs">${icon("search")}<span>Tìm việc làm</span></button>
                <button type="button" class="btn btn-secondary btn-pad btn-wide-gap" data-action="navigate" data-view="jobs" data-jobs-tab="recommend">${icon("auto_awesome")}<span>AI gợi ý</span></button>
                <button type="button" class="btn btn-glass btn-pad btn-wide-gap" data-action="navigate" data-view="queue">${icon("format_list_bulleted")}<span>Hàng đợi ứng tuyển</span></button>
              </div>
            </div>
            <div class="hero-summary">
              <div class="summary-box">
                <div class="summary-row"><span class="summary-label">LLM</span><span class="summary-value">${overview.llm.configured ? esc(overview.llm.model) : "Chưa cấu hình"}</span></div>
                <div class="summary-row"><span class="summary-label">Giới hạn gửi</span><span class="summary-value tabular-nums">${esc(rateText)}</span></div>
                <div class="summary-row"><span class="summary-label">${esc(browserShort)}</span><span class="summary-value">${esc(browserStatus)}</span></div>
                <div class="summary-row"><span class="summary-label">CV</span><span class="summary-value-mono">${esc(profile?.cvSummary || settingsCvSummary())}</span></div>
              </div>
            </div>
          </div>
          ${
            accountStatus.stale
              ? `<div class="banner banner-warning">
                  <div class="banner-content">${icon("warning_amber")}<span><strong>Dữ liệu đồng bộ đã cũ.</strong>${
                    accountStatus.syncedAt ? ` Lần đồng bộ gần nhất: ${esc(fmtDate(accountStatus.syncedAt))}.` : " Chưa có lần đồng bộ nào."
                  }</span></div>
                  <button type="button" class="banner-link" data-action="navigate" data-view="settings">Mở Cài đặt để đồng bộ</button>
                </div>`
              : ""
          }
          ${
            accountNotice
              ? `<div class="banner ${accountStatus.error ? "banner-danger" : "banner-info"}">
                  <div class="banner-content">${icon("warning")}<span>${esc(accountNotice)}</span></div>
                  <button type="button" class="banner-link" data-action="navigate" data-view="settings">Mở Cài đặt</button>
                </div>`
              : ""
          }
          ${
            !overview.llm.configured
              ? `<div class="banner banner-warning">
                  <div class="banner-content">${icon("warning_amber")}<span>Chưa có LLM API key: tính năng gợi ý theo luật vẫn hoạt động, nhưng tự động điền form cần nhập key trong Cài đặt.</span></div>
                  <button type="button" class="banner-link" data-action="navigate" data-view="settings">Mở cài đặt</button>
                </div>`
              : ""
          }
        </section>

        <section aria-label="Thống kê hàng đợi" class="kpi-grid">
          <button type="button" class="glass-card kpi-card" data-action="navigate" data-view="queue" data-queue-filter="pending">
            <span class="kpi-head"><span class="kpi-label">Chờ ứng tuyển</span><span class="kpi-icon kpi-icon-warning">${icon("schedule")}</span></span>
            <span class="kpi-value">${counts.pending || 0}</span>
          </button>
          <button type="button" class="glass-card kpi-card" data-action="navigate" data-view="queue" data-queue-filter="applied">
            <span class="kpi-head"><span class="kpi-label">Đã gửi thành công</span><span class="kpi-icon kpi-icon-success">${icon("check_circle")}</span></span>
            <span class="kpi-value">${counts.applied || 0}</span>
          </button>
          <button type="button" class="glass-card kpi-card" data-action="navigate" data-view="queue" data-queue-filter="requires_action">
            <span class="kpi-head"><span class="kpi-label">Cần bạn xử lý</span><span class="kpi-icon kpi-icon-primary">${icon("warning")}</span></span>
            <span class="kpi-value">${counts.requires_action || 0}</span>
          </button>
          <button type="button" class="glass-card kpi-card" data-action="navigate" data-view="queue" data-queue-filter="all">
            <span class="kpi-head"><span class="kpi-label">Tổng trong hàng đợi</span><span class="kpi-icon kpi-icon-info">${icon("list_alt")}</span></span>
            <span class="kpi-value">${counts.total || 0}</span>
          </button>
        </section>

        <section aria-label="Chi tiết hàng đợi và hệ thống" class="dashboard-grid">
          <article class="glass-card dashboard-col">
            <header class="card-head">
              <div class="card-head-main">
                <span class="card-head-icon">${icon("work_history")}</span>
                <div>
                  <h3 class="card-title">Hàng đợi gần đây</h3>
                  <p class="card-sub">Trạng thái mới nhất của các việc bạn đã chọn.</p>
                </div>
              </div>
              <button type="button" class="btn btn-outline btn-h-8 btn-gap-4" data-action="navigate" data-view="queue">
                <span>Xem tất cả</span>${icon("arrow_forward")}
              </button>
            </header>
            ${
              recent.length === 0
                ? `<div class="empty"><strong>Hàng đợi đang trống</strong>Tìm việc phù hợp và bấm “Chọn ứng tuyển” để bắt đầu.</div>`
                : `<ul class="divided-list">${recent
                    .map(
                      (record) => `
                    <li>
                      <div class="list-main">
                        <span class="list-title">${esc(record.job.title)}</span>
                        <span class="list-sub">${esc(record.job.company)} · ${esc(platformName(record.platform))} · ${esc(fmtDate(record.updatedAt))}</span>
                      </div>
                      ${statusBadge(record.status)}
                    </li>`,
                    )
                    .join("")}</ul>`
            }
          </article>

          <article class="glass-card dashboard-col">
            <header class="card-head">
              <div class="card-head-main">
                <span class="card-head-icon">${icon("monitoring")}</span>
                <div>
                  <h3 class="card-title">Kiểm tra hệ thống</h3>
                  <p class="card-sub">${overview.doctor?.ok ? "Mọi thứ sẵn sàng." : "Có mục cần chú ý."}</p>
                </div>
              </div>
              <button type="button" class="icon-btn icon-btn-plain" data-action="refresh" title="Kiểm tra lại hệ thống" aria-label="Kiểm tra lại hệ thống">${icon("refresh")}</button>
            </header>
            <ul class="system-list">
              ${checks
                .map((check) => {
                  const detailClass = ["site", "llm"].includes(check.name) ? "check-detail" : "check-detail-mono";
                  const displayName = check.name ? `${check.name.charAt(0).toUpperCase()}${check.name.slice(1)}` : "";
                  return `
                    <li class="check-row">
                      <span class="check-dot ${esc(check.status)}" aria-hidden="true"></span>
                      <div class="min-w-0">
                        <div class="check-name">${esc(displayName)}</div>
                        <div class="${detailClass}">${esc(check.detail)}</div>
                      </div>
                    </li>`;
                })
                .join("")}
            </ul>
          </article>
        </section>
      </div>`;
  }

  function settingsCvSummary() {
    return state.settings?.cv?.summary || "Mặc định từ hồ sơ";
  }

  // ---------------------------------------------------------------------------
  // Jobs & recommendations
  // ---------------------------------------------------------------------------

  function jobApplicationLabel(application) {
    if (!application) return null;
    return application.statusLabel || STATUS_LABELS[application.status] || application.status;
  }

  function renderJobCard(job) {
    const adapter = job.adapter || {};
    const match = job.match;
    const application = job.application;
    const scoreTone = match ? (match.bestScore >= 70 ? "success" : match.bestScore >= 40 ? "warning" : "neutral") : "neutral";
    const scoreHtml = match
      ? `<span class="badge badge-${scoreTone} badge-tight">${icon("auto_awesome")}<span>${esc(
          match.method === "ai" && match.ai ? `AI ${match.ai.score}/5` : `${match.deterministic?.skillScore ?? "n/a"}%`,
        )}</span></span>`
      : "";
    const statusChip = application ? statusBadge(application.status, "badge-tight") : "";
    const canSelect =
      !application || ["skipped", "failed", "requires_action"].includes(application.status);
    const isBlocked = application && (application.status === "applied" || application.status === "processing");
    const isPending = application && application.status === "pending";
    const selectButton = isPending
      ? `<button type="button" class="btn btn-disabled" disabled>Đã trong hàng đợi</button>`
      : isBlocked
        ? `<button type="button" class="btn btn-disabled" disabled>${esc(jobApplicationLabel(application))}</button>`
        : canSelect
          ? `<button type="button" class="btn btn-primary btn-gap-4" data-action="job-select" data-id="${esc(job.id)}">${icon("check")}<span>${application ? "Chọn lại" : "Chọn ứng tuyển"}</span></button>`
          : "";
    const skipButton =
      application && ["applied", "processing"].includes(application.status)
        ? ""
        : `<button type="button" class="btn btn-text" data-action="job-skip" data-id="${esc(job.id)}">Bỏ qua</button>`;
    return `
      <article class="glass-card job-card">
        <div class="job-main">
          <div class="job-title-row">
            <h2 class="job-title">${esc(job.title)}</h2>
            ${statusChip}
            ${scoreHtml}
          </div>
          <p class="job-company">${esc(job.company)}</p>
          <div class="job-meta">
            <span class="job-meta-text">${esc(job.location || "Không ghi địa điểm")} · ${esc(adapter.label || job.source)}</span>
            <span class="meta-chip">Hỗ trợ ${esc(adapter.supportLevel || "?")}</span>
            ${job.postedAt ? `<span class="job-meta-text">Đăng ${esc(fmtDate(job.postedAt))}</span>` : ""}
            ${adapter.manualOnly ? `<span class="meta-chip meta-chip-warn">Thủ công</span>` : adapter.requiresLogin === true ? `<span class="meta-chip">Cần đăng nhập</span>` : ""}
          </div>
        </div>
        <div class="job-actions">
          <button type="button" class="btn btn-glass" data-action="job-detail" data-id="${esc(job.id)}">Chi tiết</button>
          ${selectButton}
          ${skipButton}
        </div>
      </article>`;
  }

  function renderJobsSearchTab() {
    const jobs = state.jobs;
    let body = "";
    if (jobs.error) {
      body = `<div class="notice danger">Lỗi tải việc làm: ${esc(jobs.error)}</div>`;
    } else if (jobs.loading) {
      body = `<div class="glass-card empty-state"><strong>Đang tìm việc…</strong>Đang đọc danh sách việc làm ACTIVE từ hệ thống.</div>`;
    } else if (!jobs.loaded) {
      body = `<div class="glass-card empty-state"><strong>Sẵn sàng tìm việc</strong>Nhập từ khoá hoặc bấm Tìm việc để xem danh sách.</div>`;
    } else if (jobs.items.length === 0) {
      body = `<div class="glass-card empty-state"><strong>Không có việc phù hợp</strong>Thử đổi từ khoá, nền tảng hoặc địa điểm.</div>`;
    } else {
      const shown = jobs.items.length;
      const total = Math.max(jobs.total || 0, shown);
      const limit = jobs.limit || 20;
      const totalPages = Math.max(1, Math.ceil(total / limit));
      const page = Math.min(Math.max(1, jobs.page || 1), totalPages);
      const from = shown > 0 ? (page - 1) * limit + 1 : 0;
      const to = from + shown - 1;
      const numbers = [];
      if (totalPages <= 7) {
        for (let index = 1; index <= totalPages; index += 1) numbers.push(index);
      } else {
        const wanted = [...new Set([1, page - 1, page, page + 1, totalPages].filter((item) => item >= 1 && item <= totalPages))].sort((a, b) => a - b);
        let previous = 0;
        for (const item of wanted) {
          if (item - previous > 1) numbers.push("…");
          numbers.push(item);
          previous = item;
        }
      }
      const pageControls = numbers
        .map((item) =>
          item === "…"
            ? `<span class="page-ellipsis">…</span>`
            : `<button type="button" class="btn btn-h-8 btn-px-12 ${item === page ? "btn-primary btn-page-current" : ""}" data-action="jobs-page" data-page="${item}" ${item === page ? 'aria-current="page" disabled' : ""}>${item}</button>`,
        )
        .join("");
      body = `<div class="job-list">${jobs.items.map(renderJobCard).join("")}</div>
        <div class="pagination-bar">
          <div class="small muted">Trang ${page} / ${totalPages} · Hiển thị ${from}–${to} / ${total} việc làm ACTIVE</div>
          <div class="pagination-pages">
            <button type="button" class="btn btn-h-8 btn-px-12" data-action="jobs-page" data-page="${page - 1}" ${page <= 1 ? "disabled" : ""}>Trước</button>
            ${pageControls}
            <button type="button" class="btn btn-h-8 btn-px-12" data-action="jobs-page" data-page="${page + 1}" ${page >= totalPages ? "disabled" : ""}>Sau</button>
          </div>
        </div>`;
    }
    return `
      <section aria-label="Bộ lọc tìm kiếm việc làm" class="glass-card glass-card-compact">
        <form id="jobs-search-form" class="search-form">
          <div class="field field-keyword">
            <label for="jobs-query">Từ khoá</label>
            <input id="jobs-query" class="input" type="text" placeholder="Ví dụ: backend, data, kế toán..." value="${esc(jobs.query)}" />
          </div>
          <div class="field field-source">
            <label for="jobs-source">Nguồn tuyển dụng</label>
            <select id="jobs-source" class="select">${sourceOptionsHtml(jobs.source)}</select>
          </div>
          <div class="field field-location">
            <label for="jobs-location">Địa điểm</label>
            <input id="jobs-location" class="input" type="text" placeholder="Hà Nội, Hồ Chí Minh..." value="${esc(jobs.location)}" />
          </div>
          <div class="search-submit-wrap">
            <button type="submit" class="btn btn-primary btn-h-10 btn-w-full btn-gap-4">${icon("search")}<span>Tìm việc</span></button>
          </div>
        </form>
      </section>
      <div class="results-bar">
        <p class="results-text">${jobs.loaded ? `${Math.max(jobs.total || 0, jobs.items.length)} việc làm ACTIVE · dữ liệu đọc từ Wenji jobs` : "Chưa tải danh sách"}</p>
        <button type="button" class="btn btn-h-8 btn-gap-4" data-action="jobs-refresh">${icon("refresh")}<span>Làm mới</span></button>
      </div>
      ${body}`;
  }

  function renderRecommendResult(item) {
    const job = state.jobs.items.find((entry) => entry.id === item.listingId || entry.id === item.jobRef);
    const id = item.listingId || item.jobRef;
    const adapter = job?.adapter || platformById(item.source) || null;
    const app = job?.application || null;
    const det = item.deterministic || {};
    const ai = item.ai;
    const score = item.bestScore ?? 0;
    const scoreTone = score >= 70 ? "success" : score >= 40 ? "warning" : "neutral";
    const reason = ai?.reason || (det.missingRequired?.length ? `Thiếu kỹ năng bắt buộc: ${det.missingRequired.join(", ")}` : det.matchedSkills?.length ? `Khớp: ${det.matchedSkills.slice(0, 6).join(", ")}` : "Chưa đủ dữ liệu để đánh giá chi tiết.");
    const tagHtml = [
      ...(det.matchedSkills || []).slice(0, 6).map((skill) => `<span class="tag good">${esc(skill)}</span>`),
      ...(det.missingRequired || []).slice(0, 5).map((skill) => `<span class="tag bad">Thiếu: ${esc(skill)}</span>`),
    ].join("");
    const isBlocked = app && ["applied", "processing"].includes(app.status);
    const isPending = app && app.status === "pending";
    const selectLabel = isPending ? "Đã trong hàng đợi" : isBlocked ? jobApplicationLabel(app) : app ? "Chọn lại" : "Chọn ứng tuyển";
    return `
      <article class="glass-card job-card">
        <div class="job-main">
          <div class="job-title-row">
            <span class="badge badge-${scoreTone} badge-tight">${icon("auto_awesome")}<span>${esc(String(score))}%</span></span>
            <h2 class="job-title">${esc(item.title)}</h2>
            ${app ? statusBadge(app.status, "badge-tight") : ""}
          </div>
          <p class="job-company">${esc(item.company)} · ${esc(adapter?.label || item.source)}</p>
          <p class="result-reason">${esc(reason)}</p>
          <div class="tag-row">
            <span class="tag">${ai ? `AI ${esc(String(ai.score))}/5` : "Phân tích kỹ năng"}</span>
            ${tagHtml}
          </div>
        </div>
        <div class="job-actions">
          <button type="button" class="btn btn-glass" data-action="job-detail" data-id="${esc(id)}">Chi tiết</button>
          ${
            isBlocked || isPending
              ? `<button type="button" class="btn btn-disabled" data-action="job-select" data-id="${esc(id)}" disabled>${icon("check")}<span>${esc(selectLabel)}</span></button>`
              : `<button type="button" class="btn btn-primary btn-gap-4" data-action="job-select" data-id="${esc(id)}">${icon("check")}<span>${esc(selectLabel)}</span></button>`
          }
        </div>
      </article>`;
  }

  function renderRecommendTab() {
    const rec = state.recommend;
    let resultsHtml = "";
    if (rec.error) resultsHtml = `<div class="notice danger">${esc(rec.error)}</div>`;
    else if (rec.loading) resultsHtml = `<div class="glass-card empty-state"><strong>AI đang đánh giá…</strong>So khớp hồ sơ, CV và yêu cầu công việc.</div>`;
    else if (rec.results !== null) {
      resultsHtml = `
        <div class="results-bar">
          <p class="results-meta">${rec.results.length} kết quả · phương thức: <strong>${esc(rec.method === "ai+deterministic" ? "AI + kỹ năng" : "xếp hạng kỹ năng")}</strong></p>
        </div>
        ${rec.warnings?.length ? `<div class="notice">${rec.warnings.map(esc).join("<br>")}</div>` : ""}
        ${
          rec.results.length === 0
            ? `<div class="glass-card empty-state"><strong>Không có kết quả</strong>Thử giảm điểm tối thiểu hoặc đổi bộ lọc.</div>`
            : `<div class="job-list">${rec.results.map(renderRecommendResult).join("")}</div>`
        }`;
    } else {
      resultsHtml = `<div class="glass-card empty-state"><strong>Chưa chạy gợi ý</strong>Chọn chế độ rồi bấm “Chạy gợi ý”. Chế độ kỹ năng không cần LLM; chế độ AI cần LLM API key.</div>`;
    }
    return `
      <section aria-label="Bộ lọc gợi ý việc làm" class="glass-card glass-card-compact">
        <form id="recommend-form">
          <div class="form-grid-3">
            <div class="field">
              <label for="rec-mode">Chế độ</label>
              <select id="rec-mode" class="select">
                <option value="deterministic" ${rec.mode === "deterministic" ? "selected" : ""}>Xếp hạng kỹ năng (không cần LLM)</option>
                <option value="auto" ${rec.mode === "auto" ? "selected" : ""}>Tự động: AI nếu có key</option>
                <option value="ai" ${rec.mode === "ai" ? "selected" : ""}>AI chấm điểm (cần LLM key)</option>
              </select>
            </div>
            <div class="field">
              <label for="rec-limit">Số kết quả</label>
              <input id="rec-limit" class="input" type="number" min="1" max="100" value="${esc(rec.limit)}" />
            </div>
            <div class="field">
              <label for="rec-min-score">Điểm tối thiểu (%)</label>
              <input id="rec-min-score" class="input" type="number" min="0" max="100" value="${esc(rec.minScore)}" />
            </div>
            <div class="field">
              <label for="rec-query">Từ khoá</label>
              <input id="rec-query" class="input" type="text" placeholder="Ví dụ: lập trình viên" value="${esc(rec.query)}" />
            </div>
            <div class="field">
              <label for="rec-source">Nguồn</label>
              <select id="rec-source" class="select">${sourceOptionsHtml(rec.source)}</select>
            </div>
            <div class="field">
              <label for="rec-location">Địa điểm</label>
              <input id="rec-location" class="input" type="text" placeholder="Hà Nội, Hồ Chí Minh..." value="${esc(rec.location)}" />
            </div>
            <div class="field">
              <label for="rec-ai-limit">Số việc chấm bằng AI tối đa</label>
              <input id="rec-ai-limit" class="input" type="number" min="0" max="100" value="${esc(rec.aiLimit)}" />
            </div>
          </div>
          <div class="form-actions">
            <button type="submit" class="btn btn-primary btn-gap-4" ${rec.loading ? "disabled" : ""}>${rec.loading ? '<span class="spinner"></span> Đang chạy…' : `${icon("auto_awesome")}<span>Chạy gợi ý</span>`}</button>
            <span class="hint">Gợi ý được lưu vào state để hiển thị điểm phù hợp trên danh sách việc làm.</span>
          </div>
        </form>
      </section>
      ${resultsHtml}`;
  }

  function renderJobsView() {
    const tab = state.jobsTab === "recommend" ? "recommend" : "search";
    return `
      <div class="view-stack">
        <div class="segmented" aria-label="Chế độ xem việc làm">
          <button type="button" class="segmented-btn ${tab === "search" ? "active" : ""}" aria-pressed="${tab === "search"}" data-action="jobs-tab" data-tab="search">${icon("search")}<span>Tìm việc</span></button>
          <button type="button" class="segmented-btn ${tab === "recommend" ? "active" : ""}" aria-pressed="${tab === "recommend"}" data-action="jobs-tab" data-tab="recommend">${icon("auto_awesome")}<span>AI gợi ý</span></button>
        </div>
        ${tab === "search" ? renderJobsSearchTab() : renderRecommendTab()}
      </div>`;
  }

  // ---------------------------------------------------------------------------
  // Queue & run panel
  // ---------------------------------------------------------------------------

  function runStatusBadge(run) {
    const badge = (tone, label) =>
      `<span class="badge badge-${tone} badge-lg"><span class="badge-dot" aria-hidden="true"></span>${esc(label)}</span>`;
    if (!run) return badge("neutral", "Chưa chạy");
    if (run.status === "running") return badge("info", "Đang chạy");
    if (run.status === "awaiting_confirmation") return badge("warning", "Chờ bạn xác nhận");
    if (run.status === "failed") return badge("error", "Lỗi");
    if (run.status === "cancelled") return badge("neutral", "Đã hủy");
    if (run.status === "completed") {
      if (run.exitCode === 2) return badge("warning", "Dừng do giới hạn");
      return badge("success", "Hoàn tất");
    }
    return badge("neutral", run.status);
  }

  function renderRunPanel() {
    const overview = state.overview || {};
    const run = state.run;
    const active = isRunActive(run);
    const selectedCount = state.queue.selected.size;
    const pendingCount = state.queue.data?.counts?.pending ?? 0;
    const scope = state.runForm.scope === "selected" && selectedCount > 0 ? "selected" : "all";
    const cv = state.settings?.cv || { documents: [], files: [] };
    const cvOptions = [
      `<option value="">Tự động (CV mới nhất từ hồ sơ)</option>`,
      ...(cv.documents || []).map(
        (doc) => `<option value="doc:${esc(doc.id)}" ${state.runForm.cv === `doc:${doc.id}` ? "selected" : ""}>CV: ${esc(doc.title || doc.id)} (v${esc(doc.currentVersion)})</option>`,
      ),
      ...(cv.files || []).map(
        (file) => `<option value="file:${esc(file.name)}" ${state.runForm.cv === `file:${file.name}` ? "selected" : ""}>Tệp: ${esc(file.name)}</option>`,
      ),
    ].join("");
    const browserShort = shortBrowserName();
    return `
      <section aria-label="Ứng tuyển tự động" class="glass-card glass-card-xl run-card" id="run-panel-card">
        <div class="card-head">
          <div>
            <h2 class="run-head-title">Ứng tuyển tự động</h2>
            <p class="run-head-sub">AI điền form trong cửa sổ ${esc(browserShort)} hiển thị, đính CV và dừng lại chờ bạn xác nhận trước khi gửi.</p>
          </div>
          <div id="run-status-badge">${runStatusBadge(run)}</div>
        </div>
        <div class="run-grid">
          <div class="run-left">
            <div class="field">
              <label for="run-scope">Phạm vi chạy</label>
              <div class="select-wrap">
                <select id="run-scope" class="select select-run" ${active ? "disabled" : ""}>
                  <option value="all" ${scope === "all" ? "selected" : ""}>Tất cả việc Pending (${pendingCount})</option>
                  <option value="selected" ${scope === "selected" ? "selected" : ""} ${selectedCount === 0 ? "disabled" : ""}>Các việc được chọn (${selectedCount})</option>
                </select>
                ${icon("expand_more", "select-chevron")}
              </div>
            </div>
            <div class="field">
              <label for="run-cv">CV sử dụng</label>
              <div class="select-wrap">
                <select id="run-cv" class="select select-run" ${active ? "disabled" : ""}>${cvOptions}</select>
                ${icon("expand_more", "select-chevron")}
              </div>
            </div>
            <div class="check-list">
              <label class="check">
                <input type="checkbox" id="run-dry-run" ${state.runForm.dryRun ? "checked" : ""} ${active ? "disabled" : ""} />
                <div><strong>Chạy thử (dry run)</strong><small>Điền form và chụp ảnh minh chứng nhưng KHÔNG bấm gửi đơn.</small></div>
              </label>
              <label class="check ${state.runForm.dryRun ? "disabled" : ""}" id="run-auto-submit-wrap">
                <input type="checkbox" id="run-auto-submit" ${state.runForm.autoSubmit && !state.runForm.dryRun ? "checked" : ""} ${state.runForm.dryRun || active ? "disabled" : ""} />
                <div><strong>Tự động gửi sau khi điền</strong><small>Bỏ qua xác nhận thủ công. Chỉ bật khi bạn thực sự tin cậy quy trình.</small></div>
              </label>
            </div>
            <div class="run-actions">
              <details class="disclosure">
                <summary class="disclosure-summary">${icon("arrow_right")}<span>Tùy chọn nâng cao</span></summary>
                <div class="disclosure-body form-grid">
                  <div class="field">
                    <label for="run-max">Giới hạn số việc</label>
                    <input id="run-max" class="input" type="number" min="1" max="100" placeholder="Không giới hạn" value="${esc(state.runForm.max)}" ${active ? "disabled" : ""} />
                  </div>
                  <label class="check">
                    <input type="checkbox" id="run-allow-resubmit" ${state.runForm.allowResubmit ? "checked" : ""} ${active ? "disabled" : ""} />
                    <div><strong>Cho phép gửi lại</strong><small>Chỉ dùng khi đã kiểm tra website rằng chưa gửi.</small></div>
                  </label>
                </div>
              </details>
              <div class="run-start-row">
                <button type="button" class="btn btn-primary btn-pad-lg btn-gap-4" id="run-start" data-action="run-start" ${active ? "disabled" : ""}>${icon("play_arrow")}<span>Bắt đầu</span></button>
                ${
                  active
                    ? `<button type="button" class="btn btn-danger btn-pad-lg btn-gap-4" id="run-cancel" data-action="run-cancel" ${run?.cancelling ? "disabled" : ""}>${icon("x")}<span>${run?.cancelling ? "Đang hủy…" : "Hủy tiến trình"}</span></button>`
                    : ""
                }
              </div>
              <p class="hint" id="run-selected-info">${selectedCount > 0 ? `Đang tick ${selectedCount} việc Pending trong hàng đợi.` : "Chưa tick việc nào; chọn phạm vi “Tất cả việc Pending” hoặc tick từng việc bên dưới."}</p>
              ${
                !overview.llm?.configured
                  ? `<div class="banner banner-warning">
                      <div class="banner-content">${icon("warning_amber")}<span>Chưa có LLM API key. Tự động điền form cần nhập key trong Cài đặt.</span></div>
                      <button type="button" class="banner-link" data-action="navigate" data-view="settings">Mở Cài đặt</button>
                    </div>`
                  : ""
              }
            </div>
          </div>
          <div class="run-right">
            <div class="run-progress">
              <div class="progress-track"><span id="run-progress-bar"></span></div>
              <div class="run-progress-meta">
                <span class="run-current" id="run-current-text">Chưa chạy</span>
                <span class="run-progress-text" id="run-progress-text"></span>
              </div>
            </div>
            <div class="terminal">
              <div class="terminal-head">
                <span class="terminal-label">Tiến trình trực tiếp</span>
                <span class="terminal-status" id="run-log-status"></span>
              </div>
              <pre class="terminal-log" id="run-log"></pre>
            </div>
            <div class="run-results" id="run-results"></div>
          </div>
        </div>
      </section>`;
  }

  function renderQueueCard(record) {
    const platform = platformName(record.platform);
    const conf = record.confirmation;
    const isPending = record.status === "pending";
    const active = isRunActive(state.run);
    const canRequeue =
      ["requires_action", "skipped", "failed"].includes(record.status) &&
      !record.submitAttemptedAt &&
      Boolean(record.job.listingId || record.id);
    const canSkip = !["applied", "processing"].includes(record.status) && !record.submitAttemptedAt;
    const hasProof = Boolean(conf?.screenshotPath);
    const history = Array.isArray(record.history) ? record.history : [];
    return `
      <article class="glass-card glass-card-xl queue-card">
        <div class="queue-card-top">
          <div class="queue-card-info">
            <div class="queue-title-row">
              ${
                isPending
                  ? `<label class="queue-select"><input type="checkbox" data-queue-select="${esc(record.id)}" aria-label="Chọn ${esc(record.job.title)}" ${state.queue.selected.has(record.id) ? "checked" : ""} /></label>`
                  : ""
              }
              <h3 class="queue-title">${esc(record.job.title)}</h3>
            </div>
            <p class="queue-sub">${esc(record.job.company)} · ${esc(platform)} · ${esc(record.job.location || "Không ghi địa điểm")}</p>
            <div class="queue-meta">
              <span class="queue-meta-text">Cập nhật ${esc(fmtDate(record.updatedAt))}</span>
              ${record.cvUsed ? `<span class="queue-meta-text">CV: ${esc(record.cvUsed.label)}</span>` : ""}
              ${record.steps !== undefined ? `<span class="queue-meta-text">${esc(String(record.steps))} bước</span>` : ""}
              ${record.dryRun ? `<span class="chip-flat">Dry run</span>` : ""}
              ${record.submitAttemptedAt ? `<span class="badge badge-warning badge-sm"><span class="badge-dot" aria-hidden="true"></span>Đã thử gửi ${esc(fmtDate(record.submitAttemptedAt))}</span>` : ""}
            </div>
          </div>
          <div class="queue-card-side">
            <div class="queue-side-row">
              ${statusBadge(record.status, "badge-lg")}
              ${
                isPending
                  ? `<button type="button" class="btn btn-primary btn-sm btn-px-12 btn-gap-4" data-action="queue-apply-one" data-ref="${esc(record.id)}" ${
                      active ? "disabled" : ""
                    }>${icon("play_arrow")}<span>Ứng tuyển ngay</span></button>`
                  : ""
              }
              ${
                canRequeue
                  ? `<button type="button" class="btn btn-outline-glass btn-sm btn-px-12 btn-gap-4" data-action="queue-requeue" data-id="${esc(record.job.listingId || record.id)}">${icon("refresh")}<span>Đưa lại hàng đợi</span></button>`
                  : ""
              }
              ${hasProof ? `<button type="button" class="btn btn-glass btn-sm btn-px-12 btn-gap-4" data-action="proof-view" data-ref="${esc(record.id)}">${icon("file")}<span>Bằng chứng</span></button>` : ""}
            </div>
            <div class="queue-side-links">
              ${
                record.job.listingId
                  ? `<button type="button" class="link-btn" data-action="job-detail" data-id="${esc(record.job.listingId)}">Chi tiết</button>`
                  : ""
              }
              <button type="button" class="link-btn" data-action="browser-open" data-ref="${esc(record.id)}">Mở thủ công</button>
              ${canSkip ? `<button type="button" class="link-btn link-btn-danger" data-action="queue-skip" data-ref="${esc(record.id)}">Bỏ qua</button>` : ""}
            </div>
          </div>
        </div>
        ${
          record.reason || record.error
            ? `<div class="queue-error-block">
                ${record.reason ? `<p class="queue-reason">Lý do: ${esc(record.reason)}</p>` : ""}
                ${record.error ? `<div class="queue-error">${esc(record.error)}</div>` : ""}
              </div>`
            : ""
        }
        ${
          conf
            ? `<div class="evidence-box ${conf.verdict === "submitted" ? "success" : ""}">
                <strong>Xác nhận từ website:</strong> ${esc(conf.verdict)} — ${esc(conf.evidence)}
                ${conf.finalUrl ? `<div class="tiny mt-8">URL cuối: ${esc(conf.finalUrl)}</div>` : ""}
              </div>`
            : ""
        }
        ${
          history.length > 0
            ? `<details class="disclosure queue-history">
                <summary class="disclosure-summary">${icon("arrow_right")}<span class="tabular-nums">Lịch sử trạng thái (${history.length})</span></summary>
                <div class="history-list">
                  ${history
                    .slice(-8)
                    .map(
                      (item) =>
                        `<div class="history-item">${esc(fmtDate(item.at))} · ${esc(item.from || "∅")} → ${esc(item.to)}${item.reason ? ` · ${esc(item.reason)}` : ""}${item.note ? ` — ${esc(item.note)}` : ""}</div>`,
                    )
                    .join("")}
                </div>
              </details>`
            : ""
        }
      </article>`;
  }

  function renderQueueView() {
    const data = state.queue.data;
    const filter = state.queue.filter || "all";
    const counts = data?.counts || {};
    const records = (data?.applications || []).filter((record) => filter === "all" || record.status === filter);
    const chips = QUEUE_FILTERS.map((status) => {
      const count = status === "all" ? counts.total || 0 : counts[status] || 0;
      const activeChip = filter === status;
      return `<button type="button" role="tab" aria-selected="${activeChip}" class="filter-chip ${activeChip ? "active" : ""}" data-action="queue-filter" data-filter="${status}"><span>${
        status === "all" ? "Tất cả" : esc(STATUS_LABELS[status])
      } <span class="count">${count}</span></span></button>`;
    }).join("");
    const body = !data
      ? `<div class="glass-card empty-state"><strong>Đang tải hàng đợi…</strong></div>`
      : state.queue.error
        ? `<div class="notice danger">${esc(state.queue.error)}</div>`
        : records.length === 0
          ? `<div class="glass-card empty-state"><strong>Không có việc nào</strong>${
              filter === "all" ? "Hãy tìm việc và chọn vào hàng đợi trước." : "Thử chọn bộ lọc trạng thái khác."
            }</div>`
          : `<div class="queue-list">${records.map(renderQueueCard).join("")}</div>`;
    return `
      <div class="view-stack">
        ${renderRunPanel()}
        <div class="queue-toolbar">
          <div class="chip-row" role="tablist" aria-label="Lọc trạng thái hàng đợi">${chips}</div>
          <button type="button" class="btn btn-glass btn-h-8 btn-px-12 btn-gap-4" data-action="refresh">${icon("refresh")}<span>Làm mới</span></button>
        </div>
        ${body}
      </div>`;
  }

  function updateRunUI() {
    const run = state.run;
    const active = isRunActive(run);
    const statusBadgeEl = document.getElementById("run-status-badge");
    if (statusBadgeEl) statusBadgeEl.innerHTML = runStatusBadge(run);
    const startBtn = document.getElementById("run-start");
    if (startBtn) startBtn.disabled = active || state.busy.has("run-start");
    const cancelBtn = document.getElementById("run-cancel");
    if (cancelBtn && run) {
      cancelBtn.disabled = Boolean(run.cancelling) || state.busy.has("run-cancel");
      cancelBtn.innerHTML = `${icon("x")}<span>${run.cancelling ? "Đang hủy…" : "Hủy tiến trình"}</span>`;
    }
    const bar = document.getElementById("run-progress-bar");
    const currentEl = document.getElementById("run-current-text");
    const progressEl = document.getElementById("run-progress-text");
    const logEl = document.getElementById("run-log");
    const logStatus = document.getElementById("run-log-status");
    const resultsEl = document.getElementById("run-results");
    if (!bar) return;

    let percent = 0;
    if (run) {
      if (run.total > 0) {
        const inFlight = run.current || run.pendingConfirm ? 0.5 : 0;
        percent = run.status === "completed" ? 100 : Math.min(100, ((run.completed + inFlight) / run.total) * 100);
      }
      if (run.pendingConfirm) {
        currentEl.textContent = `Chờ xác nhận: ${run.pendingConfirm.title} @ ${run.pendingConfirm.company}`;
      } else if (run.current) {
        currentEl.textContent = `[${run.current.index + 1}/${run.current.total}] ${run.current.title} @ ${run.current.company}${run.current.dryRun ? " · dry run" : ""}`;
      } else if (run.status === "running") {
        currentEl.textContent = "Đang chuẩn bị CV và mở trình duyệt…";
      } else if (run.status === "completed") {
        currentEl.textContent = `Hoàn tất ${run.completed}/${run.total} việc.`;
      } else if (run.status === "cancelled") {
        currentEl.textContent = "Tiến trình đã được hủy.";
      } else if (run.status === "failed") {
        currentEl.textContent = "Tiến trình gặp lỗi.";
      }
      progressEl.textContent = `${run.completed}/${run.total || "?"} việc${run.exitCode !== undefined ? ` · mã ${run.exitCode}` : ""}`;
      logStatus.textContent =
        run.status === "running" ? "đang chạy" : run.status === "awaiting_confirmation" ? "chờ xác nhận" : run.status === "completed" ? "đã xong" : run.status;
    } else {
      bar.style.width = "0%";
      currentEl.textContent = "Chưa chạy";
      progressEl.textContent = "";
      logStatus.textContent = "";
      if (logEl) logEl.textContent = "";
      if (resultsEl) resultsEl.innerHTML = "";
      return;
    }
    bar.style.width = `${Math.max(0, Math.min(100, percent))}%`;

    if (logEl) {
      const stick = logEl.scrollTop + logEl.clientHeight >= logEl.scrollHeight - 24;
      const text = (run.logs || [])
        .map((log) => `[${fmtTime(log.at)}] ${log.line}`)
        .join("\n");
      logEl.textContent = text;
      if (stick) logEl.scrollTop = logEl.scrollHeight;
    }
    if (resultsEl) {
      resultsEl.innerHTML = (run.jobs || [])
        .map((job) => {
          const label = job.title ? `${job.title}${job.company ? ` @ ${job.company}` : ""}` : job.ref;
          const tone =
            job.status === "applied"
              ? "success"
              : job.status === "failed"
                ? "error"
                : job.status === "pending" || job.status === "requires_action"
                  ? "warning"
                  : job.status === "processing"
                    ? "info"
                    : "neutral";
          return `<div class="result-banner result-banner-${tone}" title="${esc(job.summary || "")}">${esc(label)} · ${esc(STATUS_LABELS[job.status] || job.status)}</div>`;
        })
        .join("");
    }
    const scopeSelect = document.getElementById("run-scope");
    if (scopeSelect) {
      const selectedCount = state.queue.selected.size;
      const selectedOption = scopeSelect.querySelector('option[value="selected"]');
      if (selectedOption) {
        selectedOption.textContent = `Các việc được chọn (${selectedCount})`;
        selectedOption.disabled = selectedCount === 0;
      }
      if (selectedCount === 0 && scopeSelect.value === "selected") {
        scopeSelect.value = "all";
        state.runForm.scope = "all";
      }
    }
    const selectedInfo = document.getElementById("run-selected-info");
    if (selectedInfo) {
      const selectedCount = state.queue.selected.size;
      selectedInfo.textContent =
        selectedCount > 0
          ? `Đang tick ${selectedCount} việc Pending trong hàng đợi.`
          : "Chưa tick việc nào; chọn phạm vi “Tất cả việc Pending” hoặc tick từng việc bên dưới.";
    }
  }

  let renderedConfirmId = null;

  function renderConfirmModal() {
    const root = document.getElementById("confirm-root");
    if (!root) return;
    const pending = state.run?.pendingConfirm;
    if (!pending) {
      if (renderedConfirmId !== null) {
        root.innerHTML = "";
        renderedConfirmId = null;
      }
      return;
    }
    if (renderedConfirmId === pending.confirmId) return;
    renderedConfirmId = pending.confirmId;
    const frameText = pending.submitFrame?.length ? ` (trong iframe: ${pending.submitFrame.join(" › ")})` : "";
    const cv = pending.cv;
    const cvUrl = cv?.url ? apiUrl(cv.url) : "";
    const cvBlock = cv
      ? `<div class="stack-sm">
          <div class="between">
            <div class="field-label">CV sẽ đính kèm</div>
            <a class="btn btn-sm btn-glass btn-gap-4" href="${esc(cvUrl)}" target="_blank" rel="noopener noreferrer">${icon("external")}<span>Mở CV trong tab mới</span></a>
          </div>
          <div class="file-pill">
            <strong>${esc(cv.label || "cv.pdf")}</strong>
            <span class="badge badge-neutral">${esc(cv.kind || "cv")}</span>
            <span class="mono">sha256 ${esc(String(cv.sha256 || "").slice(0, 12))}…</span>
          </div>
          <iframe class="modal-iframe" src="${esc(cvUrl)}" title="Xem trước CV sẽ đính kèm"></iframe>
          <div class="hint">Kiểm tra kỹ CV trước khi bấm “Gửi đơn ứng tuyển”. Nếu trình duyệt không hiển thị PDF, bấm “Mở CV trong tab mới”.</div>
        </div>`
      : `<div class="notice info"><div class="banner-content"><span>Không có thông tin CV để xem trước.</span></div></div>`;
    root.innerHTML = `
      <div class="modal-backdrop" role="presentation">
        <div class="modal" role="dialog" aria-modal="true" aria-labelledby="confirm-title">
          <div class="modal-head">
            <div>
              <span class="badge badge-primary"><span class="badge-dot" aria-hidden="true"></span>Chờ bạn xác nhận</span>
              <h2 id="confirm-title" class="mt-8">Gửi đơn ứng tuyển?</h2>
              <p>${esc(pending.title)} · ${esc(pending.company)}</p>
            </div>
          </div>
          <div class="modal-body">
            <div class="confirm-banner">
              Kiểm tra cửa sổ <strong>trình duyệt</strong> và <strong>CV sẽ đính kèm</strong> bên dưới trước khi gửi. Tool <strong>chưa bấm gửi</strong> — chỉ gửi sau khi bạn đồng ý.
            </div>
            ${cvBlock}
            <div>
              <div class="field-label">Nút gửi được nhận diện</div>
              <pre class="pre-block">${esc(pending.submitSelector || "(không có)")}${esc(frameText)}</pre>
            </div>
            <div>
              <div class="field-label">Tóm tắt biểu mẫu</div>
              <pre class="pre-block">${esc(pending.summary || "(không có tóm tắt)")}</pre>
            </div>
          </div>
          <div class="modal-foot">
            <button type="button" class="btn" data-action="confirm-reject" ${state.confirmBusy ? "disabled" : ""}>Không gửi</button>
            <button type="button" class="btn btn-primary btn-gap-4" data-action="confirm-approve" ${state.confirmBusy ? "disabled" : ""}>${icon("check")}<span>Gửi đơn ứng tuyển</span></button>
          </div>
        </div>
      </div>`;
  }

  // ---------------------------------------------------------------------------
  // Browser / login
  // ---------------------------------------------------------------------------

  function renderFirefoxView() {
    const overview = state.overview || {};
    const browser = state.browser;
    const browserName = browserEngineName(browser?.engine || currentBrowserEngine());
    const browserLogins = overview.browserLogins || {};
    const activeRun = isRunActive(state.run);
    const platforms = (overview.platforms || []).filter((item) => item.id !== "generic");
    const loginBlocked = Boolean(browser?.active) || activeRun;
    const loginSuccess = Boolean(browser?.active && browser.mode === "login" && browser.loginDetected);
    const banner = browser?.active
      ? `<div class="glass-card glass-card-compact browser-banner">
          <div class="browser-banner-body">
            <div class="row-wrap">
              <span class="browser-banner-title">${loginSuccess ? `Đăng nhập thành công · ${esc(browser.platformLabel)}` : browser.mode === "login" ? `${esc(browserName)} đang mở để đăng nhập · ${esc(browser.platformLabel)}` : `${esc(browserName)} đang mở việc thủ công · ${esc(browser.platformLabel)}`}</span>
              ${loginSuccess ? `<span class="badge badge-success"><span class="badge-dot" aria-hidden="true"></span>Đã đăng nhập${browser.loggedInAt ? ` · ${esc(fmtDate(browser.loggedInAt))}` : ""}</span>` : ""}
            </div>
            <div class="small muted">${esc(browser.title || "Đang tải trang")}</div>
            <div class="browser-banner-url">${esc(browser.url)}</div>
            <div class="body-sm muted">${
              loginSuccess
                ? `Tool đã phát hiện phiên đăng nhập và lưu trạng thái vào máy. Bạn có thể đóng ${browserName}; phiên vẫn được giữ trong profile bền.`
                : `Đăng nhập / hoàn tất thao tác trực tiếp trong cửa sổ ${browserName}. Không nhập mật khẩu vào tool; phiên được lưu trong profile bền khi đóng cửa sổ.`
            }</div>
          </div>
          <button type="button" class="btn btn-primary btn-gap-4" data-action="browser-close">${icon("x")}<span>Đóng ${esc(browserName)}</span></button>
        </div>`
      : `<div class="banner banner-info"><div class="banner-content">${icon("info")}<span>Chưa có cửa sổ ${esc(browserName)} thủ công nào. Mở một nền tảng bên dưới để đăng nhập trước khi chạy ứng tuyển.</span></div></div>`;
    const loggedPlatforms = Object.values(browserLogins);
    const loginSummary = loggedPlatforms.length
      ? `<div class="banner banner-success">
          <div class="banner-content">${icon("check_circle")}<span><strong>Đã đăng nhập thành công trên máy:</strong> ${loggedPlatforms
            .map((record) => `${esc(record.platformLabel || record.platform)} (${esc(fmtDate(record.loggedInAt))})`)
            .join(" · ")}</span></div>
        </div>`
      : "";
    const cards = platforms
      .map((platform) => {
        const activeHere = browser?.active && browser.platform === platform.id;
        const loginRecord =
          browserLogins[platform.id] ||
          (activeHere && browser.mode === "login" && browser.loginDetected
            ? { platformLabel: platform.label, loggedInAt: browser.loggedInAt }
            : null);
        const loginDisabled = loginBlocked || !platform.loginUrl || Boolean(platform.manualOnly);
        const buttonLabel = activeHere ? "Đang mở" : loginRecord ? "Đăng nhập lại" : "Mở đăng nhập";
        const dotBadge = (tone, label) =>
          `<span class="badge badge-${tone}"><span class="badge-dot" aria-hidden="true"></span>${esc(label)}</span>`;
        return `
          <article class="glass-card glass-card-compact platform-card">
            <div class="platform-head">
              <h3 class="platform-name">${esc(platform.label)}</h3>
              ${levelBadge(platform.supportLevel)}
            </div>
            <div class="platform-badges">
              ${
                platform.manualOnly
                  ? dotBadge("warning", "Thủ công")
                  : platform.requiresLogin === true
                    ? dotBadge("neutral", "Cần đăng nhập")
                    : platform.requiresLogin === "unknown"
                      ? dotBadge("neutral", "Đăng nhập ?")
                      : dotBadge("success", "Không cần đăng nhập")
              }
              ${loginRecord ? dotBadge("success", `Đã đăng nhập${loginRecord.loggedInAt ? ` · ${fmtDate(loginRecord.loggedInAt)}` : ""}`) : ""}
              ${dotBadge(platform.verification === "submit-verified" ? "success" : "neutral", platform.verification || "chưa kiểm chứng")}
            </div>
            <p class="platform-note">${esc(platform.notes || "")}</p>
            <div class="platform-host">${esc((platform.hosts || [])[0] || "")}</div>
            <div class="platform-foot">
              <span class="platform-id">${esc(platform.id)}</span>
              <div class="platform-actions">
                <button type="button" class="btn btn-glass btn-sm btn-px-12 btn-gap-4" data-action="browser-login" data-platform="${esc(platform.id)}" ${
                  loginDisabled ? "disabled" : ""
                }>${icon("login")}<span>${esc(buttonLabel)}</span></button>
                ${
                  loginRecord
                    ? `<button type="button" class="btn btn-outline btn-sm btn-px-12 btn-gap-4" data-action="browser-logout" data-platform="${esc(platform.id)}" data-label="${esc(platform.label)}" ${
                        activeRun ? "disabled" : ""
                      }>${icon("logout")}<span>Đăng xuất</span></button>`
                    : ""
                }
              </div>
            </div>
          </article>`;
      })
      .join("");
    return `
      <div class="view-stack">
        ${banner}
        ${loginSummary}
        ${activeRun ? `<div class="banner banner-warning"><div class="banner-content">${icon("warning_amber")}<span>Không thể mở ${esc(browserName)} thủ công khi tiến trình ứng tuyển đang chạy. Hãy vào Hàng đợi để xem hoặc hủy tiến trình.</span></div></div>` : ""}
        <div class="section-head-row">
          <div>
            <h2 class="section-head-title">Nền tảng tuyển dụng</h2>
            <p class="section-head-sub">Hỗ trợ ${platforms.length} nền tảng Việt Nam. Mở ${esc(browserName)} ở chế độ hiển thị để tự đăng nhập — tool không lưu mật khẩu, không vượt CAPTCHA/MFA.</p>
          </div>
          <button type="button" class="btn btn-glass btn-h-8 btn-gap-4" data-action="refresh">${icon("refresh")}<span>Làm mới</span></button>
        </div>
        <div class="platform-grid">${cards}</div>
      </div>`;
  }

  // ---------------------------------------------------------------------------
  // Settings
  // ---------------------------------------------------------------------------

  const FALLBACK_LLM_PROVIDERS = [
    { id: "openai", label: "OpenAI", baseUrl: "https://api.openai.com/v1", apiFormat: "openai", defaultModel: "gpt-4o-mini" },
    { id: "anthropic", label: "Anthropic", baseUrl: "https://api.anthropic.com", apiFormat: "anthropic", defaultModel: "claude-sonnet-4-5" },
    { id: "google", label: "Google Gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", apiFormat: "openai", defaultModel: "gemini-2.5-flash" },
    { id: "custom", label: "Custom provider", baseUrl: "", apiFormat: "openai", defaultModel: "gpt-4o-mini" },
  ];
  const FALLBACK_LLM_API_FORMATS = [
    { id: "openai", label: "OpenAI Compatible", defaultModel: "gpt-4o-mini" },
    { id: "anthropic", label: "Anthropic Compatible", defaultModel: "claude-sonnet-4-5" },
  ];

  function llmCatalog(llm) {
    const providers = Array.isArray(llm?.providers) && llm.providers.length > 0 ? llm.providers : FALLBACK_LLM_PROVIDERS;
    const apiFormats = Array.isArray(llm?.apiFormats) && llm.apiFormats.length > 0 ? llm.apiFormats : FALLBACK_LLM_API_FORMATS;
    return { providers, apiFormats };
  }

  function syncLlmFields(provider, apiFormat) {
    const llm = (state.settings && state.settings.llm) || {};
    const { providers, apiFormats } = llmCatalog(llm);
    const preset = providers.find((item) => item.id === provider) || providers[0];
    const format = apiFormats.find((item) => item.id === apiFormat) || apiFormats[0];
    const isCustom = provider === "custom";
    const formatField = document.getElementById("cfg-llm-format-field");
    if (formatField) formatField.hidden = !isCustom;
    const formatSelect = document.getElementById("cfg-llm-format");
    if (formatSelect instanceof HTMLSelectElement) {
      formatSelect.disabled = !isCustom;
      if (apiFormats.some((item) => item.id === apiFormat)) formatSelect.value = apiFormat;
    }
    const baseInput = document.getElementById("cfg-llm-base");
    if (baseInput instanceof HTMLInputElement) {
      const presetUrls = new Set(providers.map((item) => item.baseUrl).filter(Boolean));
      const current = baseInput.value.trim();
      if (!isCustom) {
        baseInput.value = preset.baseUrl || "";
      } else if (!current || presetUrls.has(current)) {
        baseInput.value = "";
      }
      baseInput.required = isCustom;
      baseInput.placeholder = isCustom ? "https://your-provider.example/v1" : preset.baseUrl || "";
    }
    const hint = document.getElementById("cfg-llm-base-hint");
    if (hint) {
      hint.textContent = isCustom
        ? "Bắt buộc với Custom provider: nhập Base URL dạng OpenAI Compatible hoặc Anthropic Compatible."
        : "Base URL mặc định của nhà cung cấp; có thể đổi để dùng proxy tương thích.";
    }
    const defaultModel = isCustom ? format.defaultModel : preset.defaultModel;
    const knownDefaults = new Set(
      [...providers.map((item) => item.defaultModel), ...apiFormats.map((item) => item.defaultModel)].filter(Boolean),
    );
    const modelInput = document.getElementById("cfg-llm-model");
    if (modelInput instanceof HTMLInputElement) {
      if (!modelInput.value.trim() || knownDefaults.has(modelInput.value.trim())) modelInput.value = defaultModel;
      modelInput.placeholder = defaultModel;
    }
    const matchInput = document.getElementById("cfg-llm-match");
    if (matchInput instanceof HTMLInputElement) {
      if (!matchInput.value.trim() || knownDefaults.has(matchInput.value.trim())) matchInput.value = defaultModel;
      matchInput.placeholder = defaultModel;
    }
  }

  function renderAccountSection(settings, overview) {
    const acc = (overview && overview.account) || settings.account || {};
    const account = acc.account;
    const site = settings.site || {};
    if (!acc.hasToken) {
      const loginUrl = state.pendingAuthorizeUrl ? safeUrl(state.pendingAuthorizeUrl) : "";
      return `<section class="glass-card settings-card">
        <h2 class="settings-title">Tài khoản website</h2>
        <p class="section-desc">Đăng nhập bằng Google trên website để đồng bộ tin tuyển dụng, CV và hồ sơ cá nhân.</p>
        <form id="account-site-form" class="inline-controls">
          <div class="field span-2"><label for="cfg-site-url">Địa chỉ website</label>
            <input id="cfg-site-url" name="siteUrl" class="input" type="url" placeholder="http://localhost:3000" value="${esc(site.siteUrl || "")}" required /></div>
          <button type="submit" class="btn">Lưu địa chỉ</button>
          <button type="button" class="btn btn-primary btn-gap-4" data-action="account-login">${icon("login")}<span>Đăng nhập với Google (website)</span></button>
        </form>
        ${loginUrl && loginUrl !== "#" ? `<div class="notice">
          <div class="banner-content"><span>Nếu trình duyệt không tự mở, <a href="${esc(loginUrl)}" target="_blank" rel="noopener noreferrer">bấm vào đây để đăng nhập Google</a>.</span></div>
        </div>` : ""}
        ${acc.syncWarning || acc.error ? `<div class="notice">${esc(acc.syncWarning || acc.error)}</div>` : ""}
      </section>`;
    }
    return `<section class="glass-card settings-card">
      <div class="between">
        <h2 class="settings-title">Tài khoản website</h2>
        <span class="badge badge-success"><span class="badge-dot" aria-hidden="true"></span>Đã kết nối</span>
      </div>
      <table class="kv-table">
        <tr><td>Tài khoản</td><td>${esc(account?.name || "—")} &lt;${esc(account?.email || account?.id || "—")}&gt;</td></tr>
        <tr><td>Website</td><td class="mono">${esc(acc.siteUrl || site.siteUrl || "")}</td></tr>
        <tr><td>Đồng bộ gần nhất</td><td>${esc(acc.syncedAt ? fmtDate(acc.syncedAt) : "chưa đồng bộ")} · ${esc(String(acc.jobCount ?? 0))} tin${acc.stale ? " · <strong>cần đồng bộ lại</strong>" : ""}</td></tr>
      </table>
      <div class="row-wrap">
        <button type="button" class="btn btn-primary btn-gap-4" data-action="account-sync">${icon("refresh")}<span>Đồng bộ ngay</span></button>
        <button type="button" class="btn" data-action="account-logout">Đăng xuất</button>
      </div>
      ${acc.syncWarning || acc.error ? `<div class="notice">${esc(acc.syncWarning || acc.error)}</div>` : ""}
    </section>`;
  }

  function renderSettingsView() {
    if (state.settingsError) {
      return `<div class="notice danger"><div class="banner-content">${icon("warning")}<span>Không tải được cài đặt: ${esc(state.settingsError)}</span></div><button type="button" class="btn btn-sm" data-action="refresh">Thử lại</button></div>`;
    }
    const settings = state.settings;
    if (!settings) return `<div class="glass-card"><div class="empty">Đang tải cài đặt…</div></div>`;
    const overview = state.overview || {};
    const profile = overview.profile;
    const site = settings.site || {};
    const llm = settings.llm || {};
    const { providers: llmProviders, apiFormats: llmApiFormats } = llmCatalog(llm);
    const currentProvider = llmProviders.some((item) => item.id === llm.provider) ? llm.provider : "openai";
    const currentFormat = llmApiFormats.some((item) => item.id === llm.apiFormat) ? llm.apiFormat : "openai";
    const providerPreset = llmProviders.find((item) => item.id === currentProvider) || llmProviders[0];
    const formatPreset = llmApiFormats.find((item) => item.id === currentFormat) || llmApiFormats[0];
    const isCustomProvider = currentProvider === "custom";
    const modelPlaceholder = isCustomProvider ? formatPreset.defaultModel : providerPreset.defaultModel;
    const providerOptions = llmProviders
      .map((item) => `<option value="${esc(item.id)}" ${item.id === currentProvider ? "selected" : ""}>${esc(item.label)}</option>`)
      .join("");
    const apiFormatOptions = llmApiFormats
      .map((item) => `<option value="${esc(item.id)}" ${item.id === currentFormat ? "selected" : ""}>${esc(item.label)}</option>`)
      .join("");
    const limits = settings.limits || {};
    const cv = settings.cv || {};
    const answers = settings.answers || { saved: {}, derived: {} };
    const secrets = (settings.secrets || []).filter((name) => name !== "llm_api_key");
    const savedAnswers = Object.entries(answers.saved || {});
    const derivedAnswers = Object.entries(answers.derived || {});
    const lastAtt = state.lastCvAttachment;
    const accountSection = renderAccountSection(settings, overview);

    const browser = settings.browser || {};
    const browserEngine = browser.engine || currentBrowserEngine();
    const browserOptions = [
      { id: "firefox", label: "Firefox (Playwright)" },
      { id: "chrome", label: "Google Chrome" },
      { id: "brave", label: "Brave" },
    ];
    const detected = browser.detected || {};
    const detectedRow = (id, label) => {
      const item = detected[id];
      return `<div class="browser-status-row"><span class="muted">${esc(label)}</span><strong class="break-all">${item?.available ? `Tìm thấy: ${esc(item.path || "")}` : "Không tìm thấy"}</strong></div>`;
    };
    const browserSection = `
      <section class="glass-card settings-card" id="browser-settings-section">
        <h2 class="settings-title">Trình duyệt</h2>
        <p class="section-desc">Chọn trình duyệt dùng cho đăng nhập thủ công, ứng tuyển và đăng xuất. Mỗi trình duyệt lưu phiên đăng nhập riêng; khi đổi trình duyệt bạn cần đăng nhập lại trong trình duyệt mới.</p>
        <form id="browser-config-form" class="stack" data-saved-engine="${esc(browserEngine)}" data-configured-path="${esc(browser.configuredPath || "")}">
          <div class="form-grid">
            <div class="field">
              <label for="cfg-browser-engine">Trình duyệt sử dụng</label>
              <select id="cfg-browser-engine" name="browserEngine" class="select">
                ${browserOptions.map((item) => `<option value="${esc(item.id)}" ${item.id === browserEngine ? "selected" : ""}>${esc(item.label)}</option>`).join("")}
              </select>
            </div>
            <div class="field span-2" id="cfg-browser-path-field" ${browserEngine === "firefox" ? "hidden" : ""}>
              <label for="cfg-browser-path">Đường dẫn thực thi (tùy chọn)</label>
              <input id="cfg-browser-path" name="browserExecutablePath" class="input" type="text" value="${esc(browserEngine === "firefox" ? "" : browser.configuredPath || "")}" placeholder="${esc(browserEngine === "firefox" ? "" : detected[browserEngine]?.path || "/path/to/chrome-or-brave")}" />
              <div class="hint">Để trống để tự động phát hiện. Hỗ trợ <span class="mono">~</span>. Chỉ áp dụng cho Chrome/Brave.</div>
            </div>
          </div>
          <div class="stack-sm browser-status-list">
            ${detectedRow("firefox", "Firefox (Playwright)")}
            ${detectedRow("chrome", "Google Chrome")}
            ${detectedRow("brave", "Brave")}
          </div>
          <div class="row-wrap">
            <button type="submit" class="btn btn-primary btn-gap-4">${icon("check")}<span>Lưu trình duyệt</span></button>
            <span class="hint">Đang dùng profile: <span class="mono">${esc(browser.profileDir || "")}</span></span>
          </div>
        </form>
      </section>`;

    const configForm = `
      <section class="glass-card settings-card">
        <h2 class="settings-title">Cấu hình &amp; giới hạn</h2>
        <p class="section-desc">Các giá trị này được lưu trong <span class="mono">${esc(settings.configPath || "config.json")}</span>. Biến môi trường <span class="mono">JOB_AGENT_*</span> có thể ghi đè khi chạy.</p>
        <form id="settings-config-form" class="stack">
          <div class="form-grid">
            <div class="field">
              <label for="cfg-sync-ttl">Sync TTL (phút)</label>
              <input id="cfg-sync-ttl" name="syncTtlMinutes" class="input" type="number" min="1" max="1440" value="${esc(String(site.syncTtlMinutes ?? 15))}" />
            </div>
            <div class="field">
              <label for="cfg-max-hour">Giới hạn gửi / giờ</label>
              <input id="cfg-max-hour" name="maxApplicationsPerHour" class="input" type="number" min="1" max="1000" value="${esc(String(limits.maxApplicationsPerHour ?? 5))}" />
            </div>
            <div class="field">
              <label for="cfg-max-day">Giới hạn gửi / ngày</label>
              <input id="cfg-max-day" name="maxApplicationsPerDay" class="input" type="number" min="1" max="1000" value="${esc(String(limits.maxApplicationsPerDay ?? 20))}" />
            </div>
            <div class="field">
              <label for="cfg-max-steps">Số bước điền form tối đa</label>
              <input id="cfg-max-steps" name="maxFormSteps" class="input" type="number" min="1" max="500" value="${esc(String(limits.maxFormSteps ?? 80))}" />
            </div>
            <div class="field">
              <label for="cfg-delay">Chờ giữa các việc (ms)</label>
              <input id="cfg-delay" name="delayBetweenJobsMs" class="input" type="number" min="0" max="600000" step="100" value="${esc(String(limits.delayBetweenJobsMs ?? 2000))}" />
            </div>
          </div>
          <div class="row-wrap">
            <label class="check"><input type="checkbox" name="dryRun" ${limits.dryRun ? "checked" : ""} /><div><strong>Mặc định chạy thử (dry run)</strong><small>Không bấm gửi đơn nếu chưa bỏ chọn.</small></div></label>
            <label class="check"><input type="checkbox" name="autoSubmit" ${limits.autoSubmit ? "checked" : ""} /><div><strong>Mặc định tự động gửi</strong><small>Nguy hiểm: bỏ qua xác nhận. Khuyến nghị để tắt.</small></div></label>
          </div>
          <div class="row-wrap">
            <button type="submit" class="btn btn-primary btn-gap-4">${icon("check")}<span>Lưu cấu hình</span></button>
            <span class="hint">Khoá bí mật không nằm trong file này.</span>
          </div>
        </form>
      </section>`;

    const llmKeyForm = `
      <section class="glass-card settings-card">
        <h2 class="settings-title">LLM API key &amp; nhà cung cấp</h2>
        <p class="section-desc">Chọn nhà cung cấp: OpenAI, Anthropic, Google Gemini hoặc Custom provider. Tool chỉ dùng API key riêng của bạn và không đọc <span class="mono">LLM_*</span> từ <span class="mono">.env</span> của website.</p>
        <form id="llm-key-form" class="stack">
          <div class="form-grid">
            <div class="field">
              <label for="cfg-llm-provider">Nhà cung cấp</label>
              <select id="cfg-llm-provider" name="llmProvider" class="select">${providerOptions}</select>
            </div>
            <div class="field" id="cfg-llm-format-field" ${isCustomProvider ? "" : "hidden"}>
              <label for="cfg-llm-format">Định dạng API (Custom provider)</label>
              <select id="cfg-llm-format" name="llmApiFormat" class="select" ${isCustomProvider ? "" : "disabled"}>${apiFormatOptions}</select>
            </div>
            <div class="field span-2">
              <label for="cfg-llm-base">LLM Base URL</label>
              <input id="cfg-llm-base" name="llmBaseUrl" class="input" type="url" placeholder="${esc(isCustomProvider ? "https://your-provider.example/v1" : providerPreset.baseUrl || "")}" value="${esc(llm.baseUrl || "")}" ${isCustomProvider ? "required" : ""} />
              <div class="hint" id="cfg-llm-base-hint">${isCustomProvider ? "Bắt buộc với Custom provider: nhập Base URL dạng OpenAI Compatible hoặc Anthropic Compatible." : "Base URL mặc định của nhà cung cấp; có thể đổi để dùng proxy tương thích."}</div>
            </div>
            <div class="field">
              <label for="cfg-llm-model">Model điền form</label>
              <input id="cfg-llm-model" name="llmModel" class="input" type="text" placeholder="${esc(modelPlaceholder)}" value="${esc(llm.model || "")}" />
            </div>
            <div class="field">
              <label for="cfg-llm-match">Model chấm gợi ý</label>
              <input id="cfg-llm-match" name="llmMatchModel" class="input" type="text" placeholder="${esc(modelPlaceholder)}" value="${esc(llm.matchModel || "")}" />
            </div>
            <div class="field">
              <label for="cfg-llm-timeout">Timeout LLM (ms)</label>
              <input id="cfg-llm-timeout" name="llmTimeoutMs" class="input" type="number" min="1000" max="600000" step="1000" value="${esc(String(llm.timeoutMs || 180000))}" />
            </div>
            <div class="field span-2">
              <label for="llm-key-input">${llm.hasKey ? "API key mới (để trống nếu không đổi)" : "Nhập API key"}</label>
              <input id="llm-key-input" class="input" type="password" autocomplete="off" placeholder="${llm.hasKey ? "••••••••••••••••" : "sk-..."}" ${llm.hasKey ? "" : "required"} />
            </div>
          </div>
          <div class="row-wrap">
            <button type="submit" class="btn btn-primary btn-gap-4">${icon("key")}<span>Lưu cấu hình LLM</span></button>
            ${llm.hasKey ? `<button type="button" class="btn" data-action="llm-key-clear">Xoá key</button>` : ""}
          </div>
        </form>
        <div class="hint">Key được lưu mã hoá AES-256-GCM trong SecretStore của tool; chỉ dùng cho các request tới <span class="mono">${esc(llm.baseUrl || "")}</span> (${esc(providerPreset.label)} · ${esc(formatPreset.label)}). Tool không đọc <span class="mono">LLM_API_KEY</span>/<span class="mono">LLM_BASE_URL</span>/<span class="mono">LLM_MODEL</span> từ <span class="mono">.env</span> của website.</div>
      </section>`;

    const cvSection = `
      <section class="glass-card settings-card">
        <div class="card-head">
          <div>
            <h2 class="settings-title">CV &amp; tài liệu</h2>
            <p class="section-desc">Tool tái sử dụng CV/hồ sơ từ Wenji jobs và render PDF bằng đúng mẫu của website. CV chuẩn bị được lưu trong <span class="mono">${esc(settings.homeDir || "")}/cv</span>.</p>
          </div>
          <button type="button" class="btn btn-glass btn-h-8 btn-gap-4" data-action="refresh">${icon("refresh")}<span>Làm mới</span></button>
        </div>
        <div class="cv-summary-row">
          <div class="cv-summary-text"><strong>CV hiện tại:</strong> ${esc(cv.summary || "chưa có")}</div>
          ${
            cv.summary && cv.summary !== "none"
              ? `<button type="button" class="btn btn-primary btn-sm btn-px-12 btn-gap-4" data-action="cv-view">${icon("file")}<span>Xem CV</span></button>`
              : `<span class="hint">Chưa có CV để xem</span>`
          }
        </div>
        ${
          lastAtt
            ? `<div class="evidence-box"><strong>Đã chuẩn bị:</strong> ${esc(lastAtt.label)} (${esc(lastAtt.kind)}) · sha256 ${esc(String(lastAtt.sha256 || "").slice(0, 16))}…</div>`
            : ""
        }
        ${
          (cv.documents || []).length > 0
            ? `<div class="divider"></div><div class="field-label">Tạo PDF từ resume document</div>
              <div>
                ${cv.documents
                  .map(
                    (doc) => `
                  <div class="list-item-row">
                    <div class="list-main">
                      <div class="list-title">${esc(doc.title || doc.id)}</div>
                      <div class="list-sub">v${esc(String(doc.currentVersion))} · ${esc(doc.language)} · ${esc(doc.templateId)} · cập nhật ${esc(fmtDate(doc.updatedAt))}</div>
                    </div>
                    <button type="button" class="btn btn-glass btn-sm btn-px-12" data-action="cv-doc" data-id="${esc(doc.id)}">Tạo PDF &amp; dùng CV này</button>
                  </div>`,
                  )
                  .join("")}
              </div>`
            : `<div class="hint">Tài khoản chưa có resume document; tool sẽ dùng PDF export hoặc CV base nếu có.</div>`
        }
        <div class="divider"></div>
        <form id="cv-upload-form" class="inline-controls">
          <div class="field">
            <label for="cv-file-input">Tải lên CV PDF khác</label>
            <input id="cv-file-input" class="input" type="file" accept="application/pdf,.pdf" required />
          </div>
          <button type="submit" class="btn btn-gap-4">${icon("file")}<span>Tải lên &amp; chuẩn bị</span></button>
        </form>
        <div class="hint">Chỉ nhận file PDF (tối đa 10 MB). File được lưu riêng trong thư mục tool.</div>
        ${
          (cv.files || []).length > 0
            ? `<div class="divider"></div><div class="field-label">File CV trong thư mục tool (${cv.files.length})</div>
              <div>${cv.files
                .slice(0, 10)
                .map(
                  (file) => `
                  <div class="list-item-row">
                    <div class="list-main"><div class="list-title mono">${esc(file.name)}</div><div class="list-sub">${esc(fmtBytes(file.size))} · ${esc(fmtDate(file.mtime))}</div></div>
                  </div>`,
                )
                .join("")}</div>`
            : ""
        }
      </section>`;

    const answersSection = `
      <section class="glass-card settings-card">
        <h2 class="settings-title">Câu trả lời ứng tuyển</h2>
        <p class="section-desc">Đáp án lưu ở đây được dùng khi biểu mẫu hỏi thông tin ngoài CV (lương mong muốn, thời gian báo trước...). Không lưu mật khẩu ở đây.</p>
        ${
          derivedAnswers.length > 0
            ? `<details class="disclosure">
                <summary class="disclosure-summary">${icon("arrow_right")}<span>Đáp án tự động từ hồ sơ (${derivedAnswers.length})</span></summary>
                <div class="disclosure-body"><table class="kv-table">${derivedAnswers.map(([key, value]) => `<tr><td class="mono">${esc(key)}</td><td>${esc(value)}</td></tr>`).join("")}</table></div>
              </details>`
            : ""
        }
        <div>
          ${
            savedAnswers.length === 0
              ? `<div class="hint">Chưa có đáp án tuỳ chỉnh.</div>`
              : savedAnswers
                  .map(
                    ([key, value]) => `
                <div class="answer-row">
                  <div class="answer-key mono">${esc(key)}</div>
                  <div class="answer-value">${esc(value)}</div>
                  <button type="button" class="btn btn-sm btn-ghost btn-icon" data-action="answer-delete" data-key="${esc(key)}" title="Xoá đáp án" aria-label="Xoá đáp án ${esc(key)}">${icon("trash")}</button>
                </div>`,
                  )
                  .join("")
          }
        </div>
        <form id="answers-add-form" class="inline-controls">
          <div class="field"><label for="answer-key">Tên trường (key)</label><input id="answer-key" class="input" type="text" placeholder="expected_salary" pattern="[A-Za-z0-9_.-]{1,60}" required /></div>
          <div class="field"><label for="answer-value">Giá trị</label><input id="answer-value" class="input" type="text" placeholder="20 triệu" required /></div>
          <button type="submit" class="btn">Thêm / cập nhật</button>
        </form>
      </section>`;

    const secretsSection = `
      <section class="glass-card settings-card">
        <h2 class="settings-title">Secrets &amp; che log</h2>
        <p class="section-desc">Giá trị được mã hoá AES-256-GCM, không hiển thị lại và được tự động che khỏi log/lỗi. Không nhập mật khẩu tài khoản tuyển dụng — hãy đăng nhập thủ công trong trình duyệt.</p>
        ${
          secrets.length === 0
            ? `<div class="hint">Không có secret nào khác.</div>`
            : `<div>${secrets
                .map(
                  (name) => `
                <div class="answer-row">
                  <div class="answer-key mono">${esc(name)}</div>
                  <div class="answer-value muted">•••••••• (đã mã hoá)</div>
                  <button type="button" class="btn btn-sm btn-ghost btn-icon" data-action="secret-delete" data-name="${esc(name)}" title="Xoá secret" aria-label="Xoá secret ${esc(name)}">${icon("trash")}</button>
                </div>`,
                )
                .join("")}</div>`
        }
        <form id="secrets-add-form" class="inline-controls">
          <div class="field"><label for="secret-name">Tên secret</label><input id="secret-name" class="input" type="text" placeholder="portal_token" pattern="[A-Za-z0-9_.-]{1,80}" required /></div>
          <div class="field"><label for="secret-value">Giá trị</label><input id="secret-value" class="input" type="password" autocomplete="off" required /></div>
          <button type="submit" class="btn">Lưu secret</button>
        </form>
      </section>`;

    const accountEmail = settings.account?.account?.email || settings.account?.account?.id || "—";
    const derivedMap = Object.fromEntries(derivedAnswers);
    const localProfile = settings.profileLocal || { overrides: {}, count: 0 };
    const localOverrides = localProfile.overrides || {};
    const profileValues = {
      name: localOverrides.name ?? profile?.name ?? "",
      email: localOverrides.email ?? profile?.email ?? "",
      phone: localOverrides.phone ?? derivedMap.phone ?? "",
      location: localOverrides.location ?? derivedMap.location ?? "",
      headline: localOverrides.headline ?? derivedMap.headline ?? "",
      website: localOverrides.website ?? derivedMap.website ?? "",
      targetRole: localOverrides.targetRole ?? profile?.targetRole ?? "",
      targetLocation: localOverrides.targetLocation ?? profile?.targetLocation ?? "",
      desiredSalary: localOverrides.desiredSalary ?? profile?.desiredSalary ?? "",
    };
    const profileField = (id, name, label, value, type = "text", placeholder = "") => `
      <div class="field">
        <label for="${id}">${esc(label)}</label>
        <input id="${id}" name="${esc(name)}" class="input" type="${type}" value="${esc(value || "")}" placeholder="${esc(placeholder)}" data-baseline="${esc(value || "")}" data-local-override="${localOverrides[name] !== undefined ? "1" : "0"}" />
      </div>`;
    const profileSummary = `
      <div class="glass-card settings-card">
        <div class="between">
          <h2 class="settings-title">Hồ sơ hiện tại</h2>
          ${
            localProfile.count > 0
              ? `<span class="badge badge-warning"><span class="badge-dot" aria-hidden="true"></span>Đang dùng ${localProfile.count} trường sửa trên máy</span>`
              : `<span class="badge badge-neutral"><span class="badge-dot" aria-hidden="true"></span>Đọc từ website</span>`
          }
        </div>
        <p class="section-desc">Thông tin cơ bản có thể sửa trực tiếp. Thay đổi <strong>chỉ lưu trên máy này</strong> và <strong>không đồng bộ lên website</strong>.</p>
        <form id="profile-local-form" class="stack">
          <div class="form-grid">
            ${profileField("profile-local-name", "name", "Họ và tên", profileValues.name)}
            ${profileField("profile-local-email", "email", "Email", profileValues.email, "email")}
            ${profileField("profile-local-phone", "phone", "Số điện thoại", profileValues.phone, "tel")}
            ${profileField("profile-local-location", "location", "Địa điểm hiện tại", profileValues.location, "text", "Hà Nội, Hồ Chí Minh...")}
            ${profileField("profile-local-headline", "headline", "Headline / chức danh", profileValues.headline, "text", "Ví dụ: Backend Developer")}
            ${profileField("profile-local-website", "website", "Website / portfolio", profileValues.website, "text", "https://...")}
            ${profileField("profile-local-target-role", "targetRole", "Vị trí mục tiêu", profileValues.targetRole)}
            ${profileField("profile-local-target-location", "targetLocation", "Địa điểm mong muốn", profileValues.targetLocation)}
            ${profileField("profile-local-desired-salary", "desiredSalary", "Lương mong muốn", profileValues.desiredSalary)}
          </div>
          <div class="row-wrap">
            <button type="submit" class="btn btn-primary btn-gap-4">${icon("check")}<span>Lưu hồ sơ trên máy</span></button>
            ${localProfile.count > 0 ? `<button type="button" class="btn" data-action="profile-local-reset">Xoá sửa trên máy</button>` : ""}
            <span class="hint">Lưu tại <span class="mono">${esc(settings.homeDir || "")}/profile.local.json</span>. Để trống một trường để dùng lại dữ liệu đồng bộ từ website.</span>
          </div>
        </form>
        <div class="divider"></div>
        <table class="kv-table">
          <tr><td>Tài khoản đồng bộ</td><td>${esc(profile?.name || "—")} &lt;${esc(profile?.email || accountEmail)}&gt;</td></tr>
          <tr><td>Kỹ năng</td><td>${profile?.skills ? `${profile.skills.confirmed}/${profile.skills.total} đã xác nhận` : "—"}</td></tr>
          <tr><td>CV</td><td>${esc(profile?.cvSummary || "—")}</td></tr>
          <tr><td>File cấu hình</td><td class="mono">${esc(settings.configPath || "")}</td></tr>
          <tr><td>Thư mục tool</td><td class="mono">${esc(settings.homeDir || "")}</td></tr>
        </table>
      </div>`;

    return `
      <div class="view-stack">
        ${accountSection}
        ${profileSummary}
        ${configForm}
        ${browserSection}
        ${llmKeyForm}
        ${cvSection}
        ${answersSection}
        ${secretsSection}
      </div>`;
  }

  // ---------------------------------------------------------------------------
  // View dispatcher
  // ---------------------------------------------------------------------------

  function renderView() {
    const root = document.getElementById("view-root");
    if (!root) return;
    let html = "";
    if (state.view === "dashboard") html = renderDashboard();
    else if (state.view === "jobs") html = renderJobsView();
    else if (state.view === "queue") html = renderQueueView();
    else if (state.view === "firefox") html = renderFirefoxView();
    else if (state.view === "settings") html = renderSettingsView();
    root.innerHTML = html;
    if (state.view === "queue") updateRunUI();
    renderConfirmModal();
    updateShell();
  }

  function navigate(view, jobsTab) {
    if (jobsTab) state.jobsTab = jobsTab;
    state.view = view;
    updateShell();
    renderView();
    window.scrollTo({ top: 0 });
    if (view === "jobs" && !state.jobs.loaded && !state.jobs.loading) {
      loadJobs().then(() => {
        if (state.view === "jobs") renderView();
      });
    }
    if (view === "queue") {
      loadQueue().then(() => {
        if (state.view === "queue") renderView();
        updateShell();
      });
    }
    if (view === "settings") {
      loadSettings().then(() => {
        if (state.view === "settings") renderView();
      });
    }
  }

  // ---------------------------------------------------------------------------
  // Job modal & proof modal
  // ---------------------------------------------------------------------------

  function closeModal() {
    state.modal = null;
    renderModal();
  }

  function renderModal() {
    const root = document.getElementById("modal-root");
    if (!root) return;
    if (!state.modal) {
      root.innerHTML = "";
      return;
    }
    if (state.modal.type === "job") {
      if (state.modal.loading) {
        root.innerHTML = `<div class="modal-backdrop"><div class="modal"><div class="empty">Đang tải chi tiết việc làm…</div></div></div>`;
        return;
      }
      root.innerHTML = renderJobModalHtml(state.modal.data);
      return;
    }
    if (state.modal.type === "cv") {
      const cvUrl = state.modal.url || apiUrl("/api/cv/preview");
      const cvLabel = state.modal.label || "CV hiện tại";
      root.innerHTML = `
        <div class="modal-backdrop" data-modal-backdrop="1">
          <div class="modal" role="dialog" aria-modal="true" aria-labelledby="cv-modal-title">
            <div class="modal-head">
              <div>
                <span class="badge badge-neutral">${icon("file")}<span>CV</span></span>
                <h2 id="cv-modal-title" class="mt-8">Xem trước CV</h2>
                <p>${esc(cvLabel)}</p>
              </div>
              <button type="button" class="btn btn-icon btn-ghost" data-action="modal-close" aria-label="Đóng">${icon("x")}</button>
            </div>
            <div class="modal-body">
              <iframe class="modal-iframe modal-iframe-tall" src="${esc(cvUrl)}" title="Xem trước CV"></iframe>
              <div class="hint">Nếu trình duyệt không hiển thị PDF trong khung, bấm “Mở CV trong tab mới”.</div>
            </div>
            <div class="modal-foot">
              <button type="button" class="btn" data-action="modal-close">Đóng</button>
              <a class="btn btn-primary btn-gap-4" href="${esc(cvUrl)}" target="_blank" rel="noopener noreferrer">${icon("external")}<span>Mở CV trong tab mới</span></a>
            </div>
          </div>
        </div>`;
      return;
    }
    if (state.modal.type === "proof") {
      root.innerHTML = renderProofModalHtml(state.modal.record);
      const img = root.querySelector("img.proof-image");
      if (img) {
        img.addEventListener("error", () => {
          const parent = img.parentElement;
          if (parent) parent.innerHTML = `<div class="notice danger">Không tải được ảnh bằng chứng. File có thể đã bị xoá khỏi thư mục proofs.</div>`;
        });
      }
    }
  }

  function renderJobModalHtml(detail) {
    const job = detail.job;
    const adapter = detail.adapter || {};
    const det = detail.deterministic;
    const match = detail.match;
    const application = detail.application;
    const desc = job.jdDescription || job.description;
    const sections = [
      ["Mô tả công việc", desc],
      ["Yêu cầu ứng viên", job.jdRequirements],
      ["Quyền lợi", job.jdBenefits],
    ]
      .filter(([, text]) => text && String(text).trim())
      .map(
        ([label, text]) =>
          `<div><div class="field-label">${esc(label)}</div><pre class="jd-block">${esc(String(text).trim().slice(0, 4000))}</pre></div>`,
      )
      .join("");
    const detTags = det
      ? [
          ...(det.matchedSkills || []).map((skill) => `<span class="tag good">${esc(skill)}</span>`),
          ...(det.missingRequired || []).map((skill) => `<span class="tag bad">Thiếu bắt buộc: ${esc(skill)}</span>`),
          ...(det.missingPreferred || []).map((skill) => `<span class="tag">Thiếu ưu tiên: ${esc(skill)}</span>`),
        ].join("")
      : "";
    const aiBlock = match?.ai
      ? `<div class="evidence-box">
          <strong>AI đánh giá ${esc(String(match.ai.score))}/5:</strong> ${esc(match.ai.reason)}
          ${(match.ai.matchedSkills || []).length ? `<div class="tag-row mt-8">${match.ai.matchedSkills.map((s) => `<span class="tag good">${esc(s)}</span>`).join("")}</div>` : ""}
          ${(match.ai.missingSkills || []).length ? `<div class="tag-row mt-8">${match.ai.missingSkills.map((s) => `<span class="tag bad">${esc(s)}</span>`).join("")}</div>` : ""}
        </div>`
      : "";
    const appBlock = application
      ? `<div class="evidence-box">Trạng thái trong hàng đợi: ${statusBadge(application.status)} ${application.reason ? `· lý do: ${esc(application.reason)}` : ""}</div>`
      : "";
    const isBlocked = application && ["applied", "processing"].includes(application.status);
    const selectButton = isBlocked
      ? ""
      : `<button type="button" class="btn btn-primary btn-gap-4" data-action="job-select" data-id="${esc(job.id)}">${icon("check")}<span>${application ? "Chọn lại vào hàng đợi" : "Chọn ứng tuyển"}</span></button>`;
    const skipButton =
      application && ["applied", "processing"].includes(application.status)
        ? ""
        : `<button type="button" class="btn" data-action="job-skip" data-id="${esc(job.id)}">Bỏ qua</button>`;
    const dotBadge = (tone, label) =>
      `<span class="badge badge-${tone}"><span class="badge-dot" aria-hidden="true"></span>${esc(label)}</span>`;
    return `
      <div class="modal-backdrop" data-modal-backdrop="1">
        <div class="modal modal-lg" role="dialog" aria-modal="true" aria-labelledby="job-modal-title">
          <div class="modal-head">
            <div>
              ${dotBadge("neutral", adapter.label || job.source)}
              <h2 id="job-modal-title" class="mt-8">${esc(job.title)}</h2>
              <p>${esc(job.company)} · ${esc(job.location || "Không ghi địa điểm")} · ${esc(adapter.label || job.source)}</p>
            </div>
            <button type="button" class="btn btn-icon btn-ghost" data-action="modal-close" aria-label="Đóng">${icon("x")}</button>
          </div>
          <div class="modal-body">
            <div class="row-wrap">
              ${dotBadge("neutral", `Hỗ trợ ${adapter.supportLevel || "?"}`)}
              ${dotBadge(adapter.verification === "submit-verified" ? "success" : "neutral", adapter.verification || "chưa kiểm chứng")}
              ${adapter.manualOnly ? dotBadge("warning", "Thủ công") : adapter.requiresLogin === true ? dotBadge("neutral", "Cần đăng nhập") : ""}
              ${job.postedAt ? `<span class="small muted">Đăng ${esc(fmtDate(job.postedAt))}</span>` : ""}
              ${job.validThrough ? `<span class="small muted">Hạn ${esc(fmtDate(job.validThrough))}</span>` : ""}
            </div>
            ${appBlock}
            ${aiBlock}
            ${
              det
                ? `<div><div class="field-label">Điểm kỹ năng: ${det.skillScore === null ? "chưa nhận diện được yêu cầu" : `${esc(String(det.skillScore))}%`}</div>
                    <div class="tag-row">${detTags || '<span class="tag">Chưa có kỹ năng nào khớp</span>'}</div></div>`
                : ""
            }
            ${sections || `<div class="hint">Tin tuyển dụng không có mô tả chi tiết trong dữ liệu.</div>`}
            <div class="small muted break-all">URL: <span class="mono">${esc(job.url)}</span></div>
          </div>
          <div class="modal-foot">
            <button type="button" class="btn btn-ghost" data-action="modal-close">Đóng</button>
            <a class="btn btn-gap-4" href="${esc(safeUrl(job.url))}" target="_blank" rel="noreferrer noopener">${icon("external")}<span>Mở tin gốc</span></a>
            <button type="button" class="btn btn-gap-4" data-action="browser-open" data-ref="${esc(job.id)}">${icon("public")}<span>Mở thủ công</span></button>
            ${skipButton}
            ${selectButton}
          </div>
        </div>
      </div>`;
  }

  function renderProofModalHtml(record) {
    const conf = record.confirmation || {};
    const imageUrl = apiUrl(`/api/proofs/${encodeURIComponent(record.id)}`);
    const submitted = conf.verdict === "submitted";
    return `
      <div class="modal-backdrop" data-modal-backdrop="1">
        <div class="modal" role="dialog" aria-modal="true" aria-labelledby="proof-modal-title">
          <div class="modal-head">
            <div>
              <span class="badge badge-${submitted ? "success" : "neutral"}"><span class="badge-dot" aria-hidden="true"></span>${esc(conf.verdict || "bằng chứng")}</span>
              <h2 id="proof-modal-title" class="mt-8">${esc(record.job.title)}</h2>
              <p>${esc(record.job.company)} · ${esc(platformName(record.platform))}</p>
            </div>
            <button type="button" class="btn btn-icon btn-ghost" data-action="modal-close" aria-label="Đóng">${icon("x")}</button>
          </div>
          <div class="modal-body">
            <div class="evidence-box ${submitted ? "success" : ""}"><strong>Bằng chứng:</strong> ${esc(conf.evidence || "")}</div>
            <table class="kv-table">
              <tr><td>Kết luận</td><td>${esc(conf.verdict || "—")}</td></tr>
              <tr><td>URL cuối</td><td class="mono">${esc(conf.finalUrl || "—")}</td></tr>
              <tr><td>Kiểm tra lúc</td><td>${esc(fmtDate(conf.checkedAt))}</td></tr>
              <tr><td>CV đã dùng</td><td>${esc(record.cvUsed?.label || "—")}</td></tr>
            </table>
            ${
              conf.pageTextExcerpt
                ? `<div><div class="field-label">Trích đoạn trang xác nhận</div><pre class="pre-block">${esc(conf.pageTextExcerpt)}</pre></div>`
                : ""
            }
            ${
              conf.screenshotPath
                ? `<div><div class="field-label">Ảnh chụp màn hình</div><img class="proof-image" src="${esc(imageUrl)}" alt="Ảnh bằng chứng xác nhận ứng tuyển" /></div>`
                : `<div class="hint">Không có ảnh chụp màn hình cho bản ghi này.</div>`
            }
          </div>
          <div class="modal-foot">
            <button type="button" class="btn" data-action="modal-close">Đóng</button>
          </div>
        </div>
      </div>`;
  }

  async function openJobModal(id) {
    state.modal = { type: "job", loading: true, id };
    renderModal();
    try {
      const detail = await apiFetch(`/api/jobs/${encodeURIComponent(id)}`);
      if (state.modal?.type === "job" && state.modal.id === id) {
        state.modal = { type: "job", loading: false, id, data: detail };
        renderModal();
      }
    } catch (error) {
      if (state.modal?.type === "job" && state.modal.id === id) {
        state.modal = null;
        renderModal();
      }
      showToast(error.message, "error");
    }
  }

  function openProofModal(ref) {
    const record = (state.queue.data?.applications || []).find((item) => item.id === ref || item.job?.listingId === ref);
    if (!record) {
      showToast("Không tìm thấy bản ghi ứng tuyển để xem bằng chứng.", "error");
      return;
    }
    state.modal = { type: "proof", record };
    renderModal();
  }

  // ---------------------------------------------------------------------------
  // Apply actions
  // ---------------------------------------------------------------------------

  function syncRunFormFromDom() {
    const scope = document.getElementById("run-scope");
    if (scope) state.runForm.scope = scope.value;
    const dry = document.getElementById("run-dry-run");
    if (dry) state.runForm.dryRun = dry.checked;
    const auto = document.getElementById("run-auto-submit");
    if (auto) state.runForm.autoSubmit = auto.checked;
    const allow = document.getElementById("run-allow-resubmit");
    if (allow) state.runForm.allowResubmit = allow.checked;
    const max = document.getElementById("run-max");
    if (max) state.runForm.max = max.value.trim();
    const cv = document.getElementById("run-cv");
    if (cv) state.runForm.cv = cv.value;
  }

  async function startApply(seed = {}) {
    syncRunFormFromDom();
    const body = { ...seed };
    if (!body.refs) {
      if (state.runForm.scope === "selected" && state.queue.selected.size > 0) {
        body.refs = [...state.queue.selected];
      } else {
        body.all = true;
      }
    }
    body.dryRun = state.runForm.dryRun;
    body.autoSubmit = state.runForm.dryRun ? false : state.runForm.autoSubmit;
    body.allowResubmit = state.runForm.allowResubmit;
    if (state.runForm.max) {
      const maxValue = Number(state.runForm.max);
      if (!Number.isInteger(maxValue) || maxValue < 1 || maxValue > 100) {
        throw new Error("Giới hạn số việc phải là số nguyên từ 1 đến 100.");
      }
      body.max = maxValue;
    }
    if (state.runForm.cv.startsWith("doc:")) body.documentId = state.runForm.cv.slice(4);
    if (state.runForm.cv.startsWith("file:")) body.cvFile = state.runForm.cv.slice(5);
    const response = await apiFetch("/api/apply/start", { method: "POST", body });
    state.run = response.run;
    await loadOverview();
    renderView();
    updateShell();
    showToast(
      body.dryRun ? `Đã bắt đầu chạy thử trong ${currentBrowserLabel()} (không gửi đơn).` : `Đã bắt đầu tiến trình ứng tuyển trong ${currentBrowserLabel()}.`,
      "success",
    );
  }

  // ---------------------------------------------------------------------------
  // Actions & forms
  // ---------------------------------------------------------------------------

  async function guarded(button, fn) {
    if (button && (button.disabled || state.busy.has(button.dataset.action || "action"))) return;
    const key = button?.dataset.action || "action";
    if (button) {
      state.busy.add(key);
      button.disabled = true;
    }
    try {
      await fn();
    } catch (error) {
      showToast(error.message || String(error), "error");
    } finally {
      state.busy.delete(key);
      if (button && button.isConnected) button.disabled = false;
      if (state.view === "queue") updateRunUI();
    }
  }

  async function handleAction(action, el) {
    switch (action) {
      case "navigate": {
        navigate(el.dataset.view || "dashboard", el.dataset.jobsTab || null);
        if (el.dataset.queueFilter) {
          state.queue.filter = el.dataset.queueFilter;
          renderView();
        }
        return;
      }
      case "jobs-tab": {
        state.jobsTab = el.dataset.tab === "recommend" ? "recommend" : "search";
        renderView();
        return;
      }
      case "jobs-refresh": {
        await guarded(el, async () => {
          await loadJobs();
          renderView();
        });
        return;
      }
      case "jobs-page": {
        await guarded(el, async () => {
          await loadJobs({ page: Number(el.dataset.page) });
          renderView();
        });
        return;
      }
      case "job-detail": {
        await openJobModal(el.dataset.id);
        return;
      }
      case "job-select": {
        await guarded(el, async () => {
          const id = el.dataset.id;
          const result = await apiFetch("/api/queue/select", { method: "POST", body: { jobIds: [id] } });
          const selected = result.selected?.length || 0;
          const duplicate = result.duplicates?.[0];
          const error = result.errors?.[0];
          if (selected > 0) showToast("Đã thêm việc vào hàng đợi.", "success");
          else if (duplicate) showToast(`Không thêm: ${duplicate.reason}.`, "warn");
          else if (error) showToast(`Không thêm: ${error.error}.`, "error");
          else showToast("Không thêm được việc nào.", "warn");
          closeModal();
          await refreshLocal({ jobs: true });
        });
        return;
      }
      case "job-skip": {
        await guarded(el, async () => {
          const id = el.dataset.id;
          await apiFetch("/api/queue/skip", { method: "POST", body: { refs: [id], reason: "user_skipped" } });
          showToast("Đã bỏ qua việc này.", "success");
          closeModal();
          await refreshLocal({ jobs: true });
        });
        return;
      }
      case "queue-filter": {
        state.queue.filter = el.dataset.filter || "all";
        renderView();
        return;
      }
      case "queue-apply-one": {
        await guarded(el, async () => {
          await startApply({ refs: [el.dataset.ref] });
        });
        return;
      }
      case "queue-requeue": {
        await guarded(el, async () => {
          const result = await apiFetch("/api/queue/select", { method: "POST", body: { jobIds: [el.dataset.id] } });
          if (result.selected?.length) showToast("Đã đưa việc lại vào Pending.", "success");
          else if (result.duplicates?.[0]) showToast(`Không thể đưa lại: ${result.duplicates[0].reason}.`, "warn");
          else showToast("Không thể đưa lại việc này.", "warn");
          await refreshLocal({ jobs: state.jobs.loaded });
        });
        return;
      }
      case "queue-skip": {
        await guarded(el, async () => {
          const result = await apiFetch("/api/queue/skip", { method: "POST", body: { refs: [el.dataset.ref], reason: "user_skipped" } });
          const outcome = result.outcomes?.[0];
          if (outcome?.outcome === "skipped") showToast("Đã bỏ qua việc.", "success");
          else if (outcome?.outcome === "protected") showToast(outcome.message || "Không thể bỏ qua việc này.", "warn");
          else showToast("Không đổi được trạng thái việc.", "warn");
          await refreshLocal({ jobs: state.jobs.loaded });
        });
        return;
      }
      case "proof-view": {
        openProofModal(el.dataset.ref);
        return;
      }
      case "modal-close": {
        closeModal();
        return;
      }
      case "browser-login": {
        await guarded(el, async () => {
          const result = await apiFetch("/api/browser/login", { method: "POST", body: { platform: el.dataset.platform } });
          state.browser = result.browser;
          if (result.login) {
            showToast(`Đã phát hiện đăng nhập ${result.login.platformLabel} thành công.`, "success");
          } else {
            showToast(`Đã mở ${currentBrowserLabel()} tới ${result.browser.platformLabel}. Hãy đăng nhập thủ công rồi quay lại đây để đóng ${currentBrowserLabel()}.`, "success");
          }
          await loadOverview();
          renderView();
          updateShell();
        });
        return;
      }
      case "browser-open": {
        await guarded(el, async () => {
          const result = await apiFetch("/api/browser/open", { method: "POST", body: { ref: el.dataset.ref } });
          state.browser = result.browser;
          closeModal();
          showToast(`Đã mở việc trong ${currentBrowserLabel()} thủ công. Tool không tự gửi đơn.`, "success");
          await loadOverview();
          if (state.view === "firefox") renderView();
          updateShell();
        });
        return;
      }
      case "browser-logout": {
        const platform = el.dataset.platform || "";
        const label = el.dataset.label || platform;
        if (!platform) return;
        if (!window.confirm(`Đăng xuất ${label} khỏi ${currentBrowserLabel()} trên máy này?`)) return;
        await guarded(el, async () => {
          const result = await apiFetch("/api/browser/logout", { method: "POST", body: { platform } });
          state.browser = result.browser ?? null;
          await loadOverview();
          renderView();
          updateShell();
          const cleared = Number(result.cookiesCleared ?? 0);
          showToast(`Đã đăng xuất ${label}${cleared ? ` và xoá ${cleared} cookie phiên` : ""}.`, "success");
        });
        return;
      }
      case "browser-close": {
        await guarded(el, async () => {
          const result = await apiFetch("/api/browser/close", { method: "POST", body: {} });
          state.browser = null;
          await loadOverview();
          renderView();
          updateShell();
          if (result.login) {
            showToast(`Đăng nhập ${result.login.platformLabel} thành công. Phiên đã lưu vào profile.`, "success");
          } else {
            showToast(`Đã đóng ${currentBrowserLabel()} và lưu phiên vào profile.`, "success");
          }
        });
        return;
      }
      case "refresh": {
        await guarded(el, async () => {
          await refreshLocal({ jobs: state.view === "jobs", settings: true });
          showToast("Đã làm mới dữ liệu.", "success");
        });
        return;
      }
      case "run-start": {
        await guarded(el, async () => {
          await startApply();
        });
        return;
      }
      case "run-cancel": {
        await guarded(el, async () => {
          if (!state.run) return;
          const result = await apiFetch(`/api/apply/${encodeURIComponent(state.run.id)}/cancel`, { method: "POST", body: {} });
          state.run = result.run;
          updateRunUI();
          showToast("Đang hủy tiến trình...", "warn");
        });
        return;
      }
      case "confirm-approve":
      case "confirm-reject": {
        const pending = state.run?.pendingConfirm;
        if (!pending || state.confirmBusy) return;
        const approved = action === "confirm-approve";
        state.confirmBusy = true;
        document.querySelectorAll('[data-action="confirm-approve"], [data-action="confirm-reject"]').forEach((button) => {
          button.disabled = true;
        });
        try {
          const result = await apiFetch(`/api/apply/${encodeURIComponent(state.run.id)}/confirm`, {
            method: "POST",
            body: { confirmId: pending.confirmId, approved },
          });
          state.run = result.run;
          state.confirmBusy = false;
          renderConfirmModal();
          updateRunUI();
          showToast(approved ? "Đã xác nhận gửi đơn." : "Đã từ chối gửi đơn; không có đơn nào được gửi.", approved ? "success" : "warn");
        } catch (error) {
          state.confirmBusy = false;
          showToast(error.message, "error");
          renderedConfirmId = null;
          renderConfirmModal();
        }
        return;
      }
      case "account-login": {
        await guarded(el, async () => {
          const result = await apiFetch("/api/account/login/start", { method: "POST", body: {} });
          if (!result?.authorizeUrl) {
            showToast("Không tạo được liên kết đăng nhập website.", "error");
            return;
          }
          state.pendingAuthorizeUrl = result.authorizeUrl;
          renderView();
          showToast("Đã yêu cầu mở trang đăng nhập Google. Nếu trình duyệt không tự mở, bấm liên kết trong thẻ Tài khoản website.", "success");
        });
        return;
      }
      case "account-sync": {
        await guarded(el, async () => {
          const result = await apiFetch("/api/account/sync", { method: "POST", body: {} });
          const count = Number(result?.jobCount ?? 0);
          const warnings = Array.isArray(result?.warnings) ? result.warnings.filter(Boolean) : [];
          await refreshLocal({ settings: true });
          showToast(
            `Đã đồng bộ ${count} tin tuyển dụng.${warnings.length ? ` ${warnings[0]}` : ""}`,
            warnings.length ? "warn" : "success",
          );
        });
        return;
      }
      case "account-logout": {
        if (!window.confirm("Đăng xuất và xoá dữ liệu đồng bộ cục bộ?")) return;
        await guarded(el, async () => {
          await apiFetch("/api/account/logout", { method: "POST", body: {} });
          state.pendingAuthorizeUrl = null;
          await refreshLocal({ settings: true });
          showToast("Đã đăng xuất và xoá dữ liệu đồng bộ cục bộ.", "success");
        });
        return;
      }
      case "llm-key-clear": {
        await guarded(el, async () => {
          await apiFetch("/api/settings/llm-key", { method: "POST", body: { apiKey: "" } });
          await refreshLocal({ settings: true });
          showToast("Đã xoá LLM API key khỏi kho mã hoá.", "success");
        });
        return;
      }
      case "cv-view": {
        state.modal = {
          type: "cv",
          url: apiUrl("/api/cv/preview"),
          label: state.settings?.cv?.summary || "CV hiện tại",
        };
        renderModal();
        return;
      }
      case "cv-doc": {
        await guarded(el, async () => {
          const result = await apiFetch("/api/cv/prepare", { method: "POST", body: { documentId: el.dataset.id } });
          state.lastCvAttachment = result.attachment;
          await loadSettings();
          renderView();
          showToast(`Đã chuẩn bị CV: ${result.attachment?.label || "xong"}.`, "success");
        });
        return;
      }
      case "profile-local-reset": {
        await guarded(el, async () => {
          await apiFetch("/api/profile/local/reset", { method: "POST", body: {} });
          await refreshLocal({ settings: true });
          showToast("Đã xoá các trường sửa trên máy; dùng lại dữ liệu từ website.", "success");
        });
        return;
      }
      case "answer-delete": {
        await guarded(el, async () => {
          const result = await apiFetch("/api/answers", { method: "POST", body: { action: "unset", key: el.dataset.key } });
          state.settings = result.settings;
          renderView();
          showToast("Đã xoá đáp án.", "success");
        });
        return;
      }
      case "secret-delete": {
        await guarded(el, async () => {
          await apiFetch("/api/secrets", { method: "POST", body: { action: "unset", name: el.dataset.name } });
          await refreshLocal({ settings: true });
          showToast("Đã xoá secret.", "success");
        });
        return;
      }
      default:
        return;
    }
  }

  function readValue(id) {
    const element = document.getElementById(id);
    return element ? element.value : "";
  }

  async function handleSubmit(form) {
    if (form.id === "jobs-search-form") {
      state.jobs.query = readValue("jobs-query");
      state.jobs.source = readValue("jobs-source");
      state.jobs.location = readValue("jobs-location");
      state.jobs.page = 1;
      state.jobs.loaded = false;
      renderView();
      await loadJobs();
      if (state.view === "jobs") renderView();
      return;
    }
    if (form.id === "recommend-form") {
      state.recommend.mode = readValue("rec-mode");
      state.recommend.limit = readValue("rec-limit");
      state.recommend.minScore = readValue("rec-min-score");
      state.recommend.aiLimit = readValue("rec-ai-limit");
      state.recommend.query = readValue("rec-query");
      state.recommend.source = readValue("rec-source");
      state.recommend.location = readValue("rec-location");
      state.recommend.loading = true;
      state.recommend.error = null;
      state.recommend.results = null;
      state.recommend.warnings = [];
      renderView();
      try {
        const result = await apiFetch("/api/recommend", {
          method: "POST",
          body: {
            mode: state.recommend.mode,
            limit: state.recommend.limit,
            minScore: state.recommend.minScore,
            aiLimit: state.recommend.aiLimit,
            query: state.recommend.query,
            source: state.recommend.source,
            location: state.recommend.location,
          },
        });
        state.recommend.results = result.results || [];
        state.recommend.method = result.method || null;
        state.recommend.warnings = result.warnings || [];
        if (state.jobs.loaded) await loadJobs();
      } catch (error) {
        state.recommend.error = error.message;
      } finally {
        state.recommend.loading = false;
        if (state.view === "jobs") renderView();
      }
      return;
    }
    if (form.id === "profile-local-form") {
      const values = {};
      for (const input of form.querySelectorAll("input[name]")) {
        const value = input.value.trim();
        const baseline = (input.dataset.baseline || "").trim();
        const hadOverride = input.dataset.localOverride === "1";
        if (hadOverride || value !== baseline) values[input.name] = value;
      }
      const submit = form.querySelector('button[type="submit"]');
      if (submit) submit.disabled = true;
      try {
        await apiFetch("/api/profile/local", { method: "POST", body: values });
        await loadOverview();
        await loadSettings();
        renderView();
        updateShell();
        showToast("Đã lưu hồ sơ trên máy (không đồng bộ lên website).", "success");
      } catch (error) {
        showToast(error.message, "error");
      } finally {
        if (submit) submit.disabled = false;
      }
      return;
    }
    if (form.id === "account-site-form") {
      const values = Object.fromEntries(new FormData(form).entries());
      const siteUrl = String(values.siteUrl ?? "").trim();
      const submit = form.querySelector('button[type="submit"]');
      if (submit) submit.disabled = true;
      try {
        await apiFetch("/api/settings/config", { method: "POST", body: { siteUrl } });
        await refreshLocal({ settings: true });
        showToast("Đã lưu địa chỉ website.", "success");
      } catch (error) {
        showToast(error.message, "error");
      } finally {
        if (submit) submit.disabled = false;
      }
      return;
    }
    if (form.id === "settings-config-form") {
      const values = Object.fromEntries(new FormData(form).entries());
      const body = {
        syncTtlMinutes: Number(values.syncTtlMinutes),
        maxApplicationsPerHour: Number(values.maxApplicationsPerHour),
        maxApplicationsPerDay: Number(values.maxApplicationsPerDay),
        maxFormSteps: Number(values.maxFormSteps),
        delayBetweenJobsMs: Number(values.delayBetweenJobsMs),
        dryRun: form.elements.dryRun.checked,
        autoSubmit: form.elements.autoSubmit.checked,
      };
      const submit = form.querySelector('button[type="submit"]');
      if (submit) submit.disabled = true;
      try {
        const result = await apiFetch("/api/settings/config", { method: "POST", body });
        state.settings = result.settings;
        await loadOverview();
        renderView();
        updateShell();
        showToast("Đã lưu cấu hình.", "success");
      } catch (error) {
        showToast(error.message, "error");
      } finally {
        if (submit) submit.disabled = false;
      }
      return;
    }
    if (form.id === "browser-config-form") {
      const values = Object.fromEntries(new FormData(form).entries());
      const browserEngine = String(values.browserEngine ?? "firefox");
      const body = { browserEngine };
      if (browserEngine !== "firefox") {
        body.browserExecutablePath = String(values.browserExecutablePath ?? "").trim();
      }
      const submit = form.querySelector('button[type="submit"]');
      if (submit) submit.disabled = true;
      try {
        const result = await apiFetch("/api/settings/config", { method: "POST", body });
        state.settings = result.settings;
        await Promise.allSettled([loadOverview(), loadSettings()]);
        renderView();
        updateShell();
        showToast("Đã lưu trình duyệt.", "success");
      } catch (error) {
        await Promise.allSettled([loadOverview(), loadSettings()]);
        renderView();
        updateShell();
        showToast(error.message, "error");
      } finally {
        if (submit) submit.disabled = false;
      }
      return;
    }
    if (form.id === "llm-key-form") {
      const values = Object.fromEntries(new FormData(form).entries());
      const input = document.getElementById("llm-key-input");
      const apiKey = input ? input.value.trim() : "";
      const provider = String(values.llmProvider ?? "openai");
      const apiFormat = String(values.llmApiFormat ?? "openai");
      const baseUrl = String(values.llmBaseUrl ?? "").trim();
      if (provider === "custom" && !baseUrl) {
        showToast("Custom provider cần Base URL.", "error");
        return;
      }
      if (!apiKey && !state.settings?.llm?.hasKey) {
        showToast("Nhập API key trước khi lưu.", "error");
        return;
      }
      const submit = form.querySelector('button[type="submit"]');
      if (submit) submit.disabled = true;
      try {
        const configResult = await apiFetch("/api/settings/config", {
          method: "POST",
          body: {
            llmProvider: provider,
            llmApiFormat: apiFormat,
            llmBaseUrl: baseUrl,
            llmModel: String(values.llmModel ?? "").trim(),
            llmMatchModel: String(values.llmMatchModel ?? "").trim(),
            llmTimeoutMs: Number(values.llmTimeoutMs),
          },
        });
        state.settings = configResult.settings;
        if (apiKey) {
          await apiFetch("/api/settings/llm-key", { method: "POST", body: { apiKey } });
          if (input) input.value = "";
        }
        await Promise.allSettled([loadOverview(), loadSettings()]);
        renderView();
        updateShell();
        showToast(apiKey ? "Đã lưu nhà cung cấp và LLM API key (mã hoá)." : "Đã lưu cấu hình LLM.", "success");
      } catch (error) {
        showToast(error.message, "error");
      } finally {
        if (submit) submit.disabled = false;
      }
      return;
    }
    if (form.id === "cv-upload-form") {
      const input = document.getElementById("cv-file-input");
      const file = input?.files?.[0];
      if (!file) {
        showToast("Chọn file PDF trước.", "error");
        return;
      }
      if (file.size > 10 * 1024 * 1024) {
        showToast("File CV lớn hơn 10 MB.", "error");
        return;
      }
      if (!file.name.toLowerCase().endsWith(".pdf") && file.type !== "application/pdf") {
        showToast("Chỉ nhận file PDF.", "error");
        return;
      }
      const submit = form.querySelector('button[type="submit"]');
      if (submit) submit.disabled = true;
      try {
        const buffer = await file.arrayBuffer();
        const bytes = new Uint8Array(buffer);
        let binary = "";
        const chunk = 0x8000;
        for (let i = 0; i < bytes.length; i += chunk) {
          binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
        }
        const dataBase64 = window.btoa(binary);
        const result = await apiFetch("/api/cv/prepare", {
          method: "POST",
          body: { fileName: file.name, dataBase64 },
        });
        state.lastCvAttachment = result.attachment;
        await Promise.allSettled([loadSettings(), loadOverview()]);
        renderView();
        showToast(`Đã tải lên và chuẩn bị CV: ${result.attachment?.label || file.name}.`, "success");
      } catch (error) {
        showToast(error.message, "error");
      } finally {
        if (submit) submit.disabled = false;
      }
      return;
    }
    if (form.id === "answers-add-form") {
      const key = readValue("answer-key").trim();
      const value = readValue("answer-value").trim();
      if (!key || !value) {
        showToast("Nhập đủ key và giá trị.", "error");
        return;
      }
      try {
        const result = await apiFetch("/api/answers", { method: "POST", body: { action: "set", key, value } });
        state.settings = result.settings;
        renderView();
        showToast("Đã lưu đáp án.", "success");
      } catch (error) {
        showToast(error.message, "error");
      }
      return;
    }
    if (form.id === "secrets-add-form") {
      const name = readValue("secret-name").trim();
      const value = readValue("secret-value");
      if (!name || !value) {
        showToast("Nhập đủ tên và giá trị secret.", "error");
        return;
      }
      try {
        await apiFetch("/api/secrets", { method: "POST", body: { action: "set", name, value } });
        await loadSettings();
        renderView();
        showToast("Đã lưu secret (mã hoá).", "success");
      } catch (error) {
        showToast(error.message, "error");
      }
    }
  }

  // ---------------------------------------------------------------------------
  // SSE + global listeners
  // ---------------------------------------------------------------------------

  let refreshTimer = null;
  let refreshIncludeJobs = false;

  function scheduleRefresh(includeJobs = false) {
    refreshIncludeJobs = refreshIncludeJobs || includeJobs;
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(async () => {
      const withJobs = refreshIncludeJobs;
      refreshIncludeJobs = false;
      refreshTimer = null;
      const withSettings = state.view === "settings";
      await Promise.allSettled([
        loadOverview(),
        loadQueue(),
        withJobs ? loadJobs() : Promise.resolve(),
        withSettings ? loadSettings() : Promise.resolve(),
      ]);
      if (["dashboard", "queue", "firefox", "jobs", "settings"].includes(state.view)) renderView();
      else updateShell();
    }, 180);
  }

  function connectEvents() {
    if (typeof EventSource === "undefined") return;
    const source = new EventSource(apiUrl("/api/events"));
    source.addEventListener("snapshot", (event) => {
      try {
        const data = JSON.parse(event.data);
        state.run = data.run ?? null;
        state.browser = data.browser ?? null;
        state.sseConnected = true;
        renderConfirmModal();
        if (state.view === "queue") updateRunUI();
        updateShell();
      } catch {
        // ignore malformed event
      }
    });
    source.addEventListener("run", (event) => {
      let run;
      try {
        run = JSON.parse(event.data);
      } catch {
        return;
      }
      const previous = state.run;
      state.run = run;
      state.confirmBusy = false;
      if (state.view === "queue") {
        if (isRunActive(run) && !document.getElementById("run-cancel")) {
          renderView();
        } else {
          updateRunUI();
        }
      }
      renderConfirmModal();
      updateShell();
      const justFinished = isRunFinished(run) && !isRunFinished(previous);
      if (justFinished) {
        if (run.status === "completed") showToast("Tiến trình ứng tuyển đã hoàn tất. Kiểm tra hàng đợi và bằng chứng.", "success");
        else if (run.status === "failed") showToast(`Tiến trình lỗi: ${run.error || "không rõ nguyên nhân"}`, "error");
        scheduleRefresh(true);
      } else if (run.completed !== (previous?.completed ?? 0) && state.view === "queue") {
        scheduleRefresh(false);
      }
    });
    source.addEventListener("browser", (event) => {
      let nextBrowser = null;
      try {
        nextBrowser = JSON.parse(event.data);
      } catch {
        return;
      }
      const previous = state.browser;
      state.browser = nextBrowser;
      updateShell();
      if (nextBrowser?.loginDetected && !previous?.loginDetected) {
        showToast(`Đăng nhập ${nextBrowser.platformLabel} thành công.`, "success");
      }
      if (!nextBrowser) {
        loadOverview().then(() => {
          if (state.view === "firefox") renderView();
          updateShell();
        });
      } else if (state.view === "firefox") {
        renderView();
      }
    });
    source.addEventListener("refresh", () => {
      scheduleRefresh(false);
    });
    source.addEventListener("error", () => {
      state.sseConnected = false;
    });
  }

  document.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target.closest("[data-action]") : null;
    if (!target) {
      if (event.target instanceof Element && event.target.matches("[data-modal-backdrop]")) closeModal();
      return;
    }
    const action = target.dataset.action;
    if (!action) return;
    event.preventDefault();
    void handleAction(action, target);
  });

  document.addEventListener("submit", (event) => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement)) return;
    event.preventDefault();
    void handleSubmit(form);
  });

  document.addEventListener("change", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    if (target.dataset.queueSelect !== undefined) {
      const ref = target.dataset.queueSelect;
      if (target instanceof HTMLInputElement && target.checked) state.queue.selected.add(ref);
      else state.queue.selected.delete(ref);
      const selectedOption = document.querySelector('#run-scope option[value="selected"]');
      if (selectedOption) {
        selectedOption.textContent = `Các việc được chọn (${state.queue.selected.size})`;
        selectedOption.disabled = state.queue.selected.size === 0;
      }
      const scopeSelect = document.getElementById("run-scope");
      if (scopeSelect && state.queue.selected.size === 0 && scopeSelect.value === "selected") {
        scopeSelect.value = "all";
        state.runForm.scope = "all";
      }
      const info = document.getElementById("run-selected-info");
      if (info) {
        info.textContent =
          state.queue.selected.size > 0
            ? `Đang tick ${state.queue.selected.size} việc Pending trong hàng đợi.`
            : "Chưa tick việc nào; chọn phạm vi “Tất cả việc Pending” hoặc tick từng việc bên dưới.";
      }
      return;
    }
    if (target.id === "run-dry-run" && target instanceof HTMLInputElement) {
      state.runForm.dryRun = target.checked;
      const auto = document.getElementById("run-auto-submit");
      if (auto instanceof HTMLInputElement) {
        auto.disabled = target.checked;
        if (target.checked) {
          auto.checked = false;
          state.runForm.autoSubmit = false;
        }
      }
      const wrap = document.getElementById("run-auto-submit-wrap");
      if (wrap) wrap.classList.toggle("disabled", target.checked);
      return;
    }
    if (target.id === "run-scope" && target instanceof HTMLSelectElement) {
      state.runForm.scope = target.value;
      return;
    }
    if (target.id === "run-auto-submit" && target instanceof HTMLInputElement) {
      state.runForm.autoSubmit = target.checked;
      return;
    }
    if (target.id === "run-allow-resubmit" && target instanceof HTMLInputElement) {
      state.runForm.allowResubmit = target.checked;
      return;
    }
    if (target.id === "run-max" && target instanceof HTMLInputElement) {
      state.runForm.max = target.value.trim();
      return;
    }
    if (target.id === "run-cv" && target instanceof HTMLSelectElement) {
      state.runForm.cv = target.value;
      return;
    }
    if (target.id === "cfg-browser-engine" && target instanceof HTMLSelectElement) {
      const form = target.form;
      const pathField = document.getElementById("cfg-browser-path-field");
      const pathInput = document.getElementById("cfg-browser-path");
      const savedEngine = form?.dataset.savedEngine || state.settings?.browser?.engine || "firefox";
      const savedPath = form?.dataset.configuredPath ?? state.settings?.browser?.configuredPath ?? "";
      const detected = state.settings?.browser?.detected || {};
      if (pathInput instanceof HTMLInputElement) {
        pathInput.value = target.value === "firefox" ? "" : target.value === savedEngine || savedEngine === "firefox" ? savedPath : "";
        pathInput.placeholder = target.value === "firefox" ? "" : detected[target.value]?.path || "/path/to/chrome-or-brave";
      }
      if (pathField instanceof HTMLElement) pathField.hidden = target.value === "firefox";
      return;
    }
    if (target.id === "cfg-llm-provider" && target instanceof HTMLSelectElement) {
      const formatSelect = document.getElementById("cfg-llm-format");
      const format = formatSelect instanceof HTMLSelectElement ? formatSelect.value : "openai";
      syncLlmFields(target.value, format);
      return;
    }
    if (target.id === "cfg-llm-format" && target instanceof HTMLSelectElement) {
      const providerSelect = document.getElementById("cfg-llm-provider");
      const provider = providerSelect instanceof HTMLSelectElement ? providerSelect.value : "custom";
      syncLlmFields(provider, target.value);
      return;
    }
    if (target.id === "jobs-source" || target.id === "rec-source" || target.id === "rec-mode") return;
    if (target instanceof HTMLInputElement || target instanceof HTMLSelectElement) {
      if (target.id === "jobs-query") state.jobs.query = target.value;
      if (target.id === "jobs-location") state.jobs.location = target.value;
      if (target.id === "jobs-source") state.jobs.source = target.value;
      if (target.id === "rec-mode") state.recommend.mode = target.value;
      if (target.id === "rec-query") state.recommend.query = target.value;
      if (target.id === "rec-location") state.recommend.location = target.value;
      if (target.id === "rec-source") state.recommend.source = target.value;
      if (target.id === "rec-limit") state.recommend.limit = target.value;
      if (target.id === "rec-min-score") state.recommend.minScore = target.value;
      if (target.id === "rec-ai-limit") state.recommend.aiLimit = target.value;
    }
  });

  document.addEventListener("input", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement)) return;
    if (target.id === "jobs-query") state.jobs.query = target.value;
    if (target.id === "jobs-location") state.jobs.location = target.value;
    if (target.id === "jobs-source") state.jobs.source = target.value;
    if (target.id === "rec-mode") state.recommend.mode = target.value;
    if (target.id === "rec-query") state.recommend.query = target.value;
    if (target.id === "rec-location") state.recommend.location = target.value;
    if (target.id === "rec-source") state.recommend.source = target.value;
    if (target.id === "rec-limit") state.recommend.limit = target.value;
    if (target.id === "rec-min-score") state.recommend.minScore = target.value;
    if (target.id === "rec-ai-limit") state.recommend.aiLimit = target.value;
    if (target.id === "run-max") state.runForm.max = target.value.trim();
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && state.modal) closeModal();
  });

  // ---------------------------------------------------------------------------
  // Boot
  // ---------------------------------------------------------------------------

  function consumeAccountCallbackNotice() {
    const params = new URLSearchParams(window.location.search);
    const account = params.get("account");
    if (!account) return;
    state.pendingAuthorizeUrl = null;
    const message = params.get("message");
    const sync = params.get("sync");
    params.delete("account");
    params.delete("message");
    params.delete("sync");
    const remaining = params.toString();
    window.history.replaceState(
      {},
      "",
      window.location.pathname + (remaining ? `?${remaining}` : "") + window.location.hash,
    );
    if (account === "connected") {
      if (sync === "failed") {
        showToast("Đã kết nối tài khoản website nhưng đồng bộ dữ liệu thất bại. Hãy bấm Đồng bộ ngay để thử lại.", "warn");
      } else {
        showToast("Đã kết nối tài khoản website và đồng bộ dữ liệu.", "success");
      }
    } else if (account === "denied") {
      showToast("Bạn đã từ chối quyền đăng nhập Google trên website.", "warn");
    } else if (account === "error") {
      showToast(message || "Đăng nhập website thất bại.", "error");
    }
  }

  async function boot() {
    try {
      await loadOverview();
    } catch (error) {
      const app = document.getElementById("app");
      app.className = "app-loading";
      app.innerHTML = `<div class="boot-card liquid-glass"><div class="brand-mark brand-logo"><img src="/icon.png" alt="" width="40" height="40" /></div><div class="boot-copy"><strong>Không thể kết nối giao diện</strong><p>${esc(error.message)}</p></div></div>`;
      return;
    }
    await Promise.allSettled([loadQueue(), loadSettings()]);
    renderShell();
    renderView();
    consumeAccountCallbackNotice();
    connectEvents();
    // Keep background data fresh when opened for a long session.
    window.setInterval(() => {
      if (document.visibilityState === "visible") scheduleRefresh(false);
    }, 60_000);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => void boot());
  } else {
    void boot();
  }
})();
