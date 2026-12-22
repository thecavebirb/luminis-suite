(() => {
  const REPO = "thecavebirb/luminis-suite";
  const RELEASES_PAGE = `https://github.com/${REPO}/releases`;
  const RELEASES_API = `https://api.github.com/repos/${REPO}/releases?per_page=30`;

  const root = document.documentElement;
  const themeBtn = document.getElementById("theme-toggle");
  const themeLabel = document.getElementById("theme-label");

  const applyTheme = (theme) => {
    root.setAttribute("data-theme", theme);
    if (themeLabel) {
      themeLabel.textContent = theme === "dark" ? "Dark" : "Light";
    }
    try {
      localStorage.setItem("luminis-site-theme", theme);
    } catch {
      // Ignore storage restrictions
    }
  };

  let initialTheme = "light";
  try {
    const saved = localStorage.getItem("luminis-site-theme");
    if (saved === "dark" || saved === "light") {
      initialTheme = saved;
    } else if (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches) {
      initialTheme = "dark";
    }
  } catch {
    // Ignore storage restrictions
  }
  applyTheme(initialTheme);

  if (themeBtn) {
    themeBtn.addEventListener("click", () => {
      const next = root.getAttribute("data-theme") === "dark" ? "light" : "dark";
      applyTheme(next);
    });
  }

  const swapImage = (img, nextSrc, nextAlt) => {
    if (!img || !nextSrc) return;
    if (img.getAttribute("src") === nextSrc) return;
    img.classList.add("img-switching");
    window.setTimeout(() => {
      img.src = nextSrc;
      img.alt = nextAlt || "";
      img.classList.remove("img-switching");
    }, 120);
  };

  // Hero stage switcher
  const heroTabs = document.querySelectorAll("[data-hero-tab]");
  const heroImg = document.getElementById("hero-stage-img");
  const heroFormat = document.getElementById("hero-stage-format");
  const heroStatus = document.getElementById("hero-stage-status");

  heroTabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      heroTabs.forEach((t) => t.setAttribute("aria-selected", "false"));
      tab.setAttribute("aria-selected", "true");
      swapImage(heroImg, tab.getAttribute("data-img"), tab.getAttribute("data-alt"));
      if (heroFormat) {
        heroFormat.textContent = tab.getAttribute("data-format") || "";
      }
      if (heroStatus) {
        heroStatus.textContent = tab.getAttribute("data-status") || "";
      }
    });
  });

  // Screenshot switchers for Prosa & Board sections
  const bindSwitcher = (groupName, imgId, captionId, tagId) => {
    const tabs = document.querySelectorAll(`[data-group="${groupName}"]`);
    const img = document.getElementById(imgId);
    const caption = document.getElementById(captionId);
    const tag = document.getElementById(tagId);

    tabs.forEach((tab) => {
      tab.addEventListener("click", () => {
        tabs.forEach((t) => t.setAttribute("aria-selected", "false"));
        tab.setAttribute("aria-selected", "true");
        swapImage(img, tab.getAttribute("data-img"), tab.getAttribute("data-alt"));
        if (caption) {
          caption.textContent = tab.getAttribute("data-caption") || "";
        }
        if (tag) {
          tag.textContent = tab.getAttribute("data-tag") || "";
        }
      });
    });
  };

  // Cursor-tracking light catch on beveled pill buttons
  document.querySelectorAll(".btn, .theme-toggle").forEach((el) => {
    el.addEventListener("pointermove", (e) => {
      const rect = el.getBoundingClientRect();
      el.style.setProperty("--mx", `${e.clientX - rect.left}px`);
      el.style.setProperty("--my", `${e.clientY - rect.top}px`);
    });
  });

  // Scroll-reveal spring entrances
  const revealTargets = document.querySelectorAll(".section .app-header, .section .showcase-grid, .section .table-wrap, .section .faq-item");
  if ("IntersectionObserver" in window) {
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add("is-visible");
            io.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.08, rootMargin: "0px 0px -24px 0px" }
    );
    revealTargets.forEach((el, idx) => {
      el.classList.add("reveal");
      el.style.transitionDelay = `${(idx % 4) * 45}ms`;
      io.observe(el);
    });
  }

  bindSwitcher("prosa", "prosa-shot", "prosa-caption", "prosa-tag");
  bindSwitcher("board", "board-shot", "board-caption", "board-tag");

  // OS detection & GitHub latest release resolver
  const detectOS = () => {
    const platform = (
      (navigator.userAgentData && navigator.userAgentData.platform) ||
      navigator.platform ||
      navigator.userAgent ||
      ""
    ).toLowerCase();

    if (platform.includes("mac")) return "macos";
    if (platform.includes("win")) return "windows";
    if (platform.includes("linux") || platform.includes("x11")) return "linux";
    return "windows";
  };

  const APP_NAMES = { prosa: "Prosa", board: "Board" };

  const installerUrls = (appId, version) => {
    const tag = `${appId}-v${version}`;
    const base = `https://github.com/${REPO}/releases/download/${tag}`;
    const stem = `Luminis.${APP_NAMES[appId]}`;
    return {
      version,
      releaseUrl: `https://github.com/${REPO}/releases/tag/${tag}`,
      windows: `${base}/${stem}_${version}_x64-setup.exe`,
      macos: `${base}/${stem}_${version}_universal.dmg`,
      linux: `${base}/${stem}_${version}_amd64.AppImage`,
    };
  };

  const VALID_SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

  const sanitizeVersion = (raw) => {
    const cleaned = String(raw || "").trim().replace(/^v/, "");
    if (!VALID_SEMVER_RE.test(cleaned)) {
      throw new Error("invalid version format");
    }
    return cleaned;
  };

  // Primary source: updater manifest on raw.githubusercontent.com (no API rate limit).
  const versionFromManifest = async (appId) => {
    const res = await fetch(
      `https://raw.githubusercontent.com/${REPO}/updater-manifests/latest-${appId}.json`,
      { cache: "no-cache" }
    );
    if (!res.ok) throw new Error(`manifest ${res.status}`);
    const data = await res.json();
    if (!data || typeof data.version !== "string") throw new Error("manifest version missing");
    return sanitizeVersion(data.version);
  };

  // Fallback source: GitHub Releases API.
  const versionFromApi = async (appId) => {
    const res = await fetch(RELEASES_API, { headers: { Accept: "application/vnd.github+json" } });
    if (!res.ok) throw new Error(`API ${res.status}`);
    const releases = await res.json();
    const prefix = `${appId}-v`;
    const release = releases.find(
      (r) => !r.draft && !r.prerelease && typeof r.tag_name === "string" && r.tag_name.startsWith(prefix)
    );
    if (!release) throw new Error("no release");
    return sanitizeVersion(release.tag_name.slice(prefix.length));
  };

  const resolvers = {};
  const resolveApp = (appId) => {
    if (!resolvers[appId]) {
      resolvers[appId] = versionFromManifest(appId)
        .catch(() => versionFromApi(appId))
        .then((version) => installerUrls(appId, version))
        .catch((err) => {
          delete resolvers[appId];
          throw err;
        });
    }
    return resolvers[appId];
  };

  const triggerDownload = (url) => {
    const a = document.createElement("a");
    a.href = url;
    a.rel = "noopener";
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const applyDownloadLinks = async () => {
    const userOS = detectOS();

    document.querySelectorAll("[data-download-app]").forEach((btn) => {
      const appId = btn.getAttribute("data-download-app");
      const appName = btn.getAttribute("data-app-name") || "App";
      const labelEl = btn.querySelector("[data-download-label]");
      if (labelEl) labelEl.textContent = `Download ${appName}`;

      // Click starts the installer download directly, waiting for resolution if needed.
      btn.addEventListener("click", async (e) => {
        e.preventDefault();
        try {
          const info = await resolveApp(appId);
          triggerDownload(info[userOS] || info.windows);
        } catch {
          window.open(`https://github.com/${REPO}/releases?q=${appId}-v`, "_blank", "noopener");
        }
      });
    });

    await Promise.all(
      ["prosa", "board"].map(async (appId) => {
        let info;
        try {
          info = await resolveApp(appId);
        } catch {
          return;
        }

        document.querySelectorAll(`[data-download-app="${appId}"]`).forEach((btn) => {
          btn.setAttribute("href", info[userOS] || info.windows);
        });

        document.querySelectorAll(`[data-release-meta="${appId}"]`).forEach((el) => {
          el.textContent = `Latest release v${info.version}`;
        });

        document.querySelectorAll(`[data-os-links="${appId}"]`).forEach((container) => {
          const items = [
            { label: "Windows", href: info.windows },
            { label: "macOS", href: info.macos },
            { label: "Linux", href: info.linux },
            { label: "Release notes", href: info.releaseUrl },
          ];
          const nodes = [];
          items.forEach((item, idx) => {
            if (idx > 0) nodes.push(document.createTextNode(" · "));
            const a = document.createElement("a");
            a.href = item.href;
            a.rel = "noopener noreferrer";
            a.textContent = item.label;
            nodes.push(a);
          });
          container.replaceChildren(...nodes);
        });
      })
    );
  };

  // Download chooser modal
  const modal = document.getElementById("download-modal");
  const modalClose = document.getElementById("download-modal-close");
  let lastTrigger = null;

  const openModal = (trigger) => {
    if (!modal) return;
    lastTrigger = trigger || null;
    modal.hidden = false;
    modal.setAttribute("aria-hidden", "false");
    requestAnimationFrame(() => modal.classList.add("is-open"));
    if (modalClose) modalClose.focus();
  };

  const closeModal = () => {
    if (!modal || modal.hidden) return;
    modal.classList.remove("is-open");
    modal.setAttribute("aria-hidden", "true");
    window.setTimeout(() => {
      modal.hidden = true;
      if (lastTrigger && typeof lastTrigger.focus === "function") {
        lastTrigger.focus();
      }
    }, 180);
  };

  document.querySelectorAll("[data-open-download-modal]").forEach((btn) => {
    btn.addEventListener("click", () => openModal(btn));
  });

  if (modalClose) {
    modalClose.addEventListener("click", closeModal);
  }

  if (modal) {
    modal.addEventListener("click", (e) => {
      if (e.target === modal) closeModal();
    });
  }

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeModal();
  });

  applyDownloadLinks();
})();
