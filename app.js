/* ==================================================================
   app.js — the "app" layer.

   Responsibilities:
     1. open a folder / files on the phone
     2. walk the folder tree and collect *.md
     3. keep an offline library in IndexedDB
     4. build the folder UI and call reader.js when you tap a file

   There is no server and no upload: everything stays on the device.
   ================================================================== */

(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const el = {
    title: $("doc-title"), path: $("doc-path"), status: $("status"),
    tree: $("tree"), filter: $("filter"), banner: $("banner"),
    bannerText: $("banner-text"), bannerAction: $("banner-action"),
    library: $("library"), outline: $("outline"), outlineList: $("outline-list"),
    scrim: $("scrim"), libraryClose: $("btn-library-close"),
    empty: $("empty"), preview: $("preview"),
    folderInput: $("folder-input"), filesInput: $("files-input"),
    pasteArea: $("paste-area"), fontLabel: $("font-label"),
  };

  const state = {
    docs: [], byId: new Map(), assets: new Map(),
    folderHandle: null, assetHandles: [],
    filter: "", currentId: null,
    theme: "light", font: 16,
    source: null,
  };

  const MD_RE = /\.md$|\.markdown$/i;
  const IMG_RE = /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i;
  const SKIP_DIRS = new Set([".git", "node_modules", "__pycache__", ".vscode", ".idea"]);

  /* --------------------------- IndexedDB ---------------------------
     Tiny promise wrapper. IndexedDB is the browser's local database:
     unlike localStorage it can hold whole files and FileSystemHandles.
  ------------------------------------------------------------------- */
  let db;

  function openDB() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open("md-viewer", 1);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains("docs")) d.createObjectStore("docs", { keyPath: "id" });
        if (!d.objectStoreNames.contains("meta")) d.createObjectStore("meta", { keyPath: "key" });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  function idbGet(store, key) {
    return new Promise((resolve, reject) => {
      const r = db.transaction(store, "readonly").objectStore(store).get(key);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  }

  function idbGetAll(store) {
    return new Promise((resolve, reject) => {
      const r = db.transaction(store, "readonly").objectStore(store).getAll();
      r.onsuccess = () => resolve(r.result || []);
      r.onerror = () => reject(r.error);
    });
  }

  function idbPut(store, value) {
    return new Promise((resolve, reject) => {
      const t = db.transaction(store, "readwrite");
      t.objectStore(store).put(value);
      t.oncomplete = resolve;
      t.onerror = () => reject(t.error);
    });
  }

  /** Replace the whole library in one transaction. */
  function replaceDocs(docs) {
    return new Promise((resolve, reject) => {
      const t = db.transaction("docs", "readwrite");
      const s = t.objectStore("docs");
      s.clear();
      docs.forEach((doc) => s.put(doc));
      t.oncomplete = resolve;
      t.onerror = () => reject(t.error);
    });
  }

  async function saveMeta() {
    const values = {
      theme: state.theme,
      font: state.font,
      folderHandle: state.folderHandle,
      assetHandles: state.assetHandles,
      source: state.source,
      lastId: state.currentId,
    };
    await Promise.all(Object.entries(values).map(([key, value]) => idbPut("meta", { key, value })));
  }

  /* --------------------------- helpers --------------------------- */
  function setStatus(text) { el.status.textContent = text; }

  function showBanner(text, actionLabel, handler) {
    el.bannerText.textContent = text;
    el.bannerAction.textContent = actionLabel;
    el.bannerAction.onclick = handler;
    el.banner.classList.remove("hidden");
  }

  function hideBanner() { el.banner.classList.add("hidden"); }

  /* ---------------------- drawers + scrim ---------------------- */
  function syncScrim() {
    const open = el.library.classList.contains("open") ||
                 !el.outline.classList.contains("hidden");
    el.scrim.classList.toggle("hidden", !open);
    el.scrim.setAttribute("aria-hidden", open ? "false" : "true");
  }

  function closeDrawers() {
    el.library.classList.remove("open");
    el.outline.classList.add("hidden");
    syncScrim();
  }

  function revokeAssets() {
    state.assets.forEach((url) => URL.revokeObjectURL(url));
    state.assets = new Map();
  }

  async function rebuildAssetUrls() {
    revokeAssets();
    for (const item of state.assetHandles || []) {
      try {
        const file = await item.handle.getFile();
        state.assets.set(item.path.toLowerCase(), URL.createObjectURL(file));
      } catch (_) { /* file may have moved; ignore */ }
    }
  }

  function indexDocs(docs) {
    state.docs = docs;
    state.byId = new Map(docs.map((d) => [d.id, d]));
  }

  /* ------------------------ folder scanning ------------------------
     showDirectoryPicker gives us a FileSystemDirectoryHandle. We can
     walk it with `for await (const [name, entry] of dir.entries())`.
  ------------------------------------------------------------------- */
  async function walk(dir, prefix, found, assetHandles, assets, depth) {
    if (depth > 12) return; // safety guard against deep dependency trees
    for await (const [name, entry] of dir.entries()) {
      if (name.startsWith(".") || SKIP_DIRS.has(name)) continue;
      const path = prefix ? prefix + "/" + name : name;

      if (entry.kind === "directory") {
        await walk(entry, path, found, assetHandles, assets, depth + 1);
        continue;
      }
      if (entry.kind !== "file") continue;

      if (MD_RE.test(name)) {
        const file = await entry.getFile();
        found.push({
          id: path,
          path,
          name,
          folder: prefix,
          text: await file.text(),
          size: file.size,
          modified: file.lastModified,
          source: "folder",
        });
      } else if (IMG_RE.test(name)) {
        assetHandles.push({ path, handle: entry });
        try {
          const file = await entry.getFile();
          assets.set(path.toLowerCase(), URL.createObjectURL(file));
        } catch (_) { /* ignore unreadable asset */ }
      }
    }
  }

  async function scanFolder(handle) {
    setStatus("Scanning " + handle.name + "…");
    const found = [];
    const assetHandles = [];
    const newAssets = new Map();
    try {
      await walk(handle, "", found, assetHandles, newAssets, 0);
    } catch (err) {
      setStatus("Scan failed: " + err.message);
      return;
    }

    revokeAssets();
    state.assets = newAssets;
    state.assetHandles = assetHandles;
    state.folderHandle = handle;
    state.source = { type: "folder", name: handle.name };

    await replaceDocs(found);
    indexDocs(found);
    renderTree();

    const wasOpen = state.currentId && state.byId.has(state.currentId);
    if (wasOpen) await openDoc(state.currentId, false);
    else if (found.length) await openDoc(found[0].id, false);
    else { el.empty.classList.remove("hidden"); }

    setStatus(found.length + " Markdown files · " + handle.name);
    hideBanner();
    await saveMeta();
  }

  async function chooseFolder() {
    if ("showDirectoryPicker" in window) {
      let handle;
      try {
        handle = await window.showDirectoryPicker({ id: "md-viewer-folder", mode: "read" });
      } catch (err) {
        if (err.name === "AbortError") return;
        el.folderInput.click(); // older browser fallback
        return;
      }
      await scanFolder(handle);
      return;
    }
    el.folderInput.click(); // webkitdirectory fallback
  }

  async function handleFolderInput(fileList) {
    await handleFiles(fileList, "folder-fallback");
  }

  async function handleFiles(fileList, sourceName) {
    const docs = [];
    const newAssets = new Map();
    for (const file of fileList) {
      const path = file.webkitRelativePath || file.name;
      if (MD_RE.test(file.name)) {
        docs.push({
          id: path, path,
          name: file.name,
          folder: path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "",
          text: await file.text(),
          size: file.size,
          modified: file.lastModified,
          source: "files",
        });
      } else if (IMG_RE.test(file.name)) {
        newAssets.set(path.toLowerCase(), URL.createObjectURL(file));
      }
    }
    revokeAssets();
    state.assets = newAssets;
    state.assetHandles = [];
    state.folderHandle = null;
    state.source = { type: "files", name: sourceName || "selected files" };

    await replaceDocs(docs);
    indexDocs(docs);
    renderTree();
    if (docs.length) await openDoc(docs[0].id, false);
    setStatus(docs.length + " Markdown files loaded");
    await saveMeta();
  }

  /* --------------------------- folder tree --------------------------- */
  function buildTree(docs) {
    const root = { dirs: new Map(), files: [] };
    for (const doc of docs) {
      const parts = doc.path.split("/");
      let node = root;
      for (let i = 0; i < parts.length - 1; i++) {
        const dir = parts[i];
        if (!node.dirs.has(dir)) node.dirs.set(dir, { dirs: new Map(), files: [] });
        node = node.dirs.get(dir);
      }
      node.files.push(doc);
    }
    return root;
  }

  function appendNode(container, node, forceOpen) {
    // folders first
    [...node.dirs.entries()].sort((a, b) => a[0].localeCompare(b[0])).forEach(([name, child]) => {
      const details = document.createElement("details");
      if (forceOpen) details.open = true;
      const summary = document.createElement("summary");
      summary.textContent = name + " (" + countFiles(child) + ")";
      details.appendChild(summary);
      appendNode(details, child, forceOpen);
      container.appendChild(details);
    });

    // then files in this folder
    node.files.sort((a, b) => a.name.localeCompare(b.name)).forEach((doc) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "file" + (doc.id === state.currentId ? " active" : "");
      btn.title = doc.path;
      btn.textContent = doc.name;
      const small = document.createElement("small");
      small.textContent = "  " + formatSize(doc.size);
      btn.appendChild(small);
      btn.addEventListener("click", () => openDoc(doc.id));
      container.appendChild(btn);
    });
  }

  function countFiles(node) {
    return node.files.length + [...node.dirs.values()].reduce((n, d) => n + countFiles(d), 0);
  }

  function formatSize(bytes) {
    if (!bytes && bytes !== 0) return "";
    if (bytes < 1024) return bytes + "B";
    if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + "KB";
    return (bytes / 1024 / 1024).toFixed(1) + "MB";
  }

  function renderTree() {
    el.tree.innerHTML = "";
    const q = state.filter.toLowerCase();
    const filtered = q
      ? state.docs.filter((d) => d.path.toLowerCase().includes(q))
      : state.docs;

    if (!filtered.length) {
      el.tree.textContent = state.docs.length ? "No matches." : "No files loaded.";
      return;
    }
    appendNode(el.tree, buildTree(filtered), Boolean(q));
  }

  /* --------------------------- open a file --------------------------- */
  async function openDoc(id, persist = true) {
    const doc = state.byId.get(id);
    if (!doc) return;
    closeDrawers(); // tapping a file should reveal the reading area immediately
    state.currentId = id;

    el.title.textContent = doc.name;
    el.path.textContent = doc.path;
    el.empty.classList.add("hidden");
    el.preview.classList.remove("hidden");

    // repaint active row
    el.tree.querySelectorAll(".file").forEach((b) => b.classList.remove("active"));
    const active = [...el.tree.querySelectorAll(".file")].find((b) => b.title === doc.path);
    if (active) active.classList.add("active");

    try {
      await window.Reader.render(doc.text, state.theme, {
        path: doc.path, name: doc.name, assets: state.assets,
      });
      document.querySelector(".reader-pane").scrollTop = 0;
      if (persist) await saveMeta();
    } catch (err) {
      setStatus("Render failed: " + err.message);
    }
  }

  /* --------------------------- event wiring --------------------------- */
  function wire() {
    $("btn-folder").addEventListener("click", chooseFolder);
    $("btn-files").addEventListener("click", () => el.filesInput.click());
    $("btn-rescan").addEventListener("click", async () => {
      if (state.folderHandle) await scanFolder(state.folderHandle);
      else setStatus("Choose a folder first to rescan it.");
    });

    el.folderInput.addEventListener("change", async (e) => {
      if (e.target.files.length) await handleFolderInput(e.target.files);
      e.target.value = "";
    });
    el.filesInput.addEventListener("change", async (e) => {
      if (e.target.files.length) await handleFiles(e.target.files, "selected files");
      e.target.value = "";
    });

    el.filter.addEventListener("input", () => {
      state.filter = el.filter.value.trim();
      renderTree();
    });

    $("btn-theme").addEventListener("click", async () => {
      state.theme = state.theme === "dark" ? "light" : "dark";
      window.Reader.setTheme(state.theme);
      $("btn-theme").textContent = state.theme === "dark" ? "☀️" : "🌙";
      await saveMeta();
    });

    async function changeFont(delta) {
      state.font = Math.max(13, Math.min(24, state.font + delta));
      window.Reader.setFont(state.font);
      el.fontLabel.textContent = state.font + "px";
      await saveMeta();
    }
    $("btn-font-down").addEventListener("click", () => changeFont(-1));
    $("btn-font-up").addEventListener("click", () => changeFont(1));
    $("btn-font").addEventListener("click", () => changeFont(state.font >= 24 ? -11 : 3));

    $("btn-copy").addEventListener("click", async () => {
      const text = window.Reader.getMarkdown();
      try {
        await navigator.clipboard.writeText(text);
        const b = $("btn-copy");
        b.textContent = "Copied ✓";
        setTimeout(() => { b.textContent = "Copy MD"; }, 1200);
      } catch (_) { setStatus("Clipboard blocked by browser."); }
    });

    $("btn-print").addEventListener("click", () => window.print());

    $("btn-paste").addEventListener("click", async () => {
      const text = el.pasteArea.value.trim();
      if (!text) return;
      const doc = {
        id: "pasted-" + Date.now(), path: "Pasted.md", name: "Pasted.md",
        folder: "", text, size: text.length, modified: Date.now(), source: "paste",
      };
      state.byId.set(doc.id, doc);
      await openDoc(doc.id, false);
      el.title.textContent = "Pasted markdown";
    });

    $("btn-menu").addEventListener("click", () => {
      const willOpen = !el.library.classList.contains("open");
      closeDrawers();
      el.library.classList.toggle("open", willOpen);
      syncScrim();
    });
    el.libraryClose.addEventListener("click", closeDrawers);

    $("btn-outline").addEventListener("click", () => {
      const willOpen = el.outline.classList.contains("hidden");
      closeDrawers();
      el.outline.classList.toggle("hidden", !willOpen);
      syncScrim();
    });
    $("btn-outline-close").addEventListener("click", closeDrawers);

    el.scrim.addEventListener("click", closeDrawers);
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") closeDrawers();
    });
  }

  /* --------------------------- start up --------------------------- */
  async function init() {
    db = await openDB();

    const get = async (key, fallback) => {
      const row = await idbGet("meta", key);
      return row ? row.value : fallback;
    };
    state.theme = await get("theme", "light");
    state.font = await get("font", 16);
    state.folderHandle = await get("folderHandle", null);
    state.assetHandles = await get("assetHandles", []);
    state.source = await get("source", null);

    window.Reader.setTheme(state.theme);
    window.Reader.setFont(state.font);
    el.fontLabel.textContent = state.font + "px";
    $("btn-theme").textContent = state.theme === "dark" ? "☀️" : "🌙";

    indexDocs(await idbGetAll("docs"));
    renderTree();
    wire();

    if (state.docs.length) {
      setStatus(state.docs.length + " cached files · " + ((state.source && state.source.name) || "library"));
      const lastId = await get("lastId", null);
      if (lastId && state.byId.has(lastId)) await openDoc(lastId, false);
      else if (state.docs.length) await openDoc(state.docs[0].id, false);
    }

    // If we still have folder permission, silently refresh it on every launch.
    // If the browser revoked it, keep cached docs readable and offer one tap.
    if (state.folderHandle) {
      let permission = "prompt";
      try {
        permission = state.folderHandle.queryPermission
          ? await state.folderHandle.queryPermission({ mode: "read" })
          : "granted";
      } catch (_) { /* fall through to prompt */ }

      if (permission === "granted") {
        await rebuildAssetUrls();
        await scanFolder(state.folderHandle);
      } else {
        showBanner("Folder access expired. Reconnect to auto-scan it again.", "Reconnect", async () => {
          try {
            const result = state.folderHandle.requestPermission
              ? await state.folderHandle.requestPermission({ mode: "read" })
              : "granted";
            if (result === "granted") await scanFolder(state.folderHandle);
            else await chooseFolder();
          } catch (_) { await chooseFolder(); }
        });
        await rebuildAssetUrls();
        if (state.currentId) await openDoc(state.currentId, false);
      }
    }

    if ("serviceWorker" in navigator) {
      const registerSW = () => {
        navigator.serviceWorker.register("./sw.js").catch((err) => {
          console.warn("Service worker registration failed:", err);
        });
      };
      // app.js is loaded at the end of <body>; on a cached/fast load the
      // `load` event may already have fired, so handle both cases.
      if (document.readyState === "complete") registerSW();
      else window.addEventListener("load", registerSW);
    }
  }

  init().catch((err) => setStatus("Startup error: " + err.message));
})();
