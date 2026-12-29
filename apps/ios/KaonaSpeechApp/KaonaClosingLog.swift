#if !KAONA_APP_STORE
import AVFoundation
import Combine
import MetricKit
import UIKit

/// Says why the app was closed, in a file that stays on this phone: Library/Logs/closing.log. From a Mac:
///   xcrun devicectl device copy from --device <phone> --domain-type appDataContainer --domain-identifier <app> \
///     --source Library/Logs/closing.log --destination .
/// Private builds only. It watches the app and changes nothing in what it does.
@MainActor
final class KaonaClosingLog {
    static let shared = KaonaClosingLog()

    private let disk = KaonaClosingDisk()
    private var record = KaonaLifeRecord(openedAt: Date(), seenAt: Date(), installation: "")
    private var savedAt = Date.distantPast
    private var cpu = (at: Date(), used: KaonaClosingLog.cpuUsed())
    private weak var daemon: FlowAudioDaemon?
    private var changes: AnyCancellable?
    private var reports: AnyObject?

    /// To be called at launch, before the app does anything else.
    func open() {
        let launch = Self.launch()
        if let last = disk.lastRecord() { disk.write(KaonaClosingLine.closed(last, foundBy: launch)) }
        disk.write(KaonaClosingLine.opened(launch))
        record = KaonaLifeRecord(openedAt: launch.at, seenAt: launch.at, installation: launch.installation)
        save()
        watchApp()
        watchSound()
        followReports()
    }

    func follow(_ daemon: FlowAudioDaemon) {
        self.daemon = daemon
        // The signs of life may stop together with the sound, so each change counts as one.
        // Looked at once all that goes with it is done.
        changes = Publishers.CombineLatest3(daemon.$state, daemon.$isStandbyMicWarm, daemon.$isSilentKeepAliveActive)
            .sink { _ in Task { @MainActor in KaonaClosingLog.shared.beat() } }
    }

    /// At each sign of life of the app, every few seconds.
    func beat() {
        wake()
        if look() || record.seenAt.timeIntervalSince(savedAt) >= 15 { save() }
    }

    func refused(_ what: StaticString, _ error: Error) {
        wake()
        disk.write(KaonaClosingLine.refused(what, error))
    }

    // MARK: The record

    private func note(
        _ what: StaticString,
        _ numbers: KeyValuePairs<StaticString, Int> = [:],
        _ change: (inout KaonaLifeRecord) -> Void = { _ in }
    ) {
        wake()
        change(&record)
        disk.write(KaonaClosingLine.fact(what, numbers))
        _ = look()
        save()
    }

    /// A long time without a sign of life: most of the time, iOS had put the app to sleep and woke it up.
    private func wake() {
        let now = Date()
        if now.timeIntervalSince(record.seenAt) > KaonaLifeRecord.unheardAfter {
            disk.write(KaonaClosingLine.unheard(record, until: now))
        }
        record.seenAt = now
    }

    /// Reads the state of the app and of the phone. True when the work or the sound is no longer the same.
    private func look() -> Bool {
        let before = record
        record.memoryLeftMB = os_proc_available_memory() / 1_048_576
        record.heat = ProcessInfo.processInfo.thermalState.rawValue
        record.isLowPower = ProcessInfo.processInfo.isLowPowerModeEnabled
        let spent = record.seenAt.timeIntervalSince(cpu.at)
        if spent >= 10 {
            let used = Self.cpuUsed()
            record.cpuPercent = Int((used - cpu.used) / spent * 100)
            cpu = (record.seenAt, used)
        }
        guard let daemon else { return false }
        let settings = daemon.keyboardSettings
        record.work = KaonaLifeRecord.Work(rawValue: daemon.state) ?? .idle
        (record.sound, record.believed) = daemon.soundNow
        // Started again: it is no longer cut, even when iOS has not told the end of it.
        if before.sound == .none, record.sound != .none { record.isCut = false }
        record.readyMinutes = settings.backgroundMicKeepWarmEnabled ? settings.standbyTimeoutMinutes : nil
        record.memoryMB = Int(daemon.processMemoryMB)
        record.battery = daemon.batteryPercent
        if record.sound != before.sound || record.believed != before.believed {
            disk.write(KaonaClosingLine.awake(record))
            return true
        }
        return record.work != before.work
    }

    private func save() {
        savedAt = record.seenAt
        disk.save(record)
        // Nothing keeps the app awake: iOS may put it to sleep a moment later.
        if !record.isAwake { disk.finish() }
    }

    private static func launch() -> KaonaLaunch {
        let app = Bundle.main, now = Date()
        func info(_ key: String) -> String { app.object(forInfoDictionaryKey: key) as? String ?? "?" }
        return KaonaLaunch(
            at: now,
            version: "\(info("CFBundleShortVersionString")) (\(info("CFBundleVersion")))",
            system: ProcessInfo.processInfo.operatingSystemVersionString,
            // iOS gives each installation a folder of its own.
            installation: app.bundleURL.deletingLastPathComponent().lastPathComponent,
            installedAt: KaonaLaunch.installed(app.bundleIdentifier ?? "", in: .libraryDirectory),
            // This clock starts with the phone and goes on while it sleeps.
            phoneStartedAt: now.addingTimeInterval(-Double(clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW)) / 1e9),
            isAhead: ProcessInfo.processInfo.environment["ActivePrewarm"] == "1"
        )
    }

    private static func cpuUsed() -> Double { Double(clock_gettime_nsec_np(CLOCK_PROCESS_CPUTIME_ID)) / 1e9 }

    // MARK: What iOS says

    private func on(_ name: Notification.Name, _ act: @escaping @MainActor (KaonaClosingLog, [AnyHashable: Any]) -> Void) {
        NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { note in
            let info = note.userInfo ?? [:]
            MainActor.assumeIsolated { act(.shared, info) }
        }
    }

    private func watchApp() {
        // Even behind an alert of iOS, where the app does not become active.
        on(UIScene.willEnterForegroundNotification) { log, _ in log.note("on the screen") { $0.isOnScreen = true } }
        on(UIApplication.didEnterBackgroundNotification) { log, _ in log.note("off the screen") { $0.isOnScreen = false } }
        // The app may be gone a moment later: these two are on the disk before it goes on.
        on(UIApplication.willTerminateNotification) { log, _ in
            log.note("asked to close") { $0.isAskedToClose = true }
            log.disk.finish()
        }
        on(UIApplication.didReceiveMemoryWarningNotification) { log, _ in
            log.note("memory warning", ["MB used": log.record.memoryMB, "MB left": os_proc_available_memory() / 1_048_576])
            log.disk.finish()
        }
    }

    private func watchSound() {
        func number(_ value: Any?) -> Int { (value as? NSNumber)?.intValue ?? -1 }
        // What the app itself listens to, to start its sound again.
        on(AVAudioSession.interruptionNotification) { log, info in
            if number(info[AVAudioSessionInterruptionTypeKey]) == Int(AVAudioSession.InterruptionType.began.rawValue) {
                log.note("interruption begins", ["reason": number(info[AVAudioSessionInterruptionReasonKey])]) { $0.isCut = true }
            } else {
                log.note("interruption ends", ["may resume": number(info[AVAudioSessionInterruptionOptionKey])]) { $0.isCut = false }
            }
        }
        on(AVAudioSession.mediaServicesWereLostNotification) { log, _ in log.note("sound service of iOS lost") }
        on(AVAudioSession.mediaServicesWereResetNotification) { log, _ in log.note("sound service of iOS back") }
        on(AVAudioSession.routeChangeNotification) { log, info in
            let reason = number(info[AVAudioSessionRouteChangeReasonKey])
            if reason == 1 || reason == 2 { log.note("headset or speaker changed", ["reason": reason]) }
        }
        guard #available(iOS 27.0, *) else { return }
        // Whether the sound is on: the end of an interruption is not always told.
        on(AVAudioSession.didBecomeActiveNotification) { log, _ in log.note("sound on") { $0.isCut = false } }
        on(AVAudioSession.didBecomeInactiveNotification) { log, info in
            let context = info[AVAudioSession.deactivationContextKey] as? AVAudioSession.DeactivationContext
            if context?.source == .app {
                log.note("sound let go by the app") { $0.isCut = false }
            } else {
                log.note("sound taken by iOS", ["reason": Int(context?.interruptionContext?.reason.rawValue ?? 0)]) { $0.isCut = true }
            }
        }
        on(AVAudioSession.resumptionRecommendationNotification) { log, info in
            let context = info[AVAudioSession.resumptionContextKey] as? AVAudioSession.ResumptionContext
            log.note("sound may come back", ["resume": context?.recommendation.rawValue ?? -1])
        }
    }

    /// iOS counts why it closed the app, and tells it once a day at most; a crash is told at the next launch.
    /// Which of the two services answers on this version of iOS is part of what is to be found out.
    private func followReports() {
        let old = KaonaOldReports(disk)
        MXMetricManager.shared.add(old)
        reports = old
        if #available(iOS 27.0, *) {
            let manager = MetricManager(), disk = disk
            Task.detached { for await report in manager.metricReports { disk.write(report) } }
            Task.detached { for await report in manager.diagnosticReports { disk.write(report) } }
        }
        disk.write(KaonaClosingLine.fact("waits for the reports of iOS"))
    }
}

/// The two files. Nothing stays open between two writes.
private final class KaonaClosingDisk: @unchecked Sendable {
    private static let limit = 512 * 1024
    private let queue = DispatchQueue(label: "kaona.closinglog")
    private let log: URL
    private let life: URL

    init() {
        var folder = URL.libraryDirectory.appending(path: "Logs", directoryHint: .isDirectory)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        // Not in the backups of the phone either.
        var local = URLResourceValues()
        local.isExcludedFromBackup = true
        try? folder.setResourceValues(local)
        log = folder.appending(path: "closing.log")
        life = folder.appending(path: "life.json")
    }

    func lastRecord() -> KaonaLifeRecord? {
        queue.sync { try? JSONDecoder().decode(KaonaLifeRecord.self, from: Data(contentsOf: life)) }
    }

    func save(_ record: KaonaLifeRecord) {
        queue.async { [life] in try? JSONEncoder().encode(record).write(to: life, options: .atomic) }
    }

    func write(_ line: String) {
        let line = Data("\(KaonaClosingLine.stamp(Date())) \(line)\n".utf8)
        queue.async { [log] in
            guard let file = try? FileHandle(forWritingTo: log) else {
                try? line.write(to: log, options: .withoutOverwriting)
                return
            }
            let size = (try? file.seekToEnd()) ?? 0
            try? file.write(contentsOf: line)
            try? file.close()
            if size > Self.limit, let all = try? Data(contentsOf: log) {
                try? KaonaClosingLine.trimmed(all, limit: Self.limit).write(to: log, options: .atomic)
            }
        }
    }

    /// Waits until everything is on the disk.
    func finish() { queue.sync {} }
}

private final class KaonaOldReports: NSObject, MXMetricManagerSubscriber {
    private let disk: KaonaClosingDisk

    init(_ disk: KaonaClosingDisk) { self.disk = disk }

    func didReceive(_ payloads: [MXMetricPayload]) {
        for payload in payloads {
            let ends = payload.applicationExitMetrics?.jsonRepresentation()
            disk.write(KaonaClosingLine.counted("old report of iOS", DateInterval(from: payload.timeStampBegin, to: payload.timeStampEnd), ends))
        }
    }

    func didReceive(_ payloads: [MXDiagnosticPayload]) {
        for payload in payloads {
            let when = DateInterval(from: payload.timeStampBegin, to: payload.timeStampEnd)
            var lines = (payload.crashDiagnostics ?? []).map { crash in
                KaonaClosingLine.told("old report of iOS: crash", when, [
                    ("signal", crash.signal?.description), ("type", crash.exceptionType?.description),
                    ("code", crash.exceptionCode?.description), ("reason", crash.terminationReason),
                ])
            }
            lines += (payload.cpuExceptionDiagnostics ?? []).map { cpu in
                KaonaClosingLine.told("old report of iOS: too much cpu", when, [
                    ("used", cpu.totalCPUTime.description), ("in", cpu.totalSampledTime.description),
                ])
            }
            if lines.isEmpty { lines = [KaonaClosingLine.told("old report of iOS: neither crash nor cpu", when)] }
            lines.forEach(disk.write)
        }
    }
}

@available(iOS 27.0, *)
private extension KaonaClosingDisk {
    func write(_ report: MetricReport) {
        struct Ends: Encodable {
            var onScreen: ForegroundTerminationMetric?
            var offScreen: BackgroundTerminationMetric?
        }
        if report.intervalEntries.isEmpty { write(KaonaClosingLine.told("report of iOS: empty", report.timeRange)) }
        for entry in report.intervalEntries {
            var ends = Ends()
            for value in entry.values {
                if case .foregroundTermination(let counts) = value { ends.onScreen = counts }
                if case .backgroundTermination(let counts) = value { ends.offScreen = counts }
            }
            write(KaonaClosingLine.counted("report of iOS", report.timeRange, try? JSONEncoder().encode(ends)))
        }
    }

    func write(_ report: DiagnosticReport) {
        let when = report.timeRange
        switch report.result {
        case .crash(let crash):
            write(KaonaClosingLine.told("report of iOS: crash", when, [
                ("category", crash.terminationCategory?.rawValue), ("signal", crash.signal?.description),
                ("type", crash.exceptionType?.description), ("code", crash.exceptionCode?.description),
                ("reason", crash.terminationReason?.rawValue),
            ]))
        case .cpuException(let cpu):
            write(KaonaClosingLine.told("report of iOS: too much cpu", when, [
                ("used", cpu.totalCPUTime.description), ("in", cpu.totalSampledTime.description),
            ]))
        case .memoryException: write(KaonaClosingLine.told("report of iOS: too much memory", when))
        case .diskWriteException: write(KaonaClosingLine.told("report of iOS: too many writes", when))
        case .hang: write(KaonaClosingLine.told("report of iOS: frozen", when))
        case .appLaunch: write(KaonaClosingLine.told("report of iOS: slow launch", when))
        @unknown default: write(KaonaClosingLine.told("report of iOS: something else", when))
        }
    }
}

private extension DateInterval {
    /// The other initializer stops the app when the end comes first.
    init(from start: Date, to end: Date) { self.init(start: min(start, end), end: max(start, end)) }
}
#endif
