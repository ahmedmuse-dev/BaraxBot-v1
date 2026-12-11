import fs from "node:fs";
import path from "node:path";
import * as APP from "./engine.js";

export interface EconomicEvent {
  title: string;
  country: string;
  date: string; // ISO timestamp from Forex Factory JSON
  impact: string; // "High" | "Medium" | "Low" | "Holiday"
  forecast?: string;
  previous?: string;
}

const FF_FEED_URL =
  (process.env.NEWS_FEED_URL || "https://nfs.faireconomy.media/ff_calendar_thisweek.json").trim();
const NEWS_ENABLED = (process.env.NEWS_ALERTS_ENABLED || "true").trim().toLowerCase() !== "false";
const NEWS_ALERT_MINUTES = Math.max(1, Number(process.env.NEWS_ALERT_MINUTES || "30") || 30);
const NEWS_CURRENCY = (process.env.NEWS_CURRENCY_FILTER || "USD").trim().toUpperCase();
const NEWS_IMPACT = (process.env.NEWS_IMPACT_FILTER || "High").trim().toLowerCase();

const F_NEWS_SENT = path.join(APP.DATA_DIR, "news_alerts.json");
const CACHE_TTL_MS = 30 * 60_000;
const SENT_TTL_MS = 7 * 86_400_000;

let _cachedEvents: { ts: number; events: EconomicEvent[] } = { ts: 0, events: [] };

function loadSent(): Record<string, number> {
  const raw = APP.loadJson<Record<string, number>>(F_NEWS_SENT, {});
  const out: Record<string, number> = {};
  const cutoff = APP.nowMs() - SENT_TTL_MS;
  if (raw && typeof raw === "object") {
    for (const [k, v] of Object.entries(raw)) {
      if (Number.isFinite(v) && v > cutoff) out[k] = v;
    }
  }
  return out;
}

let SENT_ALERTS: Record<string, number> = loadSent();

function saveSent(): void {
  const cutoff = APP.nowMs() - SENT_TTL_MS;
  for (const [k, v] of Object.entries(SENT_ALERTS)) {
    if (v <= cutoff) delete SENT_ALERTS[k];
  }
  APP.saveJson(F_NEWS_SENT, SENT_ALERTS);
}

export async function fetchEconomicCalendar(force = false): Promise<EconomicEvent[]> {
  const now = APP.nowMs();
  if (!force && _cachedEvents.events.length > 0 && now - _cachedEvents.ts < CACHE_TTL_MS) {
    return _cachedEvents.events;
  }
  try {
    const res = await fetch(FF_FEED_URL, {
      headers: { "User-Agent": "BaraxBot/2.0" },
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as unknown;
    if (!Array.isArray(data)) return _cachedEvents.events;
    _cachedEvents = { ts: now, events: data as EconomicEvent[] };
    return _cachedEvents.events;
  } catch (e) {
    APP.log.debug("[NEWS] calendar fetch failed:", e instanceof Error ? e.message : e);
    return _cachedEvents.events;
  }
}

export function formatNewsAlert(
  currency: string,
  minsLeft: number,
  titles: string[],
  eventMs: number
): string {
  const timeSom = new Date(eventMs + 3 * 3_600_000).toISOString().slice(11, 16) + " Somalia";
  const when = minsLeft <= 1 ? "NOW" : `in ${minsLeft}m`;
  const lines = titles.map((t) => `• ${APP.escHtml(t)}`);
  return `🔴 <b>${APP.escHtml(currency)} High-Impact News (${when} · ${timeSom})</b>\n${lines.join("\n")}`;
}

/**
 * Check upcoming economic events and send grouped Telegram alerts before release.
 * Simultaneous events (e.g. Core CPI m/m + CPI y/y at 2:30pm) are grouped into one message.
 */
export function processEconomicEvents(
  events: EconomicEvent[],
  notifyFn: (text: string) => void,
  opts: {
    nowMs?: number;
    leadMinutes?: number;
    currency?: string;
    impact?: string;
    sentMap?: Record<string, number>;
  } = {}
): number {
  const now = opts.nowMs ?? APP.nowMs();
  const leadMs = (opts.leadMinutes ?? NEWS_ALERT_MINUTES) * 60_000;
  const currency = (opts.currency ?? NEWS_CURRENCY).toUpperCase();
  const impact = (opts.impact ?? NEWS_IMPACT).toLowerCase();
  const sent = opts.sentMap ?? SENT_ALERTS;

  // Group matching upcoming events by exact timestamp
  const byTime = new Map<number, string[]>();
  for (const ev of events) {
    if (!ev || !ev.date || !ev.title) continue;
    if (String(ev.country || "").toUpperCase() !== currency) continue;
    if (String(ev.impact || "").toLowerCase() !== impact) continue;
    const evMs = Date.parse(ev.date);
    if (!Number.isFinite(evMs)) continue;
    const diff = evMs - now;
    // Alert within [0 .. leadMs] before the event (with 60s grace after release)
    if (diff < -60_000 || diff > leadMs) continue;
    const list = byTime.get(evMs) || [];
    if (!list.includes(ev.title)) list.push(ev.title);
    byTime.set(evMs, list);
  }

  let alertsSent = 0;
  for (const [evMs, titles] of [...byTime.entries()].sort((a, b) => a[0] - b[0])) {
    const key = `${currency}:${impact}:${evMs}`;
    if (Object.prototype.hasOwnProperty.call(sent, key)) continue;
    sent[key] = now;
    const minsLeft = Math.max(0, Math.round((evMs - now) / 60_000));
    notifyFn(formatNewsAlert(currency, minsLeft, titles, evMs));
    alertsSent += 1;
  }

  if (alertsSent > 0 && !opts.sentMap) {
    saveSent();
  }
  return alertsSent;
}

export async function newsAlertLoop(): Promise<void> {
  if (!NEWS_ENABLED) {
    APP.log.info("[NEWS] Economic news alerts disabled via NEWS_ALERTS_ENABLED=false");
    return;
  }
  APP.log.info(`[NEWS] Economic calendar alerts active (${NEWS_CURRENCY} ${NEWS_IMPACT}, ${NEWS_ALERT_MINUTES}m before)`);
  while (true) {
    try {
      const events = await fetchEconomicCalendar(false);
      if (events.length > 0) {
        processEconomicEvents(events, (text) => APP.notifyAdmin(text));
      }
    } catch (e) {
      APP.log.debug("[NEWS] loop error:", e instanceof Error ? e.message : e);
    }
    await APP.sleep(60_000);
  }
}