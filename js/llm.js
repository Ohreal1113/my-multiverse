/* =========================================================
 * llm.js — LLM API 呼叫層
 * - api  模式：呼叫 OpenAI 相容的 Chat Completions API
 *               預設 xAI Grok（https://api.x.ai/v1），也可切換 Groq（免費額度）
 * - demo 模式：使用 demo.js 的內建劇本，不需要網路與金鑰
 * ========================================================= */

const PROVIDERS = {
  xai: {
    label: "xAI Grok",
    baseURL: "https://api.x.ai/v1",
    keyHint: "xai-...",
    defaultModel: "grok-3-mini",
    console: "https://console.x.ai",
  },
  groq: {
    label: "Groq",
    baseURL: "https://api.groq.com/openai/v1",
    keyHint: "gsk_...",
    defaultModel: "llama-3.3-70b-versatile",
    console: "https://console.groq.com/keys",
  },
};

const LLM = (() => {
  const cfg = { mode: "demo", provider: "xai", apiKey: "", model: PROVIDERS.xai.defaultModel };

  function configure({ mode, provider, apiKey, model }) {
    cfg.mode = mode || "demo";
    cfg.provider = PROVIDERS[provider] ? provider : "xai";
    cfg.apiKey = apiKey || "";
    cfg.model = model || PROVIDERS[cfg.provider].defaultModel;
  }

  const base = () => PROVIDERS[cfg.provider].baseURL;
  function headers(key = cfg.apiKey) {
    if (!key) throw new Error("請先在「AI 設定」輸入 API Key。");
    return { "Content-Type": "application/json", Authorization: `Bearer ${key}` };
  }

  /** 把 HTTP 錯誤轉成中文提示 */
  async function httpError(res) {
    let detail = "";
    try {
      const j = await res.json();
      detail = j.error?.message || j.error || j.message || "";
      if (typeof detail !== "string") detail = JSON.stringify(detail);
    } catch {}
    const map = {
      400: "請求格式有誤（可能是模型名稱不對）",
      401: "API Key 無效，請到「AI 設定」重新輸入",
      403: "這把金鑰沒有權限或沒有額度",
      404: "找不到這個模型，請在「AI 設定」按「載入模型清單」重新選擇",
      429: "請求太頻繁或免費額度已用完，請稍後再試",
    };
    const msg = map[res.status] || (res.status >= 500 ? "AI 伺服器忙碌中，請稍後再試" : `HTTP ${res.status}`);
    return new Error(detail ? `${msg}：${detail}` : msg);
  }

  async function post(body) {
    let res;
    try {
      res = await fetch(`${base()}/chat/completions`, { method: "POST", headers: headers(), body: JSON.stringify(body) });
    } catch {
      throw new Error("無法連線到 AI 服務，請檢查網路。");
    }
    if (!res.ok) throw await httpError(res);
    return res;
  }

  /** 從模型回覆中取出 JSON（容忍 ```json 區塊或前後多餘文字） */
  function parseJSON(text) {
    const cleaned = text.replace(/```(?:json)?/gi, "").trim();
    try { return JSON.parse(cleaned); } catch {}
    const s = cleaned.indexOf("{"), e = cleaned.lastIndexOf("}");
    if (s >= 0 && e > s) return JSON.parse(cleaned.slice(s, e + 1));
    throw new Error("AI 回傳的格式不正確，請再試一次。");
  }

  /** 產生結構化 JSON（宇宙、場景） */
  async function json({ system, user, schema }, demoFn) {
    if (cfg.mode === "demo") return demoFn();
    const res = await post({
      model: cfg.model,
      temperature: 0.9,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: system },
        {
          role: "user",
          content: `${user}\n\n只輸出一個 JSON 物件，不要任何其他文字，必須符合以下 JSON Schema：\n${JSON.stringify(schema)}`,
        },
      ],
    });
    const data = await res.json();
    return parseJSON(data.choices?.[0]?.message?.content || "");
  }

  /** 串流文字（聊天、信件）。onText 會收到每一段新文字 */
  async function stream({ system, messages }, onText, demoFn) {
    if (cfg.mode === "demo") {
      const full = demoFn();
      for (const ch of full) {
        onText(ch);
        await new Promise(r => setTimeout(r, 18));
      }
      return full;
    }
    const res = await post({
      model: cfg.model,
      temperature: 0.8,
      stream: true,
      messages: [{ role: "system", content: system }, ...messages],
    });

    // 解析 Server-Sent Events：每行 "data: {...}"，最後是 "data: [DONE]"
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = "", full = "";
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split("\n");
      buf = lines.pop();
      for (const line of lines) {
        const t = line.trim();
        if (!t.startsWith("data:")) continue;
        const payload = t.slice(5).trim();
        if (payload === "[DONE]") continue;
        try {
          const delta = JSON.parse(payload).choices?.[0]?.delta?.content;
          if (delta) { full += delta; onText(delta); }
        } catch { /* 不完整的片段，略過 */ }
      }
    }
    if (!full) throw new Error("AI 沒有回覆內容，請再試一次。");
    return full;
  }

  /** 取得可用模型清單（用來在設定視窗選模型） */
  async function listModels(provider, key) {
    let res;
    try {
      res = await fetch(`${PROVIDERS[provider].baseURL}/models`, { headers: headers(key) });
    } catch {
      throw new Error("無法連線到 AI 服務，請檢查網路。");
    }
    if (!res.ok) throw await httpError(res);
    const data = await res.json();
    return (data.data || []).map(m => m.id).sort();
  }

  return {
    configure, json, stream, listModels,
    get mode() { return cfg.mode; },
    get model() { return cfg.model; },
    get providerLabel() { return PROVIDERS[cfg.provider].label; },
  };
})();
