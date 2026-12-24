import Foundation

private func semJson(_ s: Sem) -> [String: Any] {
    var o: [String: Any] = ["role": s.role]
    if let n = s.name { o["name"] = n }
    if let v = s.value { o["value"] = v }
    if !s.children.isEmpty { o["children"] = s.children.map(semJson) }
    return o
}

private func action(_ o: [String: Any]) throws -> RigAction {
    func s(_ k: String) -> String? { o[k] as? String }
    let nth = o["nth"] as? Int
    switch s("kind") {
    case "open": return .open(route: s("route")!)
    case "tap": return .tap(role: s("role")!, name: s("name")!, within: s("within"), nth: nth)
    case "fill": return .fill(role: s("role")!, name: s("name")!, value: s("value")!, nth: nth)
    case "select": return .select(role: s("role")!, name: s("name")!, value: s("value")!, nth: nth)
    default: throw HarnessError(description: "unknown action kind \(s("kind") ?? "nil")")
    }
}

/// Text the screens put on the clipboard since the last reply, in order.
@MainActor private final class Clipboard {
    var copied: [String] = []
}

private func say(_ reply: [String: Any]) {
    let data = (try? JSONSerialization.data(withJSONObject: reply, options: [.sortedKeys])) ?? Data("{\"ok\":false}".utf8)
    print(String(decoding: data, as: UTF8.self))
    fflush(stdout)
}

/// A session over standard input and output, one JSON object per line. The factory (TypeScript) starts it, sends
/// {"cmd":"start",...}, then {"cmd":"do","action":{...}} for each step, and reads back the route and the semantic tree.
@main struct Session {
    @MainActor static func main() async {
        var app: App? = nil
        let clipboard = Clipboard()
        while let line = readLine() {
            guard let cmd = (try? JSONSerialization.jsonObject(with: Data(line.utf8))) as? [String: Any] else { say(["ok": false, "error": "not JSON"]); continue }
            switch cmd["cmd"] as? String {
            case "start":
                let iso = ISO8601DateFormatter()
                iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
                let plain = ISO8601DateFormatter()
                let text = cmd["now"] as? String ?? ""
                let now = iso.date(from: text) ?? plain.date(from: text) ?? Date(timeIntervalSince1970: 0)
                var loc: Coordinates? = nil
                if let l = cmd["location"] as? [String: Any], let la = l["latitude"] as? Double, let lo = l["longitude"] as? Double { loc = Coordinates(latitude: la, longitude: lo) }
                app = App(api: Api(baseUrl: cmd["baseUrl"] as? String ?? "", token: cmd["token"] as? String ?? ""), routes: routes,
                          clock: { now }, location: { loc }, formatter: UnavailableIntl(), copy: { clipboard.copied.append($0) })
                say(["ok": true, "route": "", "semantic": [Any]()])
            case "do":
                guard let a = app else { say(["ok": false, "error": "not started"]); continue }
                var failure: String? = nil
                do { try await perform(a, try action(cmd["action"] as? [String: Any] ?? [:])) }
                catch { failure = (error as? HarnessError)?.description ?? "\(error)" }
                var reply: [String: Any] = ["ok": true, "route": a.route, "semantic": a.snapshot().map(semJson)]
                if let e = failure { reply["error"] = e }
                if !clipboard.copied.isEmpty { reply["copied"] = clipboard.copied; clipboard.copied = [] }
                say(reply)
            case "end": return
            default: say(["ok": false])
            }
        }
    }
}
