import Foundation

/// One window of a provider's own subscription limit, as the provider's tool reported it.
public struct LimitWindow: Equatable, Sendable {
    public let usedPercent: Double
    public let resetsAt: Date

    public init(usedPercent: Double, resetsAt: Date) {
        self.usedPercent = usedPercent
        self.resetsAt = resetsAt
    }
}

/// What a provider's own tool last said about its limits on this Mac. Only the
/// weekly window is uploaded (POST /api/official-usage/report); the 5-hour one is shown.
public struct LimitsSnapshot: Equatable, Sendable {
    /// The dashboard's provider id: "claude", or "openai" for Codex.
    public let providerId: String
    public let weekly: LimitWindow?
    public let fiveHour: LimitWindow?
    public let observedAt: Date

    public init(providerId: String, weekly: LimitWindow?, fiveHour: LimitWindow?, observedAt: Date) {
        self.providerId = providerId
        self.weekly = weekly
        self.fiveHour = fiveHour
        self.observedAt = observedAt
    }

    /// Of two readings of the same provider, the one to trust: the higher weekly figure when both
    /// read the same weekly window, else the one seen later. Within one window usage only grows,
    /// and an idle Claude Code session keeps re-running its status line with the figure of its
    /// last request under a fresh `observed_at`: taken as newer, it read as a reset to the server.
    public static func preferred(_ a: LimitsSnapshot?, _ b: LimitsSnapshot?) -> LimitsSnapshot? {
        guard let a else { return b }
        guard let b else { return a }
        if let wa = a.weekly, let wb = b.weekly, abs(wa.resetsAt.timeIntervalSince(wb.resetsAt)) <= sameWindowTolerance,
           wa.usedPercent != wb.usedPercent
        {
            return wb.usedPercent > wa.usedPercent ? b : a
        }
        return b.observedAt > a.observedAt ? b : a
    }

    /// Two readings whose resets are this close read one window (the server's RESET_TOLERANCE_MS).
    private static let sameWindowTolerance: TimeInterval = 15 * 60
}

private func number(_ value: Any?) -> Double? {
    guard let value = value as? NSNumber, CFGetTypeID(value) != CFBooleanGetTypeID() else { return nil }
    let double = value.doubleValue
    return double.isFinite ? double : nil
}

/// Epoch seconds a sane clock could show (to year 5138); anything else is not a time.
let epochSeconds: ClosedRange<Double> = 0...100_000_000_000

private func epochDate(_ value: Any?) -> Date? {
    guard let seconds = number(value), epochSeconds.contains(seconds) else { return nil }
    return Date(timeIntervalSince1970: seconds)
}

/// The file Claude Code's status line pass-through writes (clients/macos/scripts/statusline-tee.sh):
/// Claude Code's own `rate_limits` (https://code.claude.com/docs/en/statusline) and when they were seen.
public enum ClaudeLimits {
    public static func parse(_ data: Data) -> LimitsSnapshot? {
        guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let limits = object["rate_limits"] as? [String: Any],
              let observed = epochDate(object["observed_at"])
        else { return nil }
        func window(_ key: String) -> LimitWindow? {
            guard let entry = limits[key] as? [String: Any],
                  let percent = number(entry["used_percentage"]), let resetsAt = epochDate(entry["resets_at"])
            else { return nil }
            return LimitWindow(usedPercent: percent, resetsAt: resetsAt)
        }
        let weekly = window("seven_day")
        let fiveHour = window("five_hour")
        guard weekly != nil || fiveHour != nil else { return nil }
        return LimitsSnapshot(
            providerId: "claude", weekly: weekly, fiveHour: fiveHour,
            observedAt: observed
        )
    }
}

/// Codex's own session log (~/.codex/sessions/…/rollout-*.jsonl): its `token_count`
/// events carry the account's `rate_limits`. Read from the end: the newest one wins.
public enum CodexLimits {
    private static let weeklyMinutes = 10_000...10_200
    private static let fiveHourMinutes = 280...320

    public static func latest(inLog text: String) -> LimitsSnapshot? {
        for line in text.split(separator: "\n", omittingEmptySubsequences: true).reversed() {
            guard line.contains("rate_limits"), let snapshot = parse(line: line) else { continue }
            return snapshot
        }
        return nil
    }

    private static func parse(line: Substring) -> LimitsSnapshot? {
        guard let object = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any],
              let stamp = object["timestamp"] as? String,
              let observedAt = parseDate(stamp)
        else { return nil }
        let payload = object["payload"] as? [String: Any]
        guard let limits = (payload?["rate_limits"] ?? object["rate_limits"]) as? [String: Any] else { return nil }

        var weekly: LimitWindow?
        var fiveHour: LimitWindow?
        for key in ["primary", "secondary"] {
            guard let entry = limits[key] as? [String: Any],
                  let percent = number(entry["used_percent"]),
                  let rawMinutes = number(entry["window_minutes"]), (1...1_000_000).contains(rawMinutes)
            else { continue }
            let minutes = Int(rawMinutes)
            let resetsAt: Date
            if let absolute = epochDate(entry["resets_at"]) {
                resetsAt = absolute
            } else if let relative = number(entry["resets_in_seconds"]), (0...1_000_000_000).contains(relative) {
                resetsAt = observedAt.addingTimeInterval(relative)
            } else {
                continue
            }
            let window = LimitWindow(usedPercent: percent, resetsAt: resetsAt)
            if weeklyMinutes.contains(minutes) { weekly = window }
            if fiveHourMinutes.contains(minutes) { fiveHour = window }
        }
        guard weekly != nil || fiveHour != nil else { return nil }
        return LimitsSnapshot(providerId: "openai", weekly: weekly, fiveHour: fiveHour, observedAt: observedAt)
    }

    private static func parseDate(_ text: String) -> Date? {
        (try? Date(text, strategy: .iso8601.year().month().day().time(includingFractionalSeconds: true)))
            ?? (try? Date(text, strategy: .iso8601))
    }
}

/// T3 Code's provider event log (~/.t3/userdata/logs/provider/events.*.log). T3 Code runs Claude
/// through the Claude Agent SDK, which shows no status line; instead the SDK hands T3 Code a
/// `rate_limit_event` after each turn, and T3 Code logs it, one line per event:
///
///     [2026-11-04T16:20:38.107Z] NTIVE: {"provider":"claudeAgent",…,"event":{…,"payload":{"type":"rate_limit_event",
///       "rate_limit_info":{…,"unifiedWindows":{"seven_day":{"utilization":0.48,"resetsAt":1794049200,…}}}}}}
///
/// The log is T3 Code's own debug trace, not a documented interface: anything unexpected is "no snapshot".
public enum T3ClaudeLimits {
    public static func latest(inLog text: String) -> LimitsSnapshot? {
        for line in text.split(separator: "\n", omittingEmptySubsequences: true).reversed() {
            guard line.contains("rate_limit_event"), line.contains("claudeAgent"), let snapshot = parse(line: line) else { continue }
            return snapshot
        }
        return nil
    }

    private static func parse(line: Substring) -> LimitsSnapshot? {
        guard line.first == "[", let close = line.firstIndex(of: "]"),
              let observedAt = parseDate(String(line[line.index(after: line.startIndex)..<close])),
              let brace = line[close...].firstIndex(of: "{"),
              let object = try? JSONSerialization.jsonObject(with: Data(line[brace...].utf8)),
              let info = find("rate_limit_info", in: object),
              let windows = info["unifiedWindows"] as? [String: Any]
        else { return nil }
        func window(_ key: String) -> LimitWindow? {
            guard let entry = windows[key] as? [String: Any],
                  let fraction = number(entry["utilization"]), (0...100).contains(fraction),
                  let resetsAt = epochDate(entry["resetsAt"])
            else { return nil }
            return LimitWindow(usedPercent: fraction * 100, resetsAt: resetsAt)
        }
        let weekly = window("seven_day")
        let fiveHour = window("five_hour")
        guard weekly != nil || fiveHour != nil else { return nil }
        return LimitsSnapshot(providerId: "claude", weekly: weekly, fiveHour: fiveHour, observedAt: observedAt)
    }

    /// The first dictionary under `key`, however deep T3 Code nests the SDK message.
    private static func find(_ key: String, in value: Any, depth: Int = 0) -> [String: Any]? {
        guard depth < 8 else { return nil }
        if let dictionary = value as? [String: Any] {
            if let hit = dictionary[key] as? [String: Any] { return hit }
            for child in dictionary.values {
                if let hit = find(key, in: child, depth: depth + 1) { return hit }
            }
        }
        return nil
    }

    private static func parseDate(_ text: String) -> Date? {
        (try? Date(text, strategy: .iso8601.year().month().day().time(includingFractionalSeconds: true)))
            ?? (try? Date(text, strategy: .iso8601))
    }
}
