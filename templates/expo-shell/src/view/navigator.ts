// The trail of screens, so there is a Back button. The app's own router only knows the current screen.
export type Navigable = { readonly route: string; open(route: string): Promise<void>; idle(): Promise<void> };

export function createNavigator(app: Navigable) {
  let trail: string[] = [];
  return {
    /** Open a screen. `fresh` (from the menu) starts a new trail there. */
    async go(route: string, o: { fresh?: boolean } = {}): Promise<void> {
      if (o.fresh) trail = [];
      await app.open(route);
      await app.idle();
      this.sync();
    },
    /** Call after anything happens on screen: a tap may have sent the person to another screen on its own. */
    sync(): void {
      if (app.route && trail[trail.length - 1] !== app.route) trail.push(app.route);
    },
    canGoBack: () => trail.length > 1,
    async back(): Promise<void> {
      if (trail.length < 2) return;
      trail.pop();
      const to = trail[trail.length - 1]!;
      await app.open(to);
      await app.idle();
    },
    stack: () => [...trail],
  };
}
