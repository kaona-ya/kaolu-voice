#if !KAONA_APP_STORE
import Foundation

/// The last sign of life of the app, kept on the disk while it runs.
///
/// iOS closes an app that is not on the screen without a word, and nothing of it runs at that moment. What it was doing
/// just before is read at its next launch, next to what the phone says then: that tells how it ended.
/// Numbers, dates and fixed words only: nothing said, typed or shown gets here.
struct KaonaLifeRecord: Codable, Equatable {
    /// What keeps the app awake when it is not on the screen.
    enum Sound: String, Codable { case microphone, silence, none }
    enum Work: String, Codable { case idle, listening, processing, injected }

    var openedAt: Date
    var seenAt: Date
    /// Changes each time the app is installed, even with the same version.
    var installation: String
    var isOnScreen = false
    var work = Work.idle
    /// Read from the microphone and the player themselves.
    var sound = Sound.none
    /// What the app believes.
    var believed = Sound.none
    /// iOS took the sound away (a call, Siri, an alarm) and has not given it back.
    var isCut = false
    var isAskedToClose = false
    /// How long the microphone stays ready after a dictation: 0 without limit, nil when it does not.
    var readyMinutes: Int?
    var memoryMB = 0
    var memoryLeftMB = 0
    var cpuPercent = 0
    /// From 0 to 3, as iOS counts it.
    var heat = 0
    /// -1 when the phone does not say.
    var battery = -1
    var isLowPower = false
}

/// What a launch finds on the phone.
struct KaonaLaunch {
    var at: Date
    var version: String
    var system: String
    var installation: String
    var installedAt: Date?
    var phoneStartedAt: Date
    /// iOS may start an app before anyone opens it.
    var isAhead = false

    /// iOS dates neither the app nor its folder, but it draws the launch pictures of an app as it installs it.
    /// It may draw them again later. Nil when there are none.
    static func installed(_ app: String, in library: URL) -> Date? {
        let pictures = library.appending(path: "SplashBoard/Snapshots/\(app) - {DEFAULT GROUP}")
        return (try? pictures.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate
    }
}

enum KaonaEnding: String {
    /// Another installation took its place.
    case replaced
    /// The phone was turned off.
    case restarted
    /// iOS asked it to close: swiped away, most of the time.
    case asked
    /// Nothing kept it awake: iOS puts such an app to sleep, then takes its memory back when it needs it.
    case asleep
    /// The same, but it still counted on its sound, which was gone: taken by iOS, or stopped by itself.
    case muted
    /// On the screen or kept awake by a sound, it stopped without a word: closed by iOS, or a crash.
    case sudden
}

extension KaonaLifeRecord {
    /// Signs of life come every few seconds: this long without one has a cause.
    static let unheardAfter: TimeInterval = 20
    private static let installTakes: TimeInterval = 120
    /// An update of iOS restarts the phone more than once.
    private static let restartTakes: TimeInterval = 1800

    var isAwake: Bool { isOnScreen || (sound != .none && !isCut) }

    /// What it means that the app is not heard of any more.
    private var unheard: KaonaEnding { isAwake ? .sudden : believed == .none ? .asleep : .muted }

    /// An installation or a restart explains the end only when it comes right after the last sign of life. The new
    /// installation may be older than that: iOS downloads it while the app goes on.
    func ending(foundBy launch: KaonaLaunch) -> KaonaEnding {
        if launch.installation != installation, isReplaced(by: launch) { return .replaced }
        if hasRestarted(launch), launch.phoneStartedAt.timeIntervalSince(seenAt) < Self.restartTakes { return .restarted }
        if isAskedToClose { return .asked }
        return unheard
    }

    /// Without a date, only an app that was awake, or seen just before this launch, was there to be replaced.
    private func isReplaced(by launch: KaonaLaunch) -> Bool {
        (launch.installedAt ?? (isAwake ? seenAt : launch.at)).timeIntervalSince(seenAt) < Self.installTakes
    }

    /// The same when the app comes back by itself.
    fileprivate var pause: String {
        switch unheard {
        case .asleep: "asleep"
        case .muted: "muted, asleep"
        default: "no sign of life"
        }
    }

    fileprivate func hasRestarted(_ launch: KaonaLaunch) -> Bool { launch.phoneStartedAt > seenAt }

    fileprivate var heard: String { "sound \(sound.rawValue)" + (believed == sound ? "" : ", believed \(believed.rawValue)") }

    fileprivate var story: String {
        [
            isOnScreen ? "on the screen" : "off the screen",
            work.rawValue,
            heard + (isCut ? ", cut by iOS" : ""),
            "microphone ready " + (readyMinutes.map { $0 == 0 ? "without limit" : "\($0) min" } ?? "never"),
            "memory \(memoryMB) MB, \(memoryLeftMB) MB left",
            "cpu \(cpuPercent)%",
            "heat \(heat)",
            battery < 0 ? "battery unknown" : "battery \(battery)%",
        ].joined(separator: ", ") + (isLowPower ? ", low power" : "")
    }
}

/// The lines of the log.
enum KaonaClosingLine {
    static func opened(_ launch: KaonaLaunch) -> String {
        "opened \(launch.version), iOS \(launch.system), installed \(launch.installedAt.map(day) ?? "at an unknown date"), phone on since \(day(launch.phoneStartedAt))" + (launch.isAhead ? "; by iOS, ahead of time" : "")
    }

    static func closed(_ last: KaonaLifeRecord, foundBy launch: KaonaLaunch) -> String {
        var line = "closed, \(last.ending(foundBy: launch).rawValue): last seen \(day(last.seenAt)), \(length(launch.at.timeIntervalSince(last.seenAt))) before this launch, open for \(length(last.seenAt.timeIntervalSince(last.openedAt))); \(last.story)"
        if last.isAskedToClose { line += "; asked to close" }
        if launch.installation != last.installation { line += "; installed again \(launch.installedAt.map(day) ?? "since")" }
        if last.hasRestarted(launch) { line += "; phone on since \(day(launch.phoneStartedAt))" }
        return line
    }

    static func unheard(_ last: KaonaLifeRecord, until now: Date) -> String {
        "\(last.pause) for \(length(now.timeIntervalSince(last.seenAt))) since \(day(last.seenAt)); \(last.story)"
    }

    static func awake(_ now: KaonaLifeRecord) -> String { now.heard }

    /// A fixed text and numbers: no other text can be given.
    static func fact(_ what: StaticString, _ numbers: KeyValuePairs<StaticString, Int> = [:]) -> String {
        numbers.isEmpty ? "\(what)" : "\(what): " + numbers.map { "\($0.key) \($0.value)" }.joined(separator: ", ")
    }

    /// Only the domain and the code of an error: its message could quote anything.
    static func refused(_ what: StaticString, _ error: Error) -> String {
        "\(what) refused: \((error as NSError).domain) \((error as NSError).code)"
    }

    /// What iOS says of one end, in its own words.
    static func told(_ report: StaticString, _ when: DateInterval, _ details: [(StaticString, String?)] = []) -> String {
        "\(report), \(day(when.start)) to \(day(when.end))" + details.compactMap { name, value in
            value.map { ", \(name) \($0.replacingOccurrences(of: "\n", with: " ").prefix(200))" }
        }.joined()
    }

    /// The counts of a report just as iOS writes them, on one line: its shape is not known in advance, and nothing of it
    /// may be missed.
    static func counted(_ report: StaticString, _ when: DateInterval, _ json: Data?) -> String {
        let text = json.map { String(decoding: $0, as: UTF8.self).split(whereSeparator: \.isWhitespace).joined(separator: " ") }
        return "\(told(report, when)): \((text ?? "no count").prefix(4000))"
    }

    static func day(_ date: Date) -> String { formatter("yyyy-MM-dd HH:mm:ss").string(from: date) }

    /// What starts each line, with the time zone.
    static func stamp(_ date: Date) -> String { formatter("yyyy-MM-dd HH:mm:ss xxx").string(from: date) }

    private static func formatter(_ format: String) -> DateFormatter {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = format
        return formatter
    }

    static func length(_ seconds: TimeInterval) -> String {
        let total = Int(max(0, seconds).rounded())
        if total < 60 { return "\(total) s" }
        if total < 3600 { return "\(total / 60) min \(total % 60) s" }
        if total < 86400 { return "\(total / 3600) h \(total / 60 % 60) min" }
        return "\(total / 86400) d \(total / 3600 % 24) h"
    }

    /// The end of a log that has grown past its limit, from the start of a line.
    static func trimmed(_ log: Data, limit: Int) -> Data {
        guard log.count > limit else { return log }
        let end = log.suffix(limit / 2)
        guard let cut = end.firstIndex(of: UInt8(ascii: "\n")) else { return Data(end) }
        return Data(end[end.index(after: cut)...])
    }
}
#endif
