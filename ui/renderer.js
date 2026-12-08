/**
 * Quran Widget — Renderer Controller
 * Manages verse rendering, dynamic window height sync, Surah/Ayah picker,
 * bookmarks, theme & typography toggles, and keyboard shortcuts.
 */
(() => {
  const tauri = window.__TAURI__;
  if (!tauri || !tauri.core || !tauri.event) return;

  const { invoke } = tauri.core;
  const { listen } = tauri.event;

  const api = {
    getBootstrap: () => invoke("get_bootstrap"),
    navigate: (action) => invoke("navigate", { action }),
    selectSurahAyah: (surahNumber, ayahNumber) =>
      invoke("select_surah_ayah", { surahNumber, ayahNumber }),
    selectIndex: (index) => invoke("select_index", { index }),
    toggleBookmark: (index) => invoke("toggle_bookmark", { index }),
    getBookmarks: () => invoke("get_bookmarks"),
    updateSettings: (patch) => invoke("update_settings", { patch }),
    copyAyah: (index) => invoke("copy_ayah", { index }),
    setHeight: (height) => {
      invoke("set_height", { height }).catch(() => {});
    },
    hide: () => {
      invoke("hide_widget").catch(() => {});
    },
    resetPosition: () => {
      invoke("reset_position").catch(() => {});
    },
    onStateChanged: (callback) => {
      listen("widget:state-changed", (event) => callback(event.payload));
    },
  };

  const FONT_SIZES = ["sm", "md", "lg"];
  const PIN_MODES = ["desktop", "always-on-top", "normal"];
  const PIN_LABELS = {
    desktop: "Window mode: Stay on Desktop (click to switch)",
    "always-on-top": "Window mode: Always on Top (click to switch)",
    normal: "Window mode: Standard Window (click to switch)",
  };

  const dom = {
    root: document.documentElement,
    shell: document.getElementById("widget-shell"),
    surahTrigger: document.getElementById("surah-trigger"),
    ayahRef: document.getElementById("ayah-ref"),
    dailyBtn: document.getElementById("daily-btn"),
    bookmarkBtn: document.getElementById("bookmark-btn"),
    pinBtn: document.getElementById("pin-btn"),
    themeBtn: document.getElementById("theme-btn"),
    themeIconMoon: document.getElementById("theme-icon-moon"),
    themeIconSun: document.getElementById("theme-icon-sun"),
    hideBtn: document.getElementById("hide-btn"),
    verseScroll: document.getElementById("verse-scroll"),
    ayahArabic: document.getElementById("ayah-arabic"),
    verseDivider: document.getElementById("verse-divider"),
    ayahBangla: document.getElementById("ayah-bangla"),
    prevBtn: document.getElementById("prev-btn"),
    nextBtn: document.getElementById("next-btn"),
    randomBtn: document.getElementById("random-btn"),
    copyBtn: document.getElementById("copy-btn"),
    copyIcon: document.getElementById("copy-icon"),
    copiedIcon: document.getElementById("copied-icon"),
    copyLabel: document.getElementById("copy-label"),
    sizeDecBtn: document.getElementById("size-dec-btn"),
    sizeIncBtn: document.getElementById("size-inc-btn"),
    drawerBtn: document.getElementById("drawer-btn"),
    bookmarkDot: document.getElementById("bookmark-dot"),
    drawer: document.getElementById("drawer"),
    tabSurahs: document.getElementById("tab-surahs"),
    tabBookmarks: document.getElementById("tab-bookmarks"),
    savedCount: document.getElementById("saved-count"),
    translationToggleBtn: document.getElementById("translation-toggle-btn"),
    panelSurahs: document.getElementById("panel-surahs"),
    panelBookmarks: document.getElementById("panel-bookmarks"),
    surahSearch: document.getElementById("surah-search"),
    ayahJumpForm: document.getElementById("ayah-jump-form"),
    ayahJumpInput: document.getElementById("ayah-jump-input"),
    surahList: document.getElementById("surah-list"),
    bookmarkList: document.getElementById("bookmark-list"),
    bookmarksEmpty: document.getElementById("bookmarks-empty"),
  };

  let state = null;
  let surahs = [];
  let drawerOpen = false;
  let activeTab = "surahs";
  let copyTimer = null;
  let heightRaf = null;

  function scheduleHeightSync() {
    if (heightRaf) cancelAnimationFrame(heightRaf);
    heightRaf = requestAnimationFrame(() => {
      const rect = dom.shell.getBoundingClientRect();
      // 14px top + 14px bottom body margin for crisp outer shadow
      const totalHeight = Math.ceil(rect.height + 28);
      api.setHeight(totalHeight);
    });
  }

  function applyState(nextState) {
    if (!nextState) return;
    state = nextState;
    const { ayah, isDaily, bookmarked, settings } = state;

    // Theme & text size
    dom.root.setAttribute("data-theme", settings.theme);
    dom.root.setAttribute("data-size", settings.fontSize);

    const isDark = settings.theme === "dark";
    dom.themeIconMoon.classList.toggle("hidden", isDark);
    dom.themeIconSun.classList.toggle("hidden", !isDark);

    // Pin button indicator
    dom.pinBtn.title = PIN_LABELS[settings.pinMode] || PIN_LABELS.desktop;
    dom.pinBtn.classList.toggle("is-pinned", settings.pinMode === "always-on-top");

    // Bookmark indicator
    dom.bookmarkBtn.classList.toggle("is-active", bookmarked);
    dom.bookmarkBtn.setAttribute("aria-pressed", String(bookmarked));
    const bookmarkSvg = dom.bookmarkBtn.querySelector("path");
    if (bookmarkSvg) {
      bookmarkSvg.setAttribute("fill", bookmarked ? "currentColor" : "none");
    }

    const savedTotal = settings.bookmarks.length;
    dom.savedCount.textContent = String(savedTotal);
    dom.bookmarkDot.classList.toggle("hidden", savedTotal === 0);

    // Daily badge vs jump-to-today button
    dom.dailyBtn.textContent = isDaily ? "Daily" : "Today";
    dom.dailyBtn.classList.toggle("is-today", isDaily);
    dom.dailyBtn.title = isDaily
      ? "Showing today's daily ayah"
      : "Return to today's daily ayah (D)";

    // Surah & Ayah reference
    dom.ayahRef.textContent = `${ayah.surah}, ${ayah.ayah}`;
    dom.surahTrigger.title = `Surah ${ayah.surahNumber}: ${ayah.surah}, Ayah ${ayah.ayah} — Click to browse (S)`;

    // Verse text & alignment (long ayahs align naturally for easy reading)
    const isLong = ayah.text.length > 165 || ayah.translation.length > 220;
    dom.ayahArabic.textContent = ayah.text;
    dom.ayahArabic.classList.toggle("is-long", isLong);

    const showBangla = Boolean(settings.showTranslation);
    dom.verseDivider.classList.toggle("hidden", !showBangla);
    dom.ayahBangla.classList.toggle("hidden", !showBangla);
    dom.ayahBangla.textContent = ayah.translation;
    dom.ayahBangla.classList.toggle("is-long", isLong);
    dom.translationToggleBtn.textContent = showBangla ? "Bangla: On" : "Bangla: Off";

    // Font size stepper bounds
    const sizeIdx = FONT_SIZES.indexOf(settings.fontSize);
    dom.sizeDecBtn.disabled = sizeIdx <= 0;
    dom.sizeIncBtn.disabled = sizeIdx >= FONT_SIZES.length - 1;

    // Sync Ayah jumper input bounds to current surah
    const currentSurah = surahs[ayah.surahNumber - 1];
    if (currentSurah) {
      dom.ayahJumpInput.max = String(currentSurah.count);
      dom.ayahJumpInput.value = String(ayah.ayah);
      dom.ayahJumpInput.title = `Jump to ayah (1–${currentSurah.count}) in ${currentSurah.name}`;
    }

    // Reset scroll to top on verse change
    dom.verseScroll.scrollTop = 0;

    if (drawerOpen) {
      if (activeTab === "surahs") {
        renderSurahList(dom.surahSearch.value);
      } else {
        refreshBookmarksList();
      }
    }

    scheduleHeightSync();
  }

  function renderSurahList(query = "") {
    const q = query.trim().toLowerCase();
    const filtered = q
      ? surahs.filter(
          (s) =>
            s.name.toLowerCase().includes(q) ||
            String(s.number) === q ||
            `${s.number}`.startsWith(q)
        )
      : surahs;

    const currentSurahNumber = state ? state.ayah.surahNumber : 1;
    dom.surahList.textContent = "";

    const frag = document.createDocumentFragment();
    for (const s of filtered) {
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "list-row";
      if (s.number === currentSurahNumber) {
        btn.classList.add("is-current");
      }

      const main = document.createElement("span");
      main.className = "row-main";

      const num = document.createElement("span");
      num.className = "row-num";
      num.textContent = String(s.number);

      const title = document.createElement("span");
      title.className = "row-title";
      title.textContent = s.name;

      const meta = document.createElement("span");
      meta.className = "row-meta";
      meta.textContent = `${s.count} ayahs`;

      main.append(num, title);
      btn.append(main, meta);

      btn.addEventListener("click", async () => {
        const next = await api.selectSurahAyah(s.number, 1);
        applyState(next);
      });

      li.appendChild(btn);
      frag.appendChild(li);
    }

    if (filtered.length === 0) {
      const empty = document.createElement("li");
      empty.className = "empty-note";
      empty.textContent = `No surah matches "${query.trim()}".`;
      frag.appendChild(empty);
    }

    dom.surahList.appendChild(frag);
  }

  async function refreshBookmarksList() {
    const items = await api.getBookmarks();
    dom.bookmarkList.textContent = "";
    dom.bookmarksEmpty.classList.toggle("hidden", items.length > 0);

    const frag = document.createDocumentFragment();
    for (const item of items) {
      const li = document.createElement("li");
      li.className = "bookmark-item";

      const selectBtn = document.createElement("button");
      selectBtn.type = "button";
      selectBtn.className = "list-row";
      if (state && state.ayah.index === item.index) {
        selectBtn.classList.add("is-current");
      }

      const preview = document.createElement("span");
      preview.className = "bookmark-preview";

      const ref = document.createElement("span");
      ref.className = "bookmark-ref";
      ref.textContent = `${item.surah}, Ayah ${item.ayah}`;

      const snippet = document.createElement("span");
      snippet.className = "bookmark-snippet";
      snippet.textContent = item.translation || item.text;

      preview.append(ref, snippet);
      selectBtn.appendChild(preview);
      selectBtn.addEventListener("click", async () => {
        const next = await api.selectIndex(item.index);
        applyState(next);
      });

      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "icon-btn icon-btn-close";
      removeBtn.title = "Remove bookmark";
      removeBtn.setAttribute("aria-label", `Remove ${item.surah} Ayah ${item.ayah} from saved`);
      removeBtn.textContent = "×";
      removeBtn.addEventListener("click", async (event) => {
        event.stopPropagation();
        const res = await api.toggleBookmark(item.index);
        applyState(res.state);
      });

      li.append(selectBtn, removeBtn);
      frag.appendChild(li);
    }

    dom.bookmarkList.appendChild(frag);
    scheduleHeightSync();
  }

  function setDrawerOpen(open, tab) {
    drawerOpen = open;
    if (tab) activeTab = tab;

    dom.drawer.classList.toggle("hidden", !drawerOpen);
    dom.drawerBtn.setAttribute("aria-expanded", String(drawerOpen));
    dom.surahTrigger.setAttribute("aria-expanded", String(drawerOpen));
    dom.drawerBtn.classList.toggle("is-active", drawerOpen);

    if (drawerOpen) {
      setActiveTab(activeTab);
    }
    scheduleHeightSync();
  }

  function setActiveTab(tab) {
    activeTab = tab;
    const isSurahs = tab === "surahs";
    dom.tabSurahs.classList.toggle("is-active", isSurahs);
    dom.tabSurahs.setAttribute("aria-selected", String(isSurahs));
    dom.tabBookmarks.classList.toggle("is-active", !isSurahs);
    dom.tabBookmarks.setAttribute("aria-selected", String(!isSurahs));

    dom.panelSurahs.classList.toggle("hidden", !isSurahs);
    dom.panelBookmarks.classList.toggle("hidden", isSurahs);

    if (isSurahs) {
      renderSurahList(dom.surahSearch.value);
    } else {
      refreshBookmarksList();
    }
    scheduleHeightSync();
  }

  async function handleCopy() {
    if (!state) return;
    await api.copyAyah(state.ayah.index);
    dom.copyBtn.classList.add("is-copied");
    dom.copyIcon.classList.add("hidden");
    dom.copiedIcon.classList.remove("hidden");
    dom.copyLabel.textContent = "Copied";

    if (copyTimer) clearTimeout(copyTimer);
    copyTimer = setTimeout(() => {
      dom.copyBtn.classList.remove("is-copied");
      dom.copyIcon.classList.remove("hidden");
      dom.copiedIcon.classList.add("hidden");
      dom.copyLabel.textContent = "Copy";
    }, 1500);
  }

  async function stepFontSize(delta) {
    if (!state) return;
    const idx = FONT_SIZES.indexOf(state.settings.fontSize);
    const nextIdx = Math.min(Math.max(0, idx + delta), FONT_SIZES.length - 1);
    if (nextIdx === idx) return;
    const next = await api.updateSettings({ fontSize: FONT_SIZES[nextIdx] });
    applyState(next);
  }

  function bindEvents() {
    dom.surahTrigger.addEventListener("click", () => {
      if (drawerOpen && activeTab === "surahs") {
        setDrawerOpen(false);
      } else {
        setDrawerOpen(true, "surahs");
        dom.surahSearch.focus();
      }
    });

    dom.drawerBtn.addEventListener("click", () => {
      setDrawerOpen(!drawerOpen, activeTab);
    });

    dom.tabSurahs.addEventListener("click", () => setActiveTab("surahs"));
    dom.tabBookmarks.addEventListener("click", () => setActiveTab("bookmarks"));

    dom.translationToggleBtn.addEventListener("click", async () => {
      if (!state) return;
      const next = await api.updateSettings({
        showTranslation: !state.settings.showTranslation,
      });
      applyState(next);
    });

    dom.dailyBtn.addEventListener("click", async () => {
      if (!state || state.isDaily) return;
      applyState(await api.navigate("daily"));
    });

    dom.prevBtn.addEventListener("click", async () => {
      applyState(await api.navigate("prev"));
    });

    dom.nextBtn.addEventListener("click", async () => {
      applyState(await api.navigate("next"));
    });

    dom.randomBtn.addEventListener("click", async () => {
      applyState(await api.navigate("random"));
    });

    dom.bookmarkBtn.addEventListener("click", async () => {
      if (!state) return;
      const res = await api.toggleBookmark(state.ayah.index);
      applyState(res.state);
    });

    dom.pinBtn.addEventListener("click", async () => {
      if (!state) return;
      const idx = PIN_MODES.indexOf(state.settings.pinMode);
      const nextMode = PIN_MODES[(idx + 1) % PIN_MODES.length];
      applyState(await api.updateSettings({ pinMode: nextMode }));
    });

    dom.themeBtn.addEventListener("click", async () => {
      if (!state) return;
      const nextTheme = state.settings.theme === "dark" ? "light" : "dark";
      applyState(await api.updateSettings({ theme: nextTheme }));
    });

    dom.hideBtn.addEventListener("click", () => api.hide());
    dom.copyBtn.addEventListener("click", handleCopy);
    dom.sizeDecBtn.addEventListener("click", () => stepFontSize(-1));
    dom.sizeIncBtn.addEventListener("click", () => stepFontSize(1));

    dom.surahSearch.addEventListener("input", (event) => {
      renderSurahList(event.target.value);
    });

    dom.ayahJumpForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!state) return;
      const targetAyah = Number.parseInt(dom.ayahJumpInput.value, 10) || 1;
      const next = await api.selectSurahAyah(state.ayah.surahNumber, targetAyah);
      applyState(next);
    });

    // Keyboard shortcuts when not focused inside an input field
    window.addEventListener("keydown", async (event) => {
      const tag = event.target && event.target.tagName;
      const isTyping = tag === "INPUT" || tag === "TEXTAREA";

      if (event.key === "Escape") {
        if (drawerOpen) {
          setDrawerOpen(false);
        } else {
          api.hide();
        }
        return;
      }

      if (isTyping || event.ctrlKey || event.metaKey || event.altKey) return;

      if (event.key === "ArrowLeft") {
        event.preventDefault();
        applyState(await api.navigate("prev"));
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        applyState(await api.navigate("next"));
      } else if (event.key.toLowerCase() === "r") {
        applyState(await api.navigate("random"));
      } else if (event.key.toLowerCase() === "d") {
        applyState(await api.navigate("daily"));
      } else if (event.key.toLowerCase() === "c") {
        handleCopy();
      } else if (event.key.toLowerCase() === "b" && state) {
        const res = await api.toggleBookmark(state.ayah.index);
        applyState(res.state);
      } else if (event.key.toLowerCase() === "t" && state) {
        const nextTheme = state.settings.theme === "dark" ? "light" : "dark";
        applyState(await api.updateSettings({ theme: nextTheme }));
      } else if (event.key.toLowerCase() === "s" || event.key === "/") {
        event.preventDefault();
        setDrawerOpen(true, "surahs");
        dom.surahSearch.focus();
      }
    });

    // Observe layout size changes for exact window shrinking and growing
    const resizeObserver = new ResizeObserver(() => scheduleHeightSync());
    resizeObserver.observe(dom.shell);

    api.onStateChanged((updated) => applyState(updated));
  }

  async function init() {
    bindEvents();
    const bootstrap = await api.getBootstrap();
    surahs = bootstrap.surahs || [];
    applyState(bootstrap);
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => scheduleHeightSync());
    }
  }

  init().catch((err) => {
    console.error("Failed to initialize Quran Widget:", err);
    dom.ayahArabic.textContent = "Unable to load verses.";
  });
})();
