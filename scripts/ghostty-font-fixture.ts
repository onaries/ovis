import { GhosttyTerminal } from "../src/lib/ghostty/terminal.ts";
import "../src/components/PaneTerminal.css";

const host = document.querySelector<HTMLDivElement>("#terminal");
if (!host) throw new Error("terminal fixture mount missing");
const font = new URLSearchParams(location.search).get("font") ?? "monospace";
const dark = new URLSearchParams(location.search).get("dark") === "true";
const term = new GhosttyTerminal({ cols: 42, rows: 12, fontSize: 14, fontFamily: font, scrollback: 0,
  theme: { background: dark ? "#171717" : "#fafafa", foreground: dark ? "#eeeeee" : "#222222" } });
term.open(host);
const output = "\x1b[H\x1b[2JWorking for 55s\r\n한글과 English 123\r\n\x1b[32mGREEN\x1b[0m normal tail\r\nWiWiWiWi\r\n";
term.write(output, () => {
  Reflect.set(window, "fontFixture", { term, ready: true });
});
