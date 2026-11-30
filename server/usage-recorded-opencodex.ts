import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";
import { join, resolve } from "node:path";
import { RECORDED_STALE_AFTER_MS } from "../shared/usage.ts";
import { isJsonObject } from "./http.ts";
import type { RecordedContext, RecordedReading, RecordedSource, RecordedWindow } from "./usage-recorded.ts";

const MAX_BYTES = 1024 * 1024;
const MAX_AGE_MS = 6 * 60 * 60_000; // OpenCodex discards older records on load.
const CLOCK_SKEW_MS = 60_000;
const WINDOWS = [
  { kind: "session", seconds: 5 * 3600, percent: "fiveHourPercent", reset: "fiveHourResetAt" },
  { kind: "week", seconds: 7 * 86400, percent: "weeklyPercent", reset: "weeklyResetAt" },
] as const;

export function openCodexHome(ctx: Pick<RecordedContext, "home" | "env">): string {
  const raw = ctx.env["OPENCODEX_HOME"]?.trim();
  if (!raw) return join(ctx.home, ".opencodex");
  if (raw === "~") return ctx.home;
  return /^~[/\\]/.test(raw) ? resolve(ctx.home, raw.slice(2)) : resolve(raw);
}

/** Read only the quota snapshot written separately from OpenCodex's OAuth store. */
function readSnapshot(path: string): unknown {
  let fd: number | undefined;
  try {
    fd = openSync(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (constants.O_NOFOLLOW ?? 0));
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > MAX_BYTES || (process.getuid && stat.uid !== process.getuid())) return null;
    const buffer = Buffer.alloc(stat.size + 1);
    let length = 0;
    while (length < buffer.length) {
      const count = readSync(fd, buffer, length, buffer.length - length, null);
      if (count === 0) break;
      length += count;
    }
    return length === stat.size ? JSON.parse(buffer.toString("utf8", 0, length)) : null;
  } catch (error) {
    if (error instanceof Error) return null; // Missing/invalid cache does not affect the other sources.
    throw error;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

export const openCodexRecorded: RecordedSource = {
  by: "opencodex",
  staleAfterMs: RECORDED_STALE_AFTER_MS.opencodex,
  read(ctx) {
    const data = readSnapshot(join(openCodexHome(ctx), "provider-account-quota-cache.json"));
    if (!isJsonObject(data) || data["version"] !== 1 || !isJsonObject(data["rows"])) return [];
    const now = ctx.now();
    const readings: RecordedReading[] = [];
    for (const [key, row] of Object.entries(data["rows"])) {
      if (!/^anthropic2?\0[^\0]{1,256}$/.test(key) || !isJsonObject(row)) continue;
      const readAt = row["updatedAt"];
      if (typeof readAt !== "number" || !Number.isFinite(readAt) || readAt < now - MAX_AGE_MS || readAt > now + CLOCK_SKEW_MS) continue;
      const windows: RecordedWindow[] = [];
      for (const { kind, seconds, percent, reset } of WINDOWS) {
        const usedPercent = row[percent];
        if (typeof usedPercent !== "number" || !Number.isFinite(usedPercent) || usedPercent < 0 || usedPercent > 100) continue;
        const resetsAt = row[reset];
        if (resetsAt === undefined) windows.push({ kind, seconds, scope: null, usedPercent, resetsAt: null });
        else if (typeof resetsAt === "number" && resetsAt > now && resetsAt <= readAt + seconds * 1000 + CLOCK_SKEW_MS) {
          windows.push({ kind, seconds, scope: null, usedPercent, resetsAt });
        }
      }
      if (windows.length === 0) continue;
      // OpenCodex's IDs do not identify a Claude Code sign-in. Namespace them and never publish the raw ID.
      const digest = createHash("sha256").update(key).digest("hex");
      readings.push({ accountId: `opencodex:${digest.slice(0, 24)}`, label: `OpenCodex #${digest.slice(0, 8)}`, readAt, windows });
    }
    return readings;
  },
};
