# Swift screens: the rules (checked by the factory's gates)

1. **A screen is a class with state and a `view()`.** `final class MyScreen: Screen`. `view()` only describes the screen as a list of `UiNode`s; it changes nothing. Taps and typing are handlers on the nodes (`onTap`, `onFill`).
2. **Data only through `ctx.api`.** It is the client written from the contract (`ApiCalls.swift`): `try await ctx.api.getMyProfile()`. No `URLSession`, no URLs. Optional fields are `var x: T?`, required ones `let x: T`. Handlers (`onTap`, `onFill`) may throw.
3. **Time only through `ctx.now()`.** The system clock (`Date()`, `Date.now`, `Calendar.current`) is not allowed.
4. **Names are the contract.** A node's `role` and `name` must equal what the web app shows to assistive technology, including punctuation and order.
5. **One route per screen file.** Each file declares `let <name>Route = RouteDef("/path") { ctx in MyScreen(ctx) }`. The list of routes is generated; never edit `Registry.swift`.
6. **Work that waits goes through `ctx.track { ... }`**, so the test rig can wait until the screen settles. Handlers may use `try await ctx.track { ... }.value`.
7. **No UI toolkit imports** (`SwiftUI`, `UIKit`, `AppKit`). Screens run headless.
8. **Dates and times only through `ctx.intl`.** The Swift rig cannot format dates yet: `ctx.intl` fails loudly if asked.
9. **Where the device is** only through `ctx.location()` (nil when unknown). Text goes on the clipboard only through `ctx.copy(text)`. When a spec step has a `copied` list, pressing that button must call `ctx.copy` with exactly those texts, in that order.
10. **While a dialog is open, `view()` returns only the dialog node** (`UiNode(role: "dialog", name: ..., children: ...)`): that is what the web recording shows.

Model to copy: `src/screens/ExampleHello.swift`. Types you use: `Protocol.swift`. The generated client: run `npx tsx scripts/swift-rig.ts <slice> <outDir>` and read `<outDir>/ApiCalls.swift`.
