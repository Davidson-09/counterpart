import type { Page } from "@playwright/test";

/**
 * Runs inside the page. It stands in for the browser's clipboard so that whatever the page copies is written down, in order,
 * and the page carries on as if the copy worked (a "Copied!" state still shows). Both ways a page copies are covered:
 * the clipboard api, and the old select-and-copy command.
 */
export const CLIPBOARD_SCRIPT = `(() => {
  if (window.__copied) return;
  const log = [];
  const waiting = [];
  Object.defineProperty(window, "__copied", { value: { log, waiting }, enumerable: false });
  const note = (t) => { if (t !== "") log.push(String(t)); };
  const fake = {
    writeText: (t) => { note(t); return Promise.resolve(); },
    write: (items) => {
      for (const item of items || []) {
        if (item.types && item.types.includes("text/plain")) waiting.push(item.getType("text/plain").then((b) => b.text()).then(note, () => {}));
      }
      return Promise.resolve();
    },
    readText: () => Promise.resolve(""),
    read: () => Promise.resolve([]),
    addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; },
  };
  try { Object.defineProperty(navigator, "clipboard", { configurable: true, get: () => fake }); } catch (e) {}
  const original = document.execCommand ? document.execCommand.bind(document) : null;
  document.execCommand = function (command) {
    const c = String(command).toLowerCase();
    if (c === "copy" || c === "cut") {
      const el = document.activeElement;
      let text = "";
      if (el && (el.tagName === "TEXTAREA" || el.tagName === "INPUT") && typeof el.selectionStart === "number") text = String(el.value).slice(el.selectionStart, el.selectionEnd);
      if (!text) text = String(window.getSelection ? window.getSelection() : "");
      note(text);
      return text !== "";
    }
    return original ? original.apply(document, arguments) : false;
  };
})()`;

/** What was copied since the last time this was asked, in order. Asking empties the list. */
const TAKE_SCRIPT = `(async () => {
  const c = window.__copied;
  if (!c) return [];
  while (c.waiting.length) await Promise.allSettled(c.waiting.splice(0));
  return c.log.splice(0);
})()`;

/** Start writing down what a page copies. Works for every page this tab opens from now on. */
export async function installClipboardRecorder(page: Page): Promise<void> {
  await page.addInitScript(CLIPBOARD_SCRIPT);
  await page.evaluate(CLIPBOARD_SCRIPT).catch(() => undefined);
}

export async function takeCopied(page: Page): Promise<string[]> {
  return ((await page.evaluate(TAKE_SCRIPT).catch(() => [])) as string[]) ?? [];
}
