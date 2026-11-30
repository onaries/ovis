import { afterEach, beforeEach, expect, it, jest } from "bun:test";
import { act, createElement } from "react";
import { openPage, type Page } from "../lib/page.fixture.ts";
import { SettingsProvider } from "../lib/settings.ts";
import { CapacityRetry } from "./CapacityRetry.tsx";

let page: Page;
beforeEach(() => {
  page = openPage();
  jest.useFakeTimers();
});
afterEach(async () => {
  jest.useRealTimers();
  await page.close();
});
const draw = (onRetry: () => Promise<boolean>, allowed = true, failed = true) => page.render(
  createElement(SettingsProvider, { children: createElement(CapacityRetry, { allowed, failed, onRetry }) }),
);
async function mount(send: () => Promise<boolean>, allowed = true) {
  await draw(send, allowed);
  return () => page.one<HTMLButtonElement>("button").click();
}
const advance = async (ms: number) => { await act(async () => { jest.advanceTimersByTime(ms); await Promise.resolve(); }); };

it("waits for opt-in and sends at most once per 30 seconds, until stopped", async () => {
  let sent = 0;
  const click = await mount(async () => { sent++; return true; });
  await advance(60_000); expect(sent).toBe(0);
  await act(click); await advance(29_999); expect(sent).toBe(0);
  await advance(1); expect(sent).toBe(1);
  await advance(30_000); expect(sent).toBe(2);
  await act(click); await advance(60_000); expect(sent).toBe(2);
});
it("stops on an uncertain or refused send", async () => {
  let sent = 0;
  const click = await mount(async () => { sent++; return false; });
  await act(click); await advance(30_000); await advance(60_000);
  expect(sent).toBe(1);
  expect(page.one("button").getAttribute("aria-pressed")).toBe("false");
  await draw(async () => true, true, false);
  expect(page.one('[role="status"]').textContent).toBe("Retry stopped. Check the terminal.");
});
it("does not overlap a send still waiting for its receipt", async () => {
  let sent = 0;
  const receipt = Promise.withResolvers<boolean>();
  const click = await mount(() => { sent++; return receipt.promise; });
  await act(click); await advance(90_000); expect(sent).toBe(1);
  await act(async () => { receipt.resolve(true); await receipt.promise; });
});
it("cancels the timer when the capacity notice disappears", async () => {
  let sent = 0;
  const click = await mount(async () => { sent++; return true; });
  await act(click); await page.render(null);
  await advance(60_000); expect(sent).toBe(0);
});
it("disables retries while the pane is hidden, disconnected or observing", async () => {
  let sent = 0;
  const send = async () => { sent++; return true; };
  const click = await mount(send);
  await act(click);
  await draw(send, false);
  await advance(60_000); expect(sent).toBe(0);
});
it("waits through a transient retry and stops when the error stays cleared", async () => {
  let sent = 0;
  const send = async () => { sent++; return true; };
  const click = await mount(send);
  const update = (failed: boolean) => draw(send, true, failed);
  await act(click); await advance(30_000); expect(sent).toBe(1);
  await update(false); await advance(10_000); await update(true);
  await advance(20_000); expect(sent).toBe(2);
  await update(false); await advance(30_000); await advance(60_000);
  expect(sent).toBe(2); expect(page.container.childElementCount).toBe(0);
});
