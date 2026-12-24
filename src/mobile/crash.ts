/** The screen's own code threw while a spec was replayed. Not the same as a screen that is missing or lacks an element. */
export class ScreenCrash extends Error {
  override name = "ScreenCrash";
  constructor(readonly step: number, readonly action: string, message: string) {
    super(message);
  }
}

/** Messages the harness gives when the screen or element a spec names is not there yet: an ordinary red spec. */
export const isHarnessMiss = (message: string): boolean => /^nothing (tappable|to (fill|select))\b|^no screen for route\b|^no route\b/i.test(message);
