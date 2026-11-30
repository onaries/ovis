import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { UsageReport } from "../shared/protocol.ts";
import { handleUsageRequest, UsageService, USAGE_PROVIDERS, type UsageContext } from "./usage.ts";

const NOW = Date.parse("2026-11-19T12:00:00Z");
const HOUR = 3_600_000;
const CACHE = "provider-account-quota-cache.json";
let home: string;
let calls: string[];

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "ovis-opencodex-usage-"));
  calls = [];
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

function cache(body: unknown, directory = ".opencodex") {
  const dir = join(home, directory);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, CACHE), JSON.stringify(body));
}

async function usage(env: UsageContext["env"] = {}): Promise<UsageReport> {
  const ctx: UsageContext = {
    home, env, platform: "linux", now: () => NOW,
    keychain: async () => ({ status: "missing" }),
    fetch: async (url) => { calls.push(url); return Response.json({ five_hour: { utilization: 59 } }); },
    run: async (argv) => { calls.push(argv.join(" ")); return null; },
    has: () => false,
  };
  const service = new UsageService(ctx, USAGE_PROVIDERS.filter(({ id }) => id === "claude"));
  const url = new URL("http://localhost/api/usage?refresh=1");
  const response = await handleUsageRequest(new Request(url), url, service);
  expect(response.status).toBe(200);
  return response.json();
}

describe("OpenCodex Claude usage records", () => {
  it("lists per-account session and weekly measurements without asking a provider or running a CLI", async () => {
    cache({ version: 1, rows: {
      "anthropic\0account-a": { updatedAt: NOW - 60_000, fiveHourPercent: 12.5, fiveHourResetAt: NOW + HOUR, weeklyPercent: 0, weeklyResetAt: NOW + 24 * HOUR, accessToken: "must-not-be-returned" },
      "anthropic2\0account-a": { updatedAt: NOW - HOUR, weeklyPercent: 70, weeklyResetAt: NOW + HOUR },
      "kiro\0account-a": { updatedAt: NOW, weeklyPercent: 88 },
    } }, "custom-ocx");
    const report = await usage({ OPENCODEX_HOME: "~/custom-ocx" });
    const rows = [...report.providers].sort((a, b) => (a.windows[0]?.used_percent ?? 0) - (b.windows[0]?.used_percent ?? 0));
    expect(rows.map(({ id, recorded, windows }) => [id, recorded, windows.map(({ kind, used_percent, resets_at }) => [kind, used_percent, resets_at])])).toEqual([
      ["claude", { by: "opencodex", stale: false, signed_in: false }, [["session", 12.5, new Date(NOW + HOUR).toISOString()], ["week", 0, new Date(NOW + 24 * HOUR).toISOString()]]],
      ["claude", { by: "opencodex", stale: true, signed_in: false }, [["week", 70, new Date(NOW + HOUR).toISOString()]]],
    ]);
    expect(new Set(rows.map(({ key }) => key)).size).toBe(2);
    expect(new Set(rows.map(({ account }) => account)).size).toBe(2);
    expect(JSON.stringify(report)).not.toContain("must-not-be-returned");
    expect(calls).toEqual([]);
  });

  it("does not show reset, invalid or expired cache measurements as zero usage", async () => {
    cache({ version: 1, rows: {
      "anthropic\0reset": { updatedAt: NOW - HOUR, fiveHourPercent: 14, fiveHourResetAt: NOW, weeklyPercent: null },
      "anthropic\0expired": { updatedAt: NOW - 7 * HOUR, weeklyPercent: 24, weeklyResetAt: NOW + HOUR },
      "anthropic\0invalid": { updatedAt: NOW, fiveHourPercent: "0", weeklyPercent: -1 },
    } });
    expect((await usage()).providers).toEqual([]);
  });

  it("keeps native Claude usage alongside an OpenCodex record", async () => {
    mkdirSync(join(home, ".claude"));
    writeFileSync(join(home, ".claude", ".credentials.json"), JSON.stringify({ claudeAiOauth: { accessToken: "test-claude", expiresAt: NOW + HOUR } }));
    cache({ version: 1, rows: { "anthropic\0account-a": { updatedAt: NOW, fiveHourPercent: 21 } } });
    expect((await usage()).providers.map(({ recorded, windows }) => [recorded?.by ?? "native", windows[0]?.used_percent])).toEqual([["native", 59], ["opencodex", 21]]);
    expect(calls).toEqual(["https://api.anthropic.com/api/oauth/usage"]);
  });

  it("does not follow a symlink in place of the quota file", async () => {
    cache({ version: 1, rows: { "anthropic\0account-a": { updatedAt: NOW, weeklyPercent: 42 } } }, "elsewhere");
    mkdirSync(join(home, ".opencodex"));
    symlinkSync(join(home, "elsewhere", CACHE), join(home, ".opencodex", CACHE));
    expect((await usage()).providers).toEqual([]);
  });
});
