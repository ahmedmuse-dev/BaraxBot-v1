import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import express, { type Request, type Response } from "express";
import * as APP from "./engine.js";
import * as MU from "./multiuser.js";

// ===== Config =====
const DEV_BYPASS_CHAT_ID = (process.env.BARAX_DEV_CHAT_ID || "").trim() || null;
const INDEX_HTML_PATH = path.join(process.cwd(), "public", "index.html");

// ===== Telegram Authentication =====
export function validateInitData(initData: string, maxAgeS = 86400) {
  if (!initData || !APP.TELEGRAM_BOT_TOKEN) return null;
  const params = new URLSearchParams(initData);
  const recvHash = params.get("hash");
  if (!recvHash) return null;
  params.delete("hash");

  const entries = Array.from(params.entries()).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const checkString = entries.map(([k, v]) => `${k}=${v}`).join("\n");
  const secretKey = crypto.createHmac("sha256", "WebAppData").update(APP.TELEGRAM_BOT_TOKEN).digest();
  const computed = crypto.createHmac("sha256", secretKey).update(checkString).digest("hex");

  const bufA = Buffer.from(computed, "hex");
  const bufB = Buffer.from(recvHash, "hex");
  if (bufA.length !== bufB.length || !crypto.timingSafeEqual(bufA, bufB)) {
    return null;
  }

  const authDate = Number(params.get("auth_date") || "0");
  if (!Number.isFinite(authDate) || (maxAgeS && Date.now() / 1000 - authDate > maxAgeS)) {
    return null;
  }

  let user: Record<string, unknown> = {};
  try {
    user = JSON.parse(params.get("user") || "{}");
  } catch {
    user = {};
  }
  return {
    chat_id: String(user.id ?? ""),
    name: String(user.first_name ?? ""),
  };
}

function authenticate(req: Request): { chatId: string | null; isAdmin: boolean; approved: boolean } {
  const headerInit = req.header("X-Init-Data") || "";
  const queryInit = typeof req.query.init_data === "string" ? req.query.init_data : "";
  const initData = headerInit || queryInit;

  let identity = initData ? validateInitData(initData) : null;
  if (!identity && DEV_BYPASS_CHAT_ID) {
    identity = { chat_id: DEV_BYPASS_CHAT_ID, name: "dev" };
  }
  if (!identity && !APP.TELEGRAM_BOT_TOKEN) {
    return {
      chatId: APP.TELEGRAM_ADMIN_ID || "local-preview",
      isAdmin: true,
      approved: true,
    };
  }
  if (!identity) {
    return { chatId: null, isAdmin: false, approved: false };
  }
  const chatId = identity.chat_id;
  APP.upsertUser(chatId, identity.name);
  const status = APP.userStatus(chatId);
  if (status !== "approved") {
    return { chatId, isAdmin: false, approved: false };
  }
  return { chatId, isAdmin: APP.isAdmin(chatId), approved: true };
}

// ===== Express App =====
export function createApp() {
  const app = express();

  // ===== Middleware =====
  app.use(express.json());

  app.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store, max-age=0");
    next();
  });

  // ===== Pages & Status =====
  app.get("/", (_req: Request, res: Response) => {
    const html = fs.readFileSync(INDEX_HTML_PATH, "utf-8");
    res.status(200).type("text/html; charset=utf-8").send(html);
  });

  app.get("/api/status", (req: Request, res: Response) => {
    const { chatId, isAdmin, approved } = authenticate(req);
    const st = APP.getStatus();
    const view = chatId && approved && !isAdmin ? MU.userStatusView(chatId, st) : st;
    res.json({
      ...view,
      is_admin: isAdmin,
      authenticated: chatId !== null,
      approved,
    });
  });

  // ===== Signals & Market Data =====
  app.get("/api/signals", async (req: Request, res: Response) => {
    const { chatId, isAdmin, approved } = authenticate(req);
    if (!chatId || !approved) return res.status(401).json({ error: "unauthorized" });
    try {
      const sigs = await APP.getSignalsLive();
      return res.json(isAdmin ? sigs : MU.userSignals(chatId, sigs));
    } catch (e) {
      return res.status(500).json({ error: e instanceof Error ? e.message : "signals failed" });
    }
  });

  app.get("/api/watchlist", async (req: Request, res: Response) => {
    const { chatId, approved } = authenticate(req);
    if (!chatId || !approved) return res.status(401).json({ error: "unauthorized" });
    try {
      return res.json(await APP.getWatchlist());
    } catch (e) {
      return res.status(500).json({ error: e instanceof Error ? e.message : "watchlist failed" });
    }
  });

  app.get("/api/btc", async (req: Request, res: Response) => {
    const { chatId, approved } = authenticate(req);
    if (!chatId || !approved) return res.status(401).json({ error: "unauthorized" });
    try {
      return res.json((await APP.getBtc()) || {});
    } catch (e) {
      return res.status(500).json({ error: e instanceof Error ? e.message : "btc failed" });
    }
  });

  app.get("/api/chart", async (req: Request, res: Response) => {
    const { chatId, approved } = authenticate(req);
    if (!chatId || !approved) return res.status(401).json({ error: "unauthorized" });
    const sid = typeof req.query.id === "string" ? req.query.id : "";
    let data: unknown = null;
    try {
      data = await APP.getSignalChart(sid);
    } catch (e) {
      APP.log.warning("chart:", e);
      data = null;
    }
    if (!data) return res.status(404).json({ error: "not found" });
    return res.json(data);
  });

  app.get("/api/stats", (req: Request, res: Response) => {
    const { chatId, approved } = authenticate(req);
    if (!chatId || !approved) return res.status(401).json({ error: "unauthorized" });
    return res.json(APP.getStats());
  });

  // ===== Settings & Diagnostics =====
  app.get("/api/settings", (req: Request, res: Response) => {
    const { isAdmin } = authenticate(req);
    if (!isAdmin) return res.status(403).json({ error: "forbidden" });
    return res.json(APP.getSettings());
  });

  app.get("/api/binance", async (req: Request, res: Response) => {
    const { isAdmin } = authenticate(req);
    if (!isAdmin) return res.status(403).json({ error: "forbidden" });
    try {
      return res.json(await APP.binanceCheck());
    } catch (e) {
      return res.status(500).json({ ok: false, error: e instanceof Error ? e.message : "binance check failed" });
    }
  });

  app.get("/api/diagnostics", async (req: Request, res: Response) => {
    const { isAdmin } = authenticate(req);
    if (!isAdmin) return res.status(403).json({ error: "forbidden" });
    const probe = req.query.probe === "1" || req.query.probe === "true";
    try {
      return res.json(await APP.runFullDiagnostics(probe));
    } catch (e) {
      return res.status(500).json({ error: e instanceof Error ? e.message : "diagnostics failed" });
    }
  });

  app.get("/api/discovery", (req: Request, res: Response) => {
    const { chatId, approved } = authenticate(req);
    if (!chatId || !approved) return res.status(401).json({ error: "unauthorized" });
    return res.json(APP.DISCOVERY_STATE);
  });

  // ===== Admin Controls =====
  app.post("/api/scan", async (req: Request, res: Response) => {
    const { isAdmin } = authenticate(req);
    if (!isAdmin) return res.status(403).json({ error: "forbidden" });
    try {
      const stats = await APP.scanOnce(true);
      return res.json({ ok: true, scan_stats: stats });
    } catch (e) {
      return res.status(500).json({ ok: false, error: e instanceof Error ? e.message : "scan failed" });
    }
  });

  app.post("/api/scanning", (req: Request, res: Response) => {
    const { isAdmin } = authenticate(req);
    if (!isAdmin) return res.status(403).json({ error: "forbidden" });
    APP.RT.scanning = Boolean(req.body?.scanning);
    APP.emitUpdate("scanning_toggle");
    return res.json({ scanning: APP.RT.scanning });
  });

  app.post("/api/signals/reset", (req: Request, res: Response) => {
    const { isAdmin } = authenticate(req);
    if (!isAdmin) return res.status(403).json({ error: "forbidden" });
    if (req.body?.confirm !== true) return res.status(400).json({ error: "confirmation required" });
    const sig = APP.resetSignalData();
    const ex = MU.resetExecutions();
    APP.emitUpdate("signals_reset");
    return res.json({ ok: true, ...sig, user_trades_deleted: ex.deleted, user_trades_kept: ex.kept });
  });

  // ===== Live Stream (SSE) =====
  app.get("/api/stream", (req: Request, res: Response) => {
    const { chatId, isAdmin, approved } = authenticate(req);
    if (!chatId || !approved) return res.status(401).json({ error: "unauthorized" });

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();

    let closed = false;
    let pushing = false;

    const sendEvent = (event: string, data: unknown) => {
      if (closed || res.writableEnded) return;
      try {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      } catch {
        closed = true;
      }
    };

    const pushState = async (reason = "tick") => {
      if (closed || pushing) return;
      pushing = true;
      try {
        const [signals, watchlist, btc] = await Promise.all([
          APP.getSignalsLive(),
          APP.getWatchlist(),
          APP.getBtc().catch(() => null),
        ]);
        const st0 = APP.getStatus();
        const status = {
          ...(isAdmin ? st0 : MU.userStatusView(chatId, st0)),
          is_admin: isAdmin,
          authenticated: true,
          approved: true,
        };
        const stats = APP.getStats();
        sendEvent("state", {
          reason,
          ts: Date.now(),
          status,
          signals: isAdmin ? signals : MU.userSignals(chatId, signals),
          watchlist,
          stats,
          btc,
          me: isAdmin ? undefined : MU.getMe(chatId),
        });
      } catch {} finally {
        pushing = false;
      }
    };

    const onEngineUpdate = (ev: { reason?: string }) => {
      void pushState(ev?.reason || "event");
    };
    APP.EVENTS.on("update", onEngineUpdate);

    void pushState("snapshot");
    const tickTimer = setInterval(() => void pushState("tick"), 2500);
    const pingTimer = setInterval(() => {
      if (!closed && !res.writableEnded) {
        try {
          res.write(": ping\n\n");
        } catch {
          closed = true;
        }
      }
    }, 15000);

    req.on("close", () => {
      closed = true;
      clearInterval(tickTimer);
      clearInterval(pingTimer);
      APP.EVENTS.off("update", onEngineUpdate);
    });
  });

  // ===== Users Admin =====
  app.get("/api/users", (req: Request, res: Response) => {
    const { isAdmin } = authenticate(req);
    if (!isAdmin) return res.status(403).json({ error: "forbidden" });
    return res.json(MU.adminUsersView());
  });

  app.post("/api/settings", (req: Request, res: Response) => {
    const { isAdmin } = authenticate(req);
    if (!isAdmin) return res.status(403).json({ error: "forbidden" });
    const [settings, errors] = APP.setSettings(req.body);
    return res.json({ settings, errors });
  });

  app.post("/api/users/:id/status", (req: Request, res: Response) => {
    const { isAdmin } = authenticate(req);
    if (!isAdmin) return res.status(403).json({ error: "forbidden" });
    const target = String(req.params.id || "");
    const status = String(req.body?.status || "");
    const ok = APP.setUserStatus(target, status);
    return res.json({ ok });
  });

  app.post("/api/users/:id/delete", (req: Request, res: Response) => {
    const { isAdmin } = authenticate(req);
    if (!isAdmin) return res.status(403).json({ error: "forbidden" });
    return res.json(APP.deleteUser(String(req.params.id || "")));
  });

  app.post("/api/users/:id/allow", (req: Request, res: Response) => {
    const { isAdmin } = authenticate(req);
    if (!isAdmin) return res.status(403).json({ error: "forbidden" });
    const ok = MU.adminSetAllow(String(req.params.id || ""), Boolean(req.body?.allow));
    return res.json({ ok });
  });

  // ===== Per-User API =====
  app.get("/api/me", (req: Request, res: Response) => {
    const { chatId, approved } = authenticate(req);
    if (!chatId || !approved) return res.status(401).json({ error: "unauthorized" });
    return res.json(MU.getMe(chatId));
  });

  app.post("/api/me/trade", (req: Request, res: Response) => {
    const { chatId, isAdmin, approved } = authenticate(req);
    if (!chatId || !approved || isAdmin) return res.status(403).json({ error: "forbidden" });
    return res.json(MU.setMyTrade(chatId, Boolean(req.body?.enabled)));
  });

  app.post("/api/me/settings", (req: Request, res: Response) => {
    const { chatId, isAdmin, approved } = authenticate(req);
    if (!chatId || !approved || isAdmin) return res.status(403).json({ error: "forbidden" });
    return res.json(MU.setMySettings(chatId, req.body));
  });

  app.post("/api/me/keys", async (req: Request, res: Response) => {
    const { chatId, isAdmin, approved } = authenticate(req);
    if (!chatId || !approved || isAdmin) return res.status(403).json({ error: "forbidden" });
    return res.json(await MU.saveMyKeys(chatId, String(req.body?.key || ""), String(req.body?.secret || "")));
  });

  app.delete("/api/me/keys", (req: Request, res: Response) => {
    const { chatId, isAdmin, approved } = authenticate(req);
    if (!chatId || !approved || isAdmin) return res.status(403).json({ error: "forbidden" });
    return res.json(MU.deleteMyKeys(chatId));
  });

  app.post("/api/me/test", async (req: Request, res: Response) => {
    const { chatId, isAdmin, approved } = authenticate(req);
    if (!chatId || !approved || isAdmin) return res.status(403).json({ error: "forbidden" });
    return res.json(await MU.testMyKeys(chatId));
  });

  // ===== Fallback & Error Handling =====
  app.use((_req: Request, res: Response) => {
    res.status(404).json({ error: "not found" });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: express.NextFunction) => {
    const msg = err instanceof Error ? err.message : "internal error";
    APP.log.warning("webapp error:", msg);
    res.status(500).json({ error: msg });
  });

  return app;
}

// ===== Server Start =====
export function serve(port: number): void {
  const app = createApp();
  app.listen(port, "0.0.0.0", () => {
    APP.log.info(`webapp listening on :${port}`);
  });
}
