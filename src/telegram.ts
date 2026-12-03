import * as APP from "./engine.js";
import * as MU from "./multiuser.js";

const log = APP.log;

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
  const targets = new Set<string>(Object.keys(APP.getUsers()));
  if (APP.TELEGRAM_ADMIN_ID) targets.add(APP.TELEGRAM_ADMIN_ID);
  for (const chatId of targets) {
    if (APP.wantsAlerts(chatId)) void send(chatId, text);
  }
}

function _answerCallback(callbackId: string, text = ""): void {
  void _api("answerCallbackQuery", { callback_query_id: callbackId, text });
}

// ---------------------------------------------------------------------------
// Registration & approval
// ---------------------------------------------------------------------------
/** Chats that were asked for their name and now owe us a reply. */
const AWAITING_NAME = new Set<string>();

function _openKeyboard(label = "🚀 Open Bot"): Record<string, unknown> | undefined {
  if (!APP.WEBAPP_URL) return undefined;
  return { inline_keyboard: [[{ text: label, web_app: { url: APP.WEBAPP_URL } }]] };
}

function _stamp(ts = APP.nowMs()): string {
  return new Date(ts).toISOString().replace("T", " ").slice(0, 16) + " UTC";
}

function _askName(chatId: string, retryHint = ""): void {
  AWAITING_NAME.add(chatId);
  void send(
    chatId,
    (retryHint ? `⚠️ ${APP.escHtml(retryHint)}\n\n` : "") +
      "👋 <b>Welcome to BaraxBot</b>\n\n" +
      "📝 <b>Registration</b>\n" +
      `🆔 Telegram ID: <code>${APP.escHtml(chatId)}</code> <i>(automatic)</i>\n\n` +
      "✍️ Please type <b>your name</b> and send it. The admin reviews every request.",
    _openKeyboard("📝 Register in the app")
  );
}

function _adminCard(chatId: string, u: APP.UserRecord, headline: string): string {
  return (
    `${headline}\n\n` +
    `👤 <b>Name:</b> ${APP.escHtml(u.name)}\n` +
    `🆔 <b>Telegram ID:</b> <code>${APP.escHtml(chatId)}</code>\n` +
    (u.username ? `🔗 <b>Username:</b> @${APP.escHtml(u.username)}\n` : "") +
    `🕒 <b>Requested:</b> ${_stamp(u.registered_ts || u.joined_ts)}`
  );
}

/** Used by both the chat flow and the Mini App form. */
export function submitRegistration(chatId: string, rawName: unknown, username = ""): APP.RegisterResult {
  const r = APP.registerUser(chatId, rawName, username);
  if (!r.ok) return r;
  AWAITING_NAME.delete(chatId);
  const u = r.user;
  const safe = APP.escHtml(u.name);
  if (u.status === "approved") {
    void send(chatId, `✅ <b>You're in, ${safe}!</b>\nTap the button below to open your dashboard.`, _openKeyboard());
  } else {
    void send(
      chatId,
      `✅ <b>Request sent, ${safe}.</b>\n\n⏳ Waiting for admin approval. You'll get a message here as soon as the admin decides.`
    );
  }
  if (APP.TELEGRAM_ADMIN_ID && chatId !== APP.TELEGRAM_ADMIN_ID) {
    if (u.status === "pending") {
      void send(APP.TELEGRAM_ADMIN_ID, _adminCard(chatId, u, "🔔 <b>New access request</b>"), {
        inline_keyboard: [
          [
            { text: "✅ Approve", callback_data: `appr:${chatId}` },
            { text: "❌ Reject", callback_data: `rej:${chatId}` },
          ],
          ...(APP.WEBAPP_URL ? [[{ text: "👥 Open Users", web_app: { url: APP.WEBAPP_URL } }]] : []),
        ],
      });
    } else {
      void send(APP.TELEGRAM_ADMIN_ID, _adminCard(chatId, u, "🆕 <b>New user joined</b> (auto-approved)"), {
        inline_keyboard: [[{ text: "🚫 Block", callback_data: `blk:${chatId}` }]],
      });
    }
  }
  return r;
}

/** Change a user's access, tell the user, and switch off anything that must not keep running. */
export function decideUser(target: string, status: "approved" | "rejected" | "blocked"): APP.UserRecord | null {
  const before = APP.getUser(target);
  if (!before) return null;
  if (!APP.setUserStatus(target, status)) return null;
  if (status !== "approved") MU.onAccessRevoked(target);
  const name = APP.escHtml(before.name);
  if (status === "approved") {
    void send(
      target,
      `✅ <b>You've been approved, ${name}!</b>\n\nWelcome to BaraxBot. Tap the button below to open your dashboard.`,
      _openKeyboard()
    );
  } else if (status === "rejected") {
    void send(target, "❌ <b>Your request was declined</b> by the admin.\nIf you think this is a mistake, contact the admin directly.");
  } else {
    void send(target, "🚫 <b>Your access has been blocked</b> by the admin.");
  }
  return APP.getUser(target);
}

function _handleStart(chatId: string, username: string): void {
  const status = APP.userStatus(chatId);
  if (APP.isAdmin(chatId)) {
    void send(chatId, "👑 <b>Welcome back, admin.</b>\nOpen the app to manage users, settings and signals.", _openKeyboard());
    return;
  }
  const u = APP.getUser(chatId);
  const safeName = APP.escHtml(u?.name || "trader");
  if (status === "unregistered") {
    _askName(chatId);
  } else if (status === "approved") {
    const w = APP.webAccess(chatId);
    void send(
      chatId,
      `👋 <b>Welcome back, ${safeName}!</b>\n\n` +
        `BaraxBot scans Binance USDⓈ-M Futures for clean EMA pullback setups and sends you a message the moment one opens or closes.\n\n` +
        (w.allowed ? "Tap Open Bot below to open your dashboard." : "ℹ️ Web app access is closed for your account. You keep receiving alerts here."),
      w.allowed ? _openKeyboard() : undefined
    );
  } else if (status === "pending") {
    void send(chatId, `⏳ <b>Thanks, ${safeName}.</b> Your request is waiting for admin approval. You'll get a message here as soon as it's decided.`);
  } else if (status === "rejected") {
    void send(chatId, "❌ Your request was declined by the admin. Contact the admin if you think this is a mistake.");
  } else {
    void send(chatId, "🚫 Your access has been blocked by the admin.");
  }
  void username;
}

function _handleCallback(cb: any): void {
  const data = String(cb.data || "");
  const fromId = String(cb.from?.id || "");
  const callbackId = String(cb.id || "");
  if (!APP.isAdmin(fromId)) {
    _answerCallback(callbackId, "Admins only.");
    return;
  }
  const idx = data.indexOf(":");
  if (idx < 0) {
    _answerCallback(callbackId);
    return;
  }
  const action = data.slice(0, idx);
  const target = data.slice(idx + 1);
  const rec = APP.getUser(target);
  const chat = cb.message?.chat?.id;
  const mid = cb.message?.message_id;
  const edit = (headline: string, keyboard?: Record<string, unknown>) => {
    if (!rec || chat === undefined || mid === undefined) return;
    void _api("editMessageText", {
      chat_id: chat,
      message_id: mid,
      text: _adminCard(target, rec, headline),
      parse_mode: "HTML",
      reply_markup: keyboard || { inline_keyboard: [] },
    });
  };
  if (!rec) {
    _answerCallback(callbackId, "User not found.");
    return;
  }
  const map: Record<string, "approved" | "rejected" | "blocked"> = { appr: "approved", rej: "rejected", blk: "blocked" };
  const next = map[action];
  if (!next) {
    _answerCallback(callbackId);
    return;
  }
  if (rec.status === next) {
    _answerCallback(callbackId, `Already ${next}.`);
    return;
  }
  if (next === "rejected" && rec.status === "approved") {
    _answerCallback(callbackId, "User is already approved. Use Block.");
    return;
  }
  const done = decideUser(target, next);
  if (!done) {
    _answerCallback(callbackId, "Failed.");
    return;
  }
  if (next === "approved") {
    _answerCallback(callbackId, "Approved ✓");
    edit("✅ <b>Approved</b>", { inline_keyboard: [[{ text: "🚫 Block", callback_data: `blk:${target}` }]] });
  } else if (next === "rejected") {
    _answerCallback(callbackId, "Rejected.");
    edit("❌ <b>Rejected</b>", { inline_keyboard: [[{ text: "✅ Approve instead", callback_data: `appr:${target}` }]] });
  } else {
    _answerCallback(callbackId, "Blocked.");
    edit("🚫 <b>Blocked</b>", { inline_keyboard: [[{ text: "✅ Unblock", callback_data: `appr:${target}` }]] });
  }
}

function _handleMessage(msg: any): void {
  if (msg.chat?.type && msg.chat.type !== "private") return;
  const chatId = String(msg.chat?.id || "");
  if (!chatId) return;
  const text = String(msg.text || "").trim();
  const username = String(msg.from?.username || msg.chat?.username || "");
  if (text.startsWith("/start")) {
    _handleStart(chatId, username);
    return;
  }
  const status = APP.userStatus(chatId);
  if (status === "unregistered") {
    // First plain message after /start is the name. Anything else restarts the prompt.
    if (AWAITING_NAME.has(chatId) && text && !text.startsWith("/")) {
      const r = submitRegistration(chatId, text, username);
      if (!r.ok) _askName(chatId, r.error);
    } else {
      _askName(chatId);
    }
    return;
  }
  if (status !== "approved") {
    _handleStart(chatId, username);
    return;
  }
  const w = APP.webAccess(chatId);
  void send(chatId, w.allowed ? "Tap Open Bot below for settings, stats and live signals." : "ℹ️ Web app access is closed for your account. Alerts keep arriving here.", w.allowed ? _openKeyboard() : undefined);
}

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
