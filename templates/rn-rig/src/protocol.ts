import type { Api } from "./api";

/** What a screen shows to assistive technology: the same vocabulary the web observer records. */
export type Sem = { role: string; name?: string; value?: string; children?: Sem[] };

/** A node of a screen's UI description. Handlers are what a tap or text entry does. */
export type UiNode = {
  role: string;
  name?: string;
  value?: string;
  children?: UiNode[];
  onTap?: () => void | Promise<void>;
  onFill?: (value: string) => void | Promise<void>;
};

/**
 * Screen Protocol. A screen is state plus a pure `view()`; the View layer (React Native, later SwiftUI /
 * Compose) renders `view()` and forwards taps to the handlers. Nothing here knows about a device.
 */
export interface Screen {
  view(): UiNode[];
  /** Fetch whatever the screen needs. Called once when the screen opens. */
  load?(): Promise<void>;
}

export type { DateInput, Intl_ } from "./intl";
import type { Intl_ } from "./intl";

export type Coordinates = { latitude: number; longitude: number };

export interface ScreenContext {
  api: Api;
  /** Values from the route pattern, e.g. { id: "1" } for /appraisals/[id]. */
  params: Record<string, string>;
  navigate(route: string): void;
  /** The only way to read the time. `new Date()` and `Date.now()` are banned in screens. */
  now(): Date;
  /** The only way to read where the device is. null when the person has not allowed it or the device cannot say. */
  location(): Promise<Coordinates | null>;
  /** The only way to put text on the clipboard. It does nothing where the device cannot. */
  copy(text: string): Promise<void>;
  /** The only way to format a date or time. `toLocaleString`, `Intl` and hand-written calendars are banned in screens. */
  intl: Intl_;
  /** Register async work so a test (or the View) can wait for the screen to settle. */
  track<T>(p: Promise<T>): Promise<T>;
}

export type RouteDef = { pattern: string; create(ctx: ScreenContext): Screen };
