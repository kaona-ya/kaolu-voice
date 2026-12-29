// Behaviour of the first launch, on the real KaonaSpeechApp/KaonaInstallMark.swift, with a folder of this Mac
// for the app's own folder and a stand-in for the keychain. Run by ../test-install-mark.sh.
import Foundation

enum KaonaSharedConfig {
    static let appGroupId = "group.test"
    static func forgetPreviousInstallation() {}
    static func isKeychainWritten(since date: Date) -> Bool? { nil }
    static func getSharedKeychainString(forKey key: String) -> String? { nil }
    static func setSharedKeychainString(_ value: String?, forKey key: String) {}
}

struct Note: Identifiable { let id: String }

/// A phone: its keychain, and the folder of the installed app.
final class Phone {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent("install-mark-\(UUID().uuidString)")
    var folder: URL { root.appendingPathComponent("app/support") }
    var documents: URL { root.appendingPathComponent("app/documents") }
    var hasPasscode = true
    var isLocked = false
    var hasSettings = false
    var mark = false
    /// What Kaolu Voice keeps in the keychain, and when each part was last written.
    var notes: [String] = [] { didSet { written["notes"] = tick() } }
    var settings = "default" { didSet { written["settings"] = tick() } }
    var written: [String: Date] = [:]
    var installed: Date? = Date(timeIntervalSince1970: 0)
    var time = 0.0
    func tick() -> Date { time += 1; return Date(timeIntervalSince1970: time) }
    var cleared = 0

    @discardableResult
    func launch() -> KaonaInstallMark.Action {
        KaonaInstallMark(
            folder: folder,
            isInUse: { self.hasSettings ? true : KaonaInstallMark.holdsFiles([self.documents, self.folder]) },
            installedAt: { self.installed },
            isWritten: { date in self.isLocked ? nil : self.written.values.contains { $0 >= date } },
            readMark: { self.isLocked ? .unreadable : self.mark ? .present : .absent },
            writeMark: { if self.hasPasscode { self.mark = true } },
            clear: { self.notes = []; self.settings = "default"; self.written = [:]; self.cleared += 1 }
        ).run()
    }

    func write(_ name: String) {
        try! FileManager.default.createDirectory(at: documents, withIntermediateDirectories: true)
        try! Data("x".utf8).write(to: documents.appendingPathComponent(name))
    }

    /// Deleting the app takes its folder and its settings, never the keychain. It is installed again at once.
    func deleteApp() {
        try? FileManager.default.removeItem(at: root.appendingPathComponent("app"))
        hasSettings = false
        installed = tick()
    }

    /// The share saves a note, as KaonaSharedConfig.appendNoteFromExtension does.
    func share(_ note: String, meanwhile: () -> Void = {}) {
        KaonaSyncRules.add(
            Note(id: note), announce: { announced.append(note); meanwhile() },
            read: { self.notes.map(Note.init) }, write: { self.notes = $0.map(\.id) }
        )
    }

    /// The notes that wait for the app, and those it sent to the account.
    var announced: [String] = []
    var sent: [String] = []
    /// The list of the app: its own copy, and what it shows.
    var list: [String] = []
    var shown: [String] = []

    /// What the app reads, as KaonaSharedConfig.savedNotes: its own copy, and the notes of the keychain that are announced.
    func read() -> [String] { notes.filter { announced.contains($0) && !list.contains($0) } + list }

    /// The app looks for the notes of the share, as FlowAudioDaemon.ingestExtensionAddedNotes does.
    func ingest(before: () -> Void = {}, meanwhile: () -> Void = {}) {
        shown = read()
        var isFirst = true
        KaonaSyncRules.sendAdded(
            in: shown.map(Note.init),
            announced: {
                defer { if isFirst { isFirst = false; before() } }
                return announced
            },
            keep: { list = read(); notes = list }, send: { sent += $0.map(\.id); meanwhile() }, write: { announced = $0 }
        )
    }

    var stamped: Bool { FileManager.default.fileExists(atPath: folder.appendingPathComponent("kaona-install").path) }
    deinit { try? FileManager.default.removeItem(at: root) }
}

var failures = 0
func check(_ ok: Bool, _ what: String) {
    print(ok ? "ok    \(what)" : "FAIL  \(what)")
    if !ok { failures += 1 }
}

func newPhone(with notes: [String] = []) -> Phone {
    let phone = Phone()
    phone.notes = notes
    return phone
}

do {
    let p = newPhone()
    check(p.launch() == .record && p.stamped && p.mark && p.cleared == 0, "first launch: the installation is recorded")
    p.notes = ["mine"]
    p.launch()
    check(p.notes == ["mine"], "next launch: everything is kept")
    p.deleteApp()
    check(p.launch() == .clear && p.notes.isEmpty && p.stamped, "deleted then installed again: what was left is cleared")
    p.notes = ["new"]
    p.launch()
    p.launch()
    check(p.notes == ["new"] && p.cleared == 1, "after that, the new installation keeps everything")
    p.deleteApp()
    p.launch()
    check(p.notes.isEmpty && p.cleared == 2, "deleted a second time: cleared again")
}
do {
    let p = newPhone(with: ["old"])
    p.launch()
    p.deleteApp()
    p.share("shared")
    check(p.launch() == .record && p.notes == ["shared", "old"], "installed again, a note shared before the app is opened: everything is kept")
    p.launch()
    check(p.notes == ["shared", "old"] && p.cleared == 0, "and still kept at the next launch")
    p.deleteApp()
    p.launch()
    check(p.notes.isEmpty && p.cleared == 1, "deleted again, nothing written since: cleared")
}
do {
    let p = newPhone(with: ["old"])
    p.launch()
    p.deleteApp()
    p.settings = "large keys"
    check(p.launch() == .record && p.settings == "large keys" && p.notes == ["old"], "installed again, a setting changed in the keyboard first: everything is kept")
}
do {
    let p = newPhone(with: ["old"])
    p.launch()
    p.deleteApp()
    p.share("shared") { p.launch() }
    check(p.cleared == 1 && p.notes == ["shared"], "a note shared while the app is first opened: the note is kept, the cleared ones don't come back")
    p.launch()
    check(p.notes == ["shared"], "and it is still there at the next launch")
}
do {
    for (what, date) in [("no date", nil), ("a date to come", Date(timeIntervalSinceNow: 86_400))] as [(String, Date?)] {
        let p = newPhone(with: ["mine"])
        p.launch()
        p.deleteApp()
        p.installed = date
        check(p.launch() == .record && p.notes == ["mine"], "\(what) for the installation: kept")
    }
    let p = newPhone()
    p.write("x")
    check(KaonaInstallMark.oldest([p.documents, p.root]) == KaonaInstallMark.oldest([p.root]) && KaonaInstallMark.oldest([p.root]) != nil, "the oldest folder dates the installation")
    check(KaonaInstallMark.oldest([p.root, p.root.appendingPathComponent("none")]) == nil, "a folder without a date: unknown")
}
do {
    let p = newPhone(with: ["mine"])
    p.hasSettings = true
    p.launch()
    check(p.notes == ["mine"] && p.stamped && p.mark, "update from a build without the mark, settings only: kept")
    let q = newPhone(with: ["mine"])
    q.write("meeting.wav")
    q.launch()
    check(q.notes == ["mine"] && q.stamped && q.mark, "update from a build without the mark, files only: kept")
    let r = newPhone(with: ["mine"])
    r.launch()
    check(r.notes == ["mine"], "installed again over a build without the mark: kept, nothing proves a deletion")
}
do {
    let p = newPhone(with: ["mine"])
    p.launch()
    p.deleteApp()
    p.mark = false
    p.launch()
    check(p.notes == ["mine"] && p.cleared == 0, "phone restored without the app's folder: kept")
    p.launch()
    check(p.notes == ["mine"], "and still kept at the next launch")
}
do {
    let p = newPhone(with: ["mine"])
    p.launch()
    p.mark = false
    p.launch()
    check(p.notes == ["mine"] && p.mark, "phone restored with the app's folder, or passcode turned off and on: kept, marked again")
}
do {
    let p = newPhone(with: ["mine"])
    p.launch()
    p.isLocked = true
    check(p.launch() == .wait && p.notes == ["mine"], "launched before the first unlock: kept")
    p.deleteApp()
    check(p.launch() == .wait && p.notes == ["mine"] && !p.stamped, "locked, folder empty: nothing is decided, nothing is written")
    p.isLocked = false
    check(p.launch() == .clear && p.notes.isEmpty, "decided at the next launch, once unlocked")
}
do {
    let p = newPhone(with: ["mine"])
    p.hasPasscode = false
    p.launch()
    p.deleteApp()
    p.launch()
    check(p.notes == ["mine"] && !p.mark, "phone without a passcode: kept")
}
do {
    let p = newPhone(with: ["mine"])
    p.launch()
    try! FileManager.default.removeItem(at: p.folder)
    p.write("meeting.wav")
    p.launch()
    check(p.notes == ["mine"] && p.stamped, "stamp gone, files still there: kept, stamped again")
    try! FileManager.default.removeItem(at: p.folder)
    try! FileManager.default.removeItem(at: p.documents)
    p.hasSettings = true
    p.launch()
    check(p.notes == ["mine"] && p.stamped, "stamp gone, settings still there: kept, stamped again")
}
do {
    let p = newPhone(with: ["mine"])
    p.launch()
    p.deleteApp()
    // A file where the folder should be: the stamp cannot be written.
    try! FileManager.default.createDirectory(at: p.folder.deletingLastPathComponent(), withIntermediateDirectories: true)
    try! Data().write(to: p.folder)
    check(p.launch() == .wait && p.notes == ["mine"], "the stamp cannot be written: kept")
    let q = newPhone()
    try! FileManager.default.createDirectory(at: q.folder.deletingLastPathComponent(), withIntermediateDirectories: true)
    try! Data().write(to: q.folder)
    q.launch()
    check(!q.mark, "and no mark without a stamp")
}
do {
    let p = newPhone(with: ["mine"])
    p.launch()
    try! FileManager.default.removeItem(at: p.folder)
    p.write("meeting.wav")
    try! FileManager.default.setAttributes([.posixPermissions: 0], ofItemAtPath: p.documents.path)
    check(p.launch() == .wait && p.notes == ["mine"], "a folder that cannot be read: kept")
    try! FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: p.documents.path)
}

// MARK: The notes of the share go to the account.

do {
    let p = newPhone(with: ["old"])
    p.ingest()
    check(p.sent.isEmpty, "no note of the share: nothing is sent")
    p.share("shared")
    p.ingest()
    p.ingest()
    check(p.sent == ["shared"] && p.announced.isEmpty, "a shared note is sent, once")
    check(p.shown == ["shared"] && p.list == ["shared"], "and it stays in the list of the app")
}
do {
    let p = newPhone()
    p.share("first")
    p.ingest(before: { p.share("second") })
    check(p.sent == ["first"] && p.announced == ["second"] && p.notes.contains("second"), "another one is shared just before the first is kept: it is not written over")
    p.ingest()
    p.ingest()
    check(p.sent == ["first", "second"] && Set(p.shown) == ["first", "second"], "then it is sent, and both stay in the list")
}
do {
    let p = newPhone()
    p.share("shared") { p.ingest() }
    check(p.sent.isEmpty && p.announced == ["shared"] && p.notes == ["shared"], "the app looks before the note is written: it still waits")
    p.ingest()
    check(p.sent == ["shared"] && p.announced.isEmpty, "sent the next time")
}
do {
    let p = newPhone()
    p.share("first")
    p.ingest(meanwhile: { p.share("second") })
    check(p.sent == ["first"] && p.announced == ["second"], "another one is shared while the first is sent: it waits")
    p.ingest()
    check(p.sent == ["first", "second"] && p.announced.isEmpty, "then it is sent")
}
do {
    let p = newPhone()
    p.announced = ["never written"]
    p.ingest()
    p.share("shared")
    p.ingest()
    p.ingest()
    check(p.sent == ["shared"] && p.announced == ["never written"], "one that was never written holds back no other")
}

print(failures == 0 ? "install mark: passed" : "install mark: \(failures) failed")
exit(failures == 0 ? 0 : 1)
