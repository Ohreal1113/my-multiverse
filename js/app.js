/* =========================================================
 * app.js — 畫面流程與互動
 * 流程：首頁 → 功能一 人生檔案 → 功能二 三個宇宙 → 功能四/五 進入宇宙＋對話 → 結尾 活在當下
 * ========================================================= */

(() => {
  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];

  /* ---------- 全域狀態 ---------- */
  const state = {
    profile: null,
    universes: [],
    current: null,      // 目前進入的宇宙
    story: [],          // 每一幕的場景（含使用者的選擇 picked）
    scene: null,        // 目前這一幕
    chat: [],           // [{role:'user'|'assistant', content}]
    busy: false,
  };

  /* ---------- 小工具 ---------- */
  function toast(msg, err = false) {
    const t = $("#toast");
    t.textContent = msg;
    t.className = "toast show" + (err ? " err" : "");
    clearTimeout(toast._t);
    toast._t = setTimeout(() => (t.className = "toast"), 3800);
  }
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch {} },
    del(k) { try { localStorage.removeItem(k); } catch {} },
  };

  function show(id, step) {
    $$(".screen").forEach(s => s.classList.toggle("active", s.id === id));
    $$("#steps li").forEach(li => {
      const n = +li.dataset.step;
      li.classList.toggle("on", n === step);
      li.classList.toggle("done", step && n < step);
    });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  /* ---------- 星空背景 ---------- */
  (function stars() {
    const c = $("#stars"), ctx = c.getContext("2d");
    let pts = [];
    function resize() {
      c.width = innerWidth; c.height = innerHeight;
      pts = Array.from({ length: Math.min(220, innerWidth / 6) }, () => ({
        x: Math.random() * c.width, y: Math.random() * c.height,
        r: Math.random() * 1.4 + .2, p: Math.random() * Math.PI * 2, s: Math.random() * .02 + .005,
      }));
    }
    function draw() {
      ctx.clearRect(0, 0, c.width, c.height);
      for (const p of pts) {
        p.p += p.s;
        ctx.globalAlpha = .35 + Math.sin(p.p) * .35;
        ctx.fillStyle = "#cfd6ff";
        ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill();
      }
      requestAnimationFrame(draw);
    }
    addEventListener("resize", resize); resize(); draw();
  })();

  /* ---------- AI 設定 ---------- */
  function loadSettings() {
    const mode = store.get("mv_mode") === "api" ? "api" : "demo";
    const provider = PROVIDERS[store.get("mv_provider")] ? store.get("mv_provider") : "xai";
    const key = store.get("mv_key") || "";
    const model = store.get("mv_model") || PROVIDERS[provider].defaultModel;
    LLM.configure({ mode, provider, apiKey: key, model });
    $(`input[name=mode][value=${mode}]`).checked = true;
    $("#provider").value = provider;
    $("#api-key").value = key;
    $("#model").value = model;
    $("#remember-key").checked = !!key;
    refreshProviderHint();
    fillModelSelect(cachedModels(provider));
    refreshModeHint();
  }

  /* 模型下拉選單：清單快取在瀏覽器，選了就寫進下方的模型欄位 */
  const NON_CHAT = /image|imagine|embed|whisper|tts|speech|guard|moderation|audio|video/i;
  function cachedModels(provider) {
    try { return JSON.parse(store.get("mv_models_" + provider) || "[]"); } catch { return []; }
  }
  function fillModelSelect(ids) {
    const sel = $("#model-select");
    const cur = $("#model").value.trim();
    if (!ids.length) {
      sel.innerHTML = '<option value="">（輸入金鑰後會自動載入）</option>';
      return;
    }
    const list = ids.includes(cur) || !cur ? ids : [cur, ...ids];
    sel.innerHTML = list.map(id => `<option value="${esc(id)}">${esc(id)}${id === cur && !ids.includes(cur) ? "（手動輸入）" : ""}</option>`).join("");
    sel.value = cur && list.includes(cur) ? cur : list[0];
    $("#model").value = sel.value;
  }
  async function loadModels() {
    const provider = $("#provider").value;
    const key = $("#api-key").value.trim();
    const status = $("#settings-status");
    if (!key) { status.textContent = "請先輸入 API Key"; return; }
    status.textContent = "讀取模型清單中…";
    $("#btn-models").disabled = true;
    try {
      const all = await LLM.listModels(provider, key);
      const ids = all.filter(id => !NON_CHAT.test(id));
      store.set("mv_models_" + provider, JSON.stringify(ids));
      if (!ids.includes($("#model").value.trim())) $("#model").value = ids[0] || "";
      fillModelSelect(ids);
      status.textContent = `✓ 金鑰可用，共 ${ids.length} 個聊天模型，可從上方下拉選單選擇`;
    } catch (e) {
      status.textContent = "✗ " + e.message;
    } finally {
      $("#btn-models").disabled = false;
    }
  }
  function refreshProviderHint() {
    const pv = PROVIDERS[$("#provider").value];
    $("#api-key").placeholder = pv.keyHint;
    $("#model").placeholder = pv.defaultModel;
    $("#key-link").href = pv.console;
    $("#key-link").textContent = pv.console.replace("https://", "");
  }
  function refreshModeHint() {
    $("#api-fields").style.display = $("input[name=mode]:checked").value === "api" ? "" : "none";
    $("#mode-hint").textContent = LLM.mode === "demo"
      ? "目前為「示範模式」（內建劇本）。點右上角 ⚙ AI 設定 可切換成 Grok API 真實生成。"
      : `目前使用 ${LLM.providerLabel}：${LLM.model}`;
  }
  $("#btn-settings").onclick = () => {
    $("#settings-status").textContent = "";
    $("#settings").showModal();
    // 有金鑰但還沒有模型清單 → 自動載入
    if ($("input[name=mode]:checked").value === "api" && $("#api-key").value.trim() && !cachedModels($("#provider").value).length) loadModels();
  };
  $$("input[name=mode]").forEach(r => r.onchange = () => {
    refreshModeHint();
    if (r.value === "api" && r.checked && $("#api-key").value.trim() && !cachedModels($("#provider").value).length) loadModels();
  });
  $("#provider").onchange = () => {
    const p = $("#provider").value;
    $("#model").value = PROVIDERS[p].defaultModel;
    refreshProviderHint();
    fillModelSelect(cachedModels(p));
    if ($("#api-key").value.trim()) loadModels();
  };
  $("#api-key").addEventListener("change", loadModels);      // 貼上金鑰後自動載入模型清單
  $("#btn-models").onclick = loadModels;
  $("#model-select").onchange = e => { if (e.target.value) $("#model").value = e.target.value; };
  $("#settings").addEventListener("close", () => {
    if ($("#settings").returnValue !== "ok") { loadSettings(); return; }
    const mode = $("input[name=mode]:checked").value;
    const provider = $("#provider").value;
    const key = $("#api-key").value.trim();
    const model = $("#model").value.trim() || PROVIDERS[provider].defaultModel;
    if (mode === "api" && !key) { toast("要使用線上 AI，請輸入 API Key", true); setTimeout(() => $("#settings").showModal(), 50); return; }
    LLM.configure({ mode, provider, apiKey: key, model });
    store.set("mv_mode", mode); store.set("mv_provider", provider); store.set("mv_model", model);
    if ($("#remember-key").checked && key) store.set("mv_key", key); else store.del("mv_key");
    refreshModeHint();
    toast(mode === "demo" ? "已切換為示範模式" : `已切換為 ${LLM.providerLabel}（${model}）`);
  });

  /* ---------- 首頁 ---------- */
  $("#btn-start").onclick = () => show("screen-profile", 1);
  $("#brand-home").onclick = () => show("screen-intro", 0);

  /* ---------- 功能一：人生檔案 ---------- */
  const SAMPLE = {
    name: "阿豪", age: "22", job: "大學四年級學生，晚上在咖啡店打工",
    life: "住在學校附近的租屋處，白天上課、晚上打工，正在煩惱畢業後要做什麼",
    edu: "企業管理學系",
    interests: "打籃球、彈吉他、拍短影音；擅長跟人聊天、帶動氣氛",
    goal: "順利畢業、找到穩定的工作，存錢騎機車環島",
    choices: "高中時放棄了體育班，選擇一般高中；大二時玩了樂團，想邀請好友阿明一起全心做音樂，但他擔心未來而退出",
  };
  $("#btn-sample").onclick = () => {
    const f = $("#profile-form");
    for (const [k, v] of Object.entries(SAMPLE)) f.elements[k].value = v;
  };
  $("#profile-form").onsubmit = e => {
    e.preventDefault();
    const fd = new FormData(e.target);
    state.profile = Object.fromEntries([...fd.entries()].map(([k, v]) => [k, String(v).trim()]));
    store.set("mv_profile", JSON.stringify(state.profile));
    generateUniverses();
  };
  (function restoreProfile() {
    try {
      const p = JSON.parse(store.get("mv_profile") || "null");
      if (p) for (const [k, v] of Object.entries(p)) if ($("#profile-form").elements[k]) $("#profile-form").elements[k].value = v;
    } catch {}
  })();

  /* ---------- 功能二：生成平行宇宙 ---------- */
  async function generateUniverses() {
    show("screen-universes", 2);
    const grid = $("#universe-grid");
    grid.innerHTML = '<div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div>';
    $("#btn-regen").disabled = true;
    try {
      const res = await LLM.json(PROMPTS.universes(state.profile), () => DEMO.universes(state.profile));
      state.universes = (res.universes || []).slice(0, 3);
      renderUniverses();
    } catch (e) {
      grid.innerHTML = `<p class="muted">生成失敗：${esc(e.message)}</p>`;
      toast(e.message, true);
    } finally {
      $("#btn-regen").disabled = false;
    }
  }
  function renderUniverses() {
    const grid = $("#universe-grid");
    grid.innerHTML = state.universes.map(u => `
      <article class="ucard" data-id="${esc(u.id)}">
        <span class="kind">宇宙 ${esc(u.id)}｜${esc(u.kind)}</span>
        <h3>${esc(u.title)}</h3>
        <p class="tag">${esc(u.tagline)}</p>
        <dl>
          <dt>分歧點</dt><dd>${esc(u.turning_point)}</dd>
          <dt>職業</dt><dd>${esc(u.identity)}</dd>
          <dt>地點</dt><dd>${esc(u.location)}</dd>
          <dt>生活</dt><dd>${esc(u.lifestyle)}</dd>
          <dt>關係</dt><dd>${esc(u.relationships)}</dd>
          <dt>個性</dt><dd>${esc(u.personality)}</dd>
          <dt>未來</dt><dd>${esc(u.future)}</dd>
        </dl>
        <div class="spacer"></div>
        <button data-enter="${esc(u.id)}">進入宇宙 ${esc(u.id)} →</button>
      </article>`).join("");
    $$("[data-enter]").forEach(b => b.onclick = () => enterUniverse(b.dataset.enter));
  }
  $("#btn-regen").onclick = generateUniverses;
  $("#btn-back-profile").onclick = () => show("screen-profile", 1);

  /* ---------- 功能四：進入平行宇宙 ---------- */
  const COLORS = { A: "var(--A)", B: "var(--B)", C: "var(--C)" };

  function enterUniverse(id) {
    const u = state.universes.find(x => x.id === id);
    if (!u) return;
    state.current = u; state.story = []; state.scene = null; state.chat = [];
    $(".world-left").style.setProperty("--c", COLORS[id] || "var(--A)");
    $("#w-badge").textContent = id;
    $("#w-title").textContent = u.title;
    $("#w-tagline").textContent = `${u.identity}・${u.location}`;
    $("#chat").innerHTML = "";
    $("#timeline").innerHTML = ""; $("#timeline-count").textContent = "0";
    addMsg("sys", `你穿過了裂縫，來到宇宙 ${id}。另一個你就在那裡。`);
    renderQuick();
    show("screen-world", 3);
    nextScene(null);
  }

  async function nextScene(picked) {
    if (state.busy) return;
    setBusy(true);
    if (picked && state.scene) { state.scene.picked = picked; state.story.push(state.scene); renderTimeline(); }
    $("#scene").innerHTML = `<p class="loading">${picked ? "宇宙正在因你的選擇而改變…" : "正在觀測這個宇宙…"}</p>`;
    $("#choices").innerHTML = "";
    try {
      const s = await LLM.json(
        PROMPTS.scene(state.profile, state.current, state.story, picked),
        () => DEMO.scene(state.current, state.story, picked)
      );
      state.scene = s;
      renderScene();
      if (picked) addMsg("sys", `（${s.datetime}，宇宙已經改變）`);
    } catch (e) {
      $("#scene").innerHTML = `<p class="muted">場景生成失敗：${esc(e.message)}</p><button class="ghost small" id="retry-scene">重試</button>`;
      $("#retry-scene").onclick = () => { if (picked) { state.scene = state.story.pop(); } nextScene(picked); };
      toast(e.message, true);
    } finally {
      setBusy(false);
    }
  }

  function renderScene() {
    const s = state.scene;
    $("#scene").innerHTML = `
      ${s.consequence ? `<p class="consequence">↳ ${esc(s.consequence)}</p>` : ""}
      <div class="meta"><span class="chip">🕰 ${esc(s.datetime)}</span><span class="chip">📍 ${esc(s.location)}</span></div>
      <p><span class="k">另一個你</span>${esc(s.status)}</p>
      <p><span class="k">正在發生</span>${esc(s.event)}</p>
      <p class="dilemma"><span class="k">抉擇</span>${esc(s.dilemma)}</p>`;
    $("#choices").innerHTML = (s.choices || []).map((c, i) =>
      `<button data-choice="${i}">${"①②③④"[i] || "•"} ${esc(c)}</button>`).join("");
    $$("[data-choice]").forEach(b => b.onclick = () => nextScene(s.choices[+b.dataset.choice]));
  }

  $("#custom-choice-form").onsubmit = e => {
    e.preventDefault();
    const v = $("#custom-choice").value.trim();
    if (!v || !state.scene) return;
    $("#custom-choice").value = "";
    nextScene(v);
  };

  function renderTimeline() {
    $("#timeline").innerHTML = state.story.map(s =>
      `<li><b>${esc(s.datetime)}</b>｜${esc(s.dilemma)}<br>→ 你的選擇：${esc(s.picked)}</li>`).join("");
    $("#timeline-count").textContent = state.story.length;
  }

  /* ---------- 功能五：與另一個自己對話 ---------- */
  const QUICK = ["你對現在的生活感到滿意嗎？", "你有沒有後悔當初的選擇？", "你現在最煩惱的是什麼？", "你羨慕我的生活嗎？", "如果是你，會怎麼選？"];
  function renderQuick() {
    $("#quick").innerHTML = QUICK.map(q => `<button class="ghost" type="button">${esc(q)}</button>`).join("");
    $$("#quick button").forEach(b => b.onclick = () => sendChat(b.textContent));
  }

  function addMsg(kind, text) {
    const div = document.createElement("div");
    div.className = "msg " + kind;
    if (kind === "other") div.innerHTML = `<span class="who">宇宙 ${esc(state.current?.id)} 的你</span><span class="body"></span>`;
    (div.querySelector(".body") || div).textContent = text;
    $("#chat").appendChild(div);
    $("#chat").scrollTop = $("#chat").scrollHeight;
    return div;
  }

  async function sendChat(text) {
    text = (text || "").trim();
    if (!text || state.busy || !state.current) return;
    setBusy(true);
    addMsg("me", text);
    state.chat.push({ role: "user", content: text });
    const bubble = addMsg("other", "");
    const body = bubble.querySelector(".body");
    bubble.classList.add("typing");
    try {
      const reply = await LLM.stream(
        { system: PROMPTS.persona(state.profile, state.current, state.story, state.scene), messages: state.chat },
        t => { body.textContent += t; $("#chat").scrollTop = $("#chat").scrollHeight; },
        () => DEMO.chat(state.current, text, state.profile)
      );
      state.chat.push({ role: "assistant", content: reply });
    } catch (e) {
      state.chat.pop(); // 讓對話紀錄保持 user/assistant 交替
      body.textContent = "（訊號中斷了…）" + e.message;
      toast(e.message, true);
    } finally {
      bubble.classList.remove("typing");
      setBusy(false);
    }
  }

  $("#chat-form").onsubmit = e => {
    e.preventDefault();
    const v = $("#chat-input").value;
    $("#chat-input").value = "";
    sendChat(v);
  };
  $("#chat-input").addEventListener("keydown", e => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); $("#chat-form").requestSubmit(); }
  });

  function setBusy(b) {
    state.busy = b;
    $("#chat-send").disabled = b;
    $$("#choices button, #custom-choice-form button, #quick button, #btn-return").forEach(x => x.disabled = b);
  }

  $("#btn-switch").onclick = () => show("screen-universes", 2);

  /* ---------- 結尾：回到現在、把握當下 ---------- */
  $("#btn-return").onclick = async () => {
    if (state.busy) return;
    show("screen-ending", 4);
    const letter = $("#letter");
    letter.textContent = "";
    letter.classList.add("typing");
    $("#commit-msg").textContent = "";
    if (state.scene && !state.story.includes(state.scene)) state.story.push({ ...state.scene, picked: state.scene.picked || "" });
    const p = PROMPTS.ending(state.profile, state.current, state.story, state.chat);
    try {
      await LLM.stream(
        { system: p.system, messages: [{ role: "user", content: p.user }] },
        t => (letter.textContent += t),
        () => DEMO.ending(state.current, state.story, state.profile)
      );
    } catch (e) {
      letter.textContent = "信在穿越宇宙時遺失了……\n" + e.message;
      toast(e.message, true);
    } finally {
      letter.classList.remove("typing");
    }
  };
  $("#btn-again").onclick = () => show("screen-universes", 2);
  $("#btn-commit").onclick = () => {
    const a = $("#today-action").value.trim();
    $("#commit-msg").textContent = a
      ? `✦ 約定好了：今天，「${a}」。這是只屬於你的宇宙。`
      : "✦ 此刻，就是你最真實的宇宙。";
  };

  /* ---------- 啟動 ---------- */
  loadSettings();
  show("screen-intro", 0);
})();
