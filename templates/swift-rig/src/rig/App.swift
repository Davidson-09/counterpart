import Foundation

/// The headless app. Everything a screen does runs on the main actor, the way it does in a browser's event loop.
@MainActor final class App {
    private let api: Api
    private let routes: [RouteDef]
    let clock: () -> Date
    let whereAmI: () async -> Coordinates?
    private let formatter: Intl
    let copier: (String) async -> Void
    private var pending: [UUID: Task<Void, Never>] = [:]
    private var screen: Screen?

    /// The route currently shown.
    private(set) var route: String = ""

    init(api: Api, routes: [RouteDef], clock: @escaping () -> Date, location: @escaping () async -> Coordinates?,
         formatter: Intl, copy: @escaping (String) async -> Void = { _ in }) {
        self.api = api
        self.routes = routes
        self.clock = clock
        self.whereAmI = location
        self.formatter = formatter
        self.copier = copy
    }

    func track<T>(_ block: @escaping @MainActor () async throws -> T) -> Task<T, Error> {
        let work = Task { @MainActor in try await block() }
        let id = UUID()
        pending[id] = Task { @MainActor [weak self] in
            _ = try? await work.value
            self?.pending[id] = nil
        }
        return work
    }

    private func matchRoute(_ pattern: String, _ route: String) -> [String: String]? {
        var names: [String] = []
        var regex = "^"
        var rest = Substring(pattern)
        while let open = rest.firstIndex(of: "["), let close = rest[open...].firstIndex(of: "]") {
            regex += String(rest[rest.startIndex..<open])
            names.append(String(rest[rest.index(after: open)..<close]))
            regex += "([^/]+)"
            rest = rest[rest.index(after: close)...]
        }
        regex += String(rest) + "$"
        guard let re = try? NSRegularExpression(pattern: regex),
              let m = re.firstMatch(in: route, range: NSRange(route.startIndex..., in: route)) else { return nil }
        var out: [String: String] = [:]
        for (i, n) in names.enumerated() {
            guard let r = Range(m.range(at: i + 1), in: route) else { return nil }
            let raw = String(route[r]).replacingOccurrences(of: "+", with: "%2B")
            out[n] = raw.removingPercentEncoding ?? raw
        }
        return out
    }

    func open(_ r: String) async throws {
        route = r
        screen = nil
        // The most specific screen wins (/expenses/new before /expenses/[id]), whatever order the screens are listed in.
        let found = routes.enumerated()
            .compactMap { (i, def) in matchRoute(def.pattern, r).map { (def: def, index: i, params: $0) } }
            .sorted { a, b in
                let da = a.def.pattern.filter { $0 == "[" }.count, db = b.def.pattern.filter { $0 == "[" }.count
                return da != db ? da < db : a.index < b.index
            }
            .first
        guard let f = found else { return }
        let ctx = ScreenContext(app: self, api: api, params: f.params, intl: formatter)
        let s = f.def.create(ctx)
        screen = s
        try await track { try await s.load() }.value
    }

    func view() -> [UiNode] { screen?.view() ?? [] }

    /// `view()` without handlers: the semantic tree.
    func snapshot() -> [Sem] { view().map(strip) }

    private func strip(_ n: UiNode) -> Sem { Sem(role: n.role, name: n.name, value: n.value, children: n.children.map(strip)) }

    /// Resolves when no tracked work is pending.
    func idle() async {
        while let (_, w) = pending.first { await w.value }
    }

    func openTracked(_ r: String) async throws { try await track { try await self.open(r) }.value }
}
