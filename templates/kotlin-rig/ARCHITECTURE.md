# Kotlin screens: the rules (checked by the factory's gates)

1. **A screen is a class with state and a `view()`.** `view()` only describes the screen as a list of `UiNode`s; it changes nothing. Taps and typing are handlers on the nodes (`onTap`, `onFill`).
2. **Data only through `ctx.api`.** It is the client written from the contract (`ApiCalls.kt`). No network classes, no URLs.
3. **Time only through `ctx.now()`.** Calling the system clock (`Instant.now()`, `System.currentTimeMillis()`, `Clock`, `Date()`) is not allowed.
4. **Names are the contract.** A node's `role` and `name` must equal what the web app shows to assistive technology, including punctuation and order.
5. **One route per screen file.** Each file declares `val <name>Route = RouteDef("/path") { ctx -> MyScreen(ctx) }`. The list of routes is generated; never edit `Registry.kt`.
6. **Work that waits goes through `ctx.track { ... }`**, so the test rig can wait until the screen settles. Handlers may call `ctx.track { ... }.await()`.
7. **No UI toolkit imports** (`android.*`, `androidx.*`, `java.awt`, `javax.swing`). Screens run headless on the JVM.
8. **Dates and times only through `ctx.intl`.** No `DateTimeFormatter`, `Locale`, `ZoneId`, `SimpleDateFormat`, no `java.text`, no `java.io`.
9. **Where the device is** only through `ctx.location()` (null when unknown).
   Text goes on the clipboard only through `ctx.copy(text)`. When a spec step has a `copied` list, pressing that button must call `ctx.copy` with exactly those texts, in that order.
10. **While a dialog is open, `view()` returns only the dialog node** (`UiNode("dialog", name, children = ...)`): that is what the web recording shows.

Model to copy: `src/screens/ExampleHello.kt`. Types you use: `Protocol.kt`. The generated client: run `npx tsx scripts/kotlin-rig.ts <slice> <outDir>` and read `<outDir>/ApiCalls.kt`.
