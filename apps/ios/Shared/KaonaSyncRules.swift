import Foundation

/// What reading the shared keychain gave. iOS may refuse for a moment: that says nothing about what is kept there.
public enum KaonaStored: Equatable {
    case value(String)
    case nothing
    case unreadable
}

/// Who sees the administrator tools: the session whose account the server reports as administrator (`isAdmin`).
public enum KaonaAdminAccess {
    /// `known`: the last answer of this process. It stays while the keychain can't be read; nothing is granted then.
    public static func isAllowed(token: KaonaStored, flag: KaonaStored, known: Bool) -> Bool {
        switch token {
        case .nothing:
            return false
        case .value(let text) where text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty:
            return false
        case .value, .unreadable:
            break
        }
        switch flag {
        case .nothing:
            return false
        case .value(let text):
            return text == "1" && (token != .unreadable || known)
        case .unreadable:
            return known
        }
    }
}

/// A session that ended without a sign-out: the account's address stays on the phone, its token is gone.
/// A sign-out and a deletion of the account forget both.
public enum KaonaSessionEnd {
    /// Something that can't be read for the moment says nothing: not ended.
    public static func isEnded(token: KaonaStored, email: KaonaStored) -> Bool {
        guard case .value(let address) = email, !isBlank(address) else { return false }
        switch token {
        case .nothing: return true
        case .value(let text): return isBlank(text)
        case .unreadable: return false
        }
    }

    private static func isBlank(_ text: String) -> Bool {
        text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }
}

/// Rules the app, the keyboard, the share extension and the widgets follow for what goes to the Kaolu Account:
/// the date of a change, and what a list keeps.
public enum KaonaSyncRules {
    /// The notes kept on the phone, newest first: the `room` latest, those already here before those received, and
    /// every one still `waiting` to leave, whatever its age.
    public static func latest<Item: Identifiable>(
        _ newestFirst: [Item], room: Int, here: Set<String>, waiting: (String) -> Bool
    ) -> [Item] where Item.ID == String {
        guard newestFirst.count > room else { return newestFirst }
        let waits = Set(newestFirst.map(\.id).filter(waiting))
        let byRank = newestFirst.filter { here.contains($0.id) && !waits.contains($0.id) }
            + newestFirst.filter { !here.contains($0.id) && !waits.contains($0.id) }
        let kept = waits.union(byRank.prefix(max(0, room - waits.count)).map(\.id))
        return newestFirst.filter { kept.contains($0.id) }
    }

    /// The list an extension writes. It works on `view`, the latest items only; the older ones of the `full` list
    /// stay after them.
    public static func withOlder<Item: Identifiable>(_ list: [Item], view: [Item], full: [Item]) -> [Item] {
        let known = Set(view.map(\.id)).union(list.map(\.id))
        return list + full.filter { !known.contains($0.id) }
    }

    /// An extension adds `item` to a list that the app may empty meanwhile: the list is read last, just before it is
    /// written.
    public static func add<Item: Identifiable>(
        _ item: Item, announce: () -> Void, read: () -> [Item], write: ([Item]) -> Void
    ) where Item.ID == String {
        announce()
        write([item] + read().filter { $0.id != item.id })
    }

    /// The app keeps and sends what extensions added to its `list`. One that is announced and not in the list yet stays
    /// announced, for the next time: only those sent are taken off, from the announcements read again at the end.
    /// `keep` comes first: the app reads the notes of an extension only while they are announced.
    public static func sendAdded<Item: Identifiable>(
        in list: [Item], announced: () -> [String], keep: () -> Void, send: ([Item]) -> Void, write: ([String]) -> Void
    ) where Item.ID == String {
        let waiting = Set(announced())
        let added = list.filter { waiting.contains($0.id) }
        guard !added.isEmpty else { return }
        keep()
        send(added)
        let sent = Set(added.map(\.id))
        write(announced().filter { !sent.contains($0) })
    }
}

extension KaonaSharedConfig {
    /// The latest date read on the account or sent there, in milliseconds. In the shared Keychain: the keyboard
    /// reads it too.
    static var latestAccountDate: Int64 {
        get { getSharedKeychainString(forKey: "kaona_id_latest_at_kc").flatMap(Int64.init) ?? 0 }
        set { setSharedKeychainString(newValue > 0 ? String(newValue) : nil, forKey: "kaona_id_latest_at_kc") }
    }

    static func noteAccountDate(_ at: Int64) {
        if at > latestAccountDate { latestAccountDate = at }
    }

    /// The date a change made now leaves with. The account keeps the latest one: after everything this phone has
    /// read there or sent there, whatever the clocks say.
    static func nextAccountDate() -> Int64 {
        max(Int64(Date().timeIntervalSince1970 * 1000.0), latestAccountDate + 1)
    }
}
