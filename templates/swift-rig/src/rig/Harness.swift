import Foundation

/// The shared action vocabulary. Identical on every target.
enum RigAction {
    case open(route: String)
    case tap(role: String, name: String, within: String?, nth: Int?)
    case fill(role: String, name: String, value: String, nth: Int?)
    case select(role: String, name: String, value: String, nth: Int?)
}

struct HarnessError: Error, CustomStringConvertible {
    let description: String
}

private struct Hit {
    let node: UiNode
    let ancestors: [UiNode]
}

private func walk(_ nodes: [UiNode], ancestors: [UiNode] = [], into out: inout [Hit]) {
    for node in nodes {
        out.append(Hit(node: node, ancestors: ancestors))
        walk(node.children, ancestors: ancestors + [node], into: &out)
    }
}

@MainActor private func find(_ app: App, _ role: String, _ name: String, within: String? = nil) -> [Hit] {
    var all: [Hit] = []
    walk(app.view(), into: &all)
    return all.filter { h in
        h.node.role == role && (h.node.name ?? "") == name &&
            (within == nil || within!.isEmpty || h.ancestors.contains { $0.role == "row" && ($0.name ?? "").contains(within!) })
    }
}

/// Perform one action on the headless app and wait for it to settle.
@MainActor func perform(_ app: App, _ a: RigAction) async throws {
    switch a {
    case .open(let route):
        try await app.openTracked(route)
    case .tap(let role, let name, let within, let nth):
        let hits = find(app, role, name, within: within)
        let hit = nth != nil ? (nth! < hits.count && hits[nth!].node.onTap != nil ? hits[nth!] : nil) : hits.first { $0.node.onTap != nil }
        guard let h = hit else {
            throw HarnessError(description: "nothing tappable: \(role) '\(name)'\(nth.map { " #\($0)" } ?? "")\(within.map { " in '\($0)'" } ?? "")")
        }
        try await h.node.onTap!()
    case .fill(let role, let name, let value, let nth):
        try await fill(app, role, name, value, nth, "fill")
    case .select(let role, let name, let value, let nth):
        try await fill(app, role, name, value, nth, "select")
    }
    await app.idle()
}

@MainActor private func fill(_ app: App, _ role: String, _ name: String, _ value: String, _ nth: Int?, _ kind: String) async throws {
    let hits = find(app, role, name).filter { $0.node.onFill != nil }
    let i = nth ?? 0
    guard i < hits.count else { throw HarnessError(description: "nothing to \(kind): \(role) '\(name)' #\(i)") }
    try await hits[i].node.onFill!(value)
}
