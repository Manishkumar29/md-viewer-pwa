/* ==================================================================
   reader.js — the "pretty rendering" layer.

   This is the piece that replaces ChatGPT's raw .md text with the
   Office Viewer-style output. We use Vditor's READ-ONLY bundle
   (method.min.js) exactly like the VS Code extension does.

   Data flow:
     raw markdown -> Vditor.preview() -> styled HTML in #preview
                                     -> heading list for the outline
   ================================================================== */

(function () {
  "use strict";

  // Vditor builds asset URLs as `${cdn}/dist/js/...`.
  // We vendored its `dist/` folder, so the "cdn" is our local vendor root.
  // Using document.baseURI keeps GitHub Pages sub-paths working.
  const VENDOR_ROOT = new URL("vendor/vditor", document.baseURI).href.replace(/\/$/, "");
  const THEME_PATH = VENDOR_ROOT + "/dist/css/content-theme";

  const previewEl = document.getElementById("preview");
  const outlineList = document.getElementById("outline-list");

  let currentMarkdown = "";
  let currentMeta = { path: "", name: "", assets: new Map() };
  let desiredTheme = "light"; // always the user's latest choice, even mid-render

  /** Turn a relative image path in a .md file into a local blob: URL. */
  function makeTransformer(docPath, assets) {
    const folder = docPath.includes("/") ? docPath.slice(0, docPath.lastIndexOf("/") + 1) : "";

    return function transform(html) {
      return html.replace(/(<img\b[^>]*?\bsrc=")([^"]+)(")/gi, (whole, before, src, after) => {
        if (/^(data:|blob:|https?:|\/\/)/i.test(src)) return whole; // already usable

        let cleaned = src.split("#")[0].split("?")[0];
        try { cleaned = decodeURIComponent(cleaned); } catch (_) { /* leave as-is */ }
        cleaned = cleaned.replace(/^\.\//, "");

        // Normalise "folder/../image.png" style paths.
        const parts = (folder + cleaned).split("/");
        const stack = [];
        for (const part of parts) {
          if (!part || part === ".") continue;
          if (part === "..") stack.pop();
          else stack.push(part);
        }
        const key = stack.join("/").toLowerCase();

        let url = assets.get(key);
        if (!url) {
          // Fallback: match by file name when the markdown path is odd.
          const name = key.split("/").pop();
          for (const [path, value] of assets) {
            if (path.split("/").pop() === name) { url = value; break; }
          }
        }
        return url ? before + url + after : whole;
      });
    };
  }

  /** Build the right-hand outline from the headings Vditor just rendered. */
  function buildOutline() {
    outlineList.innerHTML = "";
    const headings = previewEl.querySelectorAll("h1, h2, h3, h4, h5, h6");
    if (!headings.length) {
      outlineList.innerHTML = '<p class="doc-path">No headings in this file.</p>';
      return;
    }
    headings.forEach((h) => {
      const level = Number(h.tagName.slice(1));
      const a = document.createElement("a");
      a.className = "lvl-" + level;
      a.textContent = (h.textContent || "Untitled").trim();
      a.href = "#" + (h.id || "");
      if (!h.id) {
        h.id = "heading-" + level + "-" + outlineList.children.length;
        a.href = "#" + h.id;
      }
      a.addEventListener("click", (event) => {
        event.preventDefault();
        h.scrollIntoView({ behavior: "smooth", block: "start" });
      });
      outlineList.appendChild(a);
    });
  }

  /** Render a markdown string. `meta` = { path, name, assets:Map }. */
  async function render(markdown, theme, meta) {
    currentMarkdown = markdown;
    currentMeta = meta || { path: "", name: "", assets: new Map() };
    // `theme` is informational. The source of truth is desiredTheme, which
    // setTheme() updates immediately on every toggle (even mid-render).

    const dark = desiredTheme === "dark";
    await Vditor.preview(previewEl, markdown, {
      cdn: VENDOR_ROOT,
      lang: "en_US",
      icon: "ant",
      mode: dark ? "dark" : "light",
      theme: { current: dark ? "dark" : "light" },
      anchor: 2,
      emojiPath: VENDOR_ROOT + "/dist/images/emoji",
      markdown: {
        sanitize: true,
        footnotes: true,
        inlineMath: true,
        mathBlockPreview: true,
        codeBlockPreview: true,
        gfmAutoLink: true,
        toc: false,
      },
      hljs: {
        enable: true,
        style: dark ? "atom-one-dark" : "github",
        lineNumber: false,
      },
      math: { engine: "KaTeX" },
      transform: makeTransformer(currentMeta.path, currentMeta.assets),
    });

    // A toggle may have happened while Vditor was still rendering. Re-apply
    // the newest choice so the preview can't silently revert it.
    setTheme(desiredTheme);
    buildOutline();
  }

  /** Change theme without re-parsing the markdown. */
  function setTheme(theme) {
    desiredTheme = theme;
    const dark = theme === "dark";
    document.documentElement.dataset.theme = theme;
    Vditor.setContentTheme(dark ? "dark" : "light", THEME_PATH);
    Vditor.setCodeTheme(dark ? "atom-one-dark" : "github", VENDOR_ROOT);
  }

  function setFont(px) {
    document.documentElement.style.setProperty("--reader-font", px + "px");
  }

  window.Reader = {
    render,
    setTheme,
    setFont,
    getMarkdown: () => currentMarkdown,
    getMeta: () => currentMeta,
    getOutlineCount: () => outlineList.children.length,
  };
})();
