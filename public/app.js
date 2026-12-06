(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);

  const DEFAULT_SETTINGS = {
    defaultQuality: "360",
    playerMode: "direct",
    defaultSpeed: "1",
    autoCaptions: false,
    autoplayNext: true,
    aiLang: "auto",
    aiStyle: "concise"
  };

  function loadJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      if (Array.isArray(fallback)) return Array.isArray(parsed) ? parsed : fallback;
      if (fallback && typeof fallback === "object") {
        return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : fallback;
      }
      return parsed ?? fallback;
    } catch {
      return fallback;
    }
  }

  // Preserve any history/chats created while guest scoped storage was active
  (function restoreGuestStorageIfNeeded() {
    const pairs = [
      ["streamai::guest::history", "streamai_history"],
      ["streamai::guest::saved", "streamai_saved"],
      ["streamai::guest::playlists", "streamai_playlists"],
      ["streamai::guest::chats", "streamai_chats_v2"],
      ["streamai::guest::settings", "streamai_settings"]
    ];
    for (const [guestK, stdK] of pairs) {
      try {
        const gVal = localStorage.getItem(guestK);
        if (gVal && !localStorage.getItem(stdK)) {
          localStorage.setItem(stdK, gVal);
        }
      } catch {}
    }
  })();

  const state = {
    activeTab: "browse",
    category: "trending",
    query: "",
    feedItems: [],
    currentVideo: null,
    playerMode: "direct",
    currentQuality: "360",
    isDualTrack: false,
    captionsOn: false,
    aiBusy: false,
    generalAiBusy: false,
    deferredInstall: null,

    settings: { ...DEFAULT_SETTINGS, ...loadJSON("streamai_settings", {}) },
    history: loadJSON("streamai_history", []),
    saved: loadJSON("streamai_saved", []),
    playlists: loadJSON("streamai_playlists", [
      { id: "pl_favorites", name: "Favorites", videos: [], createdAt: Date.now() }
    ]),
    chats: loadJSON("streamai_chats_v2", {}),

    activePlaylistId: null,
    queue: [],
    queueIndex: -1,
    modalTargetVideo: null
  };

  // Views & Nav Elements
  const browseView = $("browseView");
  const libraryView = $("libraryView");
  const historyView = $("historyView");
  const solverView = $("solverView");
  const guardView = $("guardView");
  const settingsView = $("settingsView");
  const watchView = $("watchView");
  const appNav = $("appNav");
  const backBtn = $("backBtn");
  const brandBtn = $("brandBtn");
  const settingsIconBtn = $("settingsIconBtn");

  // Search & Header
  const searchForm = $("searchForm");
  const searchInput = $("searchInput");
  const clearSearchBtn = $("clearSearchBtn");
  const voiceBtn = $("voiceBtn");
  const photoQuickBtn = $("photoQuickBtn");
  const installBtn = $("installBtn");
  const urlForm = $("urlForm");
  const urlInput = $("urlInput");
  const streamUrlBtn = $("streamUrlBtn");
  const downloadUrlBtn = $("downloadUrlBtn");
  const categoryChips = $("categoryChips");
  const historySection = $("historySection");
  const historyStrip = $("historyStrip");
  const seeAllHistoryBtn = $("seeAllHistoryBtn");
  const feedHeading = $("feedHeading");
  const resultCount = $("resultCount");
  const videoGrid = $("videoGrid");

  // Library & Playlists
  const savedCount = $("savedCount");
  const playlistCount = $("playlistCount");
  const savedTabPane = $("savedTabPane");
  const playlistsTabPane = $("playlistsTabPane");
  const savedGrid = $("savedGrid");
  const playlistsContainer = $("playlistsContainer");
  const createPlaylistTopBtn = $("createPlaylistTopBtn");
  const playlistDetailPane = $("playlistDetailPane");
  const backToPlaylistsBtn = $("backToPlaylistsBtn");
  const activePlaylistName = $("activePlaylistName");
  const playAllPlaylistBtn = $("playAllPlaylistBtn");
  const deletePlaylistBtn = $("deletePlaylistBtn");
  const playlistVideosGrid = $("playlistVideosGrid");

  // History & Chat History
  const watchHistCount = $("watchHistCount");
  const chatHistCount = $("chatHistCount");
  const watchHistPane = $("watchHistPane");
  const chatHistPane = $("chatHistPane");
  const watchHistGrid = $("watchHistGrid");
  const clearWatchHistBtn = $("clearWatchHistBtn");
  const chatHistList = $("chatHistList");
  const clearChatHistBtn = $("clearChatHistBtn");
  const openGeneralAiBtn = $("openGeneralAiBtn");
  const generalAiBox = $("generalAiBox");
  const closeGeneralAiBtn = $("closeGeneralAiBtn");
  const generalAiMessages = $("generalAiMessages");
  const generalAiForm = $("generalAiForm");
  const generalAiInput = $("generalAiInput");
  const generalAiSendBtn = $("generalAiSendBtn");

  // Settings
  const setDefaultQuality = $("setDefaultQuality");
  const setPlayerModeSelect = $("setPlayerMode");
  const setDefaultSpeed = $("setDefaultSpeed");
  const setAutoCaptions = $("setAutoCaptions");
  const setAutoplayNext = $("setAutoplayNext");
  const setAiLang = $("setAiLang");
  const setAiStyle = $("setAiStyle");
  const exportDataBtn = $("exportDataBtn");
  const setClearWatchBtn = $("setClearWatchBtn");
  const setClearChatsBtn = $("setClearChatsBtn");
  const setClearLibraryBtn = $("setClearLibraryBtn");

  // Player
  const playerFrame = $("playerFrame");
  const videoEl = $("videoPlayer");
  const audioEl = $("audioPlayer");
  const captionTrack = $("captionTrack");
  const embedEl = $("embedFallback");
  const playerTapLayer = $("playerTapLayer");
  const playerLoader = $("playerLoader");
  const playerLoaderText = $("playerLoaderText");
  const fastEmbedFallbackBtn = $("fastEmbedFallbackBtn");
  const tutorMarkCanvas = $("tutorMarkCanvas");
  const tutorMarkToolbar = $("tutorMarkToolbar");
  const tutorMarkClearBtn = $("tutorMarkClearBtn");
  const tutorMarkDoneBtn = $("tutorMarkDoneBtn");
  const playerTutorFabWrap = $("playerTutorFabWrap");
  const toggleMarkFrameBtn = $("toggleMarkFrameBtn");
  const holdAskBtn = $("holdAskBtn");
  const tutorListeningBanner = $("tutorListeningBanner");
  const tutorListeningText = $("tutorListeningText");
  const tutorSlideOverlay = $("tutorSlideOverlay");
  const tutorSlideTitle = $("tutorSlideTitle");
  const tutorVoiceMuteBtn = $("tutorVoiceMuteBtn");
  const tutorSlideCloseBtn = $("tutorSlideCloseBtn");
  const tutorBoardCanvas = $("tutorBoardCanvas");
  const tutorCaptionText = $("tutorCaptionText");
  const tutorStepChips = $("tutorStepChips");
  const tutorReplayBtn = $("tutorReplayBtn");
  const tutorResumeVideoBtn = $("tutorResumeVideoBtn");
  const tutorAskForm = $("tutorAskForm");
  const tutorAskInput = $("tutorAskInput");
  const tutorAskSendBtn = $("tutorAskSendBtn");
  const tutorSlideModel = $("tutorSlideModel");
  const tutorVoiceAudio = $("tutorVoiceAudio");
  const customControlsBar = $("customControlsBar");
  const playPauseBtn = $("playPauseBtn");
  const rewBtn = $("rewBtn");
  const fwdBtn = $("fwdBtn");
  const seekSlider = $("seekSlider");
  const timeDisplay = $("timeDisplay");
  const qualitySelect = $("qualitySelect");
  const speedSelect = $("speedSelect");
  const ccBtn = $("ccBtn");
  const pipBtn = $("pipBtn");
  const theaterBtn = $("theaterBtn");
  const modeToggleBtn = $("modeToggleBtn");
  const fsBtn = $("fsBtn");

  // Watch Details & Queue
  const watchTitle = $("watchTitle");
  const streamModeBadge = $("streamModeBadge");
  const watchChannel = $("watchChannel");
  const watchStats = $("watchStats");
  const watchDownloadBtn = $("watchDownloadBtn");
  const saveVideoBtn = $("saveVideoBtn");
  const addPlaylistBtn = $("addPlaylistBtn");
  const toggleDescBtn = $("toggleDescBtn");
  const descPanel = $("descPanel");
  const chaptersList = $("chaptersList");
  const watchDesc = $("watchDesc");
  const playlistQueueBox = $("playlistQueueBox");
  const queueHeading = $("queueHeading");
  const exitQueueBtn = $("exitQueueBtn");
  const queueList = $("queueList");
  const relatedList = $("relatedList");

  // Watch AI Panel
  const aiContextStatus = $("aiContextStatus");
  const aiTimePill = $("aiTimePill");
  const clearAiBtn = $("clearAiBtn");
  const aiQuickPrompts = $("aiQuickPrompts");
  const aiMessages = $("aiMessages");
  const aiForm = $("aiForm");
  const aiInput = $("aiInput");
  const aiSendBtn = $("aiSendBtn");

  // Modal & Toast
  const playlistModal = $("playlistModal");
  const closePlaylistModalBtn = $("closePlaylistModalBtn");
  const modalPlaylistList = $("modalPlaylistList");
  const newPlaylistForm = $("newPlaylistForm");
  const newPlaylistInput = $("newPlaylistInput");
  const downloadModal = $("downloadModal");
  const closeDownloadModalBtn = $("closeDownloadModalBtn");
  const downloadModalTitle = $("downloadModalTitle");
  const downloadOptionsList = $("downloadOptionsList");
  // Guard Cam elements
  const guardAuthCard = $("guardAuthCard");
  const guardAuthForm = $("guardAuthForm");
  const guardUsernameInput = $("guardUsernameInput");
  const guardPasswordInput = $("guardPasswordInput");
  const guardLoginBtn = $("guardLoginBtn");
  const guardRegisterBtn = $("guardRegisterBtn");
  const guardDashboard = $("guardDashboard");
  const guardActiveUser = $("guardActiveUser");
  const guardRefreshBtn = $("guardRefreshBtn");
  const guardLogoutBtn = $("guardLogoutBtn");
  const guardStatusBadge = $("guardStatusBadge");
  const guardVideo = $("guardVideo");
  const guardOverlayCanvas = $("guardOverlayCanvas");
  const guardCaptureCanvas = $("guardCaptureCanvas");
  const guardStatusText = $("guardStatusText");
  const guardCameraSelect = $("guardCameraSelect");
  const guardConfSelect = $("guardConfSelect");
  const guardCooldownSelect = $("guardCooldownSelect");
  const guardPinInput = $("guardPinInput");
  const guardStartBtn = $("guardStartBtn");
  const guardBlackModeBtn = $("guardBlackModeBtn");
  const guardTestCaptureBtn = $("guardTestCaptureBtn");
  const guardCapCount = $("guardCapCount");
  const guardAutoRefreshToggle = $("guardAutoRefreshToggle");
  const guardClearAllBtn = $("guardClearAllBtn");
  const guardGalleryGrid = $("guardGalleryGrid");
  const blackGuardOverlay = $("blackGuardOverlay");
  const blackGuardHint = $("blackGuardHint");
  const blackGuardPinBox = $("blackGuardPinBox");
  const blackGuardPinVerifyInput = $("blackGuardPinVerifyInput");
  const blackGuardPinSubmitBtn = $("blackGuardPinSubmitBtn");
  const blackGuardPinCancelBtn = $("blackGuardPinCancelBtn");
  const guardImageModal = $("guardImageModal");
  const guardImgModalTitle = $("guardImgModalTitle");
  const closeGuardImgModalBtn = $("closeGuardImgModalBtn");
  const guardImgModalPreview = $("guardImgModalPreview");
  const guardImgModalMeta = $("guardImgModalMeta");
  const guardImgModalDownload = $("guardImgModalDownload");
  // Photo Question Solver elements
  const solverCameraInput = $("solverCameraInput");
  const solverFileInput = $("solverFileInput");
  const solverPreviewWrap = $("solverPreviewWrap");
  const solverPreviewImg = $("solverPreviewImg");
  const solverClearImgBtn = $("solverClearImgBtn");
  const solverForm = $("solverForm");
  const solverNoteInput = $("solverNoteInput");
  const solverSubmitBtn = $("solverSubmitBtn");
  const solverResultsArea = $("solverResultsArea");
  const solverCopyBtn = $("solverCopyBtn");
  const solverDetectedQ = $("solverDetectedQ");
  const solverAnswerBody = $("solverAnswerBody");
  const solverModelTag = $("solverModelTag");
  const solverDoubtMessages = $("solverDoubtMessages");
  const solverDoubtForm = $("solverDoubtForm");
  const solverDoubtInput = $("solverDoubtInput");
  const solverDoubtSendBtn = $("solverDoubtSendBtn");
  const solverYtForm = $("solverYtForm");
  const solverYtQueryInput = $("solverYtQueryInput");
  const solverYtReSearchBtn = $("solverYtReSearchBtn");
  const solverVideoGrid = $("solverVideoGrid");
  const solverModeTabs = $("solverModeTabs");
  const solverYtCountBadge = $("solverYtCountBadge");
  const solverTeacherCard = $("solverTeacherCard");
  const solverAnswerCard = $("solverAnswerCard");
  const solverYtCard = $("solverYtCard");
  const solverTeacherFrame = $("solverTeacherFrame");
  const solverTeacherAvatarPill = $("solverTeacherAvatarPill");
  const solverTeacherTitle = $("solverTeacherTitle");
  const solverTeacherSpeedSelect = $("solverTeacherSpeedSelect");
  const solverTeacherCanvas = $("solverTeacherCanvas");
  const solverTeacherMarkCanvas = $("solverTeacherMarkCanvas");
  const solverTeacherListenBanner = $("solverTeacherListenBanner");
  const solverTeacherListenText = $("solverTeacherListenText");
  const solverTeacherCaption = $("solverTeacherCaption");
  const solverTeacherPlayBtn = $("solverTeacherPlayBtn");
  const solverTeacherPrevBtn = $("solverTeacherPrevBtn");
  const solverTeacherNextBtn = $("solverTeacherNextBtn");
  const solverTeacherProgressBar = $("solverTeacherProgressBar");
  const solverTeacherMarkBtn = $("solverTeacherMarkBtn");
  const solverTeacherHoldBtn = $("solverTeacherHoldBtn");
  const solverTeacherMuteBtn = $("solverTeacherMuteBtn");
  const solverTeacherFsBtn = $("solverTeacherFsBtn");
  const solverTeacherStepsRow = $("solverTeacherStepsRow");
  const solverTeacherAudio = $("solverTeacherAudio");
  const solverQuickDoubts = $("solverQuickDoubts");
  const solverTeacherDoubtForm = $("solverTeacherDoubtForm");
  const solverTeacherDoubtInput = $("solverTeacherDoubtInput");
  const solverTeacherDoubtBtn = $("solverTeacherDoubtBtn");
  const toastEl = $("toast");

  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.remove("hidden");
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => toastEl.classList.add("hidden"), 2500);
  }

  function persist(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {}
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatTime(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    const pad = (n) => String(n).padStart(2, "0");
    return h > 0 ? `${h}:${pad(m)}:${pad(r)}` : `${pad(m)}:${pad(r)}`;
  }

  function formatAgo(ts) {
    if (!ts) return "";
    const diff = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (diff < 60) return "just now";
    if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
    if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
    return `${Math.floor(diff / 86400)}d ago`;
  }

  function parseTimeToSec(ts) {
    const parts = ts.split(":").map(Number);
    if (parts.some(Number.isNaN)) return 0;
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    return 0;
  }

  function formatReadableMath(raw) {
    let s = String(raw || "");
    s = s.replace(/\\text\{([^}]*)\}/g, "$1")
         .replace(/\\mathrm\{([^}]*)\}/g, "$1")
         .replace(/\\mathbf\{([^}]*)\}/g, "$1");
    for (let i = 0; i < 3; i++) {
      s = s.replace(/\\(?:d|t)?frac\{([^{}]+)\}\{([^{}]+)\}/g, (_, a, b) => {
        const cleanA = /^[a-zA-Z0-9π]+$/.test(a.trim()) ? a.trim() : `(${a.trim()})`;
        const cleanB = /^[a-zA-Z0-9π]+$/.test(b.trim()) ? b.trim() : `(${b.trim()})`;
        return `${cleanA}/${cleanB}`;
      });
    }
    s = s.replace(/\\sqrt\{([^{}]+)\}/g, "√($1)")
         .replace(/\\sqrt\s+([a-zA-Z0-9]+)/g, "√$1")
         .replace(/\\times/g, " × ")
         .replace(/\\cdot/g, " · ")
         .replace(/\\div/g, " ÷ ")
         .replace(/\\pm/g, "±")
         .replace(/\\approx/g, " ≈ ")
         .replace(/\\neq/g, " ≠ ")
         .replace(/\\leq/g, " ≤ ")
         .replace(/\\geq/g, " ≥ ")
         .replace(/\\(?:Rightarrow|implies)/g, " ⇒ ")
         .replace(/\\(?:rightarrow|to)/g, " → ")
         .replace(/\\pi\b/g, "π")
         .replace(/\\theta\b/g, "θ")
         .replace(/\\alpha\b/g, "α")
         .replace(/\\beta\b/g, "β")
         .replace(/\\degree\b/g, "°")
         .replace(/\\left|\\right/g, "")
         .replace(/\^\{?2\}?(?![0-9])/g, "²")
         .replace(/\^\{?3\}?(?![0-9])/g, "³")
         .replace(/\\\[|\\\]|\\\(|\\\)/g, "");
    s = s.replace(/\$\$([\s\S]+?)\$\$/g, (_, inner) => `\n@@MATHBLOCK@@${inner.trim()}@@ENDMATH@@\n`);
    s = s.replace(/\$([^$\n]+?)\$/g, "$1");
    return s;
  }

  function renderInlineMd(escapedLine) {
    let out = escapedLine;
    out = out.replace(/`([^`]+)`/g, "<code>$1</code>");
    out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    out = out.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>");
    out = out.replace(/\[?(\b\d{1,2}:\d{2}(?::\d{2})?\b)\]?/g, (match, ts) => {
      return `<button type="button" class="ts-link" data-seek="${ts}">${ts}</button>`;
    });
    return out;
  }

  function renderSafeMarkdown(text) {
    const prepped = formatReadableMath(text);
    const lines = prepped.split(/\r?\n/);
    let html = "";
    let listType = "";
    let inCode = false;
    let codeBuf = [];
    let inFinalSection = false;

    const closeList = () => {
      if (listType) {
        html += listType === "ol" ? "</ol>" : "</ul>";
        listType = "";
      }
    };

    for (const rawLine of lines) {
      const trimmed = rawLine.trim();

      if (/^```/.test(trimmed)) {
        closeList();
        if (!inCode) {
          inCode = true;
          codeBuf = [];
        } else {
          html += `<pre class="md-pre"><code>${escapeHtml(codeBuf.join("\n"))}</code></pre>`;
          inCode = false;
          codeBuf = [];
        }
        continue;
      }
      if (inCode) {
        codeBuf.push(rawLine);
        continue;
      }

      if (trimmed.startsWith("@@MATHBLOCK@@") && trimmed.endsWith("@@ENDMATH@@")) {
        closeList();
        const expr = trimmed.slice(13, -11).trim();
        html += `<div class="md-math-block">${renderInlineMd(escapeHtml(expr))}</div>`;
        continue;
      }

      const mHead = trimmed.match(/^(#{1,4})\s+(.+)$/);
      if (mHead) {
        closeList();
        const headingText = mHead[2].trim();
        inFinalSection = /final\s*answer|^answer\b/i.test(headingText.replace(/[*`_]/g, ""));
        const tag = mHead[1].length <= 2 ? "h3" : "h4";
        html += `<${tag} class="md-h${inFinalSection ? " md-h-final" : ""}">${renderInlineMd(escapeHtml(headingText))}</${tag}>`;
        continue;
      }

      if (/^>\s+/.test(trimmed)) {
        closeList();
        html += `<blockquote class="md-quote">${renderInlineMd(escapeHtml(trimmed.replace(/^>\s+/, "")))}</blockquote>`;
        continue;
      }

      if (/^[-*•]\s+/.test(trimmed)) {
        if (listType !== "ul") {
          closeList();
          html += "<ul>";
          listType = "ul";
        }
        html += `<li>${renderInlineMd(escapeHtml(trimmed.replace(/^[-*•]\s+/, "")))}</li>`;
        continue;
      }

      if (/^\d+[.)]\s+/.test(trimmed)) {
        if (listType !== "ol") {
          closeList();
          html += "<ol>";
          listType = "ol";
        }
        html += `<li>${renderInlineMd(escapeHtml(trimmed.replace(/^\d+[.)]\s+/, "")))}</li>`;
        continue;
      }

      closeList();
      if (!trimmed) {
        inFinalSection = false;
        continue;
      }

      const inline = renderInlineMd(escapeHtml(trimmed));
      if (inFinalSection || /^(?:\*\*)?\s*final\s*answer\s*[:\-]/i.test(trimmed)) {
        html += `<div class="md-final-answer">${inline}</div>`;
      } else {
        html += `<p>${inline}</p>`;
      }
    }

    closeList();
    if (inCode && codeBuf.length) {
      html += `<pre class="md-pre"><code>${escapeHtml(codeBuf.join("\n"))}</code></pre>`;
    }
    return html || `<p>${escapeHtml(text)}</p>`;
  }

  // Service Worker & PWA Install
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  }
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    state.deferredInstall = e;
    installBtn.classList.remove("hidden");
  });
  installBtn.addEventListener("click", async () => {
    if (!state.deferredInstall) return;
    state.deferredInstall.prompt();
    await state.deferredInstall.userChoice;
    state.deferredInstall = null;
    installBtn.classList.add("hidden");
  });

  // Voice Search
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (SpeechRec) {
    voiceBtn.classList.remove("hidden");
    const rec = new SpeechRec();
    rec.lang = "en-IN";
    rec.interimResults = false;
    voiceBtn.addEventListener("click", () => {
      voiceBtn.classList.add("listening");
      rec.start();
    });
    rec.onresult = (e) => {
      const text = e.results?.[0]?.[0]?.transcript || "";
      if (text) {
        searchInput.value = text;
        clearSearchBtn.classList.remove("hidden");
        performSearch(text);
      }
    };
    rec.onend = () => voiceBtn.classList.remove("listening");
    rec.onerror = () => voiceBtn.classList.remove("listening");
  }

  // Tab Navigation
  function switchTab(tabName, pushHash = true) {
    state.activeTab = tabName;
    browseView.classList.toggle("hidden", tabName !== "browse");
    libraryView.classList.toggle("hidden", tabName !== "library");
    historyView.classList.toggle("hidden", tabName !== "history");
    solverView.classList.toggle("hidden", tabName !== "solver");
    guardView.classList.toggle("hidden", tabName !== "guard");
    settingsView.classList.toggle("hidden", tabName !== "settings");
    watchView.classList.toggle("hidden", tabName !== "watch");

    document.querySelectorAll(".nav-tab").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.tab === tabName);
    });
    backBtn.classList.toggle("hidden", tabName !== "watch");

    if (tabName !== "watch") {
      pauseMedia();
      if (pushHash && location.hash) history.pushState(null, "", "/");
    }
    if (tabName !== "solver" && typeof stopSolverTeacher === "function") {
      stopSolverTeacher();
    }
    if (tabName === "library") renderLibraryView();
    if (tabName === "history") renderHistoryView();
    if (tabName === "guard") initGuardView();
    if (tabName === "settings") syncSettingsUI();
  }

  appNav.addEventListener("click", (e) => {
    const btn = e.target.closest(".nav-tab");
    if (btn) switchTab(btn.dataset.tab);
  });
  backBtn.addEventListener("click", () => switchTab("browse"));
  brandBtn.addEventListener("click", (e) => {
    e.preventDefault();
    switchTab("browse");
  });
  settingsIconBtn.addEventListener("click", () => switchTab("settings"));
  seeAllHistoryBtn.addEventListener("click", () => switchTab("history"));

  window.addEventListener("hashchange", () => {
    const m = location.hash.match(/^#watch=([A-Za-z0-9_-]{6,20})$/);
    if (m) {
      const vid = m[1];
      if (!state.currentVideo || state.currentVideo.id !== vid) {
        openVideo({ id: vid, title: "Loading video...", channel: "", thumbnail: `https://i.ytimg.com/vi/${vid}/hqdefault.jpg` }, false);
      }
    } else if (state.activeTab === "watch") {
      switchTab("browse", false);
    }
  });

  // Saved Videos & Playlists Helpers
  function isVideoSaved(videoId) {
    return state.saved.some((v) => v.id === videoId);
  }

  function toggleSaveVideo(video) {
    if (!video || !video.id) return;
    if (isVideoSaved(video.id)) {
      state.saved = state.saved.filter((v) => v.id !== video.id);
      showToast("Removed from Saved Videos");
    } else {
      state.saved.unshift({
        id: video.id,
        title: video.title,
        channel: video.channel || "YouTube",
        thumbnail: video.thumbnail || `https://i.ytimg.com/vi/${video.id}/hqdefault.jpg`,
        duration: video.duration || video.duration_str || "",
        views: video.views || "",
        savedAt: Date.now()
      });
      showToast("Video saved!");
    }
    persist("streamai_saved", state.saved);
    updateSaveButtonUI();
    if (state.activeTab === "browse") renderVideoGrid(state.feedItems);
    if (state.activeTab === "library") renderLibraryView();
  }

  function updateSaveButtonUI() {
    if (!state.currentVideo) return;
    const saved = isVideoSaved(state.currentVideo.id);
    saveVideoBtn.textContent = saved ? "Saved ✓" : "Save Video";
    saveVideoBtn.classList.toggle("saved", saved);
  }

  // Playlist Modal
  function openPlaylistModal(video) {
    state.modalTargetVideo = {
      id: video.id,
      title: video.title,
      channel: video.channel || "YouTube",
      thumbnail: video.thumbnail || `https://i.ytimg.com/vi/${video.id}/hqdefault.jpg`,
      duration: video.duration || video.duration_str || "",
      views: video.views || ""
    };
    renderPlaylistModalList();
    playlistModal.classList.remove("hidden");
  }

  function renderPlaylistModalList() {
    if (!state.modalTargetVideo) {
      modalPlaylistList.classList.add("hidden");
      modalPlaylistList.innerHTML = "";
      return;
    }
    modalPlaylistList.classList.remove("hidden");
    const vid = state.modalTargetVideo.id;
    modalPlaylistList.innerHTML = state.playlists
      .map((pl) => {
        const checked = pl.videos.some((v) => v.id === vid);
        return `
          <div class="modal-pl-row">
            <label>
              <input type="checkbox" data-plid="${escapeHtml(pl.id)}" ${checked ? "checked" : ""} />
              <span>${escapeHtml(pl.name)}</span>
            </label>
            <span class="muted-meta">${pl.videos.length}</span>
          </div>`;
      })
      .join("");
  }

  modalPlaylistList.addEventListener("change", (e) => {
    const cb = e.target.closest("input[type=checkbox]");
    if (!cb || !state.modalTargetVideo) return;
    const pl = state.playlists.find((p) => p.id === cb.dataset.plid);
    if (!pl) return;
    if (cb.checked) {
      if (!pl.videos.some((v) => v.id === state.modalTargetVideo.id)) {
        pl.videos.push(state.modalTargetVideo);
        showToast(`Added to "${pl.name}"`);
      }
    } else {
      pl.videos = pl.videos.filter((v) => v.id !== state.modalTargetVideo.id);
      showToast(`Removed from "${pl.name}"`);
    }
    persist("streamai_playlists", state.playlists);
    renderPlaylistModalList();
    if (state.activeTab === "library") renderLibraryView();
  });

  newPlaylistForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const name = newPlaylistInput.value.trim();
    if (!name) return;
    const pl = {
      id: "pl_" + Date.now(),
      name,
      videos: state.modalTargetVideo ? [state.modalTargetVideo] : [],
      createdAt: Date.now()
    };
    state.playlists.push(pl);
    persist("streamai_playlists", state.playlists);
    newPlaylistInput.value = "";
    renderPlaylistModalList();
    showToast(`Playlist "${name}" created`);
    if (state.activeTab === "library") renderLibraryView();
  });

  closePlaylistModalBtn.addEventListener("click", () => playlistModal.classList.add("hidden"));
  playlistModal.addEventListener("click", (e) => {
    if (e.target === playlistModal) playlistModal.classList.add("hidden");
  });

  // Card Rendering Helper
  function buildVideoCardsHTML(items, opts = {}) {
    if (!items || !items.length) {
      return `<p class="muted-meta">${escapeHtml(opts.emptyMsg || "No videos found.")}</p>`;
    }
    return items
      .map((v) => {
        const saved = isVideoSaved(v.id);
        const dur = v.duration || v.duration_str || "";
        return `
        <article class="video-card" data-id="${escapeHtml(v.id)}">
          <div class="thumb-wrap">
            <img src="${escapeHtml(v.thumbnail || `https://i.ytimg.com/vi/${v.id}/hqdefault.jpg`)}" alt="${escapeHtml(v.title)}" loading="lazy" />
            ${dur ? `<span class="duration-pill">${escapeHtml(dur)}</span>` : ""}
          </div>
          <div class="card-body">
            <div class="card-title">${escapeHtml(v.title)}</div>
            <div class="card-channel">${escapeHtml(v.channel)}</div>
            <div class="card-meta">${escapeHtml([v.views, v.published, v.watchedAt ? formatAgo(v.watchedAt) : ""].filter(Boolean).join(" • "))}</div>
            <div class="card-actions">
              <button type="button" class="card-mini-btn js-save ${saved ? "saved" : ""}" data-id="${escapeHtml(v.id)}">${saved ? "Saved ✓" : "Save"}</button>
              <button type="button" class="card-mini-btn js-pl" data-id="${escapeHtml(v.id)}">+ Playlist</button>
              ${opts.removable ? `<button type="button" class="card-mini-btn danger-text js-remove" data-id="${escapeHtml(v.id)}">Remove</button>` : ""}
            </div>
          </div>
        </article>`;
      })
      .join("");
  }

  const _prefetchedIds = new Set();
  function prefetchVideos(ids) {
    const fresh = [];
    for (const id of ids || []) {
      if (!id || String(id).startsWith("u_") || _prefetchedIds.has(id)) continue;
      _prefetchedIds.add(id);
      fresh.push(id);
      if (fresh.length >= 3) break;
    }
    if (!fresh.length) return;
    fetch(`/api/prefetch?ids=${encodeURIComponent(fresh.join(","))}`, { priority: "low" }).catch(() => {});
  }

  function wireCardGridEvents(container, getItems, onRemove) {
    container.addEventListener("pointerdown", (e) => {
      if (e.target.closest(".js-save, .js-pl, .js-remove")) return;
      const card = e.target.closest(".video-card");
      if (card?.dataset?.id) prefetchVideos([card.dataset.id]);
    }, { passive: true });
    container.addEventListener("click", (e) => {
      const saveBtn = e.target.closest(".js-save");
      if (saveBtn) {
        e.stopPropagation();
        const item = getItems().find((v) => v.id === saveBtn.dataset.id);
        if (item) toggleSaveVideo(item);
        return;
      }
      const plBtn = e.target.closest(".js-pl");
      if (plBtn) {
        e.stopPropagation();
        const item = getItems().find((v) => v.id === plBtn.dataset.id);
        if (item) openPlaylistModal(item);
        return;
      }
      const remBtn = e.target.closest(".js-remove");
      if (remBtn && onRemove) {
        e.stopPropagation();
        onRemove(remBtn.dataset.id);
        return;
      }
      const card = e.target.closest(".video-card");
      if (card) {
        const item = getItems().find((v) => v.id === card.dataset.id);
        if (item) openVideo(item);
      }
    });
  }

  wireCardGridEvents(videoGrid, () => state.feedItems);
  wireCardGridEvents(savedGrid, () => state.saved, (id) => toggleSaveVideo({ id }));
  wireCardGridEvents(watchHistGrid, () => state.history, (id) => {
    state.history = state.history.filter((h) => h.id !== id);
    persist("streamai_history", state.history);
    renderHomeHistoryStrip();
    renderHistoryView();
  });
  wireCardGridEvents(playlistVideosGrid, () => {
    const pl = state.playlists.find((p) => p.id === state.activePlaylistId);
    return pl ? pl.videos : [];
  }, (id) => {
    const pl = state.playlists.find((p) => p.id === state.activePlaylistId);
    if (!pl) return;
    pl.videos = pl.videos.filter((v) => v.id !== id);
    persist("streamai_playlists", state.playlists);
    renderPlaylistDetail(pl.id);
  });

  // Home History Strip
  function saveWatchHistory(item, lastPos = 0) {
    const existing = state.history.find((h) => h.id === item.id);
    const clean = {
      id: item.id,
      title: item.title || existing?.title || "YouTube Video",
      channel: item.channel || existing?.channel || "YouTube",
      thumbnail: item.thumbnail || existing?.thumbnail || `https://i.ytimg.com/vi/${item.id}/hqdefault.jpg`,
      duration: item.duration_str || item.duration || existing?.duration || "",
      views: item.views || existing?.views || "",
      watchedAt: Date.now(),
      lastPos: Math.floor(lastPos || existing?.lastPos || 0)
    };
    state.history = [clean, ...state.history.filter((h) => h.id !== clean.id)].slice(0, 60);
    persist("streamai_history", state.history);
    renderHomeHistoryStrip();
  }

  function renderHomeHistoryStrip() {
    if (!state.history.length) {
      historySection.classList.add("hidden");
      return;
    }
    historySection.classList.remove("hidden");
    historyStrip.innerHTML = state.history
      .slice(0, 12)
      .map(
        (h) => `
      <div class="history-card" data-id="${escapeHtml(h.id)}">
        <img src="${escapeHtml(h.thumbnail)}" alt="" loading="lazy" />
        <div class="history-card-title">${escapeHtml(h.title)}</div>
      </div>`
      )
      .join("");
  }

  historyStrip.addEventListener("pointerdown", (e) => {
    const card = e.target.closest(".history-card");
    if (card?.dataset?.id) prefetchVideos([card.dataset.id]);
  }, { passive: true });

  historyStrip.addEventListener("click", (e) => {
    const card = e.target.closest(".history-card");
    if (!card) return;
    const item = state.history.find((h) => h.id === card.dataset.id);
    if (item) openVideo(item);
  });

  // Skeleton & Feed
  function renderSkeletons(count = 8) {
    videoGrid.innerHTML = Array.from({ length: count })
      .map(
        () => `
      <div class="skeleton-card">
        <div class="skeleton-thumb"></div>
        <div class="skeleton-line"></div>
        <div class="skeleton-line short"></div>
      </div>`
      )
      .join("");
  }

  function renderVideoGrid(items) {
    state.feedItems = items || [];
    resultCount.textContent = items.length ? `${items.length} videos` : "";
    videoGrid.innerHTML = buildVideoCardsHTML(items, { emptyMsg: "No videos found. Try another search." });
    prefetchVideos(state.feedItems.slice(0, 2).map((v) => v.id));
  }

  async function loadTrending(cat) {
    state.category = cat;
    feedHeading.textContent = cat.charAt(0).toUpperCase() + cat.slice(1) + " Videos";
    resultCount.textContent = "";
    renderSkeletons(8);
    try {
      const res = await fetch(`/api/trending?cat=${encodeURIComponent(cat)}`);
      const data = await res.json();
      renderVideoGrid(data.results || []);
    } catch {
      videoGrid.innerHTML = `<p class="muted-meta">Failed to load videos. Check connection.</p>`;
    }
  }

  async function performSearch(query) {
    const q = query.trim();
    if (!q) return;
    if (/^https?:\/\//i.test(q)) {
      return openVideoByUrl(q, false);
    }
    state.query = q;
    if (state.activeTab !== "browse") switchTab("browse");
    document.querySelectorAll(".chip").forEach((c) => c.classList.remove("active"));
    feedHeading.textContent = `Results for "${q}"`;
    resultCount.textContent = "";
    renderSkeletons(8);
    try {
      const res = await fetch(`/api/search?web=1&q=${encodeURIComponent(q)}`);
      const data = await res.json();
      renderVideoGrid(data.results || []);
    } catch {
      videoGrid.innerHTML = `<p class="muted-meta">Search failed. Please retry.</p>`;
    }
  }

  async function openVideoByUrl(rawUrl, openDownloadAfter = false) {
    const clean = (rawUrl || "").trim();
    if (!/^https?:\/\//i.test(clean)) {
      showToast("Valid http:// ya https:// video URL daalein");
      return;
    }
    streamUrlBtn.disabled = true;
    downloadUrlBtn.disabled = true;
    streamUrlBtn.textContent = "Loading...";
    try {
      const res = await fetch(`/api/open-url?url=${encodeURIComponent(clean)}`);
      const details = await res.json();
      if (!res.ok || details.error) {
        throw new Error(details.error || "Video URL load nahi ho paya");
      }
      await openVideo(details, true, { prefetchedDetails: details });
      if (openDownloadAfter) {
        openDownloadModal(details);
      }
    } catch (err) {
      showToast(err.message || "URL extract failed");
    } finally {
      streamUrlBtn.disabled = false;
      downloadUrlBtn.disabled = false;
      streamUrlBtn.textContent = "Stream";
    }
  }

  urlForm.addEventListener("submit", (e) => {
    e.preventDefault();
    openVideoByUrl(urlInput.value, false);
  });
  downloadUrlBtn.addEventListener("click", () => {
    openVideoByUrl(urlInput.value, true);
  });

  searchForm.addEventListener("submit", (e) => {
    e.preventDefault();
    performSearch(searchInput.value);
  });
  searchInput.addEventListener("input", () => clearSearchBtn.classList.toggle("hidden", !searchInput.value));
  clearSearchBtn.addEventListener("click", () => {
    searchInput.value = "";
    clearSearchBtn.classList.add("hidden");
    searchInput.focus();
  });
  categoryChips.addEventListener("click", (e) => {
    const chip = e.target.closest(".chip");
    if (!chip) return;
    document.querySelectorAll(".chip").forEach((c) => c.classList.remove("active"));
    chip.classList.add("active");
    loadTrending(chip.dataset.cat);
  });

  // Library (Saved & Playlists) View
  document.querySelectorAll("[data-libtab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("[data-libtab]").forEach((b) => b.classList.toggle("active", b === btn));
      const isSaved = btn.dataset.libtab === "saved";
      savedTabPane.classList.toggle("hidden", !isSaved);
      playlistsTabPane.classList.toggle("hidden", isSaved);
      if (!isSaved) {
        state.activePlaylistId = null;
        playlistDetailPane.classList.add("hidden");
        playlistsContainer.classList.remove("hidden");
      }
    });
  });

  function renderLibraryView() {
    savedCount.textContent = state.saved.length;
    playlistCount.textContent = state.playlists.length;
    savedGrid.innerHTML = buildVideoCardsHTML(state.saved, {
      emptyMsg: "Koi saved video nahi hai. Kisi bhi video par 'Save' dabayein!",
      removable: true
    });

    playlistsContainer.innerHTML = state.playlists
      .map((pl) => {
        const cover = pl.videos[0]?.thumbnail;
        return `
        <div class="playlist-card" data-plid="${escapeHtml(pl.id)}">
          <div class="playlist-cover">
            ${cover ? `<img src="${escapeHtml(cover)}" alt="" loading="lazy" />` : `<span>Empty Playlist</span>`}
            <span class="playlist-count-badge">${pl.videos.length} videos</span>
          </div>
          <div class="playlist-meta">
            <h3>${escapeHtml(pl.name)}</h3>
            <p class="muted-meta">Tap to open</p>
          </div>
        </div>`;
      })
      .join("");
  }

  playlistsContainer.addEventListener("click", (e) => {
    const card = e.target.closest(".playlist-card");
    if (card) renderPlaylistDetail(card.dataset.plid);
  });

  function renderPlaylistDetail(plId) {
    const pl = state.playlists.find((p) => p.id === plId);
    if (!pl) return;
    state.activePlaylistId = plId;
    playlistsContainer.classList.add("hidden");
    playlistDetailPane.classList.remove("hidden");
    activePlaylistName.textContent = `${pl.name} (${pl.videos.length})`;
    deletePlaylistBtn.classList.toggle("hidden", pl.id === "pl_favorites");
    playlistVideosGrid.innerHTML = buildVideoCardsHTML(pl.videos, {
      emptyMsg: "Is playlist me abhi koi video nahi hai.",
      removable: true
    });
  }

  backToPlaylistsBtn.addEventListener("click", () => {
    state.activePlaylistId = null;
    playlistDetailPane.classList.add("hidden");
    playlistsContainer.classList.remove("hidden");
    renderLibraryView();
  });

  createPlaylistTopBtn.addEventListener("click", () => {
    state.modalTargetVideo = null;
    renderPlaylistModalList();
    playlistModal.classList.remove("hidden");
    newPlaylistInput.focus();
  });

  playAllPlaylistBtn.addEventListener("click", () => {
    const pl = state.playlists.find((p) => p.id === state.activePlaylistId);
    if (!pl || !pl.videos.length) {
      showToast("Playlist khali hai!");
      return;
    }
    state.queue = [...pl.videos];
    state.queueIndex = 0;
    queueHeading.textContent = `Playlist: ${pl.name}`;
    openVideo(state.queue[0], true, { fromQueue: true });
  });

  deletePlaylistBtn.addEventListener("click", () => {
    if (!state.activePlaylistId || state.activePlaylistId === "pl_favorites") return;
    state.playlists = state.playlists.filter((p) => p.id !== state.activePlaylistId);
    persist("streamai_playlists", state.playlists);
    backToPlaylistsBtn.click();
    showToast("Playlist deleted");
  });

  // Watch & AI Chat History View
  document.querySelectorAll("[data-histtab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("[data-histtab]").forEach((b) => b.classList.toggle("active", b === btn));
      const isWatch = btn.dataset.histtab === "watch";
      watchHistPane.classList.toggle("hidden", !isWatch);
      chatHistPane.classList.toggle("hidden", isWatch);
    });
  });

  function renderHistoryView() {
    watchHistCount.textContent = state.history.length;
    const chatEntries = Object.values(state.chats).filter((c) => c.messages && c.messages.length > 1);
    chatHistCount.textContent = chatEntries.length;

    watchHistGrid.innerHTML = buildVideoCardsHTML(state.history, {
      emptyMsg: "Abhi tak koi watch history nahi hai.",
      removable: true
    });

    chatEntries.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    if (!chatEntries.length) {
      chatHistList.innerHTML = `<p class="muted-meta">Abhi tak koi AI chat history save nahi hui hai. Kisi video ke neeche AI se poochein ya General AI Chat kholein!</p>`;
    } else {
      chatHistList.innerHTML = chatEntries
        .map((c) => {
          const last = c.messages[c.messages.length - 1];
          const isGeneral = c.videoId === "__general__";
          return `
          <div class="chat-hist-card" data-vid="${escapeHtml(c.videoId)}">
            <div class="chat-hist-left">
              ${isGeneral ? `<div class="ai-sparkle" style="width:64px;height:44px;">&#10024;</div>` : `<img class="chat-hist-thumb" src="${escapeHtml(c.thumbnail || `https://i.ytimg.com/vi/${c.videoId}/hqdefault.jpg`)}" alt="" />`}
              <div class="chat-hist-info">
                <div class="chat-hist-title">${escapeHtml(c.title || "General AI Chat")}</div>
                <div class="chat-hist-preview">${escapeHtml((last?.content || "").slice(0, 120))}</div>
                <div class="chat-hist-meta">${c.messages.length} messages • ${formatAgo(c.updatedAt)}</div>
              </div>
            </div>
            <button type="button" class="text-btn danger-text js-del-chat" data-vid="${escapeHtml(c.videoId)}">Delete</button>
          </div>`;
        })
        .join("");
    }
  }

  chatHistList.addEventListener("click", (e) => {
    const delBtn = e.target.closest(".js-del-chat");
    if (delBtn) {
      e.stopPropagation();
      delete state.chats[delBtn.dataset.vid];
      persist("streamai_chats_v2", state.chats);
      renderHistoryView();
      return;
    }
    const card = e.target.closest(".chat-hist-card");
    if (!card) return;
    const vid = card.dataset.vid;
    if (vid === "__general__") {
      openGeneralAiDrawer();
      return;
    }
    const chat = state.chats[vid];
    openVideo({
      id: vid,
      title: chat?.title || "Saved Video Chat",
      channel: chat?.channel || "",
      thumbnail: chat?.thumbnail || `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`
    });
  });

  clearWatchHistBtn.addEventListener("click", () => {
    state.history = [];
    persist("streamai_history", state.history);
    renderHomeHistoryStrip();
    renderHistoryView();
    showToast("Watch history cleared");
  });

  clearChatHistBtn.addEventListener("click", () => {
    state.chats = {};
    persist("streamai_chats_v2", state.chats);
    renderHistoryView();
    showToast("AI chat history cleared");
  });

  // General AI Drawer in Chat History
  function openGeneralAiDrawer() {
    generalAiBox.classList.remove("hidden");
    if (!state.chats["__general__"]) {
      state.chats["__general__"] = {
        videoId: "__general__",
        title: "General AI Assistant",
        channel: "StreamAI",
        thumbnail: "",
        updatedAt: Date.now(),
        messages: [
          {
            role: "assistant",
            content: "Namaste! Main **StreamAI General Assistant** hoon. Coding, study, GK, Hindi/Hinglish — kuch bhi poochiye!"
          }
        ]
      };
    }
    renderAiBoxMessages(generalAiMessages, "__general__");
  }
  openGeneralAiBtn.addEventListener("click", openGeneralAiDrawer);
  closeGeneralAiBtn.addEventListener("click", () => generalAiBox.classList.add("hidden"));

  generalAiForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const q = generalAiInput.value.trim();
    if (!q || state.generalAiBusy) return;
    generalAiInput.value = "";
    openGeneralAiDrawer();
    await sendAiRequest("__general__", q, 0, null, generalAiMessages, generalAiSendBtn, "general");
  });

  // Settings View
  function syncSettingsUI() {
    setDefaultQuality.value = state.settings.defaultQuality;
    setPlayerModeSelect.value = state.settings.playerMode;
    setDefaultSpeed.value = state.settings.defaultSpeed;
    setAutoCaptions.checked = !!state.settings.autoCaptions;
    setAutoplayNext.checked = !!state.settings.autoplayNext;
    setAiLang.value = state.settings.aiLang;
    setAiStyle.value = state.settings.aiStyle;
  }

  function saveSettings() {
    state.settings = {
      defaultQuality: setDefaultQuality.value,
      playerMode: setPlayerModeSelect.value,
      defaultSpeed: setDefaultSpeed.value,
      autoCaptions: setAutoCaptions.checked,
      autoplayNext: setAutoplayNext.checked,
      aiLang: setAiLang.value,
      aiStyle: setAiStyle.value
    };
    persist("streamai_settings", state.settings);
    showToast("Settings saved");
  }

  [setDefaultQuality, setPlayerModeSelect, setDefaultSpeed, setAutoCaptions, setAutoplayNext, setAiLang, setAiStyle].forEach((el) => {
    el.addEventListener("change", saveSettings);
  });

  setClearWatchBtn.addEventListener("click", () => {
    state.history = [];
    persist("streamai_history", state.history);
    renderHomeHistoryStrip();
    showToast("Watch history cleared");
  });
  setClearChatsBtn.addEventListener("click", () => {
    state.chats = {};
    persist("streamai_chats_v2", state.chats);
    showToast("AI chat history cleared");
  });
  setClearLibraryBtn.addEventListener("click", () => {
    state.saved = [];
    state.playlists = [{ id: "pl_favorites", name: "Favorites", videos: [], createdAt: Date.now() }];
    persist("streamai_saved", state.saved);
    persist("streamai_playlists", state.playlists);
    showToast("Saved videos & playlists cleared");
  });

  exportDataBtn.addEventListener("click", () => {
    const dump = {
      exportedAt: new Date().toISOString(),
      settings: state.settings,
      history: state.history,
      saved: state.saved,
      playlists: state.playlists,
      chats: state.chats
    };
    const blob = new Blob([JSON.stringify(dump, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "streamai-backup.json";
    a.click();
    showToast("Backup downloaded");
  });

  // Dual-Track / Quality Player Controls
  function pauseMedia() {
    try { videoEl.pause(); } catch {}
    try { audioEl.pause(); } catch {}
    try { embedEl.src = ""; } catch {}
    if (typeof stopTutorSession === "function") stopTutorSession(true);
  }

  let _fastFallbackTimer = null;
  function clearFastFallbackOffer() {
    clearTimeout(_fastFallbackTimer);
    fastEmbedFallbackBtn.classList.add("hidden");
  }
  function scheduleFastFallbackOffer(vid) {
    clearFastFallbackOffer();
    if (!vid || String(vid).startsWith("u_")) return;
    _fastFallbackTimer = setTimeout(() => {
      if (state.activeTab === "watch" && state.playerMode === "direct" && state.currentVideo?.id === vid && !playerLoader.classList.contains("hidden")) {
        fastEmbedFallbackBtn.classList.remove("hidden");
      }
    }, 2800);
  }
  fastEmbedFallbackBtn.addEventListener("click", () => {
    if (!state.currentVideo?.id) return;
    clearFastFallbackOffer();
    applyPlayerMode("embed", state.currentVideo.id);
    showToast("Instant Fast Mode active");
  });

  function applyPlayerMode(mode, videoId) {
    state.playerMode = mode;
    if (mode === "direct") {
      embedEl.classList.add("hidden");
      embedEl.src = "";
      videoEl.classList.remove("hidden");
      customControlsBar.classList.remove("hidden");
      playerTapLayer.classList.remove("hidden");
      modeToggleBtn.textContent = "Embed";
    } else {
      pauseMedia();
      videoEl.removeAttribute("src");
      videoEl.load();
      audioEl.removeAttribute("src");
      audioEl.load();
      videoEl.classList.add("hidden");
      customControlsBar.classList.add("hidden");
      playerTapLayer.classList.add("hidden");
      playerLoader.classList.add("hidden");
      embedEl.classList.remove("hidden");
      embedEl.src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}?autoplay=1&rel=0&modestbranding=1`;
      streamModeBadge.textContent = "Clean Embed";
      streamModeBadge.style.color = "#93c5fd";
      modeToggleBtn.textContent = "Direct";
    }
  }

  function loadStreamQuality(videoId, qValue, resumeTime = 0, shouldPlay = true) {
    const qInfo = (state.currentVideo?.qualities || []).find((q) => q.value === qValue);
    const isDual = qInfo ? !!qInfo.dual : qValue !== "360";
    state.currentQuality = qValue;
    state.isDualTrack = isDual;

    playerLoader.classList.remove("hidden");
    playerLoaderText.textContent = `Loading ${qValue}p ad-free stream...`;

    videoEl.src = `/api/stream?id=${encodeURIComponent(videoId)}&q=${encodeURIComponent(qValue)}`;
    if (isDual) {
      videoEl.muted = true;
      audioEl.volume = videoEl.volume;
      audioEl.src = `/api/stream?id=${encodeURIComponent(videoId)}&q=audio`;
      audioEl.playbackRate = Number(speedSelect.value) || 1;
      const onAudioLoaded = () => {
        audioEl.removeEventListener("loadedmetadata", onAudioLoaded);
        if (resumeTime > 1 && (!audioEl.duration || resumeTime < audioEl.duration - 2)) {
          audioEl.currentTime = resumeTime;
        }
        if (!videoEl.paused) audioEl.play().catch(() => {});
      };
      audioEl.addEventListener("loadedmetadata", onAudioLoaded);
    } else {
      videoEl.muted = false;
      audioEl.pause();
      audioEl.removeAttribute("src");
      audioEl.load();
    }

    videoEl.playbackRate = Number(speedSelect.value) || 1;
    streamModeBadge.textContent = `Ad-Free ${qValue}p` + (Number(qValue) >= 720 ? " HD" : "");
    streamModeBadge.style.color = "#4ade80";

    const onLoaded = () => {
      videoEl.removeEventListener("loadedmetadata", onLoaded);
      if (resumeTime > 1 && videoEl.duration && resumeTime < videoEl.duration - 2) {
        videoEl.currentTime = resumeTime;
        if (isDual && audioEl.readyState >= 1) audioEl.currentTime = resumeTime;
      }
      if (shouldPlay) {
        if (isDual) {
          audioEl.play().then(() => {
            videoEl.play().catch(() => {});
          }).catch(() => {
            videoEl.pause();
            playPauseBtn.textContent = "Play";
            showToast("Tap Play to start with audio");
          });
        } else {
          videoEl.play().catch(() => {
            playPauseBtn.textContent = "Play";
          });
        }
      }
    };
    videoEl.addEventListener("loadedmetadata", onLoaded);
  }

  async function openVideo(item, updateHash = true, opts = {}) {
    const vid = item.id;
    if (!opts.fromQueue) {
      state.queue = [];
      state.queueIndex = -1;
    }
    switchTab("watch", false);
    if (updateHash) history.pushState(null, "", `#watch=${vid}`);
    window.scrollTo({ top: 0, behavior: "smooth" });

    state.currentVideo = { ...item };
    watchTitle.textContent = item.title || "Loading...";
    watchChannel.textContent = item.channel || "";
    watchStats.textContent = [item.views, item.duration || item.duration_str].filter(Boolean).join(" • ");
    descPanel.classList.add("hidden");
    chaptersList.classList.add("hidden");
    watchDesc.textContent = "";
    relatedList.innerHTML = `<p class="muted-meta">Loading related videos...</p>`;
    updateSaveButtonUI();
    renderPlaylistQueue();

    // Apply settings
    speedSelect.value = state.settings.defaultSpeed || "1";
    state.captionsOn = !!state.settings.autoCaptions;
    ccBtn.classList.toggle("active", state.captionsOn);

    const startMode = opts.prefetchedDetails?.is_external_url ? "direct" : (state.settings.playerMode || "direct");
    applyPlayerMode(startMode, vid);

    const resumeSec = item.lastPos || 0;
    const prefQSetting = state.settings.defaultQuality || "360";
    const parallelFastStream = startMode === "direct" && !opts.prefetchedDetails && prefQSetting === "360";
    if (startMode === "direct") {
      pauseMedia();
      videoEl.poster = item.thumbnail || (vid.startsWith("u_") ? "" : `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`);
      if (parallelFastStream) {
        state.currentQuality = "360";
        state.isDualTrack = false;
        videoEl.muted = false;
        audioEl.removeAttribute("src");
        videoEl.playbackRate = Number(speedSelect.value) || 1;
        qualitySelect.innerHTML = `<option value="360">360p (Fast)</option>`;
        streamModeBadge.textContent = "Ad-Free Fast";
        streamModeBadge.style.color = "#4ade80";
        playerLoader.classList.remove("hidden");
        playerLoaderText.textContent = "Connecting fast stream...";
        scheduleFastFallbackOffer(vid);
        videoEl.src = `/api/stream?id=${encodeURIComponent(vid)}&q=360`;
        const onEarlyMeta = () => {
          videoEl.removeEventListener("loadedmetadata", onEarlyMeta);
          if (resumeSec > 1 && videoEl.duration && resumeSec < videoEl.duration - 2) {
            videoEl.currentTime = resumeSec;
          }
          videoEl.play().catch(() => { playPauseBtn.textContent = "Play"; });
        };
        videoEl.addEventListener("loadedmetadata", onEarlyMeta);
        videoEl.play().catch(() => {});
      } else {
        videoEl.removeAttribute("src");
        videoEl.load();
        qualitySelect.innerHTML = `<option value="360">Loading...</option>`;
        playerLoader.classList.remove("hidden");
        playerLoaderText.textContent = "Preparing ad-free stream...";
        scheduleFastFallbackOffer(vid);
      }
    }

    aiContextStatus.textContent = "Loading video context...";
    initWatchAiThread(vid, item.title, item.channel, item.thumbnail);

    const applyExtrasToUI = (extraData) => {
      if (!state.currentVideo || state.currentVideo.id !== vid) return;
      state.currentVideo = { ...state.currentVideo, ...extraData };
      if (extraData.qualities && extraData.qualities.length) {
        const prevQ = qualitySelect.value;
        qualitySelect.innerHTML = extraData.qualities
          .map((q) => `<option value="${escapeHtml(q.value)}">${escapeHtml(q.label)}</option>`)
          .join("");
        if (extraData.qualities.some((q) => q.value === prevQ)) {
          qualitySelect.value = prevQ;
        }
      }
      if (extraData.chapters && extraData.chapters.length) {
        chaptersList.classList.remove("hidden");
        chaptersList.innerHTML = extraData.chapters
          .map((c) => `<button type="button" class="chapter-pill" data-sec="${c.start}"><span>${escapeHtml(c.time_str)}</span>${escapeHtml(c.title)}</button>`)
          .join("");
      }
      if (extraData.has_captions && !captionTrack.getAttribute("src")) {
        captionTrack.src = `/api/captions?id=${encodeURIComponent(vid)}`;
        if (videoEl.textTracks && videoEl.textTracks[0]) {
          videoEl.textTracks[0].mode = state.captionsOn ? "showing" : "hidden";
        }
      }
      if (extraData.description && watchDesc.textContent === "No description available.") {
        watchDesc.textContent = extraData.description;
      }
      aiContextStatus.textContent =
        extraData.transcript_count > 0
          ? `Transcript ready (${extraData.caption_lang || "auto"}) • Ask anything`
          : "Video metadata ready • Ask anything";
      if (extraData.related && extraData.related.length) {
        renderRelated(extraData.related);
      } else if (extraData.extras_ready) {
        renderRelated([]);
      }
    };

    const loadVideoExtras = async (attempt = 0) => {
      try {
        const er = await fetch(`/api/video-extras?id=${encodeURIComponent(vid)}`);
        if (!er.ok) return;
        const ex = await er.json();
        if (!state.currentVideo || state.currentVideo.id !== vid) return;
        applyExtrasToUI(ex);
        if (!ex.extras_ready && attempt < 2) {
          setTimeout(() => loadVideoExtras(attempt + 1), 2200);
        }
      } catch {}
    };

    try {
      let details = opts.prefetchedDetails;
      if (!details) {
        const res = await fetch(`/api/video?id=${encodeURIComponent(vid)}&fast=1`);
        details = await res.json();
        if (!state.currentVideo || state.currentVideo.id !== vid) return;
        if (details.error) throw new Error(details.error);
      }

      modeToggleBtn.classList.toggle("hidden", !!details.is_external_url);

      state.currentVideo = details;
      watchTitle.textContent = details.title;
      watchChannel.textContent = details.channel;
      watchStats.textContent = [details.views, details.duration_str].filter(Boolean).join(" • ");
      watchDesc.textContent = details.description || "No description available.";
      saveWatchHistory(details, resumeSec);
      updateSaveButtonUI();

      // Update chat card metadata
      if (state.chats[vid]) {
        state.chats[vid].title = details.title;
        state.chats[vid].channel = details.channel;
        state.chats[vid].thumbnail = details.thumbnail;
        persist("streamai_chats_v2", state.chats);
      }

      if (details.chapters && details.chapters.length) {
        chaptersList.classList.remove("hidden");
        chaptersList.innerHTML = details.chapters
          .map((c) => `<button type="button" class="chapter-pill" data-sec="${c.start}"><span>${escapeHtml(c.time_str)}</span>${escapeHtml(c.title)}</button>`)
          .join("");
      }

      if (details.has_direct_stream && startMode === "direct") {
        const qs = details.qualities || [{ label: "360p", value: "360", dual: false }];
        qualitySelect.innerHTML = qs
          .map((q) => `<option value="${escapeHtml(q.value)}">${escapeHtml(q.label)}</option>`)
          .join("");

        const chosenQ = qs.some((q) => q.value === prefQSetting) ? prefQSetting : (details.default_quality || qs[0].value);
        qualitySelect.value = chosenQ;
        if (details.has_captions) {
          captionTrack.src = `/api/captions?id=${encodeURIComponent(vid)}`;
        }
        // Keep parallel 360p stream running uninterrupted if it already started!
        if (!(parallelFastStream && chosenQ === "360")) {
          loadStreamQuality(vid, chosenQ, resumeSec, true);
        } else {
          streamModeBadge.textContent = "Ad-Free 360p";
        }
      } else if (!details.has_direct_stream && startMode === "direct") {
        applyPlayerMode("embed", vid);
        showToast("Switched to clean embed for this video");
      }

      if (videoEl.textTracks && videoEl.textTracks[0]) {
        videoEl.textTracks[0].mode = state.captionsOn ? "showing" : "hidden";
      }

      if (details.extras_ready || details.is_external_url) {
        applyExtrasToUI(details);
      } else {
        loadVideoExtras(0);
      }
    } catch {
      if (state.currentVideo && state.currentVideo.id === vid) {
        if (startMode === "direct" && !String(vid).startsWith("u_")) {
          applyPlayerMode("embed", vid);
          showToast("Switched to clean embed for this video");
        }
        aiContextStatus.textContent = "Metadata mode • Ask anything";
        relatedList.innerHTML = `<p class="muted-meta">Could not load related videos.</p>`;
      }
    }
  }

  function renderPlaylistQueue() {
    if (!state.queue.length) {
      playlistQueueBox.classList.add("hidden");
      return;
    }
    playlistQueueBox.classList.remove("hidden");
    queueList.innerHTML = state.queue
      .map(
        (v, idx) => `
      <div class="related-card ${idx === state.queueIndex ? "active-queue" : ""}" data-qidx="${idx}">
        <div class="related-thumb">
          <img src="${escapeHtml(v.thumbnail)}" alt="" loading="lazy" />
          ${v.duration ? `<span class="duration-pill">${escapeHtml(v.duration)}</span>` : ""}
        </div>
        <div class="related-info">
          <div class="related-title">${idx + 1}. ${escapeHtml(v.title)}</div>
          <div class="related-sub">${escapeHtml(v.channel)}</div>
        </div>
      </div>`
      )
      .join("");
  }

  queueList.addEventListener("click", (e) => {
    const card = e.target.closest(".related-card");
    if (!card) return;
    const idx = Number(card.dataset.qidx);
    if (!Number.isNaN(idx) && state.queue[idx]) {
      state.queueIndex = idx;
      openVideo(state.queue[idx], true, { fromQueue: true });
    }
  });
  exitQueueBtn.addEventListener("click", () => {
    state.queue = [];
    state.queueIndex = -1;
    renderPlaylistQueue();
  });

  function renderRelated(items) {
    if (!items.length) {
      relatedList.innerHTML = `<p class="muted-meta">No related videos found.</p>`;
      return;
    }
    prefetchVideos([items[0].id]);
    relatedList.innerHTML = items
      .map(
        (v) => `
      <div class="related-card" data-id="${escapeHtml(v.id)}">
        <div class="related-thumb">
          <img src="${escapeHtml(v.thumbnail)}" alt="" loading="lazy" />
          ${v.duration ? `<span class="duration-pill">${escapeHtml(v.duration)}</span>` : ""}
        </div>
        <div class="related-info">
          <div class="related-title">${escapeHtml(v.title)}</div>
          <div class="related-sub">${escapeHtml(v.channel)}</div>
          <div class="related-sub">${escapeHtml(v.views || "")}</div>
        </div>
      </div>`
      )
      .join("");
  }

  relatedList.addEventListener("pointerdown", (e) => {
    const card = e.target.closest(".related-card");
    if (card?.dataset?.id) prefetchVideos([card.dataset.id]);
  }, { passive: true });

  relatedList.addEventListener("click", (e) => {
    const card = e.target.closest(".related-card");
    if (!card || !state.currentVideo?.related) return;
    const item = state.currentVideo.related.find((v) => v.id === card.dataset.id);
    if (item) openVideo(item);
  });

  // Synced Video + Audio Events
  videoEl.addEventListener("waiting", () => {
    if (state.playerMode === "direct") {
      playerLoader.classList.remove("hidden");
      playerLoaderText.textContent = "Buffering...";
      if (state.isDualTrack) audioEl.pause();
    }
  });
  videoEl.addEventListener("canplay", () => { playerLoader.classList.add("hidden"); clearFastFallbackOffer(); });
  videoEl.addEventListener("playing", () => {
    playerLoader.classList.add("hidden");
    clearFastFallbackOffer();
    playPauseBtn.textContent = "Pause";
    if (state.isDualTrack) {
      if (Math.abs(audioEl.currentTime - videoEl.currentTime) > 0.25) {
        audioEl.currentTime = videoEl.currentTime;
      }
      audioEl.play().catch(() => {});
    }
    scheduleControlsAutoHide();
  });
  videoEl.addEventListener("pause", () => {
    playPauseBtn.textContent = "Play";
    if (state.isDualTrack) audioEl.pause();
    playerFrame.classList.remove("controls-hidden");
  });
  videoEl.addEventListener("seeking", () => {
    if (state.isDualTrack) audioEl.currentTime = videoEl.currentTime;
  });
  videoEl.addEventListener("ended", () => {
    if (state.isDualTrack) audioEl.pause();
    if (!state.settings.autoplayNext) return;
    if (state.queue.length && state.queueIndex + 1 < state.queue.length) {
      state.queueIndex += 1;
      openVideo(state.queue[state.queueIndex], true, { fromQueue: true });
    } else if (state.currentVideo?.related?.length) {
      openVideo(state.currentVideo.related[0]);
    }
  });
  videoEl.addEventListener("error", () => {
    if (state.playerMode === "direct" && state.currentVideo?.id) {
      if (state.currentQuality !== "360") {
        showToast("HD stream error — switching to 360p");
        qualitySelect.value = "360";
        loadStreamQuality(state.currentVideo.id, "360", videoEl.currentTime || 0, true);
      } else if (!state.currentVideo.is_external_url) {
        applyPlayerMode("embed", state.currentVideo.id);
        showToast("Direct stream unavailable — using clean embed");
      } else {
        playerLoader.classList.add("hidden");
        showToast("Stream error — try Download option");
      }
    }
  });

  let lastHistTick = 0;
  videoEl.addEventListener("timeupdate", () => {
    const cur = videoEl.currentTime || 0;
    const dur = videoEl.duration || 0;
    timeDisplay.textContent = `${formatTime(cur)} / ${formatTime(dur)}`;
    aiTimePill.textContent = `@ ${formatTime(cur)}`;
    if (dur > 0 && !seekSlider._dragging) {
      seekSlider.value = (cur / dur) * 100;
    }
    if (state.isDualTrack && !videoEl.paused && Math.abs(audioEl.currentTime - cur) > 0.3) {
      audioEl.currentTime = cur;
    }
    if (state.currentVideo && Date.now() - lastHistTick > 5000) {
      lastHistTick = Date.now();
      saveWatchHistory(state.currentVideo, cur);
    }
  });

  // Custom Player Controls & Fullscreen Auto-hide
  function scheduleControlsAutoHide() {
    clearTimeout(scheduleControlsAutoHide._t);
    playerFrame.classList.remove("controls-hidden");
    if (document.fullscreenElement === playerFrame && !videoEl.paused) {
      scheduleControlsAutoHide._t = setTimeout(() => {
        playerFrame.classList.add("controls-hidden");
      }, 3000);
    }
  }

  playerFrame.addEventListener("mousemove", scheduleControlsAutoHide);
  document.addEventListener("fullscreenchange", () => {
    const isFs = document.fullscreenElement === playerFrame;
    fsBtn.textContent = isFs ? "Exit" : "Full";
    if (!isFs) playerFrame.classList.remove("controls-hidden");
    else scheduleControlsAutoHide();
  });

  let lastTapTime = 0;
  playerTapLayer.addEventListener("click", (e) => {
    const now = Date.now();
    const rect = playerTapLayer.getBoundingClientRect();
    const relX = (e.clientX - rect.left) / rect.width;
    if (now - lastTapTime < 280) {
      // Double tap left/right seek
      if (relX < 0.35) {
        seekTo(Math.max(0, (videoEl.currentTime || 0) - 10));
        showToast("-10s");
      } else if (relX > 0.65) {
        seekTo((videoEl.currentTime || 0) + 10);
        showToast("+10s");
      }
      lastTapTime = 0;
      return;
    }
    lastTapTime = now;

    if (document.fullscreenElement === playerFrame) {
      if (playerFrame.classList.contains("controls-hidden")) {
        scheduleControlsAutoHide();
      } else {
        if (videoEl.paused) videoEl.play().catch(() => {});
        else videoEl.pause();
      }
    } else {
      if (videoEl.paused) videoEl.play().catch(() => {});
      else videoEl.pause();
    }
  });

  playPauseBtn.addEventListener("click", () => {
    if (videoEl.paused) videoEl.play().catch(() => {});
    else videoEl.pause();
  });
  rewBtn.addEventListener("click", () => seekTo(Math.max(0, (videoEl.currentTime || 0) - 10)));
  fwdBtn.addEventListener("click", () => seekTo((videoEl.currentTime || 0) + 10));

  seekSlider.addEventListener("input", () => {
    seekSlider._dragging = true;
    if (videoEl.duration) {
      const target = (seekSlider.value / 100) * videoEl.duration;
      timeDisplay.textContent = `${formatTime(target)} / ${formatTime(videoEl.duration)}`;
    }
  });
  seekSlider.addEventListener("change", () => {
    seekSlider._dragging = false;
    if (videoEl.duration) seekTo((seekSlider.value / 100) * videoEl.duration);
  });

  qualitySelect.addEventListener("change", () => {
    if (!state.currentVideo) return;
    const q = qualitySelect.value;
    const t = videoEl.currentTime || 0;
    const wasPlaying = !videoEl.paused;
    loadStreamQuality(state.currentVideo.id, q, t, wasPlaying);
    showToast(`Quality switched to ${q}p`);
  });

  speedSelect.addEventListener("change", () => {
    const rate = Number(speedSelect.value) || 1;
    videoEl.playbackRate = rate;
    audioEl.playbackRate = rate;
  });

  ccBtn.addEventListener("click", () => {
    state.captionsOn = !state.captionsOn;
    ccBtn.classList.toggle("active", state.captionsOn);
    if (videoEl.textTracks && videoEl.textTracks[0]) {
      videoEl.textTracks[0].mode = state.captionsOn ? "showing" : "hidden";
    }
    showToast(state.captionsOn ? "Captions ON" : "Captions OFF");
  });

  pipBtn.addEventListener("click", async () => {
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else if (videoEl.requestPictureInPicture) await videoEl.requestPictureInPicture();
    } catch {
      showToast("Picture-in-Picture not supported");
    }
  });

  theaterBtn.addEventListener("click", () => {
    watchView.classList.toggle("theater-mode");
    theaterBtn.classList.toggle("active", watchView.classList.contains("theater-mode"));
  });

  modeToggleBtn.addEventListener("click", () => {
    if (!state.currentVideo) return;
    if (state.playerMode === "direct") {
      applyPlayerMode("embed", state.currentVideo.id);
    } else {
      applyPlayerMode("direct", state.currentVideo.id);
      loadStreamQuality(state.currentVideo.id, state.currentQuality || "360", 0, true);
    }
  });

  fsBtn.addEventListener("click", async () => {
    try {
      if (document.fullscreenElement === playerFrame) {
        await document.exitFullscreen();
        if (screen.orientation?.unlock) screen.orientation.unlock();
      } else if (playerFrame.requestFullscreen) {
        await playerFrame.requestFullscreen();
        if (screen.orientation?.lock) screen.orientation.lock("landscape").catch(() => {});
      } else if (videoEl.webkitEnterFullscreen) {
        videoEl.webkitEnterFullscreen();
      }
    } catch {
      if (videoEl.webkitEnterFullscreen) videoEl.webkitEnterFullscreen();
    }
  });

  function seekTo(sec) {
    if (state.playerMode !== "direct") {
      showToast("Switch to Direct mode for timestamp jump");
      return;
    }
    const target = Math.max(0, sec);
    videoEl.currentTime = target;
    if (state.isDualTrack) audioEl.currentTime = target;
    videoEl.play().catch(() => {});
  }

  function openDownloadModal(video) {
    if (!video || !video.id) return;
    downloadModalTitle.textContent = video.title || "Video Download";
    const opts = video.download_options && video.download_options.length
      ? video.download_options
      : [{ q: state.currentQuality || "360", label: "Download Video (MP4)", ext: "mp4", hasAudio: true }];
    downloadOptionsList.innerHTML = opts
      .map(
        (o) => `
      <a class="dl-option-row" href="/api/download?id=${encodeURIComponent(video.id)}&amp;q=${encodeURIComponent(o.q)}" download>
        <span>${escapeHtml(o.label)}</span>
        <span class="dl-tag">Download</span>
      </a>`
      )
      .join("");
    downloadModal.classList.remove("hidden");
  }

  closeDownloadModalBtn.addEventListener("click", () => downloadModal.classList.add("hidden"));
  downloadModal.addEventListener("click", (e) => {
    if (e.target === downloadModal) downloadModal.classList.add("hidden");
  });

  watchDownloadBtn.addEventListener("click", () => openDownloadModal(state.currentVideo));
  saveVideoBtn.addEventListener("click", () => toggleSaveVideo(state.currentVideo));
  addPlaylistBtn.addEventListener("click", () => {
    if (state.currentVideo) openPlaylistModal(state.currentVideo);
  });
  toggleDescBtn.addEventListener("click", () => descPanel.classList.toggle("hidden"));
  chaptersList.addEventListener("click", (e) => {
    const btn = e.target.closest(".chapter-pill");
    if (btn) seekTo(Number(btn.dataset.sec || 0));
  });

  // =========================================================================
  // Interactive Hold-to-Ask Human Voice + Live Screen Scratchpad Tutor
  // =========================================================================
  const tutorState = {
    steps: [],
    title: "",
    finalAnswer: "",
    activeStep: 0,
    muted: false,
    runId: 0,
    animId: 0,
    markMode: false,
    hasMarks: false,
    ttsCache: new Map(),
    holding: false,
    holdStart: 0,
    recog: null,
    spokenText: ""
  };

  function stopTutorVoiceOnly() {
    tutorState.runId++;
    cancelAnimationFrame(tutorState.animId);
    try {
      tutorVoiceAudio.pause();
      tutorVoiceAudio.removeAttribute("src");
    } catch {}
    try {
      if (window.speechSynthesis) window.speechSynthesis.cancel();
    } catch {}
  }

  function stopTutorSession(hideOverlay = false) {
    stopTutorVoiceOnly();
    tutorListeningBanner.classList.add("hidden");
    holdAskBtn.classList.remove("listening");
    if (hideOverlay) {
      tutorSlideOverlay.classList.add("hidden");
      clearMarkCanvas();
      tutorMarkCanvas.classList.add("hidden");
      tutorMarkToolbar.classList.add("hidden");
      tutorState.markMode = false;
    }
  }

  function clearMarkCanvas() {
    tutorState.hasMarks = false;
    try {
      const ctx = tutorMarkCanvas.getContext("2d");
      if (ctx) ctx.clearRect(0, 0, tutorMarkCanvas.width, tutorMarkCanvas.height);
    } catch {}
  }

  function resizeMarkCanvas() {
    const rect = playerFrame.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    tutorMarkCanvas.width = Math.max(320, Math.floor(rect.width));
    tutorMarkCanvas.height = Math.max(180, Math.floor(rect.height - 54));
  }

  function setMarkMode(on) {
    tutorState.markMode = on;
    tutorMarkCanvas.classList.toggle("hidden", !on);
    tutorMarkToolbar.classList.toggle("hidden", !on);
    toggleMarkFrameBtn.classList.toggle("accent", on);
    if (on) {
      try { videoEl.pause(); audioEl.pause(); } catch {}
      resizeMarkCanvas();
    }
  }

  toggleMarkFrameBtn.addEventListener("click", () => {
    setMarkMode(!tutorState.markMode);
  });
  tutorMarkClearBtn.addEventListener("click", clearMarkCanvas);
  tutorMarkDoneBtn.addEventListener("click", () => {
    tutorMarkToolbar.classList.add("hidden");
    tutorState.markMode = false;
    toggleMarkFrameBtn.classList.remove("accent");
    showToast("Mark ready! Ab mic hold karke poochein ya tap karein");
  });

  (() => {
    let drawing = false;
    let lastX = 0;
    let lastY = 0;
    const getPos = (e) => {
      const r = tutorMarkCanvas.getBoundingClientRect();
      return [
        ((e.clientX - r.left) / Math.max(1, r.width)) * tutorMarkCanvas.width,
        ((e.clientY - r.top) / Math.max(1, r.height)) * tutorMarkCanvas.height
      ];
    };
    tutorMarkCanvas.addEventListener("pointerdown", (e) => {
      drawing = true;
      tutorState.hasMarks = true;
      [lastX, lastY] = getPos(e);
      try { tutorMarkCanvas.setPointerCapture(e.pointerId); } catch {}
    });
    tutorMarkCanvas.addEventListener("pointermove", (e) => {
      if (!drawing) return;
      const ctx = tutorMarkCanvas.getContext("2d");
      if (!ctx) return;
      const [x, y] = getPos(e);
      ctx.strokeStyle = "#fde047";
      ctx.lineWidth = 4;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.shadowColor = "rgba(239,68,68,0.85)";
      ctx.shadowBlur = 4;
      ctx.beginPath();
      ctx.moveTo(lastX, lastY);
      ctx.lineTo(x, y);
      ctx.stroke();
      lastX = x;
      lastY = y;
    });
    const endDraw = () => { drawing = false; };
    tutorMarkCanvas.addEventListener("pointerup", endDraw);
    tutorMarkCanvas.addEventListener("pointercancel", endDraw);
  })();

  function captureTutorFrame() {
    try {
      const canVid = state.playerMode === "direct" && videoEl.readyState >= 2 && videoEl.videoWidth > 0;
      if (!canVid && !tutorState.hasMarks) return "";
      const maxW = 860;
      const srcW = canVid ? videoEl.videoWidth : (tutorMarkCanvas.width || 640);
      const srcH = canVid ? videoEl.videoHeight : (tutorMarkCanvas.height || 360);
      const scale = Math.min(1, maxW / srcW);
      const cv = document.createElement("canvas");
      cv.width = Math.max(320, Math.round(srcW * scale));
      cv.height = Math.max(180, Math.round(srcH * scale));
      const ctx = cv.getContext("2d");
      ctx.fillStyle = "#090d16";
      ctx.fillRect(0, 0, cv.width, cv.height);
      if (canVid) ctx.drawImage(videoEl, 0, 0, cv.width, cv.height);
      if (tutorState.hasMarks && tutorMarkCanvas.width > 0) {
        ctx.drawImage(tutorMarkCanvas, 0, 0, cv.width, cv.height);
      }
      return cv.toDataURL("image/jpeg", 0.78);
    } catch {
      return "";
    }
  }

  function wrapCanvasText(ctx, text, maxW) {
    const words = String(text || "").split(/\s+/);
    const lines = [];
    let cur = "";
    for (const w of words) {
      const cand = cur ? `${cur} ${w}` : w;
      if (ctx.measureText(cand).width > maxW && cur) {
        lines.push(cur);
        cur = w;
      } else {
        cur = cand;
      }
    }
    if (cur) lines.push(cur);
    return lines;
  }

  function drawScratchDiagram(ctx, diag, boxX, boxY, boxW, boxH, progress) {
    if (!diag || boxW < 60 || boxH < 50) return;
    const kind = String(diag.kind || "equation").toLowerCase();
    const lines = Array.isArray(diag.lines) ? diag.lines : [];
    const labels = Array.isArray(diag.labels) ? diag.labels : [];

    ctx.save();
    ctx.globalAlpha = Math.max(0.15, Math.min(1, progress));
    ctx.strokeStyle = "#38bdf8";
    ctx.fillStyle = "#e0f2fe";
    ctx.lineWidth = 2;
    ctx.font = "600 12px system-ui, sans-serif";

    const cx = boxX + boxW / 2;
    const cy = boxY + boxH / 2;

    if (kind === "triangle") {
      const pad = 16;
      const x1 = boxX + pad, y1 = boxY + boxH - pad;
      const x2 = boxX + boxW - pad * 1.4, y2 = y1;
      const x3 = x1, y3 = boxY + pad;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.lineTo(x3, y3);
      ctx.closePath();
      ctx.stroke();
      ctx.strokeRect(x1, y1 - 10, 10, 10);
      ctx.fillStyle = "#fde047";
      ctx.fillText(labels[0] || "a", x1 - 12, (y1 + y3) / 2);
      ctx.fillText(labels[1] || "b", (x1 + x2) / 2, y1 + 13);
      ctx.fillText(labels[2] || "c", (x2 + x3) / 2 + 6, (y2 + y3) / 2 - 4);
    } else if (kind === "circle") {
      const r = Math.min(boxW, boxH) * 0.34;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2 * progress);
      ctx.stroke();
      ctx.fillStyle = "#fde047";
      ctx.beginPath();
      ctx.arc(cx, cy, 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + r * progress, cy);
      ctx.strokeStyle = "#fde047";
      ctx.stroke();
      ctx.fillText(labels[0] || "r", cx + r * 0.4, cy - 6);
    } else if (kind === "axes") {
      const ox = boxX + 20, oy = boxY + boxH - 18;
      ctx.beginPath();
      ctx.moveTo(ox, boxY + 10);
      ctx.lineTo(ox, oy);
      ctx.lineTo(boxX + boxW - 10, oy);
      ctx.stroke();
      ctx.strokeStyle = "#a78bfa";
      ctx.beginPath();
      ctx.moveTo(ox, oy);
      ctx.quadraticCurveTo(cx, boxY + 14, boxX + boxW - 14, boxY + 18);
      ctx.stroke();
      ctx.fillStyle = "#fde047";
      ctx.fillText(labels[0] || "y", ox - 12, boxY + 16);
      ctx.fillText(labels[1] || "x", boxX + boxW - 16, oy + 12);
    } else if (kind === "flow") {
      const shown = (lines.length ? lines : labels).slice(0, 3);
      const stepH = Math.max(22, Math.floor((boxH - 16) / Math.max(1, shown.length)) - 6);
      shown.forEach((txt, i) => {
        const y = boxY + 6 + i * (stepH + 8);
        ctx.strokeStyle = i === shown.length - 1 ? "#4ade80" : "#7c5cff";
        ctx.fillStyle = "rgba(124,92,255,0.14)";
        ctx.fillRect(boxX + 6, y, boxW - 12, stepH);
        ctx.strokeRect(boxX + 6, y, boxW - 12, stepH);
        ctx.fillStyle = "#f1f5f9";
        ctx.fillText(String(txt).slice(0, 26), boxX + 12, y + stepH / 2 + 4);
      });
    } else {
      // Equation / formula / highlight chalk box
      ctx.fillStyle = "rgba(56, 189, 248, 0.08)";
      ctx.strokeStyle = "rgba(56, 189, 248, 0.45)";
      ctx.fillRect(boxX + 4, boxY + 4, boxW - 8, boxH - 8);
      ctx.strokeRect(boxX + 4, boxY + 4, boxW - 8, boxH - 8);
      const showLines = (lines.length ? lines : labels).slice(0, 4);
      ctx.fillStyle = "#fde047";
      ctx.font = "700 13px ui-monospace, monospace";
      showLines.forEach((ln, i) => {
        ctx.fillText(String(ln).slice(0, 28), boxX + 12, boxY + 26 + i * 21);
      });
    }
    ctx.restore();
  }

  function renderScratchBoard(activeIdx, progress) {
    const rect = tutorBoardCanvas.parentElement.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(240, Math.floor(rect.width || 360));
    const h = Math.max(120, Math.floor(rect.height || 170));
    if (tutorBoardCanvas.width !== Math.floor(w * dpr) || tutorBoardCanvas.height !== Math.floor(h * dpr)) {
      tutorBoardCanvas.width = Math.floor(w * dpr);
      tutorBoardCanvas.height = Math.floor(h * dpr);
    }
    const ctx = tutorBoardCanvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const steps = tutorState.steps || [];
    if (!steps.length) return;

    const splitDiag = w >= 290;
    const textColW = splitDiag ? Math.floor(w * 0.56) : w - 18;
    let curY = 14;

    ctx.font = "600 12.5px system-ui, -apple-system, sans-serif";
    for (let i = 0; i <= Math.min(activeIdx, steps.length - 1); i++) {
      const st = steps[i];
      const isCur = i === activeIdx;
      const p = isCur ? Math.max(0.05, Math.min(1, progress)) : 1;
      const wrapped = wrapCanvasText(ctx, `${i + 1}. ${st.board_text}`, textColW - 14);
      const blockH = wrapped.length * 16 + 8;

      if (curY + blockH > h - 28 && i < activeIdx) continue;

      ctx.save();
      if (isCur) {
        ctx.fillStyle = "rgba(124, 92, 255, 0.16)";
        ctx.fillRect(8, curY - 11, textColW - 4, blockH);
        ctx.beginPath();
        ctx.rect(8, curY - 12, (textColW - 2) * p, blockH + 4);
        ctx.clip();
      }
      ctx.fillStyle = isCur ? "#fef08a" : "#cbd5e1";
      wrapped.forEach((line, li) => {
        ctx.fillText(line, 13, curY + li * 16 + 2);
      });
      if (isCur && p > 0.25) {
        ctx.strokeStyle = "#a78bfa";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(13, curY + wrapped.length * 16 - 9);
        ctx.lineTo(13 + (textColW - 20) * p, curY + wrapped.length * 16 - 9);
        ctx.stroke();
      }
      ctx.restore();
      curY += blockH + 4;
    }

    const curStep = steps[Math.min(activeIdx, steps.length - 1)];
    if (splitDiag && curStep?.diagram) {
      drawScratchDiagram(ctx, curStep.diagram, textColW + 10, 8, w - textColW - 16, h - (tutorState.finalAnswer ? 36 : 16), progress);
    }

    if (tutorState.finalAnswer && activeIdx >= steps.length - 1 && progress > 0.6) {
      ctx.save();
      ctx.fillStyle = "rgba(34, 197, 94, 0.2)";
      ctx.strokeStyle = "rgba(74, 222, 128, 0.65)";
      ctx.fillRect(8, h - 28, w - 16, 22);
      ctx.strokeRect(8, h - 28, w - 16, 22);
      ctx.fillStyle = "#86efac";
      ctx.font = "700 12px system-ui, sans-serif";
      ctx.fillText(`Ans: ${tutorState.finalAnswer}`.slice(0, 48), 14, h - 13);
      ctx.restore();
    }
  }

  async function fetchTtsUrl(text) {
    const key = `${state.settings.aiLang}:${text}`;
    if (tutorState.ttsCache.has(key)) return tutorState.ttsCache.get(key);
    const url = `/api/tts?lang=${encodeURIComponent(state.settings.aiLang)}&text=${encodeURIComponent(text)}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error("tts unavailable");
    const blob = await res.blob();
    const objUrl = URL.createObjectURL(blob);
    tutorState.ttsCache.set(key, objUrl);
    return objUrl;
  }

  function speakBrowserFallback(text, onDone, runToken) {
    if (!window.speechSynthesis || tutorState.muted) {
      setTimeout(() => { if (tutorState.runId === runToken) onDone(); }, Math.min(4500, Math.max(1800, text.length * 48)));
      return;
    }
    try {
      window.speechSynthesis.cancel();
      const utt = new SpeechSynthesisUtterance(text);
      utt.lang = state.settings.aiLang === "english" ? "en-IN" : "hi-IN";
      utt.rate = 1.02;
      utt.onend = () => { if (tutorState.runId === runToken) onDone(); };
      utt.onerror = () => { if (tutorState.runId === runToken) onDone(); };
      window.speechSynthesis.speak(utt);
    } catch {
      setTimeout(() => { if (tutorState.runId === runToken) onDone(); }, 2600);
    }
  }

  async function playTutorStep(idx, autoAdvance = true) {
    const steps = tutorState.steps || [];
    if (!steps.length || idx >= steps.length) return;
    stopTutorVoiceOnly();
    const myRun = tutorState.runId;
    tutorState.activeStep = idx;

    tutorStepChips.querySelectorAll(".tutor-step-chip").forEach((c, ci) => {
      c.classList.toggle("active", ci === idx);
    });
    const st = steps[idx];
    tutorCaptionText.textContent = st.say || st.board_text;

    // Preload next step voice smoothly in background
    if (!tutorState.muted && idx + 1 < steps.length) {
      fetchTtsUrl(steps[idx + 1].say).catch(() => {});
    }

    // Animate chalkboard pen reveal smoothly (~1.35s)
    const startTs = performance.now();
    const animTick = (nowTs) => {
      if (tutorState.runId !== myRun) return;
      const prog = Math.min(1, (nowTs - startTs) / 1350);
      renderScratchBoard(idx, prog);
      if (prog < 1) tutorState.animId = requestAnimationFrame(animTick);
    };
    tutorState.animId = requestAnimationFrame(animTick);

    const proceedNext = () => {
      if (tutorState.runId !== myRun) return;
      if (autoAdvance && idx + 1 < steps.length) {
        playTutorStep(idx + 1, true);
      }
    };

    if (tutorState.muted) {
      setTimeout(proceedNext, Math.min(4000, Math.max(2000, (st.say || "").length * 45)));
      return;
    }

    try {
      const audioSrc = await fetchTtsUrl(st.say);
      if (tutorState.runId !== myRun) return;
      tutorVoiceAudio.src = audioSrc;
      tutorVoiceAudio.onended = proceedNext;
      tutorVoiceAudio.onerror = () => speakBrowserFallback(st.say, proceedNext, myRun);
      await tutorVoiceAudio.play();
    } catch {
      if (tutorState.runId === myRun) speakBrowserFallback(st.say, proceedNext, myRun);
    }
  }

  async function askVideoScratchTutor(questionText) {
    if (!state.currentVideo?.id) return;
    const q = (questionText || "").trim() || "Screen par jo step hai use aasan tarike se samjhao.";
    stopTutorVoiceOnly();
    try { videoEl.pause(); audioEl.pause(); } catch {}
    tutorMarkToolbar.classList.add("hidden");
    tutorMarkCanvas.classList.add("hidden");
    tutorState.markMode = false;
    toggleMarkFrameBtn.classList.remove("accent");

    tutorSlideOverlay.classList.remove("hidden");
    tutorSlideTitle.textContent = q.slice(0, 42);
    tutorSlideModel.textContent = "";
    tutorCaptionText.textContent = "Aapke saval ko samajh kar scratchpad aur aawaz taiyar ho rahi hai...";
    tutorStepChips.innerHTML = "";
    tutorState.steps = [{
      say: "Soch raha hoon...",
      board_text: "Board tayyar ho raha hai...",
      diagram: { kind: "flow", lines: [q.slice(0, 26), "Loading steps..."] }
    }];
    tutorState.finalAnswer = "";
    renderScratchBoard(0, 1);

    const frameImg = captureTutorFrame();
    try {
      const res = await fetch("/api/video-tutor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          videoId: state.currentVideo.id,
          currentTime: videoEl.currentTime || 0,
          question: q,
          imageData: frameImg,
          aiLang: state.settings.aiLang,
          videoMeta: {
            title: state.currentVideo.title,
            channel: state.currentVideo.channel,
            description: state.currentVideo.description
          }
        })
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || "Tutor error");

      clearMarkCanvas();
      tutorState.title = data.title || "Explanation";
      tutorState.steps = Array.isArray(data.steps) && data.steps.length ? data.steps : [{ say: "Samjha raha hoon.", board_text: q }];
      tutorState.finalAnswer = data.final_answer || "";
      tutorSlideTitle.textContent = tutorState.title;
      tutorSlideModel.textContent = data.model ? `Voice Tutor • ${data.model}` : "";
      tutorStepChips.innerHTML = tutorState.steps
        .map((_, idx) => `<button type="button" class="tutor-step-chip ${idx === 0 ? "active" : ""}" data-sidx="${idx}">Step ${idx + 1}</button>`)
        .join("");
      playTutorStep(0, true);
    } catch (err) {
      tutorCaptionText.textContent = err.message || "Tutor connect nahi ho paya, dubara try karein.";
    }
  }

  tutorStepChips.addEventListener("click", (e) => {
    const btn = e.target.closest(".tutor-step-chip");
    if (!btn) return;
    const idx = Number(btn.dataset.sidx);
    if (!Number.isNaN(idx)) playTutorStep(idx, true);
  });
  tutorReplayBtn.addEventListener("click", () => playTutorStep(0, true));
  tutorVoiceMuteBtn.addEventListener("click", () => {
    tutorState.muted = !tutorState.muted;
    tutorVoiceMuteBtn.textContent = tutorState.muted ? "🔇" : "🔊";
    if (tutorState.muted) {
      try { tutorVoiceAudio.pause(); } catch {}
      try { if (window.speechSynthesis) window.speechSynthesis.cancel(); } catch {}
    } else {
      playTutorStep(tutorState.activeStep, true);
    }
  });
  const closeAndResumeVideo = () => {
    stopTutorSession(true);
    if (state.playerMode === "direct") videoEl.play().catch(() => {});
  };
  tutorSlideCloseBtn.addEventListener("click", closeAndResumeVideo);
  tutorResumeVideoBtn.addEventListener("click", closeAndResumeVideo);

  tutorAskForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const q = tutorAskInput.value.trim();
    if (!q) return;
    tutorAskInput.value = "";
    askVideoScratchTutor(q);
  });

  // Hold-to-Ask Mic Button (press & hold to speak; quick tap opens slide input)
  function finishMicHold() {
    if (!tutorState.holding) return;
    tutorState.holding = false;
    const heldMs = Date.now() - tutorState.holdStart;
    holdAskBtn.classList.remove("listening");
    tutorListeningBanner.classList.add("hidden");
    const rec = tutorState.recog;
    tutorState.recog = null;
    if (rec) {
      try { rec.stop(); } catch {}
    }

    if (heldMs < 240 && !tutorState.spokenText.trim()) {
      // Quick tap: open scratchpad slide directly with focus on input box
      try { videoEl.pause(); audioEl.pause(); } catch {}
      tutorSlideOverlay.classList.remove("hidden");
      tutorCaptionText.textContent = "Mic button dabaye rakh kar bol sakte hain, ya neeche apna saval likh kar Ask dabayein.";
      tutorAskInput.focus();
      return;
    }

    setTimeout(() => {
      const finalQ = tutorState.spokenText.trim();
      tutorState.spokenText = "";
      if (finalQ) {
        askVideoScratchTutor(finalQ);
      } else {
        tutorSlideOverlay.classList.remove("hidden");
        tutorCaptionText.textContent = "Aawaz clear nahi aayi — dubara Mic hold karein ya neeche saval type karein.";
        tutorAskInput.focus();
      }
    }, 280);
  }

  holdAskBtn.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    tutorState.holding = true;
    tutorState.holdStart = Date.now();
    tutorState.spokenText = "";
    stopTutorVoiceOnly();
    try { videoEl.pause(); audioEl.pause(); } catch {}

    holdAskBtn.classList.add("listening");
    tutorListeningBanner.classList.remove("hidden");
    tutorListeningText.textContent = "Sun raha hoon... bolte rahein (chhodne par answer aayega)";

    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (SR) {
      try {
        const rec = new SR();
        rec.lang = state.settings.aiLang === "english" ? "en-IN" : "hi-IN";
        rec.interimResults = true;
        rec.continuous = true;
        rec.onresult = (ev) => {
          let txt = "";
          for (let i = 0; i < ev.results.length; i++) {
            txt += ev.results[i][0].transcript + " ";
          }
          tutorState.spokenText = txt.trim();
          if (tutorState.spokenText) tutorListeningText.textContent = `"${tutorState.spokenText}"`;
        };
        rec.onerror = () => {};
        rec.start();
        tutorState.recog = rec;
      } catch {}
    }
  });
  holdAskBtn.addEventListener("pointerup", finishMicHold);
  holdAskBtn.addEventListener("pointercancel", finishMicHold);
  holdAskBtn.addEventListener("contextmenu", (e) => e.preventDefault());

  // AI Assistant & Persistent Chat History
  function initWatchAiThread(videoId, title, channel, thumbnail) {
    if (!state.chats[videoId]) {
      state.chats[videoId] = {
        videoId,
        title: title || "YouTube Video",
        channel: channel || "",
        thumbnail: thumbnail || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
        updatedAt: Date.now(),
        messages: [
          {
            role: "assistant",
            content: `Namaste! Main **StreamAI Assistant** hoon. Aap **${title || "is video"}** ke baare me ya koi bhi general sawaal neeche pooch sakte hain!`
          }
        ]
      };
      persist("streamai_chats_v2", state.chats);
    }
    renderAiBoxMessages(aiMessages, videoId);
  }

  function renderAiBoxMessages(container, chatId) {
    const msgs = state.chats[chatId]?.messages || [];
    container.innerHTML = msgs
      .map((m) => {
        if (m.role === "user") {
          return `<div class="ai-msg user">${escapeHtml(m.content)}</div>`;
        }
        return `<div class="ai-msg assistant">${renderSafeMarkdown(m.content)}${
          m.model ? `<span class="ai-model-tag">Free AI • ${escapeHtml(m.model)}</span>` : ""
        }</div>`;
      })
      .join("");
    container.scrollTop = container.scrollHeight;
  }

  aiMessages.addEventListener("click", (e) => {
    const tsBtn = e.target.closest(".ts-link");
    if (tsBtn) seekTo(parseTimeToSec(tsBtn.dataset.seek || "0:00"));
  });

  async function sendAiRequest(chatId, promptText, curTime, videoMeta, msgContainer, sendBtn, flagKey) {
    const q = promptText.trim();
    if (!q) return;

    if (!state.chats[chatId]) {
      state.chats[chatId] = {
        videoId: chatId,
        title: videoMeta?.title || "AI Chat",
        channel: videoMeta?.channel || "",
        thumbnail: videoMeta?.thumbnail || "",
        updatedAt: Date.now(),
        messages: []
      };
    }

    state.chats[chatId].messages.push({ role: "user", content: q });
    state.chats[chatId].updatedAt = Date.now();
    persist("streamai_chats_v2", state.chats);
    renderAiBoxMessages(msgContainer, chatId);

    if (flagKey === "watch") state.aiBusy = true;
    else state.generalAiBusy = true;

    sendBtn.disabled = true;
    sendBtn.textContent = "Thinking...";

    const typingEl = document.createElement("div");
    typingEl.className = "ai-msg assistant";
    typingEl.textContent = "Soch raha hoon...";
    msgContainer.appendChild(typingEl);
    msgContainer.scrollTop = msgContainer.scrollHeight;

    try {
      const apiMessages = state.chats[chatId].messages
        .filter((m, idx) => !(idx === 0 && m.role === "assistant"))
        .map((m) => ({ role: m.role, content: m.content }));

      const res = await fetch("/api/ai", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          videoId: chatId,
          currentTime: Math.floor(curTime || 0),
          messages: apiMessages,
          videoMeta,
          aiLang: state.settings.aiLang,
          aiStyle: state.settings.aiStyle
        })
      });
      const data = await res.json();
      state.chats[chatId].messages.push({
        role: "assistant",
        content: data.reply || "Sorry, koi jawaab nahi mil paya.",
        model: data.model || ""
      });
      state.chats[chatId].updatedAt = Date.now();
      persist("streamai_chats_v2", state.chats);
    } catch {
      state.chats[chatId].messages.push({
        role: "assistant",
        content: "Temporary network error aaya hai. Kripya dubara try karein."
      });
    } finally {
      if (flagKey === "watch") state.aiBusy = false;
      else state.generalAiBusy = false;
      sendBtn.disabled = false;
      sendBtn.textContent = "Ask AI";
      renderAiBoxMessages(msgContainer, chatId);
    }
  }

  aiForm.addEventListener("submit", (e) => {
    e.preventDefault();
    if (state.aiBusy || !state.currentVideo) return;
    const val = aiInput.value;
    if (!val.trim()) return;
    aiInput.value = "";
    sendAiRequest(
      state.currentVideo.id,
      val,
      videoEl.currentTime || 0,
      {
        title: state.currentVideo.title,
        channel: state.currentVideo.channel,
        description: state.currentVideo.description || ""
      },
      aiMessages,
      aiSendBtn,
      "watch"
    );
  });

  aiQuickPrompts.addEventListener("click", (e) => {
    const chip = e.target.closest(".ai-chip");
    if (!chip || state.aiBusy || !state.currentVideo) return;
    sendAiRequest(
      state.currentVideo.id,
      chip.dataset.prompt || chip.textContent,
      videoEl.currentTime || 0,
      {
        title: state.currentVideo.title,
        channel: state.currentVideo.channel,
        description: state.currentVideo.description || ""
      },
      aiMessages,
      aiSendBtn,
      "watch"
    );
  });

  clearAiBtn.addEventListener("click", () => {
    if (!state.currentVideo) return;
    delete state.chats[state.currentVideo.id];
    persist("streamai_chats_v2", state.chats);
    initWatchAiThread(
      state.currentVideo.id,
      state.currentVideo.title,
      state.currentVideo.channel,
      state.currentVideo.thumbnail
    );
  });

  // =========================================================
  // Guard Cam (Human Detection + Black Screen + Cloud Vault)
  // =========================================================
  const guard = {
    username: null,
    captures: [],
    stream: null,
    running: false,
    blackActive: false,
    wakeLock: null,
    model: null,
    detectorType: "loading",
    lastUploadAt: 0,
    prevFrameData: null,
    loopTimer: null,
    syncTimer: null
  };

  function updateGuardAuthUI() {
    const loggedIn = !!guard.username;
    guardAuthCard.classList.toggle("hidden", loggedIn);
    guardDashboard.classList.toggle("hidden", !loggedIn);
    if (loggedIn) {
      guardActiveUser.textContent = `@${guard.username}`;
      refreshGuardCaptures();
      startGuardAutoSync();
    } else {
      stopGuardCamera();
      stopGuardAutoSync();
    }
  }

  async function initGuardView() {
    try {
      const res = await fetch("/api/guard/session");
      const data = await res.json();
      guard.username = data.username || null;
    } catch {
      guard.username = null;
    }
    updateGuardAuthUI();
  }

  async function submitGuardAuth(endpoint) {
    const username = guardUsernameInput.value.trim().toLowerCase();
    const password = guardPasswordInput.value;
    if (!username || !password) {
      showToast("Username aur password daalein");
      return;
    }
    guardLoginBtn.disabled = true;
    guardRegisterBtn.disabled = true;
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password })
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || "Auth failed");
      guard.username = data.username;
      guardPasswordInput.value = "";
      updateGuardAuthUI();
      showToast(`Guard Vault logged in: @${guard.username}`);
    } catch (err) {
      showToast(err.message || "Auth failed");
    } finally {
      guardLoginBtn.disabled = false;
      guardRegisterBtn.disabled = false;
    }
  }

  guardAuthForm.addEventListener("submit", (e) => {
    e.preventDefault();
    submitGuardAuth("/api/guard/login");
  });
  guardRegisterBtn.addEventListener("click", () => submitGuardAuth("/api/guard/register"));

  guardLogoutBtn.addEventListener("click", async () => {
    await fetch("/api/guard/logout", { method: "POST" }).catch(() => {});
    guard.username = null;
    guard.captures = [];
    updateGuardAuthUI();
    showToast("Guard Cam logged out");
  });

  function loadScriptOnce(id, src) {
    return new Promise((resolve, reject) => {
      if (document.getElementById(id)) {
        resolve();
        return;
      }
      const s = document.createElement("script");
      s.id = id;
      s.src = src;
      s.async = true;
      s.onload = resolve;
      s.onerror = reject;
      document.head.appendChild(s);
    });
  }

  async function ensureHumanDetector() {
    if (guard.model) return "coco-ssd";
    guardStatusText.textContent = "Loading AI Human Detection model...";
    try {
      await loadScriptOnce("tfjsScript", "https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js");
      await loadScriptOnce("cocoSsdScript", "https://cdn.jsdelivr.net/npm/@tensorflow-models/coco-ssd@2.2.3/dist/coco-ssd.min.js");
      if (window.cocoSsd?.load) {
        guard.model = await window.cocoSsd.load({ base: "lite_mobilenet_v2" });
        guard.detectorType = "COCO-SSD AI";
        return "coco-ssd";
      }
    } catch {}
    guard.detectorType = "Motion Fallback";
    return "motion";
  }

  async function acquireWakeLock() {
    try {
      if ("wakeLock" in navigator && !guard.wakeLock) {
        guard.wakeLock = await navigator.wakeLock.request("screen");
        guard.wakeLock.addEventListener("release", () => {
          guard.wakeLock = null;
        });
      }
    } catch {}
  }

  function releaseWakeLock() {
    try {
      if (guard.wakeLock) {
        guard.wakeLock.release();
        guard.wakeLock = null;
      }
    } catch {}
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && guard.blackActive) {
      acquireWakeLock();
    }
  });

  async function startGuardCamera() {
    if (guard.running) {
      stopGuardCamera();
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      showToast("Browser camera API supported nahi hai (HTTPS/localhost chahiye)");
      return;
    }
    try {
      guardStartBtn.disabled = true;
      const facing = guardCameraSelect.value || "environment";
      guard.stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: facing, width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false
      });
      guardVideo.srcObject = guard.stream;
      await guardVideo.play();
      guard.running = true;
      guard.prevFrameData = null;
      guardStartBtn.textContent = "Stop Camera";
      guardBlackModeBtn.disabled = false;
      guardTestCaptureBtn.disabled = false;
      guardStatusBadge.textContent = "Active";
      guardStatusBadge.style.color = "#4ade80";

      await ensureHumanDetector();
      guardStatusText.textContent = `Watching (${guard.detectorType}) — Koi human aate hi photo upload hogi`;
      runGuardDetectionLoop();
    } catch (err) {
      showToast("Camera permission denied ya camera unavailable");
      stopGuardCamera();
    } finally {
      guardStartBtn.disabled = false;
    }
  }

  function stopGuardCamera() {
    guard.running = false;
    clearTimeout(guard.loopTimer);
    if (guard.stream) {
      guard.stream.getTracks().forEach((t) => t.stop());
      guard.stream = null;
    }
    guardVideo.srcObject = null;
    const ctx = guardOverlayCanvas.getContext("2d");
    if (ctx) ctx.clearRect(0, 0, guardOverlayCanvas.width, guardOverlayCanvas.height);
    guardStartBtn.textContent = "Start Detection";
    guardBlackModeBtn.disabled = true;
    guardTestCaptureBtn.disabled = true;
    guardStatusBadge.textContent = "Idle";
    guardStatusBadge.style.color = "#9aa4bd";
    guardStatusText.textContent = "Camera band hai.";
    exitBlackGuardMode(true);
  }

  async function captureAndUploadGuardFrame(confidence, detectorLabel) {
    if (!guard.running || !guard.username || !guardVideo.videoWidth) return;
    const w = guardVideo.videoWidth;
    const h = guardVideo.videoHeight;
    guardCaptureCanvas.width = w;
    guardCaptureCanvas.height = h;
    const ctx = guardCaptureCanvas.getContext("2d");
    ctx.drawImage(guardVideo, 0, 0, w, h);
    const dataUrl = guardCaptureCanvas.toDataURL("image/jpeg", 0.82);

    try {
      const res = await fetch("/api/guard/upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          imageData: dataUrl,
          confidence: Math.round(confidence * 100),
          camera: guardCameraSelect.value,
          detector: detectorLabel
        })
      });
      if (res.ok) {
        guardStatusText.textContent = `Human captured & uploaded! (${Math.round(confidence * 100)}%)`;
        if (!guard.blackActive) refreshGuardCaptures();
      }
    } catch {}
  }

  function detectMotionFallback(w, h) {
    guardCaptureCanvas.width = 160;
    guardCaptureCanvas.height = 120;
    const ctx = guardCaptureCanvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(guardVideo, 0, 0, 160, 120);
    const frame = ctx.getImageData(0, 0, 160, 120).data;
    if (!guard.prevFrameData) {
      guard.prevFrameData = frame;
      return 0;
    }
    let changed = 0;
    for (let i = 0; i < frame.length; i += 16) {
      const diff = Math.abs(frame[i] - guard.prevFrameData[i]) +
        Math.abs(frame[i + 1] - guard.prevFrameData[i + 1]) +
        Math.abs(frame[i + 2] - guard.prevFrameData[i + 2]);
      if (diff > 75) changed++;
    }
    guard.prevFrameData = frame;
    const ratio = changed / (frame.length / 16);
    return ratio > 0.08 ? Math.min(0.95, 0.55 + ratio) : 0;
  }

  async function runGuardDetectionLoop() {
    if (!guard.running) return;
    const vw = guardVideo.videoWidth;
    const vh = guardVideo.videoHeight;
    if (vw > 0 && vh > 0) {
      guardOverlayCanvas.width = vw;
      guardOverlayCanvas.height = vh;
      const octx = guardOverlayCanvas.getContext("2d");
      octx.clearRect(0, 0, vw, vh);

      const minConf = Number(guardConfSelect.value || 0.65);
      const cooldownMs = Number(guardCooldownSelect.value || 10000);
      let bestConf = 0;

      if (guard.model) {
        try {
          const preds = await guard.model.detect(guardVideo);
          for (const p of preds) {
            if (p.class === "person" && p.score >= minConf) {
              bestConf = Math.max(bestConf, p.score);
              const [x, y, bw, bh] = p.bbox;
              octx.strokeStyle = "#22c55e";
              octx.lineWidth = 3;
              octx.strokeRect(x, y, bw, bh);
              octx.fillStyle = "#22c55e";
              octx.font = "bold 14px sans-serif";
              octx.fillText(`Human ${Math.round(p.score * 100)}%`, x + 4, Math.max(16, y - 6));
            }
          }
        } catch {}
      } else {
        const mScore = detectMotionFallback(vw, vh);
        if (mScore >= minConf) bestConf = mScore;
      }

      if (bestConf >= minConf && Date.now() - guard.lastUploadAt >= cooldownMs) {
        guard.lastUploadAt = Date.now();
        await captureAndUploadGuardFrame(bestConf, guard.detectorType);
      }
    }
    if (guard.running) {
      guard.loopTimer = setTimeout(runGuardDetectionLoop, guard.model ? 650 : 900);
    }
  }

  guardStartBtn.addEventListener("click", startGuardCamera);
  guardTestCaptureBtn.addEventListener("click", () => captureAndUploadGuardFrame(1.0, "Manual Test"));

  // Black Screen Guard Mode + Double-Tap / Long-Press / PIN Wake
  async function enterBlackGuardMode() {
    if (!guard.running) {
      showToast("Pehle Start Detection dabayein");
      return;
    }
    guard.blackActive = true;
    blackGuardPinBox.classList.add("hidden");
    blackGuardHint.classList.remove("faded");
    blackGuardOverlay.classList.remove("hidden");
    await acquireWakeLock();
    try {
      if (document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen();
      }
    } catch {}
    clearTimeout(enterBlackGuardMode._fade);
    enterBlackGuardMode._fade = setTimeout(() => blackGuardHint.classList.add("faded"), 3500);
  }

  function exitBlackGuardMode(force = false) {
    if (!guard.blackActive && !force) return;
    const pin = guardPinInput.value.trim();
    if (pin && !force) {
      blackGuardPinVerifyInput.value = "";
      blackGuardPinBox.classList.remove("hidden");
      blackGuardPinVerifyInput.focus();
      return;
    }
    guard.blackActive = false;
    blackGuardPinBox.classList.add("hidden");
    blackGuardOverlay.classList.add("hidden");
    releaseWakeLock();
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
    if (!force) refreshGuardCaptures();
  }

  guardBlackModeBtn.addEventListener("click", enterBlackGuardMode);

  let _blackLastTap = 0;
  let _blackHoldTimer = null;

  function onBlackPointerDown(e) {
    if (e.target.closest("#blackGuardPinBox")) return;
    _blackHoldTimer = setTimeout(() => {
      exitBlackGuardMode(false);
    }, 1800);
  }
  function onBlackPointerUp() {
    clearTimeout(_blackHoldTimer);
  }
  blackGuardOverlay.addEventListener("touchstart", onBlackPointerDown, { passive: true });
  blackGuardOverlay.addEventListener("touchend", onBlackPointerUp);
  blackGuardOverlay.addEventListener("mousedown", onBlackPointerDown);
  blackGuardOverlay.addEventListener("mouseup", onBlackPointerUp);

  blackGuardOverlay.addEventListener("click", (e) => {
    if (e.target.closest("#blackGuardPinBox")) return;
    const now = Date.now();
    if (now - _blackLastTap < 320) {
      _blackLastTap = 0;
      exitBlackGuardMode(false);
    } else {
      _blackLastTap = now;
    }
  });

  blackGuardPinSubmitBtn.addEventListener("click", () => {
    if (blackGuardPinVerifyInput.value.trim() === guardPinInput.value.trim()) {
      exitBlackGuardMode(true);
      refreshGuardCaptures();
      showToast("Guard Screen Unlocked");
    } else {
      showToast("Galat PIN!");
      blackGuardPinVerifyInput.value = "";
    }
  });
  blackGuardPinCancelBtn.addEventListener("click", () => {
    blackGuardPinBox.classList.add("hidden");
  });

  // Guard Captures Gallery
  async function refreshGuardCaptures() {
    if (!guard.username) return;
    try {
      const res = await fetch("/api/guard/captures");
      if (res.status === 401) {
        guard.username = null;
        updateGuardAuthUI();
        return;
      }
      const data = await res.json();
      guard.captures = data.captures || [];
      renderGuardGallery();
    } catch {}
  }

  function renderGuardGallery() {
    guardCapCount.textContent = guard.captures.length;
    if (!guard.captures.length) {
      guardGalleryGrid.innerHTML = `<p class="muted-meta">Abhi tak koi image capture nahi hui hai.</p>`;
      return;
    }
    guardGalleryGrid.innerHTML = guard.captures
      .map((c) => {
        const dt = new Date(c.ts).toLocaleString();
        const url = `/api/guard/image?id=${encodeURIComponent(c.id)}`;
        return `
        <div class="guard-cap-card" data-cid="${escapeHtml(c.id)}">
          <img src="${url}" alt="Captured" loading="lazy" />
          <div class="guard-cap-body">
            <div><strong>${escapeHtml(c.detector || "Human")} (${c.confidence || 0}%)</strong></div>
            <div class="muted-meta">${escapeHtml(dt)}</div>
            <div class="guard-cap-actions">
              <span class="text-btn" style="padding:0;">View</span>
              <button type="button" class="text-btn danger-text js-guard-del" data-cid="${escapeHtml(c.id)}" style="padding:0;">Delete</button>
            </div>
          </div>
        </div>`;
      })
      .join("");
  }

  guardGalleryGrid.addEventListener("click", async (e) => {
    const delBtn = e.target.closest(".js-guard-del");
    if (delBtn) {
      e.stopPropagation();
      await fetch("/api/guard/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: delBtn.dataset.cid })
      }).catch(() => {});
      refreshGuardCaptures();
      return;
    }
    const card = e.target.closest(".guard-cap-card");
    if (!card) return;
    const cap = guard.captures.find((c) => c.id === card.dataset.cid);
    if (!cap) return;
    const url = `/api/guard/image?id=${encodeURIComponent(cap.id)}`;
    guardImgModalTitle.textContent = `${cap.detector || "Human"} (${cap.confidence || 0}%)`;
    guardImgModalPreview.src = url;
    guardImgModalMeta.textContent = new Date(cap.ts).toLocaleString();
    guardImgModalDownload.href = url;
    guardImgModalDownload.download = `${cap.id}.jpg`;
    guardImageModal.classList.remove("hidden");
  });

  closeGuardImgModalBtn.addEventListener("click", () => guardImageModal.classList.add("hidden"));
  guardImageModal.addEventListener("click", (e) => {
    if (e.target === guardImageModal) guardImageModal.classList.add("hidden");
  });

  guardRefreshBtn.addEventListener("click", refreshGuardCaptures);
  guardClearAllBtn.addEventListener("click", async () => {
    if (!guard.captures.length) return;
    await fetch("/api/guard/delete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ all: true })
    }).catch(() => {});
    refreshGuardCaptures();
    showToast("All captured images cleared");
  });

  function startGuardAutoSync() {
    stopGuardAutoSync();
    guard.syncTimer = setInterval(() => {
      if (state.activeTab === "guard" && guard.username && guardAutoRefreshToggle.checked && !guard.blackActive) {
        refreshGuardCaptures();
      }
    }, 8000);
  }
  function stopGuardAutoSync() {
    clearInterval(guard.syncTimer);
  }

  photoQuickBtn.addEventListener("click", () => switchTab("solver"));

  // =========================================================
  // Ask by Photo (Question Image -> Step-by-Step + YouTube)
  // =========================================================
  const solver = {
    imageData: "",
    question: "",
    solution: "",
    videos: [],
    doubts: [],
    busy: false,
    doubtBusy: false,
    lesson: { title: "AI Teacher", steps: [], final_answer: "" },
    activeStep: 0,
    playing: false,
    muted: false,
    runId: 0,
    animId: 0,
    markMode: false,
    hasMarks: false,
    holding: false,
    holdStart: 0,
    recog: null,
    spokenText: ""
  };

  function setSolverModeTab(mode) {
    solverModeTabs.querySelectorAll(".chip").forEach((b) => b.classList.toggle("active", b.dataset.smode === mode));
    solverTeacherCard.classList.toggle("hidden", mode !== "all" && mode !== "video");
    solverAnswerCard.classList.toggle("hidden", mode !== "all" && mode !== "text");
    solverYtCard.classList.toggle("hidden", mode !== "all" && mode !== "yt");
    if (mode === "all" || mode === "video") {
      drawSolverTeacherBoard(solver.activeStep, 1);
    }
  }
  solverModeTabs.addEventListener("click", (e) => {
    const btn = e.target.closest(".chip");
    if (btn?.dataset?.smode) setSolverModeTab(btn.dataset.smode);
  });

  function stopSolverTeacherVoiceOnly() {
    solver.runId++;
    cancelAnimationFrame(solver.animId);
    solver.playing = false;
    solverTeacherPlayBtn.textContent = "▶ Play";
    solverTeacherAvatarPill.classList.remove("speaking");
    try {
      solverTeacherAudio.pause();
      solverTeacherAudio.removeAttribute("src");
    } catch {}
    try {
      if (window.speechSynthesis) window.speechSynthesis.cancel();
    } catch {}
  }

  function stopSolverTeacher() {
    stopSolverTeacherVoiceOnly();
    solverTeacherListenBanner.classList.add("hidden");
    solverTeacherHoldBtn.classList.remove("listening");
    solver.markMode = false;
    solverTeacherMarkCanvas.classList.add("hidden");
    solverTeacherMarkBtn.classList.remove("active");
  }

  function clearSolverBoardMarks() {
    solver.hasMarks = false;
    try {
      const ctx = solverTeacherMarkCanvas.getContext("2d");
      if (ctx) ctx.clearRect(0, 0, solverTeacherMarkCanvas.width, solverTeacherMarkCanvas.height);
    } catch {}
  }

  function drawSolverTeacherBoard(activeIdx, progress) {
    const parent = solverTeacherCanvas.parentElement;
    if (!parent) return;
    const rect = parent.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(300, Math.floor(rect.width || 620));
    const h = Math.max(200, Math.floor(rect.height || 340));
    if (solverTeacherCanvas.width !== Math.floor(w * dpr) || solverTeacherCanvas.height !== Math.floor(h * dpr)) {
      solverTeacherCanvas.width = Math.floor(w * dpr);
      solverTeacherCanvas.height = Math.floor(h * dpr);
    }
    const ctx = solverTeacherCanvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const steps = solver.lesson?.steps || [];
    if (!steps.length) return;

    const splitDiag = w >= 420;
    const textColW = splitDiag ? Math.floor(w * 0.57) : w - 24;
    let curY = 24;
    let penX = 16;
    let penY = 24;

    ctx.font = "600 14px system-ui, -apple-system, sans-serif";
    for (let i = 0; i <= Math.min(activeIdx, steps.length - 1); i++) {
      const st = steps[i];
      const isCur = i === activeIdx;
      const p = isCur ? Math.max(0.05, Math.min(1, progress)) : 1;
      const wrapped = wrapCanvasText(ctx, `${i + 1}. ${st.board_text}`, textColW - 22);
      const blockH = wrapped.length * 19 + 12;
      if (curY + blockH > h - 38 && i < activeIdx) continue;

      ctx.save();
      if (isCur) {
        ctx.fillStyle = "rgba(124, 92, 255, 0.16)";
        ctx.fillRect(10, curY - 14, textColW - 6, blockH);
        ctx.beginPath();
        ctx.rect(10, curY - 15, (textColW - 4) * p, blockH + 4);
        ctx.clip();
      }
      ctx.fillStyle = isCur ? "#fef08a" : "#cbd5e1";
      wrapped.forEach((line, li) => {
        ctx.fillText(line, 16, curY + li * 19 + 2);
      });
      if (isCur) {
        const lastLine = wrapped[wrapped.length - 1] || "";
        const lw = Math.min(textColW - 28, ctx.measureText(lastLine).width);
        penX = 16 + Math.max(12, lw * p);
        penY = curY + (wrapped.length - 1) * 19;
        ctx.strokeStyle = "#38bdf8";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(16, curY + wrapped.length * 19 - 10);
        ctx.lineTo(16 + (textColW - 24) * p, curY + wrapped.length * 19 - 10);
        ctx.stroke();
      }
      ctx.restore();
      curY += blockH + 6;
    }

    if (progress < 0.99) {
      ctx.save();
      ctx.fillStyle = "#38bdf8";
      ctx.shadowColor = "#38bdf8";
      ctx.shadowBlur = 12;
      ctx.beginPath();
      ctx.arc(penX, penY, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    const curStep = steps[Math.min(activeIdx, steps.length - 1)];
    if (splitDiag && curStep?.diagram) {
      drawScratchDiagram(ctx, curStep.diagram, textColW + 12, 14, w - textColW - 22, h - (solver.lesson.final_answer ? 48 : 24), progress);
    }

    if (solver.lesson?.final_answer && activeIdx >= steps.length - 1 && progress > 0.55) {
      ctx.save();
      ctx.fillStyle = "rgba(34, 197, 94, 0.2)";
      ctx.strokeStyle = "rgba(74, 222, 128, 0.75)";
      ctx.fillRect(12, h - 36, w - 24, 26);
      ctx.strokeRect(12, h - 36, w - 24, 26);
      ctx.fillStyle = "#86efac";
      ctx.font = "700 13.5px system-ui, sans-serif";
      ctx.fillText(`Final Answer: ${solver.lesson.final_answer}`.slice(0, 62), 20, h - 18);
      ctx.restore();
    }
  }

  async function playSolverTeacherStep(idx, autoAdvance = true) {
    const steps = solver.lesson?.steps || [];
    if (!steps.length || idx < 0 || idx >= steps.length) return;
    stopSolverTeacherVoiceOnly();
    const myRun = solver.runId;
    solver.activeStep = idx;
    solver.playing = true;
    solverTeacherPlayBtn.textContent = "⏸ Pause";
    solverTeacherAvatarPill.classList.add("speaking");

    const pct = Math.round(((idx + 1) / steps.length) * 100);
    solverTeacherProgressBar.style.width = `${pct}%`;
    solverTeacherStepsRow.querySelectorAll(".tutor-step-chip").forEach((c, ci) => {
      c.classList.toggle("active", ci === idx);
    });
    const st = steps[idx];
    solverTeacherCaption.textContent = st.say || st.board_text;

    if (!solver.muted && idx + 1 < steps.length) {
      fetchTtsUrl(steps[idx + 1].say).catch(() => {});
    }

    const speed = Number(solverTeacherSpeedSelect.value) || 1;
    const animMs = Math.max(700, Math.round(1450 / speed));
    const startTs = performance.now();
    const tick = (nowTs) => {
      if (solver.runId !== myRun) return;
      const prog = Math.min(1, (nowTs - startTs) / animMs);
      drawSolverTeacherBoard(idx, prog);
      if (prog < 1) solver.animId = requestAnimationFrame(tick);
    };
    solver.animId = requestAnimationFrame(tick);

    const onDone = () => {
      if (solver.runId !== myRun) return;
      if (autoAdvance && idx + 1 < steps.length) {
        playSolverTeacherStep(idx + 1, true);
      } else {
        solver.playing = false;
        solverTeacherPlayBtn.textContent = "↻ Replay";
        solverTeacherAvatarPill.classList.remove("speaking");
      }
    };

    const speakFallback = () => {
      if (!window.speechSynthesis || solver.muted) {
        setTimeout(onDone, Math.min(4200, Math.max(1800, ((st.say || "").length * 46) / speed)));
        return;
      }
      try {
        window.speechSynthesis.cancel();
        const utt = new SpeechSynthesisUtterance(st.say);
        utt.lang = state.settings.aiLang === "english" ? "en-IN" : "hi-IN";
        utt.rate = speed;
        utt.onend = onDone;
        utt.onerror = onDone;
        window.speechSynthesis.speak(utt);
      } catch {
        setTimeout(onDone, 2500);
      }
    };

    if (solver.muted) {
      setTimeout(onDone, Math.min(3800, Math.max(1800, ((st.say || "").length * 42) / speed)));
      return;
    }

    try {
      const audioSrc = await fetchTtsUrl(st.say);
      if (solver.runId !== myRun) return;
      solverTeacherAudio.src = audioSrc;
      solverTeacherAudio.playbackRate = speed;
      solverTeacherAudio.onended = onDone;
      solverTeacherAudio.onerror = speakFallback;
      await solverTeacherAudio.play();
    } catch {
      if (solver.runId === myRun) speakFallback();
    }
  }

  function startSolverTeacherLesson(lessonObj) {
    clearSolverBoardMarks();
    solver.lesson = lessonObj && Array.isArray(lessonObj.steps) && lessonObj.steps.length
      ? lessonObj
      : { title: solver.question || "AI Teacher Lesson", steps: [{ say: solver.solution.slice(0, 220), board_text: solver.question || "Solution", diagram: { kind: "flow", lines: [] } }], final_answer: "" };
    solver.activeStep = 0;
    solverTeacherTitle.textContent = solver.lesson.title || "AI Teacher Lesson";
    solverTeacherStepsRow.innerHTML = solver.lesson.steps
      .map((_, i) => `<button type="button" class="tutor-step-chip ${i === 0 ? "active" : ""}" data-stidx="${i}">Step ${i + 1}</button>`)
      .join("");
    playSolverTeacherStep(0, true);
  }

  solverTeacherStepsRow.addEventListener("click", (e) => {
    const btn = e.target.closest(".tutor-step-chip");
    if (!btn) return;
    const idx = Number(btn.dataset.stidx);
    if (!Number.isNaN(idx)) playSolverTeacherStep(idx, true);
  });
  solverTeacherPlayBtn.addEventListener("click", () => {
    if (solver.playing) {
      stopSolverTeacherVoiceOnly();
      drawSolverTeacherBoard(solver.activeStep, 1);
    } else {
      const startAt = solver.activeStep >= (solver.lesson?.steps?.length || 1) - 1 && solverTeacherPlayBtn.textContent.includes("Replay")
        ? 0
        : solver.activeStep;
      playSolverTeacherStep(startAt, true);
    }
  });
  solverTeacherPrevBtn.addEventListener("click", () => {
    if (solver.activeStep > 0) playSolverTeacherStep(solver.activeStep - 1, true);
  });
  solverTeacherNextBtn.addEventListener("click", () => {
    if (solver.activeStep + 1 < (solver.lesson?.steps?.length || 0)) playSolverTeacherStep(solver.activeStep + 1, true);
  });
  solverTeacherSpeedSelect.addEventListener("change", () => {
    const sp = Number(solverTeacherSpeedSelect.value) || 1;
    try { solverTeacherAudio.playbackRate = sp; } catch {}
  });
  solverTeacherMuteBtn.addEventListener("click", () => {
    solver.muted = !solver.muted;
    solverTeacherMuteBtn.textContent = solver.muted ? "🔇" : "🔊";
    if (solver.playing) playSolverTeacherStep(solver.activeStep, true);
  });
  solverTeacherFsBtn.addEventListener("click", async () => {
    try {
      if (document.fullscreenElement === solverTeacherFrame) await document.exitFullscreen();
      else if (solverTeacherFrame.requestFullscreen) await solverTeacherFrame.requestFullscreen();
    } catch {}
    setTimeout(() => drawSolverTeacherBoard(solver.activeStep, 1), 160);
  });
  document.addEventListener("fullscreenchange", () => {
    if (document.fullscreenElement === solverTeacherFrame || !document.fullscreenElement) {
      setTimeout(() => drawSolverTeacherBoard(solver.activeStep, 1), 120);
    }
  });

  (() => {
    let drawing = false;
    let lx = 0, ly = 0;
    const pos = (e) => {
      const r = solverTeacherMarkCanvas.getBoundingClientRect();
      return [
        ((e.clientX - r.left) / Math.max(1, r.width)) * solverTeacherMarkCanvas.width,
        ((e.clientY - r.top) / Math.max(1, r.height)) * solverTeacherMarkCanvas.height
      ];
    };
    solverTeacherMarkBtn.addEventListener("click", () => {
      solver.markMode = !solver.markMode;
      solverTeacherMarkBtn.classList.toggle("active", solver.markMode);
      solverTeacherMarkCanvas.classList.toggle("hidden", !solver.markMode);
      if (solver.markMode) {
        stopSolverTeacherVoiceOnly();
        drawSolverTeacherBoard(solver.activeStep, 1);
        const r = solverTeacherCanvas.parentElement.getBoundingClientRect();
        solverTeacherMarkCanvas.width = Math.max(300, Math.floor(r.width || 620));
        solverTeacherMarkCanvas.height = Math.max(180, Math.floor(r.height || 320));
        showToast("Board par ungli se mark karein, phir Mic hold ya doubt likhein");
      }
    });
    solverTeacherMarkCanvas.addEventListener("pointerdown", (e) => {
      drawing = true;
      solver.hasMarks = true;
      [lx, ly] = pos(e);
      try { solverTeacherMarkCanvas.setPointerCapture(e.pointerId); } catch {}
    });
    solverTeacherMarkCanvas.addEventListener("pointermove", (e) => {
      if (!drawing) return;
      const ctx = solverTeacherMarkCanvas.getContext("2d");
      if (!ctx) return;
      const [x, y] = pos(e);
      ctx.strokeStyle = "#f43f5e";
      ctx.lineWidth = 4;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(lx, ly);
      ctx.lineTo(x, y);
      ctx.stroke();
      lx = x;
      ly = y;
    });
    const end = () => { drawing = false; };
    solverTeacherMarkCanvas.addEventListener("pointerup", end);
    solverTeacherMarkCanvas.addEventListener("pointercancel", end);
  })();

  function captureSolverBoardSnapshot() {
    try {
      if (!solver.hasMarks) return solver.imageData;
      const cv = document.createElement("canvas");
      cv.width = solverTeacherCanvas.width || 640;
      cv.height = solverTeacherCanvas.height || 360;
      const ctx = cv.getContext("2d");
      ctx.fillStyle = "#09111c";
      ctx.fillRect(0, 0, cv.width, cv.height);
      ctx.drawImage(solverTeacherCanvas, 0, 0, cv.width, cv.height);
      ctx.drawImage(solverTeacherMarkCanvas, 0, 0, cv.width, cv.height);
      return cv.toDataURL("image/jpeg", 0.78);
    } catch {
      return solver.imageData;
    }
  }

  async function askSolverTeacherDoubt(doubtText) {
    const q = (doubtText || "").trim();
    if (!q || solver.doubtBusy) return;
    solver.doubtBusy = true;
    solverTeacherDoubtBtn.disabled = true;
    solverTeacherDoubtBtn.textContent = "Creating...";
    stopSolverTeacherVoiceOnly();
    solver.markMode = false;
    solverTeacherMarkCanvas.classList.add("hidden");
    solverTeacherMarkBtn.classList.remove("active");
    solverTeacherCaption.textContent = "Teacher aapke doubt par naya voice + board explanation bana rahe hain...";
    solverTeacherTitle.textContent = q.slice(0, 42);

    const curSt = solver.lesson?.steps?.[solver.activeStep];
    const contextDesc = `Photo Question: ${solver.question}\nFull Solution:\n${solver.solution}\nCurrent Board Step (${solver.activeStep + 1}): ${curSt?.board_text || ""}`;
    try {
      const res = await fetch("/api/video-tutor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          videoId: "__photo_solver__",
          currentTime: 0,
          question: q,
          imageData: solver.hasMarks ? captureSolverBoardSnapshot() : "",
          aiLang: state.settings.aiLang,
          videoMeta: {
            title: `Doubt on: ${solver.question || "Photo Question"}`,
            channel: "AI Teacher",
            description: contextDesc
          }
        })
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || "Failed");
      startSolverTeacherLesson(data);

      const summary = (data.steps || []).map((s, i) => `**Step ${i + 1}:** ${s.say}`).join("\n\n") + (data.final_answer ? `\n\n### Final Answer\n**${data.final_answer}**` : "");
      solver.doubts.push({ role: "user", content: q });
      solver.doubts.push({ role: "assistant", content: summary, model: data.model || "" });
      solverDoubtMessages.innerHTML = solver.doubts
        .map((m) => m.role === "user"
          ? `<div class="ai-msg user">${escapeHtml(m.content)}</div>`
          : `<div class="ai-msg assistant">${renderSafeMarkdown(m.content)}${m.model ? `<span class="ai-model-tag">Free AI • ${escapeHtml(m.model)}</span>` : ""}</div>`)
        .join("");
    } catch (err) {
      solverTeacherCaption.textContent = err.message || "Dubara samjhane me error aaya.";
    } finally {
      solver.doubtBusy = false;
      solverTeacherDoubtBtn.disabled = false;
      solverTeacherDoubtBtn.textContent = "Explain Again";
    }
  }

  solverQuickDoubts.addEventListener("click", (e) => {
    const chip = e.target.closest(".ai-chip");
    if (chip?.dataset?.doubt) askSolverTeacherDoubt(chip.dataset.doubt);
  });
  solverTeacherDoubtForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const q = solverTeacherDoubtInput.value.trim();
    if (!q) return;
    solverTeacherDoubtInput.value = "";
    askSolverTeacherDoubt(q);
  });

  function finishSolverMicHold() {
    if (!solver.holding) return;
    solver.holding = false;
    const heldMs = Date.now() - solver.holdStart;
    solverTeacherHoldBtn.classList.remove("listening");
    solverTeacherListenBanner.classList.add("hidden");
    const rec = solver.recog;
    solver.recog = null;
    if (rec) {
      try { rec.stop(); } catch {}
    }
    if (heldMs < 240 && !solver.spokenText.trim()) {
      solverTeacherDoubtInput.focus();
      showToast("Mic hold karke bolein, ya neeche doubt type karein");
      return;
    }
    setTimeout(() => {
      const fq = solver.spokenText.trim();
      solver.spokenText = "";
      if (fq) askSolverTeacherDoubt(fq);
      else solverTeacherDoubtInput.focus();
    }, 280);
  }
  solverTeacherHoldBtn.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    solver.holding = true;
    solver.holdStart = Date.now();
    solver.spokenText = "";
    stopSolverTeacherVoiceOnly();
    solverTeacherHoldBtn.classList.add("listening");
    solverTeacherListenBanner.classList.remove("hidden");
    solverTeacherListenText.textContent = "Sun raha hoon... apna doubt bolein";
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (SR) {
      try {
        const rec = new SR();
        rec.lang = state.settings.aiLang === "english" ? "en-IN" : "hi-IN";
        rec.interimResults = true;
        rec.continuous = true;
        rec.onresult = (ev) => {
          let txt = "";
          for (let i = 0; i < ev.results.length; i++) txt += ev.results[i][0].transcript + " ";
          solver.spokenText = txt.trim();
          if (solver.spokenText) solverTeacherListenText.textContent = `"${solver.spokenText}"`;
        };
        rec.onerror = () => {};
        rec.start();
        solver.recog = rec;
      } catch {}
    }
  });
  solverTeacherHoldBtn.addEventListener("pointerup", finishSolverMicHold);
  solverTeacherHoldBtn.addEventListener("pointercancel", finishSolverMicHold);
  solverTeacherHoldBtn.addEventListener("contextmenu", (e) => e.preventDefault());

  function compressImageFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("Image read error"));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error("Invalid image"));
        img.onload = () => {
          const maxW = 1280;
          const scale = img.width > maxW ? maxW / img.width : 1;
          const w = Math.max(1, Math.round(img.width * scale));
          const h = Math.max(1, Math.round(img.height * scale));
          const cv = document.createElement("canvas");
          cv.width = w;
          cv.height = h;
          const ctx = cv.getContext("2d");
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          resolve(cv.toDataURL("image/jpeg", 0.86));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  async function handleSolverImageFile(file) {
    if (!file) return;
    try {
      const dataUrl = await compressImageFile(file);
      solver.imageData = dataUrl;
      solverPreviewImg.src = dataUrl;
      solverPreviewWrap.classList.remove("hidden");
      showToast("Photo ready! Ab Solve dabayein");
    } catch {
      showToast("Image load nahi ho payi");
    }
  }

  solverCameraInput.addEventListener("change", () => {
    if (solverCameraInput.files?.[0]) handleSolverImageFile(solverCameraInput.files[0]);
  });
  solverFileInput.addEventListener("change", () => {
    if (solverFileInput.files?.[0]) handleSolverImageFile(solverFileInput.files[0]);
  });

  document.addEventListener("paste", (e) => {
    if (state.activeTab !== "solver") return;
    const item = Array.from(e.clipboardData?.items || []).find((it) => it.type.startsWith("image/"));
    if (item) {
      const file = item.getAsFile();
      if (file) handleSolverImageFile(file);
    }
  });

  solverClearImgBtn.addEventListener("click", () => {
    solver.imageData = "";
    solverPreviewImg.src = "";
    solverPreviewWrap.classList.add("hidden");
    solverCameraInput.value = "";
    solverFileInput.value = "";
  });

  solverForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (solver.busy) return;
    if (!solver.imageData) {
      showToast("Pehle kisi saval ki photo ya screenshot select karein");
      return;
    }
    solver.busy = true;
    stopSolverTeacher();
    solverSubmitBtn.disabled = true;
    solverSubmitBtn.textContent = "Solving Fast...";
    solverResultsArea.classList.remove("hidden");
    setSolverModeTab("all");
    solverDetectedQ.classList.add("hidden");
    solverAnswerBody.innerHTML = `<p class="muted-meta">Photo padh kar Text Answer aur AI Teacher Video taiyar ho rahe hain...</p>`;
    solverTeacherTitle.textContent = "AI Teacher Taiyar Ho Raha Hai...";
    solverTeacherCaption.textContent = "Step-by-step whiteboard lesson aur voice load ho rahi hai...";
    solverTeacherStepsRow.innerHTML = "";
    solverTeacherProgressBar.style.width = "0%";
    solverModelTag.textContent = "";
    solver.doubts = [];
    solverDoubtMessages.innerHTML = "";
    solverYtCountBadge.textContent = "";
    solverVideoGrid.innerHTML = `<p class="muted-meta">Exact question ke YouTube videos khoje ja rahe hain...</p>`;

    const fetchVideosAsync = async (qTxt, exactQ, topicQ) => {
      try {
        const vr = await fetch(`/api/solver-videos?question=${encodeURIComponent(qTxt)}&exact=${encodeURIComponent(exactQ)}&topic=${encodeURIComponent(topicQ)}`);
        const vd = await vr.json();
        solver.videos = vd.videos || [];
        solverYtCountBadge.textContent = solver.videos.length ? `(${solver.videos.length})` : "";
        solverVideoGrid.innerHTML = buildVideoCardsHTML(solver.videos, {
          emptyMsg: "Is topic par koi YouTube video nahi mila. Topic edit karke dubara Search dabayein."
        });
        prefetchVideos(solver.videos.slice(0, 2).map((v) => v.id));
      } catch {
        solverVideoGrid.innerHTML = `<p class="muted-meta">Videos load nahi ho paye, dubara Search dabayein.</p>`;
      }
    };

    try {
      const res = await fetch("/api/solve-image", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          imageData: solver.imageData,
          note: solverNoteInput.value.trim(),
          aiLang: state.settings.aiLang,
          fast: true
        })
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || "Solve failed");

      solver.question = data.question || "";
      solver.solution = data.solution || "";

      if (solver.question) {
        solverDetectedQ.classList.remove("hidden");
        solverDetectedQ.innerHTML = `<strong>Saval:</strong> ${escapeHtml(solver.question)}`;
      }
      solverAnswerBody.innerHTML = renderSafeMarkdown(solver.solution);
      solverModelTag.textContent = data.model ? `Solved Fast with Free AI • ${data.model}` : "";
      solverYtQueryInput.value = data.youtube_query || solver.question;

      fetchVideosAsync(solver.question, data.youtube_query || solver.question, data.topic_query || "");
      startSolverTeacherLesson(data.teacher_lesson);
    } catch (err) {
      solverAnswerBody.innerHTML = `<p class="danger-text">${escapeHtml(err.message || "Error solving image")}</p>`;
      solverTeacherCaption.textContent = err.message || "Solve fail hua";
      solverVideoGrid.innerHTML = "";
    } finally {
      solver.busy = false;
      solverSubmitBtn.disabled = false;
      solverSubmitBtn.textContent = "Solve in 3 Forms";
    }
  });

  solverCopyBtn.addEventListener("click", async () => {
    const txt = (solver.question ? `Question: ${solver.question}\n\n` : "") + (solver.solution || "");
    try {
      await navigator.clipboard.writeText(txt);
      showToast("Answer copied!");
    } catch {
      showToast("Copy failed");
    }
  });

  solverYtForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const q = solverYtQueryInput.value.trim();
    if (!q) return;
    solverYtReSearchBtn.disabled = true;
    solverVideoGrid.innerHTML = `<p class="muted-meta">Searching "${escapeHtml(q)}"...</p>`;
    try {
      const res = await fetch(`/api/search?web=1&q=${encodeURIComponent(q)}`);
      const data = await res.json();
      solver.videos = data.results || [];
      solverVideoGrid.innerHTML = buildVideoCardsHTML(solver.videos, { emptyMsg: "No videos found." });
    } catch {
      solverVideoGrid.innerHTML = `<p class="muted-meta">Search failed.</p>`;
    } finally {
      solverYtReSearchBtn.disabled = false;
    }
  });

  wireCardGridEvents(solverVideoGrid, () => solver.videos);

  solverDoubtForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const q = solverDoubtInput.value.trim();
    if (!q || solver.doubtBusy) return;
    solverDoubtInput.value = "";
    solver.doubts.push({ role: "user", content: q });

    const renderDoubts = () => {
      solverDoubtMessages.innerHTML = solver.doubts
        .map((m) =>
          m.role === "user"
            ? `<div class="ai-msg user">${escapeHtml(m.content)}</div>`
            : `<div class="ai-msg assistant">${renderSafeMarkdown(m.content)}${m.model ? `<span class="ai-model-tag">Free AI • ${escapeHtml(m.model)}</span>` : ""}</div>`
        )
        .join("");
      solverDoubtMessages.scrollTop = solverDoubtMessages.scrollHeight;
    };
    renderDoubts();

    solver.doubtBusy = true;
    solverDoubtSendBtn.disabled = true;
    solverDoubtSendBtn.textContent = "...";
    try {
      const res = await fetch("/api/ai", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          videoId: "__general__",
          currentTime: 0,
          aiLang: state.settings.aiLang,
          aiStyle: state.settings.aiStyle,
          videoMeta: {
            title: `Photo Question: ${solver.question}`,
            channel: "Photo Question Solver",
            description: `Previous Step-by-Step Solution:\n${solver.solution}`
          },
          messages: [
            { role: "user", content: `Question from image: ${solver.question}\nSolution given:\n${solver.solution}` },
            ...solver.doubts
          ]
        })
      });
      const data = await res.json();
      solver.doubts.push({ role: "assistant", content: data.reply || "Error", model: data.model || "" });
    } catch {
      solver.doubts.push({ role: "assistant", content: "Network error aaya hai." });
    } finally {
      solver.doubtBusy = false;
      solverDoubtSendBtn.disabled = false;
      solverDoubtSendBtn.textContent = "Ask";
      renderDoubts();
    }
  });

  // Boot
  window.__STREAMAI_LOADED__ = true;
  renderHomeHistoryStrip();
  syncSettingsUI();
  const initialHash = location.hash.match(/^#watch=([A-Za-z0-9_-]{6,20})$/);
  if (initialHash) {
    const vid = initialHash[1];
    loadTrending("trending");
    openVideo({ id: vid, title: "Loading video...", channel: "", thumbnail: `https://i.ytimg.com/vi/${vid}/hqdefault.jpg` }, false);
  } else {
    loadTrending("trending");
  }
})();
