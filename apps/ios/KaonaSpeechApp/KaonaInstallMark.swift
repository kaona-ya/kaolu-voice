import Foundation
import Security

/// The keychain outlives the app: what an installation kept there is still on the phone after the app
/// is deleted. The first launch of the next installation clears it.
///
/// Two traces tell a new installation from everything else:
///   - a stamp, a file in the app's own folder, which goes away with the app and stays through an
///     update, a restart and an offload;
///   - a mark in the keychain, written once the stamp is read back from the disk. Its class
///     (`WhenPasscodeSetThisDeviceOnly`) stays when the app is deleted, is never part of a backup, and is
///     lost when the phone is erased or its passcode turned off.
///
/// So a mark without a stamp means one thing: the app was deleted from this phone, and the phone was not
/// restored since. Only then is anything cleared. A phone being restored, a new phone, a build that wrote
/// no mark, a phone without a passcode or not unlocked yet: no readable mark, everything is kept.
///
/// The share and the keyboard may be used before the app is opened: once one of them has written in the
/// keychain since the installation, everything there is kept, what was left included.
struct KaonaInstallMark {
    enum Mark { case present, absent, unreadable }
    enum Action: Equatable { case wait, record, clear }

    /// The folder of this installation where the stamp is written.
    let folder: URL
    /// Whether this installation has already kept something (settings, files); nil when it cannot tell.
    let isInUse: () -> Bool?
    /// The date of this installation; nil when it cannot tell.
    let installedAt: () -> Date?
    /// Whether something was written in the keychain since then; nil when it cannot tell.
    let isWritten: (_ since: Date) -> Bool?
    let readMark: () -> Mark
    let writeMark: () -> Void
    /// Forgets what the previous installation left in the keychain.
    let clear: () -> Void

    /// `stamped` and `inUse` are nil when the folder could not be read.
    static func action(mark: Mark, stamped: Bool?, inUse: Bool?) -> Action {
        guard mark != .unreadable, let stamped = stamped else { return .wait }
        guard mark == .present, !stamped else { return .record }
        guard let inUse = inUse else { return .wait }
        return inUse ? .record : .clear
    }

    /// To be called before anything reads the keychain.
    @discardableResult
    func run() -> Action {
        let mark = readMark()
        let stamped = Self.exists(stamp)
        let action = Self.action(mark: mark, stamped: stamped, inUse: stamped == false ? hasServed() : true)
        guard action != .wait else { return .wait }
        // The stamp first, read back from the disk: without it the next launch would clear again.
        guard stamped == true || writeStamp() else { return .wait }
        if action == .clear { clear() }
        if mark == .absent { writeMark() }
        return action
    }

    private func hasServed() -> Bool? {
        guard let inUse = isInUse() else { return nil }
        // A date to come means that the clock was changed: nothing can be compared.
        guard !inUse, let installed = installedAt(), installed <= Date() else { return true }
        return isWritten(installed)
    }

    private var stamp: URL { folder.appendingPathComponent("kaona-install") }

    private func writeStamp() -> Bool {
        let content = Data("1".utf8)
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            try content.write(to: stamp, options: .atomic)
            let file = try FileHandle(forUpdating: stamp)
            defer { try? file.close() }
            guard fcntl(file.fileDescriptor, F_FULLFSYNC) != -1 else { return false }
            return try Data(contentsOf: stamp) == content
        } catch {
            return false
        }
    }

    /// Nil when the disk gives no clear answer.
    private static func exists(_ url: URL) -> Bool? {
        do {
            return try url.checkResourceIsReachable()
        } catch CocoaError.fileReadNoSuchFile {
            return false
        } catch {
            return nil
        }
    }

    /// Whether one of the folders holds something; nil when one of them cannot be read.
    static func holdsFiles(_ folders: [URL]) -> Bool? {
        for folder in folders {
            do {
                if try !FileManager.default.contentsOfDirectory(atPath: folder.path).isEmpty { return true }
            } catch CocoaError.fileReadNoSuchFile {
                continue
            } catch {
                return nil
            }
        }
        return false
    }
}

extension KaonaInstallMark {
    static let thisInstallation: KaonaInstallMark? = {
        let files = FileManager.default
        guard let support = files.urls(for: .applicationSupportDirectory, in: .userDomainMask).first,
              let documents = files.urls(for: .documentDirectory, in: .userDomainMask).first else { return nil }
        return KaonaInstallMark(
            folder: support,
            isInUse: { hasSettings() ? true : holdsFiles([documents, support]) },
            installedAt: { oldest([URL(fileURLWithPath: NSHomeDirectory()), documents]) },
            isWritten: KaonaSharedConfig.isKeychainWritten(since:),
            readMark: KeychainMark.read,
            writeMark: KeychainMark.write,
            clear: KaonaSharedConfig.forgetPreviousInstallation
        )
    }()

    /// iOS makes these folders when it installs the app. Nil when one of them has no date.
    static func oldest(_ folders: [URL]) -> Date? {
        let dates = folders.compactMap { try? $0.resourceValues(forKeys: [.creationDateKey]).creationDate }
        return dates.count == folders.count ? dates.min() : nil
    }

    private static func hasSettings() -> Bool {
        let shared = UserDefaults.standard.persistentDomain(forName: KaonaSharedConfig.appGroupId) ?? [:]
        let own = Bundle.main.bundleIdentifier.flatMap(UserDefaults.standard.persistentDomain(forName:)) ?? [:]
        return !shared.isEmpty || own.keys.contains { $0.lowercased().hasPrefix("kaona") }
    }

    private enum KeychainMark {
        // Its own service: clearing the keychain of the previous installation leaves it.
        private static let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "fr.lucasmoreau.kaonaspeech.install",
            kSecAttrAccount as String: "mark",
        ]

        static func read() -> Mark {
            var read = query
            read[kSecReturnData as String] = true
            read[kSecMatchLimit as String] = kSecMatchLimitOne
            var item: CFTypeRef?
            switch SecItemCopyMatching(read as CFDictionary, &item) {
            case errSecSuccess: return item is Data ? .present : .unreadable
            case errSecItemNotFound: return .absent
            default: return .unreadable
            }
        }

        static func write() {
            var add = query
            add[kSecValueData as String] = Data("1".utf8)
            add[kSecAttrAccessible as String] = kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly
            SecItemAdd(add as CFDictionary, nil)
        }
    }
}
