import * as APP from "./engine.js";

const log = APP.log;

// ===== Telegram API =====
async function _api(method: string, payload: Record<string, unknown> = {}, timeoutMs = 20_000): Promise<any> {
  const token = APP.TELEGRAM_BOT_TOKEN;
  const url = `https://api.telegram.org/bot${token}/${method}`;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const raw = await res.text();
    let j: any = null;
    try {
      j = JSON.parse(raw);
    } catch {
      j = { ok: false, description: `Non-JSON response (HTTP ${res.status})` };
    }
    if (!j?.ok && method !== "getUpdates") {
      const desc = String(j?.description || `HTTP ${res.status}`);
      APP.DIAG.telegram.fail_count += 1;
      APP.DIAG.telegram.last_error_ts = APP.nowMs();
      APP.DIAG.telegram.last_error = `${method}: ${desc}`;
      APP.recordDiagnostic("telegram", "error", `${method} failed: ${desc}`);
    } else if (j?.ok && method === "sendMessage") {
      APP.DIAG.telegram.sent_count += 1;
      APP.DIAG.telegram.last_ok_ts = APP.nowMs();
    }
    return j;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    log.warning("telegram api", method, "failed:", msg);
    if (method !== "getUpdates") {
      APP.DIAG.telegram.fail_count += 1;
      APP.DIAG.telegram.last_error_ts = APP.nowMs();
      APP.DIAG.telegram.last_error = `${method}: ${msg}`;
    }
    APP.recordDiagnostic("telegram", "error", `${method} network error: ${msg}`);
    return { ok: false, error: msg };
  }
}

async function _setMenuButton(): Promise<void> {
  if (!APP.WEBAPP_URL) return;
  await _api("setChatMenuButton", {
    menu_button: { type: "web_app", text: "Open Bot", web_app: { url: APP.WEBAPP_URL } },
  });
}

// ===== Messaging =====
export async function send(
  chatId: string,
  text: string,
  keyboard?: Record<string, unknown>,
  parseMode = "HTML"
) {
  const payload: Record<string, unknown> = {
    chat_id: chatId,
    text,
    parse_mode: parseMode,
    disable_web_page_preview: true,
  };
  if (keyboard) payload.reply_markup = keyboard;
  return _api("sendMessage", payload);
}

export function broadcast(text: string): void {
  const users = APP.getUsers();
  const targets = new Set<string>(Object.keys(users));
  if (APP.TELEGRAM_ADMIN_ID) targets.add(APP.TELEGRAM_ADMIN_ID);
  for (const chatId of targets) {
    if (chatId === APP.TELEGRAM_ADMIN_ID || users[chatId]?.status === "approved") {
      void send(chatId, text);
    }
  }
}

function _answerCallback(callbackId: string, text = ""): void {
  void _api("answerCallbackQuery", { callback_query_id: callbackId, text });
}

// ===== Update Handlers =====
function _handleStart(chatId: string, name: string): void {
  const user = APP.upsertUser(chatId, name);
  const status = user.status;
  const safeName = APP.escHtml(name || "trader");
  if (status === "approved") {
    void send(
      chatId,
      `👋 Welcome back, ${safeName}!\n\n` +
        `BaraxBot scans Binance USDⓈ-M Futures for clean scalping setups ` +
        `and sends you a message the moment one opens or closes.\n\n` +
        `Tap Open Bot below to open your dashboard.`
    );
  } else if (status === "pending") {
    void send(
      chatId,
      "⏳ Thanks for starting BaraxBot! Your access is pending admin approval. " +
        "You'll get a message here the moment you're approved."
    );
    if (APP.TELEGRAM_ADMIN_ID) {
      void send(
        APP.TELEGRAM_ADMIN_ID,
        `🔔 New user awaiting approval: ${APP.escHtml(name || chatId)} (${APP.escHtml(chatId)})`,
        {
          inline_keyboard: [
            [
              { text: "✅ Approve", callback_data: `appr:${chatId}` },
              { text: "🚫 Block", callback_data: `blk:${chatId}` },
            ],
          ],
        }
      );
    }
  } else {
    void send(chatId, "🚫 Your access has been blocked by the admin.");
  }
}

function _handleCallback(cb: any): void {
  const data = String(cb.data || "");
  const fromId = String(cb.from?.id || "");
  const callbackId = String(cb.id || "");
  if (!APP.isAdmin(fromId)) {
    _answerCallback(callbackId, "Admins only.");
    return;
  }
  if (!data.includes(":")) {
    _answerCallback(callbackId);
    return;
  }
  const idx = data.indexOf(":");
  const action = data.slice(0, idx);
  const target = data.slice(idx + 1);
  if (action === "appr") {
    APP.setUserStatus(target, "approved");
    _answerCallback(callbackId, "Approved.");
    void send(target, "✅ You've been approved! Tap Open Bot below to open your dashboard.");
  } else if (action === "blk") {
    APP.setUserStatus(target, "blocked");
    _answerCallback(callbackId, "Blocked.");
    void send(target, "🚫 Your access has been blocked by the admin.");
  } else {
    _answerCallback(callbackId);
  }
}

function _handleMessage(msg: any): void {
  const chatId = String(msg.chat?.id || "");
  const text = String(msg.text || "").trim();
  const name = String(msg.chat?.first_name || msg.chat?.username || "");
  if (text.startsWith("/start")) {
    _handleStart(chatId, name);
    return;
  }
  const status = APP.userStatus(chatId);
  if (status !== "approved") {
    _handleStart(chatId, name);
    return;
  }
  void send(chatId, "Tap Open Bot below for settings, stats and live signals.");
}

// ===== Polling Loop =====
export async function pollLoop(): Promise<void> {
  APP.setNotifier(broadcast);
  APP.setDirectNotifier((chatId, text) => {
    void send(chatId, text);
  });
  void _setMenuButton();
  let offset = 0;
  log.info("telegram poll loop starting");
  while (true) {
    try {
      const resp = await _api("getUpdates", { timeout: 25, offset, limit: 50 }, 40_000);
      if (!resp?.ok) {
        await APP.sleep(5000);
        continue;
      }
      for (const upd of resp.result || []) {
        offset = Number(upd.update_id) + 1;
        if (upd.message) {
          _handleMessage(upd.message);
        } else if (upd.callback_query) {
          _handleCallback(upd.callback_query);
        }
      }
    } catch (e) {
      log.error("poll_loop:", e);
      await APP.sleep(3000);
    }
  }
}
