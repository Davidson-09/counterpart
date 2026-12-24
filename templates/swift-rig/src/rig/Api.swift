import Foundation

struct ApiError: Swift.Error, CustomStringConvertible {
    let status: Int
    let body: Any?
    var description: String { "API error \(status)" }
}

/// Any JSON value, for the fields the contract leaves open (a number or a text, say).
enum JSONValue: Codable, Equatable {
    case null
    case bool(Bool)
    case number(Double)
    case string(String)
    case array([JSONValue])
    case object([String: JSONValue])

    init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if c.decodeNil() { self = .null }
        else if let b = try? c.decode(Bool.self) { self = .bool(b) }
        else if let n = try? c.decode(Double.self) { self = .number(n) }
        else if let s = try? c.decode(String.self) { self = .string(s) }
        else if let a = try? c.decode([JSONValue].self) { self = .array(a) }
        else { self = .object(try c.decode([String: JSONValue].self)) }
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .null: try c.encodeNil()
        case .bool(let b): try c.encode(b)
        case .number(let n): try c.encode(n)
        case .string(let s): try c.encode(s)
        case .array(let a): try c.encode(a)
        case .object(let o): try c.encode(o)
        }
    }
}

/// The HTTP part of the client. The calls themselves are generated from the contract (`ApiCalls.swift`, class `Api`).
class ApiCore {
    private let baseUrl: String
    private let token: String
    private let sessionCookie: String?

    init(baseUrl: String, token: String, sessionCookie: String? = nil) {
        self.baseUrl = baseUrl
        self.token = token
        self.sessionCookie = sessionCookie
    }

    /// Like encodeURIComponent.
    func enc(_ v: Any) -> String {
        var allowed = CharacterSet.alphanumerics
        allowed.insert(charactersIn: "-_.!~*'()")
        return "\(v)".addingPercentEncoding(withAllowedCharacters: allowed) ?? "\(v)"
    }

    /// A query string: a key is repeated for each item of a list, and left out when not given.
    func qs(_ pairs: [(String, Any?)]) -> String {
        var parts: [String] = []
        for (k, v) in pairs {
            guard let v = v else { continue }
            for item in (v as? [Any]) ?? [v] { parts.append("\(enc(k))=\(enc(item))") }
        }
        return parts.isEmpty ? "" : "?" + parts.joined(separator: "&")
    }

    /// Reads what the server sends (extra fields are fine) and leaves out what was not given.
    func decode<T: Decodable>(_ type: T.Type, from object: Any?) throws -> T {
        guard let object = object else { throw ApiError(status: 0, body: "the server sent no body") }
        return try JSONDecoder().decode(T.self, from: JSONSerialization.data(withJSONObject: object, options: [.fragmentsAllowed]))
    }

    func decodeOptional<T: Decodable>(_ type: T.Type, from object: Any?) throws -> T? {
        guard let object = object, !(object is NSNull) else { return nil }
        return try decode(type, from: object)
    }

    func encodeBody<T: Encodable>(_ value: T) throws -> Any {
        try JSONSerialization.jsonObject(with: JSONEncoder().encode(value), options: [.fragmentsAllowed])
    }

    func request(_ method: String, _ path: String, body: Any? = nil) async throws -> Any? {
        guard let url = URL(string: baseUrl + path) else { throw ApiError(status: 0, body: "bad address \(path)") }
        var r = URLRequest(url: url)
        r.httpMethod = method
        r.setValue("Bearer \(token)", forHTTPHeaderField: "authorization")
        r.setValue("application/json", forHTTPHeaderField: "content-type")
        if let c = sessionCookie { r.setValue("\(c)=\(token)", forHTTPHeaderField: "cookie") }
        if let b = body { r.httpBody = try JSONSerialization.data(withJSONObject: b, options: [.fragmentsAllowed]) }
        let (data, response) = try await URLSession.shared.data(for: r)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        let parsed = data.isEmpty ? nil : try? JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed])
        if !(200...299).contains(status) { throw ApiError(status: status, body: parsed) }
        return parsed
    }
}
