/**
 * ChatGPT Chat Exporter — content.js  v2.0
 * ==========================================
 *
 * GPT-specific implementation. Completely separate from Claude extractor.
 *
 * GPT DOM FACTS (stable as of 2025-2026):
 * ─────────────────────────────────────────
 * 1. Messages use data-message-author-role="user" | "assistant" — STABLE
 * 2. Each message is a div[data-message-author-role] element
 * 3. Code blocks are <pre><code class="language-xxx"> — STABLE
 * 4. GPT uses a virtualized list for long chats — auto-scroll required
 * 5. The scroll container is the main overflow area
 * 6. GPT does NOT have artifact panels (code is inline in <pre> tags)
 *    BUT it may have "canvas" mode in newer GPT versions
 *
 * PHASES:
 * 1. Auto-scroll the chat to load all virtualized messages
 * 2. Extract all messages with role, text, and code blocks
 * 3. Download each code block as a separate file
 * 4. Build code evolution diff (all versions of each code block)
 */

(function() {
  "use strict";

  if (window.__GPT_EXP_RUNNING__) { console.log("[GPT-EXP] Already running"); return; }
  window.__GPT_EXP_RUNNING__ = true;

  const OPT = window.__GPT_EXP_OPTIONS__ || {
    separateFiles: true,
    includeDiff: true,
  };

  // ─── UTILS ────────────────────────────────────────────────────────────────

  const sleep = ms => new Promise(r => setTimeout(r, ms));

  function post(type, pct, msg, sub) {
    try { chrome.runtime.sendMessage({ type, pct, msg, sub }); } catch(e) {}
    console.log(`[GPT-EXP] ${pct}% ${msg}${sub ? ' | ' + sub : ''}`);
  }
  const progress = (pct, msg, sub) => post("PROGRESS", pct, msg, sub);

  function hashStr(s) {
    let h = 0;
    for (let i = 0; i < Math.min(s.length, 300); i++) {
      h = Math.imul(31, h) + s.charCodeAt(i) | 0;
    }
    return h;
  }

  // ─── STEP 1: FIND SCROLL CONTAINER ───────────────────────────────────────

  function findScrollContainer() {
    // GPT's scroll container — the main chat area that overflows
    // Try specific GPT selectors first
    const gptSpecific = [
      document.querySelector('[class*="react-scroll-to-bottom"]'),
      document.querySelector('[class*="overflow-y-auto"]'),
      document.querySelector('main'),
    ].filter(Boolean);

    // Also search all scrollable elements
    const scrollables = Array.from(document.querySelectorAll("*")).filter(el => {
      const s = window.getComputedStyle(el);
      return (s.overflowY === "scroll" || s.overflowY === "auto") &&
             el.scrollHeight > el.clientHeight + 200 &&
             el.clientHeight > 300;
    });

    const candidates = [...gptSpecific, ...scrollables];
    if (!candidates.length) return document.documentElement;

    // The chat container is the tallest scrollable element
    return candidates.sort((a, b) => b.scrollHeight - a.scrollHeight)[0];
  }

  // ─── STEP 2: AUTO-SCROLL ─────────────────────────────────────────────────

  async function autoScrollLoad(container) {
    progress(8, "Auto-scrolling to load all messages...", "");

    // Jump to top
    container.scrollTop = 0;
    await sleep(600);

    let step = 0;
    let stableCount = 0;
    let lastHeight = 0;

    while (true) {
      const atBottom = container.scrollTop + container.clientHeight >= container.scrollHeight - 80;

      if (atBottom) {
        await sleep(400);
        if (container.scrollTop + container.clientHeight >= container.scrollHeight - 80) break;
      }

      container.scrollTop += container.clientHeight * 0.85;
      step++;
      await sleep(250);

      if (container.scrollHeight === lastHeight) {
        stableCount++;
        if (stableCount > 4) break;
      } else {
        stableCount = 0;
        lastHeight = container.scrollHeight;
      }

      if (step > 500) break;
    }

    // Return to top so all early messages are in DOM
    container.scrollTop = 0;
    await sleep(500);

    progress(18, `Scroll done (${step} steps). Extracting...`, "");
    return step;
  }

  // ─── STEP 3: EXTRACT ALL MESSAGES ────────────────────────────────────────

  /**
   * GPT is reliable: data-message-author-role is always present.
   * We just need all of them, deduped.
   */
  function getAllMessageElements() {
    return Array.from(document.querySelectorAll('[data-message-author-role]'));
  }

  /**
   * Detect language from a <pre> or <code> element.
   */
  function detectLang(preEl) {
    const codeEl = preEl.querySelector("code");
    if (codeEl) {
      // class="language-python" etc.
      const m = (codeEl.className || "").match(/language-([a-zA-Z0-9+#._-]+)/i);
      if (m) return m[1].toLowerCase();
    }
    // GPT sometimes shows language label in a sibling div above the <pre>
    const container = preEl.closest(".relative") || preEl.parentElement;
    if (container) {
      const labelEls = Array.from(container.querySelectorAll("span, div")).filter(el => {
        const t = el.innerText?.trim() || "";
        return el.children.length === 0 && t.length > 0 && t.length < 30 &&
               /^[a-zA-Z0-9+#._\- ]+$/.test(t) &&
               t !== "Copy" && t !== "Run" && t !== "Edit";
      });
      if (labelEls.length > 0) return labelEls[0].innerText.trim().toLowerCase();
    }
    return "unknown";
  }

  /**
   * Extract code from <pre> — handles GPT's syntax-highlighted divs.
   */
  function extractCode(preEl) {
    const codeEl = preEl.querySelector("code");
    const src = codeEl || preEl;

    // GPT highlights code with spans; innerText gives us clean text
    const raw = src.innerText || "";

    // Strip UI junk lines that appear inside code blocks
    const lines = raw.split("\n").filter(line => {
      const t = line.trim();
      return t !== "Copy" && t !== "Run" && t !== "Edit" &&
             t !== "Python" && t !== "JavaScript" && t !== "Bash" &&
             t !== "TypeScript" && t !== "Shell" && t !== "SQL" &&
             !(t.match(/^[A-Z][a-z]+$/) && t.length < 15 && !/[{};()=]/.test(t));
    });

    return lines.join("\n").trim();
  }

  /**
   * Extract full content from one message element.
   */
  function extractContent(msgEl) {
    const parts = [];
    const role = msgEl.getAttribute("data-message-author-role");

    // ── Code blocks ──
    const pres = Array.from(msgEl.querySelectorAll("pre"));

    // ── Text (stripped of code and UI elements) ──
    const clone = msgEl.cloneNode(true);
    clone.querySelectorAll("pre, button, svg, [aria-hidden]").forEach(e => e.remove());
    const text = (clone.innerText || "").trim().replace(/\r\n/g,"\n").replace(/\r/g,"\n");

    if (text) parts.push({ type: "text", content: text });

    pres.forEach(pre => {
      const code = extractCode(pre);
      if (code.trim()) {
        parts.push({ type: "code", language: detectLang(pre), content: code });
      }
    });

    return parts;
  }

  // ─── PHASE 3: SEPARATE FILE DOWNLOADS ────────────────────────────────────

  const EXT_MAP = {
    python:"py", py:"py", javascript:"js", js:"js", typescript:"ts", ts:"ts",
    html:"html", css:"css", json:"json", bash:"sh", shell:"sh", sh:"sh",
    c:"c", cpp:"cpp", java:"java", rust:"rs", go:"go", ruby:"rb",
    php:"php", swift:"swift", kotlin:"kt", r:"r", sql:"sql",
    markdown:"md", md:"md", yaml:"yaml", yml:"yml", xml:"xml", txt:"txt",
  };

  function dlFile(name, content) {
    const blob = new Blob([content], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = Object.assign(document.createElement("a"), { href: url, download: name });
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  async function exportSeparateFiles(artifacts) {
    if (!OPT.separateFiles || !artifacts.length) return;
    progress(80, `Phase 3: Downloading ${artifacts.length} code files...`, "");

    const counts = {};
    for (const art of artifacts) {
      if (!art.content) continue;
      await sleep(150);

      const ext = EXT_MAP[(art.language || "txt").toLowerCase()] || "txt";
      const base = (art.title || `code_msg${art.messageId}`)
        .replace(/\.[a-zA-Z]+$/, "").replace(/[^a-zA-Z0-9_\- ]/g, "")
        .trim().replace(/\s+/g,"_") || "code";

      counts[base] = (counts[base] || 0) + 1;
      const fname = counts[base] === 1 ? `${base}.${ext}` : `${base}_v${counts[base]}.${ext}`;
      dlFile(fname, art.content);
    }
  }

  // ─── PHASE 4: CODE EVOLUTION DIFF ────────────────────────────────────────

  function lineDiff(a, b) {
    if (!a || !b) return null;
    const la = a.split("\n"), lb = b.split("\n");
    const sa = new Set(la), sb = new Set(lb);
    return {
      linesAdded:     lb.filter(l => !sa.has(l)).length,
      linesRemoved:   la.filter(l => !sb.has(l)).length,
      linesUnchanged: la.filter(l => sb.has(l)).length,
      diffPreview: [
        ...lb.filter(l => !sa.has(l)).slice(0, 25).map(l => `+ ${l}`),
        ...la.filter(l => !sb.has(l)).slice(0, 25).map(l => `- ${l}`),
      ].join("\n") || "(no changes)"
    };
  }

  function buildEvolution(messages) {
    if (!OPT.includeDiff) return {};

    const all = [];
    messages.forEach(m => {
      m.content.forEach(p => {
        if (p.type === "code" && p.content) {
          all.push({
            messageId: m.id, role: m.role,
            title: `code_msg${m.id}_${p.language}`,
            language: p.language, content: p.content
          });
        }
      });
    });
    if (!all.length) return {};

    // Group by language (GPT doesn't have named artifacts, so group by language)
    const groups = {};
    all.forEach(e => {
      const key = (e.language || "unknown").toLowerCase().replace(/[^a-z0-9]/g,"_");
      if (!groups[key]) groups[key] = [];
      groups[key].push(e);
    });

    const out = {};
    Object.entries(groups).forEach(([key, vers]) => {
      out[key] = {
        language: vers[0].language,
        versionsCount: vers.length,
        versions: vers.map((v, i) => ({
          version: i + 1,
          messageId: v.messageId,
          role: v.role,
          content: v.content,
          diff: i > 0 ? lineDiff(vers[i-1].content, v.content) : null,
        }))
      };
    });
    return out;
  }

  // ─── METADATA ─────────────────────────────────────────────────────────────

  function getMeta() {
    const title = (document.title || "").replace(/\s*[-–|]\s*ChatGPT\s*$/, "").trim()
      || document.querySelector('nav h1, [class*="ConversationHeader"]')?.innerText?.trim()
      || "Untitled Chat";
    return { title, url: location.href, extractedAt: new Date().toISOString() };
  }

  // ─── DOWNLOAD JSON ────────────────────────────────────────────────────────

  function dlJSON(data) {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const safe = (data.metadata?.title || "gpt_chat")
      .replace(/[^a-zA-Z0-9_\- ]/g,"").trim().replace(/\s+/g,"_").substring(0,60);
    const a = Object.assign(document.createElement("a"), { href: url, download: `${safe}_export.json` });
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  // ─── MAIN ─────────────────────────────────────────────────────────────────

  async function main() {
    try {
      progress(5, "Starting GPT export...", "");

      // Phase 1: Auto-scroll
      const container = findScrollContainer();
      await autoScrollLoad(container);

      // Phase 1: Extract messages
      progress(20, "Extracting messages...", "");
      const msgEls = getAllMessageElements();

      // Deduplicate
      const seen = new Set();
      const messages = [];
      msgEls.forEach(el => {
        const key = hashStr((el.innerText || "").trim().substring(0, 300));
        if (seen.has(key)) return;
        seen.add(key);
        const role = el.getAttribute("data-message-author-role") || "unknown";
        messages.push({ id: messages.length, role, content: extractContent(el) });
      });

      const userCount  = messages.filter(m => m.role === "user").length;
      const assistCount = messages.filter(m => m.role === "assistant").length;
      const codeCount  = messages.reduce((n,m) => n + m.content.filter(p=>p.type==="code").length, 0);

      progress(40, `Extracted ${messages.length} messages`, `${userCount}u / ${assistCount}a / ${codeCount} code blocks`);

      // Build flat artifacts list (for Phase 3)
      const allArtifacts = [];
      messages.forEach(m => {
        m.content.forEach(p => {
          if (p.type === "code" && p.content) {
            allArtifacts.push({
              title: `${p.language}_msg${m.id}`,
              language: p.language,
              content: p.content,
              messageId: m.id,
              role: m.role,
            });
          }
        });
      });

      // Phase 3: Separate files
      await exportSeparateFiles(allArtifacts);

      // Phase 4: Evolution
      progress(85, "Phase 4: Code evolution...", "");
      const evolution = buildEvolution(messages);

      // Assemble JSON
      const meta = getMeta();
      const exportData = {
        metadata: {
          ...meta,
          stats: {
            totalMessages: messages.length,
            userMessages: userCount,
            assistantMessages: assistCount,
            codeBlocks: codeCount,
            codeEvolutionGroups: Object.keys(evolution).length,
          }
        },
        messages,
        all_code_blocks: allArtifacts,
        code_evolution: evolution,
      };

      progress(95, "Downloading JSON...", "");
      dlJSON(exportData);

      const summary = [
        `✅ GPT Export complete!`,
        `📨 ${messages.length} messages (${userCount}u / ${assistCount}a)`,
        `💻 ${codeCount} code blocks`,
        `🔄 ${Object.keys(evolution).length} evolution groups`,
      ].join("\n");

      progress(100, "✅ Done!", `${messages.length} msgs · ${codeCount} code blocks`);
      try { chrome.runtime.sendMessage({ type: "DONE" }); } catch(e) {}
      alert(summary);

    } catch(err) {
      console.error("[GPT-EXP]", err);
      try { chrome.runtime.sendMessage({ type: "ERROR", msg: err.message }); } catch(e) {}
      alert("❌ GPT export error: " + err.message);
    } finally {
      window.__GPT_EXP_RUNNING__ = false;
    }
  }

  main();

})();
