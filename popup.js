const btn     = document.getElementById("extract");
const statusEl = document.getElementById("status");
const subEl    = document.getElementById("sub-status");
const wrap     = document.getElementById("progress-wrap");
const bar      = document.getElementById("progress-bar");

function ui(pct, msg, sub) {
  bar.style.width = pct + "%";
  statusEl.textContent = msg;
  subEl.textContent = sub || "";
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === "PROGRESS") ui(msg.pct, msg.msg, msg.sub);
  if (msg.type === "DONE")     btn.disabled = false;
  if (msg.type === "ERROR")    { btn.disabled = false; ui(0, "❌ " + msg.msg, ""); }
});

btn.addEventListener("click", async () => {
  btn.disabled = true;
  wrap.style.display = "block";
  ui(3, "Checking tab...", "");

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const url = tab.url || "";

  if (!url.includes("chat.openai.com") && !url.includes("chatgpt.com")) {
    ui(0, "❌ Open a ChatGPT conversation first.", "");
    btn.disabled = false;
    return;
  }

  const options = {
    separateFiles: document.getElementById("opt-separate-files").checked,
    includeDiff:   document.getElementById("opt-diff").checked,
  };

  try {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: (o) => { window.__GPT_EXP_OPTIONS__ = o; },
      args: [options]
    });
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["content.js"]
    });
  } catch(err) {
    ui(0, "❌ " + err.message, "");
    btn.disabled = false;
  }
});
