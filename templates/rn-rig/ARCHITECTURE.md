# Architecture rules (enforced by the factory's gates, not by good intentions)

1. **Screen = state + pure `view()`.** The View layer renders `view()` and forwards taps. No logic in Views.
2. **Data only through `ctx.api`.** No `fetch`, no direct URLs in screens. The client is generated from the contract.
3. **Time only through `ctx.now()`.** `new Date()` and `Date.now()` are banned in `src/screens/**`.
4. **Names are the contract.** A node's `role` and `name` must equal what the web app exposes to assistive technology. The parity specs compare them exactly.
5. **One screen per route**, exported as `export const <Name>: RouteDef = ...` from its own file in `src/screens/`. `src/screens/index.ts` is generated from those files (never edit it); a screen file with no RouteDef export fails the build.
6. **Async work goes through `ctx.track`**, so tests can wait for the screen to settle.
7. **No React Native imports under `src/screens/**`.** Screens must run headless in Node.
8. **Device capabilities only through `ctx`.** Where the device is comes from `ctx.location()` (null when unknown); no `navigator.geolocation`, no location library in a screen. The View layer supplies it. Text goes on the clipboard only through `ctx.copy(text)` (no `navigator.clipboard`, no clipboard library in a screen). When a spec step has a `copied` list, pressing that button must call `ctx.copy` with exactly those texts, in that order.
9. **Dates and times only through `ctx.intl`.** No `toLocaleString`, no `Intl`, no hand-written calendar or time-zone arithmetic in a screen.
