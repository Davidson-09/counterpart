import Foundation

struct IntlUnavailable: Error, CustomStringConvertible {
    var description: String { "dates and times are not supported by the Swift rig yet" }
}

/// The Swift rig does not format dates yet: asking for one fails loudly instead of printing something near.
struct UnavailableIntl: Intl {
    func dateTime(_ value: Any, options: [String: Any]) throws -> String { throw IntlUnavailable() }
    func date(_ value: Any, options: [String: Any]) throws -> String { throw IntlUnavailable() }
}
