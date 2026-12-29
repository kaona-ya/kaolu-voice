import Foundation

// Why the app closed, from its last sign of life and what the next launch finds.

var failures = 0
var checks = 0

func equal<T: Equatable>(_ expected: T, _ actual: T, _ what: String = "", line: Int = #line) {
    checks += 1
    if expected != actual {
        failures += 1
        print("line \(line): \(what) expected \(expected), got \(actual)")
    }
}

NSTimeZone.default = TimeZone(identifier: "Europe/Paris")!
let minute: TimeInterval = 60, hour: TimeInterval = 3600
/// 2026-03-02 10:00:00 in Paris.
let ten = Date(timeIntervalSince1970: 1_772_442_000)

/// Last seen two hours after its launch, on a phone that has been on for a day.
func last(_ change: (inout KaonaLifeRecord) -> Void = { _ in }) -> KaonaLifeRecord {
    var record = KaonaLifeRecord(openedAt: ten - 2 * hour, seenAt: ten, installation: "A")
    change(&record)
    return record
}
func launch(after: TimeInterval = 3 * hour, installed: TimeInterval? = -24 * hour, as installation: String = "A", phoneOn: TimeInterval = -24 * hour) -> KaonaLaunch {
    KaonaLaunch(at: ten + after, version: "1.2 (3)", system: "Version 27.0", installation: installation, installedAt: installed.map { ten + $0 }, phoneStartedAt: ten + phoneOn)
}

// MARK: Why

let kept = last { $0.sound = .silence; $0.believed = .silence }
let dictating = last { $0.sound = .microphone; $0.believed = .microphone; $0.work = .listening }
let shown = last { $0.isOnScreen = true }

equal(.asleep, last().ending(foundBy: launch()), "nothing kept it awake")
for record in [kept, dictating, shown] { equal(.sudden, record.ending(foundBy: launch()), "it was awake") }

// The app counts on a sound that is gone: a call took it, or the player stopped. It does not know.
let cut = last { $0.sound = .silence; $0.believed = .silence; $0.isCut = true }
let stopped = last { $0.believed = .microphone }
for record in [cut, stopped] { equal(.muted, record.ending(foundBy: launch()), "its sound was gone") }
equal(.sudden, last { $0.isOnScreen = true; $0.believed = .silence; $0.isCut = true }.ending(foundBy: launch()), "on the screen, that changes nothing")
equal(.asleep, last { $0.isCut = true }.ending(foundBy: launch()), "cut while nothing was on")

for record in [last(), kept, dictating, shown, cut, stopped] {
    var asked = record
    asked.isAskedToClose = true
    equal(.asked, asked.ending(foundBy: launch()), "swiped away")
    // iOS closes the app to put the new one in its place, which it may have downloaded long before.
    for made in [-hour, -40, 3, 90] {
        equal(.replaced, record.ending(foundBy: launch(installed: made, as: "B")), "installed again at \(made) s")
        equal(.replaced, asked.ending(foundBy: launch(installed: made, as: "B")), "asked to close for the installation")
    }
    equal(.replaced, record.ending(foundBy: launch(after: minute, installed: nil, as: "B")), "installed again just before this launch, at an unknown date")
    for on in [30, 20 * minute] {
        equal(.restarted, record.ending(foundBy: launch(phoneOn: on)), "phone back after \(on) s")
        equal(.restarted, asked.ending(foundBy: launch(phoneOn: on)), "asked to close as the phone turns off")
    }
}
// Much later, they are not what closed it.
equal(.sudden, kept.ending(foundBy: launch(installed: hour, as: "B")), "installed an hour later")
equal(.asleep, last().ending(foundBy: launch(installed: hour, as: "B")), "asleep, then installed again")
equal(.sudden, kept.ending(foundBy: launch(phoneOn: 2 * hour)), "phone restarted two hours later")
equal(.asleep, last().ending(foundBy: launch(phoneOn: 2 * hour)), "asleep, then the phone restarted")
// Without a date, one that was asleep had not waited for the installation to stop.
for record in [kept, dictating, shown] { equal(.replaced, record.ending(foundBy: launch(installed: nil, as: "B")), "awake, then installed again") }
equal(.asleep, last().ending(foundBy: launch(installed: nil, as: "B")), "asleep, then installed again at an unknown date")
for record in [cut, stopped] { equal(.muted, record.ending(foundBy: launch(installed: nil, as: "B")), "without its sound, then installed again") }
equal(.asked, last { $0.isAskedToClose = true }.ending(foundBy: launch(installed: nil, as: "B")), "asked to close, then installed again")
// The same installation says nothing, even at the same minute.
equal(.sudden, kept.ending(foundBy: launch(installed: 3)), "not installed again")

// MARK: When it was installed

let library = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
let pictures = library.appending(path: "SplashBoard/Snapshots/org.example.app - {DEFAULT GROUP}")
try FileManager.default.createDirectory(at: pictures, withIntermediateDirectories: true)
// Later than the folder itself, which stays from one installation to the next.
let drawn = Date(timeIntervalSince1970: (Date().timeIntervalSince1970 + hour).rounded())
try FileManager.default.setAttributes([.modificationDate: drawn], ofItemAtPath: pictures.path)
equal(drawn, KaonaLaunch.installed("org.example.app", in: library), "the date of its launch pictures")
equal(nil, KaonaLaunch.installed("org.example.other", in: library), "no launch pictures")
try FileManager.default.removeItem(at: library)

// MARK: What is written

typealias Line = KaonaClosingLine
equal("2026-03-02 10:00:00 +01:00", Line.stamp(ten))
equal(["0 s", "59 s", "1 min 0 s", "59 min 59 s", "1 h 0 min", "23 h 59 min", "1 d 0 h", "3 d 4 h"],
      [-5, 59, 60, 3599, 3600, 86399, 86400, 274_000].map(Line.length))
equal("opened 1.2 (3), iOS Version 27.0, installed 2026-03-01 10:00:00, phone on since 2026-03-01 10:00:00", Line.opened(launch()))
equal("opened 1.2 (3), iOS Version 27.0, installed at an unknown date, phone on since 2026-03-01 10:00:00", Line.opened(launch(installed: nil)))
var ahead = launch()
ahead.isAhead = true
equal(Line.opened(launch()) + "; by iOS, ahead of time", Line.opened(ahead))

let story = "off the screen, listening, sound microphone, microphone ready 15 min, memory 182 MB, 2100 MB left, cpu 12%, heat 1, battery 45%, low power"
let full = last {
    $0.sound = .microphone; $0.believed = .microphone; $0.work = .listening; $0.readyMinutes = 15
    $0.memoryMB = 182; $0.memoryLeftMB = 2100; $0.cpuPercent = 12; $0.heat = 1; $0.battery = 45; $0.isLowPower = true
}
equal("closed, sudden: last seen 2026-03-02 10:00:00, 3 h 0 min before this launch, open for 2 h 0 min; \(story)", Line.closed(full, foundBy: launch()))
equal("closed, restarted: last seen 2026-03-02 10:00:00, 3 h 0 min before this launch, open for 2 h 0 min; \(story); phone on since 2026-03-02 10:00:30", Line.closed(full, foundBy: launch(phoneOn: 30)))
let gone = Line.closed(last { $0.isAskedToClose = true; $0.believed = .silence; $0.isCut = true }, foundBy: launch(installed: hour, as: "B", phoneOn: 2 * hour))
equal("closed, asked: last seen 2026-03-02 10:00:00, 3 h 0 min before this launch, open for 2 h 0 min; off the screen, idle, sound none, believed silence, cut by iOS, microphone ready never, memory 0 MB, 0 MB left, cpu 0%, heat 0, battery unknown; asked to close; installed again 2026-03-02 11:00:00; phone on since 2026-03-02 12:00:00", gone)
equal("asleep for 43 min 8 s since 2026-03-02 10:00:00; off the screen, idle, sound none, microphone ready without limit, memory 0 MB, 0 MB left, cpu 0%, heat 0, battery unknown",
      Line.unheard(last { $0.readyMinutes = 0 }, until: ten + 2588))
// It slept only if nothing was to keep it awake.
func start(_ record: KaonaLifeRecord) -> String { String(Line.unheard(record, until: ten + 33).split(separator: ",").prefix(3).joined(separator: ",")) }
equal("no sign of life for 33 s since 2026-03-02 10:00:00; on the screen, idle, sound none", start(shown))
equal("no sign of life for 33 s since 2026-03-02 10:00:00; off the screen, idle, sound silence", start(kept))
equal("muted, asleep for 33 s since 2026-03-02 10:00:00; off the screen, idle", start(cut))
equal("muted, asleep for 33 s since 2026-03-02 10:00:00; off the screen, idle", start(stopped))
equal("sound silence", Line.awake(kept))
equal("sound none, believed microphone", Line.awake(last { $0.believed = .microphone }))

equal("on the screen", Line.fact("on the screen"))
equal("memory warning: MB used 412, MB left 80", Line.fact("memory warning", ["MB used": 412, "MB left": 80]))
// The message of an error may quote anything: it stays out.
equal("microphone refused: NSOSStatusErrorDomain 561017449",
      Line.refused("microphone", NSError(domain: NSOSStatusErrorDomain, code: 561_017_449, userInfo: [NSLocalizedDescriptionKey: "Buy bread"])))

let night = DateInterval(start: ten - 24 * hour, end: ten)
let period = "2026-03-01 10:00:00 to 2026-03-02 10:00:00"
equal(#"report, \#(period): { "normal" : 0, "other": ["normal", 2] }"#,
      Line.counted("report", night, Data("{\n    \"normal\" : 0,\n    \"other\": [\"normal\", 2]\n}\n".utf8)))
equal("report, \(period): no count", Line.counted("report", night, nil))
equal(4000, Line.counted("report", night, Data(repeating: UInt8(ascii: "7"), count: 9000)).filter { $0 == "7" }.count, "a long report")
equal("crash, \(period), signal 11, reason one two",
      Line.told("crash", night, [("signal", "11"), ("type", nil), ("reason", "one\ntwo")]))
equal(200, Line.told("", night, [("", String(repeating: "x", count: 900))]).filter { $0 == "x" }.count, "a long reason")

// MARK: The size of the file

let lines = Data((1...100).map { "line \($0)\n" }.joined().utf8)
equal(lines, Line.trimmed(lines, limit: lines.count), "within the limit")
// Half of the limit is 100 bytes: the last twelve lines are 97.
equal(lines.suffix(97), Line.trimmed(lines, limit: 200), "whole lines, the last ones")
equal(100, Line.trimmed(Data(repeating: 65, count: 900), limit: 200).count, "a single line")

// MARK: The record

let saved = try JSONEncoder().encode(full)
equal(full, try JSONDecoder().decode(KaonaLifeRecord.self, from: saved), "read back")

print(failures == 0 ? "✓ \(checks) checks" : "✗ \(failures) of \(checks) checks failed")
exit(failures == 0 ? 0 : 1)
