import Foundation

/// What a screen shows to assistive technology: the same vocabulary the web observer records.
struct Sem {
    let role: String
    var name: String? = nil
    var value: String? = nil
    var children: [Sem] = []
}

/// A node of a screen's UI description. Handlers are what a tap or text entry does.
final class UiNode {
    let role: String
    let name: String?
    let value: String?
    let children: [UiNode]
    let onTap: (@MainActor () async throws -> Void)?
    let onFill: (@MainActor (String) async throws -> Void)?

    init(role: String, name: String? = nil, value: String? = nil, children: [UiNode] = [],
         onTap: (@MainActor () async throws -> Void)? = nil, onFill: (@MainActor (String) async throws -> Void)? = nil) {
        self.role = role
        self.name = name
        self.value = value
        self.children = children
        self.onTap = onTap
        self.onFill = onFill
    }
}

/// Screen Protocol. A screen is state plus a pure `view()`; the View layer (SwiftUI, later) renders `view()` and forwards
/// taps to the handlers. Nothing here knows about a device.
@MainActor protocol Screen: AnyObject {
    func view() -> [UiNode]
    /// Fetch whatever the screen needs. Called once when the screen opens.
    func load() async throws
}

extension Screen {
    func load() async throws {}
}

struct Coordinates {
    let latitude: Double
    let longitude: Double
}

/// Dates and times, formatted by the app. Screens carry no calendar code of their own.
protocol Intl {
    func dateTime(_ value: Any, options: [String: Any]) throws -> String
    func date(_ value: Any, options: [String: Any]) throws -> String
}

@MainActor final class ScreenContext {
    private unowned let app: App
    let api: Api
    /// Values from the route pattern, e.g. ["id": "1"] for /appraisals/[id].
    let params: [String: String]
    /// The only way to format a date or time.
    let intl: Intl

    init(app: App, api: Api, params: [String: String], intl: Intl) {
        self.app = app
        self.api = api
        self.params = params
        self.intl = intl
    }

    func navigate(_ route: String) { _ = app.track { try await self.app.open(route) } }
    /// The only way to read the time. The system clock is banned in screens.
    func now() -> Date { app.clock() }
    /// The only way to read where the device is. nil when the person has not allowed it or the device cannot say.
    func location() async -> Coordinates? { await app.whereAmI() }
    /// The only way to put text on the clipboard. It does nothing where the device cannot.
    func copy(_ text: String) async { await app.copier(text) }
    /// Register async work so a test (or the View) can wait for the screen to settle. `try await ctx.track { ... }.value`.
    func track<T>(_ block: @escaping @MainActor () async throws -> T) -> Task<T, Error> { app.track(block) }
}

struct RouteDef {
    let pattern: String
    let create: @MainActor (ScreenContext) -> Screen
    init(_ pattern: String, _ create: @escaping @MainActor (ScreenContext) -> Screen) {
        self.pattern = pattern
        self.create = create
    }
}
