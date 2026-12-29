import CryptoKit
import Foundation
import UIKit

public struct KaonaIdAccountStatus: Equatable {
    public var connected: Bool
    public var email: String?
    public var name: String?
    public var lastSyncAt: Date?
    public var lastError: String?
    public var pulledCount: Int
    public var pushedCount: Int
    /// The person agreed to copy their meetings and notes to this account.
    public var syncsMeetingsNotes: Bool
    /// Signed in, and the question about meetings and notes has no answer yet for this account.
    public var asksMeetingsNotes: Bool
    /// The person turned on the sync of their dictation history.
    public var syncsHistory: Bool
    /// The account closed this session: the person has to sign in again.
    public var sessionEnded: Bool

    public init(
        connected: Bool = false,
        email: String? = nil,
        name: String? = nil,
        lastSyncAt: Date? = nil,
        lastError: String? = nil,
        pulledCount: Int = 0,
        pushedCount: Int = 0,
        syncsMeetingsNotes: Bool = false,
        asksMeetingsNotes: Bool = false,
        syncsHistory: Bool = false,
        sessionEnded: Bool = false
    ) {
        self.connected = connected
        self.email = email
        self.name = name
        self.lastSyncAt = lastSyncAt
        self.lastError = lastError
        self.pulledCount = pulledCount
        self.pushedCount = pushedCount
        self.syncsMeetingsNotes = syncsMeetingsNotes
        self.asksMeetingsNotes = asksMeetingsNotes
        self.syncsHistory = syncsHistory
        self.sessionEnded = sessionEnded
    }

    /// Dictations made away from the paired computer are handed to its history later on, for someone without an
    /// account. Signed in, the answer about the history decides alone: on, it goes through the account; off, it
    /// stays here, since that computer may copy its own history to the account.
    public var handsHistoryToComputer: Bool { !connected }
}

/// What the person agreed to copy to their Kaolu Account. The answer belongs to one account: signing in to
/// another one asks again. A kind listed in no group (voice measurements) is never sent nor received.
public struct KaonaAccountChoice: Codable, Equatable {
    /// Exchanged as soon as the person signs in: the sign-in card names them.
    public static let withTheAccount: Set<String> = ["dictionary", "snippet", "style", "setting"]
    public static let meetingsNotesKinds: Set<String> = ["note", "conference"]

    public var account: String
    /// nil: not answered yet, and nothing of these kinds is exchanged.
    public var meetingsNotes: Bool?
    /// Dictation history: off until the person turns it on, nothing asks.
    public var history: Bool
    public var answeredAtMs: Int64
    /// Kinds already read from the start of the account since they were turned on.
    public var readFromStart: Set<String>

    public init(
        account: String, meetingsNotes: Bool? = nil, history: Bool = false,
        answeredAtMs: Int64 = 0, readFromStart: Set<String> = []
    ) {
        self.account = account
        self.meetingsNotes = meetingsNotes
        self.history = history
        self.answeredAtMs = answeredAtMs
        self.readFromStart = readFromStart
    }

    public func allows(_ kind: String) -> Bool {
        Self.withTheAccount.contains(kind)
            || (meetingsNotes == true && Self.meetingsNotesKinds.contains(kind))
            || (history && kind == "history")
    }

    /// Turned on and not read from the start yet: the rounds before went past what the account holds.
    public var newlyOpened: Set<String> {
        Self.meetingsNotesKinds.union(["history"]).filter { allows($0) && !readFromStart.contains($0) }
    }

    /// The stored choice, or an open question when there is none for this account.
    public static func read(_ raw: Data?, account: String) -> KaonaAccountChoice {
        guard let raw = raw,
              let stored = try? JSONDecoder().decode(KaonaAccountChoice.self, from: raw),
              stored.account == account else {
            return KaonaAccountChoice(account: account)
        }
        return stored
    }
}

public struct KaonaPendingCloudMutation: Codable, Equatable {
    public var kind: String
    public var itemId: String
    public var jsonPayload: String?
    public var deleted: Bool
    public var atMs: Int64

    public init(kind: String, itemId: String, jsonPayload: String?, deleted: Bool, atMs: Int64 = Int64(Date().timeIntervalSince1970 * 1000.0)) {
        self.kind = kind
        self.itemId = itemId
        self.jsonPayload = jsonPayload
        self.deleted = deleted
        self.atMs = atMs
    }
}

public final class KaonaIdClient {
    public static let shared = KaonaIdClient()

    private let baseURL = KaonaSharedConfig.kaonaApiBaseURL
    private let session: URLSession = {
        let cfg = URLSessionConfiguration.default
        cfg.timeoutIntervalForRequest = 12.0
        cfg.timeoutIntervalForResource = 20.0
        return URLSession(configuration: cfg)
    }()

    private init() {}

    // Exact match with Python `_key_id(natural)` in `engine/sync/kaona_id.py`
    public static func keyId(_ natural: String) -> String {
        let normalized = natural.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let digest = Insecure.SHA1.hash(data: Data(normalized.utf8))
        return digest.map { String(format: "%02x", $0) }.joined()
    }

    public var token: String? {
        get { KaonaSharedConfig.getSharedKeychainString(forKey: "kaona_id_token") }
        set {
            KaonaSharedConfig.setSharedKeychainString(newValue, forKey: "kaona_id_token")
            if !(newValue ?? "").isEmpty {
                KaonaSharedConfig.setSharedKeychainString(nil, forKey: Self.sessionEndSeenKey)
            }
            KaonaSharedConfig.postDarwinNotification(KaonaSharedConfig.darwinSettingsChanged)
        }
    }

    private static let sessionEndSeenKey = "kaona_id_session_end_seen"

    /// The account closed this session, and nobody has signed in since.
    public var isSessionEnded: Bool {
        KaonaSessionEnd.isEnded(
            token: KaonaSharedConfig.readSharedKeychain(forKey: "kaona_id_token"),
            email: KaonaSharedConfig.readSharedKeychain(forKey: "kaona_id_email")
        )
    }

    /// The keyboard says it until the person closes the message; the app says it until they sign in.
    public var showsSessionEndInKeyboard: Bool {
        isSessionEnded && KaonaSharedConfig.readSharedKeychain(forKey: Self.sessionEndSeenKey) == .nothing
    }

    public func closeSessionEndMessage() {
        KaonaSharedConfig.setSharedKeychainString("1", forKey: Self.sessionEndSeenKey)
    }

    public var email: String? {
        get { KaonaSharedConfig.getSharedKeychainString(forKey: "kaona_id_email") }
        set {
            let clean = newValue?.trimmingCharacters(in: .whitespacesAndNewlines)
            KaonaSharedConfig.setSharedKeychainString(clean, forKey: "kaona_id_email")
            if let clean = clean, !clean.isEmpty {
                KaonaSharedConfig.sharedDefaults.set(clean, forKey: "kaona_id_authed_email")
            } else {
                KaonaSharedConfig.sharedDefaults.removeObject(forKey: "kaona_id_authed_email")
            }
            KaonaSharedConfig.postDarwinNotification(KaonaSharedConfig.darwinSettingsChanged)
        }
    }

    public var userName: String? {
        get { KaonaSharedConfig.getSharedKeychainString(forKey: "kaona_id_name") }
        set { KaonaSharedConfig.setSharedKeychainString(newValue, forKey: "kaona_id_name") }
    }

    public var userId: String? {
        get { KaonaSharedConfig.getSharedKeychainString(forKey: "kaona_id_user_id") }
        set { KaonaSharedConfig.setSharedKeychainString(newValue, forKey: "kaona_id_user_id") }
    }

    private var cursor: Int64 {
        get {
            if let kc = KaonaSharedConfig.getSharedKeychainString(forKey: "kaona_id_cursor_v2_kc"),
               let val = Int64(kc) {
                return val
            }
            guard let s = KaonaSharedConfig.sharedDefaults.string(forKey: "kaona_id_cursor_v2"),
                  let val = Int64(s) else { return 0 }
            return val
        }
        set {
            let str = String(newValue)
            KaonaSharedConfig.sharedDefaults.set(str, forKey: "kaona_id_cursor_v2")
            KaonaSharedConfig.setSharedKeychainString(str, forKey: "kaona_id_cursor_v2_kc")
        }
    }

    private var keyboardCursor: Int64 {
        get {
            if let kc = KaonaSharedConfig.getSharedKeychainString(forKey: "kaona_id_kb_cursor_v1_kc"),
               let val = Int64(kc) {
                return val
            }
            guard let s = KaonaSharedConfig.sharedDefaults.string(forKey: "kaona_id_kb_cursor_v1"),
                  let val = Int64(s) else { return 0 }
            return val
        }
        set {
            let str = String(newValue)
            KaonaSharedConfig.sharedDefaults.set(str, forKey: "kaona_id_kb_cursor_v1")
            KaonaSharedConfig.setSharedKeychainString(str, forKey: "kaona_id_kb_cursor_v1_kc")
        }
    }

    private let extSyncLock = NSLock()
    private var isExtensionSyncInFlight: Bool = false

    private func tryAcquireExtensionSync() -> Bool {
        extSyncLock.lock()
        defer { extSyncLock.unlock() }
        if isExtensionSyncInFlight { return false }
        isExtensionSyncInFlight = true
        return true
    }

    private func releaseExtensionSync() {
        extSyncLock.lock()
        isExtensionSyncInFlight = false
        extSyncLock.unlock()
    }

    private var pendingMutations: [KaonaPendingCloudMutation] {
        get {
            if let kcData = KaonaSharedConfig.getSharedKeychainData(forKey: "kaona_id_pending_mutations"),
               let list = try? JSONDecoder().decode([KaonaPendingCloudMutation].self, from: kcData) {
                return list
            }
            guard let data = KaonaSharedConfig.sharedDefaults.data(forKey: "kaona_id_pending_mutations"),
                  let list = try? JSONDecoder().decode([KaonaPendingCloudMutation].self, from: data) else {
                return []
            }
            return list
        }
        set {
            if newValue.isEmpty {
                KaonaSharedConfig.sharedDefaults.removeObject(forKey: "kaona_id_pending_mutations")
                KaonaSharedConfig.setSharedKeychainData(nil, forKey: "kaona_id_pending_mutations")
            } else if let data = try? JSONEncoder().encode(newValue) {
                KaonaSharedConfig.sharedDefaults.set(data, forKey: "kaona_id_pending_mutations")
                KaonaSharedConfig.setSharedKeychainData(data, forKey: "kaona_id_pending_mutations")
            }
        }
    }

    private let queueLock = NSLock()

    /// Reads and writes the queue in one step: the person can change something while a round runs.
    private func changeQueue(_ change: (inout [KaonaPendingCloudMutation]) -> Void) {
        queueLock.lock()
        defer { queueLock.unlock() }
        let before = pendingMutations
        var queue = before
        change(&queue)
        if queue != before { pendingMutations = queue }
    }

    public var isAuthenticated: Bool {
        !(token ?? "").isEmpty
    }

    // MARK: - What goes to the account

    /// Shared Keychain: the keyboard syncs too, and follows the same answer.
    public private(set) var accountChoice: KaonaAccountChoice {
        get {
            KaonaAccountChoice.read(
                KaonaSharedConfig.getSharedKeychainData(forKey: "kaona_id_choice"),
                account: userId ?? email ?? ""
            )
        }
        set { KaonaSharedConfig.setSharedKeychainData(try? JSONEncoder().encode(newValue), forKey: "kaona_id_choice") }
    }

    /// The answer to "sync your meetings and notes?" for this account. Nothing is deleted, here or on the
    /// account: a no only stops the exchange.
    public func answerMeetingsNotes(_ agree: Bool) {
        var choice = accountChoice
        guard choice.meetingsNotes != agree else { return }
        choice.meetingsNotes = agree
        choice.answeredAtMs = Int64(Date().timeIntervalSince1970 * 1000.0)
        choice.readFromStart.subtract(KaonaAccountChoice.meetingsNotesKinds)
        accountChoice = choice
        dropWhatIsNotAgreed()
    }

    /// Dictation history on this account, on or off. Turning it off deletes nothing.
    public func setHistorySync(_ on: Bool) {
        var choice = accountChoice
        guard choice.history != on else { return }
        choice.history = on
        choice.answeredAtMs = Int64(Date().timeIntervalSince1970 * 1000.0)
        choice.readFromStart.remove("history")
        accountChoice = choice
        dropWhatIsNotAgreed()
    }

    /// Meetings and notes changed here while they were not exchanged: "kind:id" and the time of the change. After
    /// a yes, it tells which copy is the newer one.
    private var changesKeptHere: [String: Int64] {
        get {
            guard let data = KaonaSharedConfig.sharedDefaults.data(forKey: "kaona_id_changes_kept_here"),
                  let map = try? JSONDecoder().decode([String: Int64].self, from: data) else { return [:] }
            return map
        }
        set {
            KaonaSharedConfig.sharedDefaults.set(
                newValue.isEmpty ? nil : try? JSONEncoder().encode(newValue), forKey: "kaona_id_changes_kept_here"
            )
        }
    }

    private func keepHere(_ mutations: [KaonaPendingCloudMutation]) {
        let kept = mutations.filter { KaonaAccountChoice.meetingsNotesKinds.contains($0.kind) }
        guard !kept.isEmpty else { return }
        var map = changesKeptHere
        for m in kept { map["\(m.kind):\(m.itemId)"] = m.deleted ? nil : Self.changeTime(m) }
        changesKeptHere = map
    }

    /// An ISO date in milliseconds, whatever the number of digits after the second. nil: none, or not readable.
    static func isoMs(_ value: Any?) -> Int64? {
        guard let text = value as? String,
              let cut = text.range(of: #"\.\d+"#, options: .regularExpression) ?? text.range(of: "$", options: .regularExpression)
        else { return nil }
        let zone = String(text[cut.upperBound...])
        let whole = String(text[..<cut.lowerBound]) + (cut.isEmpty || !zone.isEmpty ? zone : "Z")
        guard let date = ISO8601DateFormatter().date(from: whole) else { return nil }
        return Int64(date.timeIntervalSince1970 * 1000.0) + Int64(((Double("0" + text[cut]) ?? 0) * 1000.0).rounded())
    }

    /// When what it carries was changed: its own date, never after it was sent (`at`).
    static func changeTime(_ data: [String: Any]?, at: Int64) -> Int64 {
        min(isoMs(data?["updated_at"]) ?? at, at)
    }

    private static func changeTime(_ m: KaonaPendingCloudMutation) -> Int64 {
        let data = m.jsonPayload.flatMap { try? JSONSerialization.jsonObject(with: Data($0.utf8)) as? [String: Any] }
        return changeTime(data, at: m.atMs)
    }

    /// The last change made here that the account does not have yet. nil: none this phone knows of.
    public func lastChangeHere(kind: String, naturalKey: String) -> Int64? {
        let id = Self.keyId(naturalKey)
        return pendingMutations.last { $0.kind == kind && $0.itemId == id && !$0.deleted }.map(Self.changeTime)
            ?? changesKeptHere["\(kind):\(id)"]
    }

    /// Takes out of the queue what the current answer does not allow. A deletion is forgotten: it stays here.
    private func dropWhatIsNotAgreed() {
        let choice = accountChoice
        changeQueue { queue in
            keepHere(queue.filter { !choice.allows($0.kind) })
            queue.removeAll { !choice.allows($0.kind) }
        }
    }

    /// The list a round ends with (`result`), and on top of it what the person did while it ran: `before` is the
    /// list it began with, `live` the one held now.
    public static func withLiveChanges<Item: Identifiable & Equatable>(
        _ result: [Item], from before: [Item], live: [Item]
    ) -> [Item] {
        let old = Dictionary(before.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        let now = Dictionary(live.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        var merged = result.compactMap { item -> Item? in
            guard let was = old[item.id] else { return now[item.id] ?? item }
            guard let here = now[item.id] else { return nil }
            return here == was ? item : here
        }
        let kept = Set(merged.map(\.id))
        for here in live where !kept.contains(here.id) && old[here.id] != here {
            merged.insert(here, at: 0)
        }
        return merged
    }

    public var currentStatus: KaonaIdAccountStatus {
        let tok = token
        let lastTs = KaonaSharedConfig.sharedDefaults.double(forKey: "kaona_id_last_sync_ts")
        let connected = !(tok ?? "").isEmpty
        let choice = accountChoice
        let answer = connected ? choice.meetingsNotes : nil
        return KaonaIdAccountStatus(
            connected: connected,
            email: email,
            name: userName,
            lastSyncAt: lastTs > 0 ? Date(timeIntervalSince1970: lastTs) : nil,
            lastError: nil,
            pulledCount: KaonaSharedConfig.sharedDefaults.integer(forKey: "kaona_id_last_pulled"),
            pushedCount: KaonaSharedConfig.sharedDefaults.integer(forKey: "kaona_id_last_pushed"),
            syncsMeetingsNotes: answer == true,
            asksMeetingsNotes: connected && answer == nil && !KaonaNetworkGate.isStrictMode,
            syncsHistory: connected && choice.history,
            sessionEnded: isSessionEnded
        )
    }

    // MARK: - Queue Outgoing Mutations From iPhone
    public func enqueueMutation(kind: String, naturalKey: String, dataDict: [String: Any]?, deleted: Bool) {
        let mutation = Self.mutation(kind: kind, naturalKey: naturalKey, dataDict: dataDict, deleted: deleted)
        guard accountChoice.allows(kind) else {
            keepHere([mutation])
            return
        }
        enqueue([mutation])
    }

    private static func mutation(kind: String, naturalKey: String, dataDict: [String: Any]?, deleted: Bool) -> KaonaPendingCloudMutation {
        let payload = dataDict
            .flatMap { try? JSONSerialization.data(withJSONObject: $0, options: [.sortedKeys]) }
            .flatMap { String(data: $0, encoding: .utf8) }
        return KaonaPendingCloudMutation(
            kind: kind, itemId: keyId(naturalKey), jsonPayload: payload, deleted: deleted, atMs: KaonaSharedConfig.nextAccountDate()
        )
    }

    /// One change per item: the last one. The same change queued twice keeps its first date.
    private func enqueue(_ mutations: [KaonaPendingCloudMutation]) {
        guard !mutations.isEmpty else { return }
        changeQueue { queue in
            let already = Dictionary(queue.map { ("\($0.kind):\($0.itemId)", $0) }, uniquingKeysWith: { _, b in b })
            let new = mutations.filter { m in
                guard let q = already["\(m.kind):\(m.itemId)"] else { return true }
                return q.jsonPayload != m.jsonPayload || q.deleted != m.deleted
            }
            let replaced = Set(new.map { "\($0.kind):\($0.itemId)" })
            queue.removeAll { replaced.contains("\($0.kind):\($0.itemId)") }
            queue.append(contentsOf: new)
        }
    }

    // The account takes at most 500 items and 4 MB per request, and 256 KB per item.
    private static let maxItemsPerRequest = 500
    private static let maxBytesPerRequest = 3 * 1024 * 1024
    private static let maxBytesPerItem = 250 * 1024

    /// The next request: the deletions first, which make room on a full account. An item longer than the account
    /// takes stays in the queue without holding back the others.
    private static func nextRequest(_ queue: [KaonaPendingCloudMutation]) -> [KaonaPendingCloudMutation] {
        let deletions = queue.filter(\.deleted)
        guard deletions.isEmpty else { return Array(deletions.prefix(maxItemsPerRequest)) }
        var request: [KaonaPendingCloudMutation] = []
        var bytes = 0
        for m in queue {
            let size = m.jsonPayload?.utf8.count ?? 0
            guard size <= maxBytesPerItem else { continue }
            if !request.isEmpty && (request.count == maxItemsPerRequest || bytes + size > maxBytesPerRequest) { break }
            request.append(m)
            bytes += size
        }
        return request
    }

    /// Sends the queue, request after request, and takes out of it only what has left: a change made meanwhile
    /// leaves with the next one. `replacedHere`: the dates of the copies of the account a change made here replaces.
    private func sendQueue(bearer tok: String, replacedHere: [String: Int64]) async throws -> Int {
        var pushed = 0
        while true {
            // This session is still the one of the account that agreed, and the answer is still a yes.
            guard token == tok else {
                throw NSError(domain: "KaonaID", code: 401, userInfo: [NSLocalizedDescriptionKey: "Non connecté à ton Compte Kaolu."])
            }
            dropWhatIsNotAgreed()
            let request = Self.nextRequest(pendingMutations)
            if request.isEmpty { return pushed }
            let items = request.compactMap { m -> [String: Any]? in
                if m.deleted { return ["kind": m.kind, "id": m.itemId, "deleted": true, "at": m.atMs] }
                guard let data = m.jsonPayload.flatMap({ try? JSONSerialization.jsonObject(with: Data($0.utf8)) as? [String: Any] })
                else { return nil }
                // The account keeps the item sent last: after the copy it replaces.
                return ["kind": m.kind, "id": m.itemId, "data": data, "at": max(m.atMs, (replacedHere["\(m.kind):\(m.itemId)"] ?? 0) + 1)]
            }
            if !items.isEmpty {
                // Before it leaves: a change made while it travels, or right after, is dated after it.
                KaonaSharedConfig.noteAccountDate(items.compactMap { $0["at"] as? Int64 }.max() ?? 0)
                _ = try await requestJSON(method: "PUT", path: "/v1/me/speech", body: ["items": items], bearer: tok)
                pushed += items.count
            }
            changeQueue { $0.removeAll { request.contains($0) } }
        }
    }

    // MARK: - Auth Flow (Magic Code by Email)
    public func sendMagicCode(to rawEmail: String) async throws {
        let cleanEmail = rawEmail.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard cleanEmail.contains("@") else {
            throw NSError(domain: "KaonaID", code: 400, userInfo: [NSLocalizedDescriptionKey: "Adresse e-mail invalide."])
        }
        _ = try await requestJSON(method: "POST", path: "/v1/auth/magic-link", body: ["email": cleanEmail], bearer: nil)
    }

    public func verifyMagicCode(email rawEmail: String, code rawCode: String) async throws -> KaonaIdAccountStatus {
        let cleanEmail = rawEmail.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let cleanCode = rawCode.trimmingCharacters(in: .whitespacesAndNewlines)
        let deviceLabel = await MainActor.run { "Kaolu Voice · \(UIDevice.current.name) (iOS)" }

        let resp = try await requestJSON(
            method: "POST",
            path: "/v1/auth/magic-link/verify",
            body: [
                "email": cleanEmail,
                "code": cleanCode,
                "device": String(deviceLabel.prefix(120))
            ],
            bearer: nil
        )
        guard let newToken = resp["token"] as? String, !newToken.isEmpty else {
            throw NSError(domain: "KaonaID", code: 401, userInfo: [NSLocalizedDescriptionKey: "Code invalide ou expiré."])
        }

        let userObj = resp["user"] as? [String: Any]
        let newUid = userObj?["id"].map { "\($0)" } ?? cleanEmail
        if userId != newUid {
            KaonaSharedConfig.isKaonaAdminSession = false
            cursor = 0
            keyboardCursor = 0
            pendingMutations = []
        }

        token = newToken
        userId = newUid
        await refreshAdminFlag()
        email = (userObj?["email"] as? String) ?? cleanEmail
        userName = (userObj?["name"] as? String)
            ?? (userObj?["handle"] as? String)
            ?? cleanEmail.components(separatedBy: "@").first

        return currentStatus
    }

    /// Mirrors `isAdmin` of GET /v1/auth/me into the shared flag read by the app and the keyboard.
    /// Network error, or a keychain that can't be read: the last known value stays. Signed out, or refused
    /// session (401): the flag falls.
    public func refreshAdminFlag() async {
        let tok: String
        switch KaonaSharedConfig.readSharedKeychain(forKey: "kaona_id_token") {
        case .value(let text) where !text.isEmpty:
            tok = text
        case .unreadable:
            return
        case .value, .nothing:
            KaonaSharedConfig.isKaonaAdminSession = false
            return
        }
        do {
            let me = try await requestJSON(method: "GET", path: "/v1/auth/me", body: nil, bearer: tok)
            // An answer that isn't the account says nothing about it.
            guard !me.isEmpty else { return }
            KaonaSharedConfig.isKaonaAdminSession = (me["isAdmin"] as? Bool) == true
        } catch let error as NSError where error.domain == "KaonaID" && error.code == 401 {
            KaonaSharedConfig.isKaonaAdminSession = false
        } catch {
            // Offline or server unreachable: keep the last known value.
        }
    }

    public func logout() async {
        if let tok = token, !tok.isEmpty {
            _ = try? await requestJSON(method: "POST", path: "/v1/auth/logout", body: [:], bearer: tok)
        }
        // The address first: a token gone while the address stays is a session the account closed.
        email = nil
        token = nil
        KaonaSharedConfig.isKaonaAdminSession = false
        KaonaSharedConfig.sharedDefaults.removeObject(forKey: "kaona_id_last_sync_ts")
        KaonaSharedConfig.sharedDefaults.removeObject(forKey: "kaona_ipc_has_token")
        KaonaSharedConfig.sharedDefaults.removeObject(forKey: "kaona_ipc_authed_email")
        KaonaSharedConfig.postDarwinNotification(KaonaSharedConfig.darwinSettingsChanged)
    }

    /// « Delete my account » (App Store 5.1.1(v)) : kaona-api efface le Compte Kaolu
    /// et tout ce qu'il garde, pour toutes les applis Kaona (DELETE /v1/me, la route
    /// qu'utilise Kaolu Player). Puis cet iPhone oublie le compte : session, file
    /// d'envoi et curseurs de synchro. Les dictées gardées sur l'iPhone restent.
    /// En cas d'échec (réseau, 5xx…), rien n'est effacé ici et l'erreur remonte.
    ///
    /// Un 401 est à part : kaona-api refuse le jeton, soit parce que la session a expiré,
    /// soit parce qu'une demande précédente a bien supprimé le compte et que sa réponse
    /// s'est perdue. Les deux cas ne se distinguent pas. L'iPhone oublie alors le compte
    /// (rien de lui ne doit repartir ailleurs) et renvoie `.sessionEnded`, sans affirmer
    /// que le compte est supprimé.
    public enum AccountDeletionOutcome {
        case deleted
        case sessionEnded
    }

    public func deleteAccount() async throws -> AccountDeletionOutcome {
        guard let tok = token, !tok.isEmpty else {
            forgetAccountLocally()
            return .sessionEnded
        }
        do {
            _ = try await requestJSON(method: "DELETE", path: "/v1/me", body: nil, bearer: tok, session: slowSession)
        } catch let error as NSError where error.domain == "KaonaID" && error.code == 401 {
            forgetAccountLocally()
            return .sessionEnded
        }
        forgetAccountLocally()
        return .deleted
    }

    /// La suppression efface tout le compte en une transaction : plus de temps que les 12 s habituelles.
    private let slowSession: URLSession = {
        let cfg = URLSessionConfiguration.default
        cfg.timeoutIntervalForRequest = 30.0
        cfg.timeoutIntervalForResource = 40.0
        return URLSession(configuration: cfg)
    }()

    /// Le compte n'existe plus : rien de lui ne doit repartir vers un autre compte.
    /// Les clés Groq et Gemini de cet iPhone restent : elles ne viennent pas du compte, et l'alerte de
    /// suppression (account.delete_message) le dit.
    private func forgetAccountLocally() {
        pendingMutations = []
        KaonaSharedConfig.setSharedKeychainData(nil, forKey: "kaona_id_choice")
        KaonaSharedConfig.latestAccountDate = 0
        cursor = 0
        keyboardCursor = 0
        email = nil
        token = nil
        userName = nil
        userId = nil
        KaonaSharedConfig.isKaonaAdminSession = false
        for key in ["kaona_id_last_sync_ts", "kaona_id_last_pulled", "kaona_id_last_pushed",
                    "kaona_ipc_has_token", "kaona_ipc_authed_email"] {
            KaonaSharedConfig.sharedDefaults.removeObject(forKey: key)
        }
        KaonaSharedConfig.postDarwinNotification(KaonaSharedConfig.darwinSettingsChanged)
    }

    /// One-time local container bootstrap (used when pairing/provisioning an already-authenticated Kaolu Account session).
    /// Immediately deletes the bootstrap file from disk after importing into the shared Keychain group.
    @discardableResult
    public func ingestDeviceBootstrapIfPresent() -> Bool {
        guard let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first else {
            return false
        }
        let bootstrapURL = docs.appendingPathComponent("kaona_id_bootstrap.json")
        guard FileManager.default.fileExists(atPath: bootstrapURL.path) else {
            return false
        }
        defer {
            try? FileManager.default.removeItem(at: bootstrapURL)
        }
        guard let data = try? Data(contentsOf: bootstrapURL),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let bootToken = (json["token"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines),
              !bootToken.isEmpty,
              let bootEmail = (json["email"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased(),
              bootEmail.contains("@") else {
            return false
        }

        let bootUid = (json["user_id"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? bootEmail
        let bootName = (json["name"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
            ?? bootEmail.components(separatedBy: "@").first

        if userId != bootUid && !(userId ?? "").isEmpty {
            cursor = 0
            keyboardCursor = 0
            pendingMutations = []
        }
        self.token = bootToken
        self.userId = bootUid
        self.email = bootEmail
        self.userName = bootName
        return true
    }

    // MARK: - Bidirectional Incremental Sync (Pull + Push)
    public struct SyncOutcome {
        public let dictionary: [KaonaDictEntry]
        public let snippets: [KaonaSnippetEntry]
        public let styles: [KaonaSyncedStyleProfile]
        public let history: [KaonaHistoryEntry]
        public let notes: [KaonaNoteEntry]
        public let pulled: Int
        public let pushed: Int
        /// Why the changes of this phone have not all left: they wait in the queue. What was read is in the lists.
        public let sendError: Error?
    }

    private static func isActiveFlag(_ raw: Any?) -> Bool {
        guard let raw = raw else { return true }
        if let b = raw as? Bool { return b }
        if let i = raw as? Int { return i != 0 }
        if let n = raw as? NSNumber { return n.intValue != 0 }
        if let s = (raw as? String)?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() {
            if s == "0" || s == "false" || s == "no" { return false }
        }
        return true
    }

    private static func boolFlag(_ raw: Any?, default defaultVal: Bool) -> Bool {
        guard let raw = raw else { return defaultVal }
        if let b = raw as? Bool { return b }
        if let i = raw as? Int { return i != 0 }
        if let n = raw as? NSNumber { return n.intValue != 0 }
        if let s = (raw as? String)?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() {
            if s == "0" || s == "false" { return false }
            if s == "1" || s == "true" { return true }
        }
        return defaultVal
    }

    public func syncNow(
        currentDictionary: [KaonaDictEntry],
        currentSnippets: [KaonaSnippetEntry],
        currentStyles: [KaonaSyncedStyleProfile] = KaonaSharedConfig.syncedStyleProfiles,
        currentHistory: [KaonaHistoryEntry],
        currentNotes: [KaonaNoteEntry],
        useKeyboardCursor: Bool = false
    ) async throws -> SyncOutcome {
        guard let tok = token, !tok.isEmpty else {
            throw NSError(domain: "KaonaID", code: 401, userInfo: [NSLocalizedDescriptionKey: "Non connecté à ton Compte Kaolu."])
        }
        // Strict no-network mode: no sync at all, before anything is queued or marked as sent.
        try KaonaNetworkGate.ensureAllowed()

        // Administrator flag (Pokémon GO mode) refreshed from GET /v1/auth/me at each sync
        await refreshAdminFlag()

        // Ensure authenticated email is mirrored & refreshed
        if let existingEmail = email, !existingEmail.isEmpty {
            KaonaSharedConfig.sharedDefaults.set(existingEmail, forKey: "kaona_id_authed_email")
        } else if let meResp = try? await requestJSON(method: "GET", path: "/v1/auth/me", body: nil, bearer: tok) {
            let userDict = (meResp["user"] as? [String: Any]) ?? meResp
            if let fetchedEmail = userDict["email"] as? String, !fetchedEmail.isEmpty {
                self.email = fetchedEmail
            }
        }

        var dictList = currentDictionary
        var snipList = currentSnippets
        var styleList = currentStyles
        var histList = currentHistory
        var noteList = currentNotes

        // What this round may take from the account. The answer is read again before anything is sent.
        let choice = accountChoice
        // The dictations of this phone wait in the queue before anything else, when the person turned it on: the list
        // is cut at the latest ones, even without a connection.
        var dictations: [KaonaPendingCloudMutation] = []
        for idx in histList.indices where choice.allows("history") && histList[idx].device == "iPhone" && !histList[idx].syncedToCloud {
            let h = histList[idx]
            let rawVerbatim = (h.rawText?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false)
                ? h.rawText!.trimmingCharacters(in: .whitespacesAndNewlines)
                : h.text
            let wordCount = h.text.split(whereSeparator: { $0.isWhitespace }).count
            let histData: [String: Any] = [
                "id": h.id,
                "created_at": h.createdAtISO,
                "timestamp_ms": h.timestampMs,
                "raw_text": rawVerbatim,
                "polished_text": h.text,
                "mode": "hands_free",
                "llm_provider": h.engine,
                "llm_model": "ios",
                "app_name": "Kaolu Voice iOS",
                "window_title": "iPhone",
                "style_id": "default",
                "duration_sec": 0.0,
                "word_count": wordCount,
                "wpm": 0,
                "status": "ok"
            ]
            dictations.append(Self.mutation(kind: "history", naturalKey: h.id, dataDict: histData, deleted: false))
            histList[idx].syncedToCloud = true
        }
        enqueue(dictations)

        // Only the app holds the meetings, so only the app completes what was just turned on.
        let opened = useKeyboardCursor ? [] : choice.newlyOpened
        var changedHere = changesKeptHere
        let queuedBefore = pendingMutations
        for m in queuedBefore where !m.deleted { changedHere["\(m.kind):\(m.itemId)"] = Self.changeTime(m) }
        var upToDateOnAccount = Set<String>()
        // Copies of the account that a later change made here replaces, and when they were sent.
        var replacedHere: [String: Int64] = [:]

        var pulled = 0
        var cur = useKeyboardCursor ? keyboardCursor : cursor
        let didMigrateMemoryCorpus = KaonaSharedConfig.sharedDefaults.bool(forKey: "kaona_migrated_memory_v340")
        let didMigrateStylesAndConfs = KaonaSharedConfig.sharedDefaults.bool(forKey: "kaona_migrated_styles_v370")
        let didMigrateRawHist = KaonaSharedConfig.sharedDefaults.bool(forKey: "kaona_migrated_raw_hist_v371")
        if !useKeyboardCursor && (!didMigrateMemoryCorpus || !didMigrateStylesAndConfs || !didMigrateRawHist) {
            cur = 0
        }
        if !opened.isEmpty {
            cur = 0
        }

        var memoryBatch: [KaonaMemoryEntry] = []
        var memoryDeletedIds = Set<String>()
        #if KAONA_MAIN_APP
        var pulledConferences: [KaonaConferenceRecord] = []
        var deletedConferenceKeyIds = Set<String>()
        #endif

        // 1. Pull changes from Kaolu Account since cursor
        var safetyPages = 0
        var reachedEndOfStream = true
        while safetyPages < 200 {
            safetyPages += 1
            let page = try await requestJSON(method: "GET", path: "/v1/me/speech?since=\(cur)", body: nil, bearer: tok)
            if let items = page["items"] as? [[String: Any]] {
                KaonaSharedConfig.noteAccountDate(items.compactMap { ($0["at"] as? NSNumber)?.int64Value }.max() ?? 0)
                for item in items {
                    guard let kind = item["kind"] as? String, choice.allows(kind) else { continue }
                    let deleted = (item["deleted"] as? Bool) ?? false
                    let data = item["data"] as? [String: Any]
                    let itemId = (item["id"] as? String) ?? ""

                    if KaonaAccountChoice.meetingsNotesKinds.contains(kind) {
                        let key = "\(kind):\(itemId)"
                        let sentAt = (item["at"] as? NSNumber)?.int64Value ?? 0
                        // Not changed before the account's copy: this one stays, and is sent below. On the same date,
                        // what waits here was written after the copy already sent.
                        if let here = changedHere[key], here >= (deleted ? sentAt : Self.changeTime(data, at: sentAt)) {
                            replacedHere[key] = sentAt
                            continue
                        }
                        upToDateOnAccount.insert(key)
                    }

                    switch kind {
                    case "dictionary":
                        let word = ((data?["word"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                        let isActive = Self.isActiveFlag(data?["is_active"])
                        if deleted || !isActive {
                            dictList.removeAll { Self.keyId($0.word) == itemId || (!word.isEmpty && $0.word.caseInsensitiveCompare(word) == .orderedSame) }
                        } else if !word.isEmpty {
                            let repl = ((data?["replacement"] as? String) ?? word).trimmingCharacters(in: .whitespacesAndNewlines)
                            if let idx = dictList.firstIndex(where: { $0.word.caseInsensitiveCompare(word) == .orderedSame }) {
                                dictList[idx].word = word
                                dictList[idx].replacement = repl.isEmpty ? word : repl
                            } else {
                                dictList.insert(KaonaDictEntry(word: word, replacement: repl.isEmpty ? word : repl), at: 0)
                            }
                            pulled += 1
                        }

                    case "snippet":
                        let trig = ((data?["trigger_phrase"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                        let isActive = Self.isActiveFlag(data?["is_active"])
                        if deleted || !isActive {
                            snipList.removeAll { Self.keyId($0.trigger) == itemId || (!trig.isEmpty && $0.trigger.caseInsensitiveCompare(trig) == .orderedSame) }
                        } else if !trig.isEmpty {
                            let exp = ((data?["expansion"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                            guard !exp.isEmpty else { continue }
                            if let idx = snipList.firstIndex(where: { $0.trigger.caseInsensitiveCompare(trig) == .orderedSame }) {
                                snipList[idx].trigger = trig
                                snipList[idx].expansion = exp
                            } else {
                                snipList.insert(KaonaSnippetEntry(trigger: trig, expansion: exp), at: 0)
                            }
                            pulled += 1
                        }

                    case "style":
                        let sid = ((data?["id"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                        if deleted {
                            styleList.removeAll {
                                !$0.isBuiltin && (Self.keyId($0.id) == itemId || (!sid.isEmpty && $0.id == sid))
                            }
                        } else if let d = data, !sid.isEmpty {
                            let name = ((d["name"] as? String) ?? sid).trimmingCharacters(in: .whitespacesAndNewlines)
                            let desc = ((d["description"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                            let appPatterns = ((d["app_patterns"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                            let tonePrompt = ((d["tone_prompt"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                            let rawLang = ((d["language"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                            let cleanLang = (rawLang.lowercased() == "default" || rawLang.lowercased() == "auto") ? "" : rawLang
                            let defaultBuiltin = ["code", "chat", "email", "creative", "default"].contains(sid.lowercased())
                            let isBuiltin = Self.boolFlag(d["is_builtin"], default: defaultBuiltin)
                            // Skip unmodified desktop built-ins that already correspond to iOS native KaonaStyleProfile
                            // UNLESS the user customized their language lock or non-default tone on Desktop
                            if isBuiltin && cleanLang.isEmpty {
                                continue
                            }
                            let profile = KaonaSyncedStyleProfile(
                                id: sid,
                                name: name.isEmpty ? sid : name,
                                description: desc,
                                appPatterns: appPatterns,
                                tonePrompt: tonePrompt,
                                autoFormatLists: Self.boolFlag(d["auto_format_lists"], default: true),
                                preserveTechnicalTerms: Self.boolFlag(d["preserve_technical_terms"], default: true),
                                language: cleanLang,
                                isBuiltin: isBuiltin
                            )
                            if let idx = styleList.firstIndex(where: { $0.id == sid }) {
                                styleList[idx] = profile
                            } else {
                                styleList.append(profile)
                            }
                            pulled += 1
                        }

                    case "history":
                        let hid = (data?["id"] as? String) ?? ""
                        if deleted {
                            histList.removeAll { Self.keyId($0.id) == itemId || (!hid.isEmpty && $0.id == hid) }
                            if !hid.isEmpty { memoryDeletedIds.insert("hist_\(hid)") }
                        } else if let d = data {
                            let rawVal = ((d["raw_text"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                            let polished = ((d["polished_text"] as? String) ?? rawVal).trimmingCharacters(in: .whitespacesAndNewlines)
                            guard !polished.isEmpty else { continue }
                            let entryId = hid.isEmpty ? (itemId.isEmpty ? UUID().uuidString : itemId) : hid
                            let createdIso = (d["created_at"] as? String) ?? ISO8601DateFormatter().string(from: Date())
                            let tsMs: Int64 = (d["timestamp_ms"] as? Int64)
                                ?? Int64((d["timestamp_ms"] as? Int) ?? Int(Date().timeIntervalSince1970 * 1000))
                            let appName = (d["app_name"] as? String) ?? "Bureau"
                            let winTitle = ((d["window_title"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                            let isIOS = appName.lowercased().contains("ios") || appName.lowercased().contains("iphone")
                            let isMac = appName.lowercased().contains("mac")
                            let devLabel = isIOS ? "iPhone" : (isMac ? "Mac • \(appName)" : "PC • \(appName)")
                            let prov = (d["llm_provider"] as? String) ?? "Kaolu Voice"
                            let existingIdx = histList.firstIndex(where: { $0.id == entryId })
                                ?? histList.firstIndex(where: { $0.text == polished && abs($0.timestampMs - tsMs) < 5000 })
                            let preservedLocalRaw = existingIdx.flatMap { histList[$0].rawText }
                            let preservedLocalAudio = existingIdx.flatMap { histList[$0].audioFileName }
                            let resolvedRaw: String? = {
                                if !rawVal.isEmpty && rawVal != polished {
                                    return rawVal
                                }
                                if let localRaw = preservedLocalRaw, !localRaw.isEmpty {
                                    return localRaw
                                }
                                return rawVal.isEmpty ? nil : rawVal
                            }()
                            let entry = KaonaHistoryEntry(
                                id: entryId,
                                text: polished,
                                rawText: resolvedRaw,
                                audioFileName: preservedLocalAudio,
                                time: Self.shortTime(fromISO: createdIso),
                                createdAtISO: createdIso,
                                timestampMs: tsMs,
                                ms: existingIdx.map { histList[$0].ms } ?? 0,
                                engine: prov,
                                device: devLabel,
                                syncedToPC: true,
                                syncedToCloud: true
                            )
                            if let idx = existingIdx {
                                histList[idx] = entry
                            } else {
                                histList.append(entry)
                            }
                            memoryBatch.append(
                                KaonaMemoryEntry(
                                    id: "hist_\(entryId)",
                                    kind: "history",
                                    title: "",
                                    content: polished,
                                    device: isIOS ? "iPhone" : (isMac ? "Mac" : "PC"),
                                    appName: appName,
                                    windowTitle: winTitle,
                                    createdAtISO: createdIso,
                                    timestampMs: tsMs
                                )
                            )
                            pulled += 1
                        }

                    case "note":
                        let nid = (data?["id"] as? String) ?? ""
                        if deleted {
                            noteList.removeAll { Self.keyId($0.id) == itemId || (!nid.isEmpty && $0.id == nid) }
                            if !nid.isEmpty { memoryDeletedIds.insert("note_\(nid)") }
                        } else if let d = data {
                            let content = ((d["content"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                            let title = ((d["title"] as? String) ?? "Note vocale").trimmingCharacters(in: .whitespacesAndNewlines)
                            guard !content.isEmpty || !title.isEmpty else { continue }
                            let entryId = nid.isEmpty ? (itemId.isEmpty ? UUID().uuidString : itemId) : nid
                            let createdIso = (d["created_at"] as? String) ?? ISO8601DateFormatter().string(from: Date())
                            let updatedIso = (d["updated_at"] as? String) ?? createdIso
                            let tsMs: Int64 = (d["timestamp_ms"] as? Int64)
                                ?? Int64((d["timestamp_ms"] as? Int) ?? Int(Date().timeIntervalSince1970 * 1000))
                            let cleanTitle = title.isEmpty ? "Note vocale" : title
                            let note = KaonaNoteEntry(
                                id: entryId,
                                title: cleanTitle,
                                content: content,
                                createdAt: createdIso,
                                updatedAt: updatedIso,
                                timestampMs: tsMs
                            )
                            if let idx = noteList.firstIndex(where: { $0.id == entryId }) {
                                noteList[idx] = note
                            } else {
                                noteList.append(note)
                            }
                            memoryBatch.append(
                                KaonaMemoryEntry(
                                    id: "note_\(entryId)",
                                    kind: "note",
                                    title: cleanTitle,
                                    content: content,
                                    device: KaonaBrand.account,
                                    appName: "Notes",
                                    windowTitle: cleanTitle,
                                    createdAtISO: createdIso,
                                    timestampMs: tsMs
                                )
                            )
                            pulled += 1
                        }

                    case "conference":
                        let cid = (data?["id"] as? String) ?? ""
                        if deleted {
                            if !cid.isEmpty {
                                memoryDeletedIds.insert("conf_\(cid)")
                                #if KAONA_MAIN_APP
                                deletedConferenceKeyIds.insert(cid)
                                #endif
                            }
                            #if KAONA_MAIN_APP
                            if !itemId.isEmpty {
                                deletedConferenceKeyIds.insert(itemId)
                            }
                            #endif
                        } else if let d = data {
                            let title = ((d["title"] as? String) ?? "Réunion").trimmingCharacters(in: .whitespacesAndNewlines)
                            let hybridNotes = ((d["granola_summary"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                            let compacted = ((d["compacted_summary"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                            let humanNotes = ((d["human_notes"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                            let transcript = ((d["full_transcript"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                            let entryId = cid.isEmpty ? (itemId.isEmpty ? UUID().uuidString : itemId) : cid
                            let createdIso = (d["created_at"] as? String) ?? ISO8601DateFormatter().string(from: Date())
                            let tsMs: Int64 = (d["timestamp_ms"] as? Int64)
                                ?? Int64((d["timestamp_ms"] as? Int) ?? Int(Date().timeIntervalSince1970 * 1000))
                            #if KAONA_MAIN_APP
                            let durationSec = (d["duration_sec"] as? Double)
                                ?? Double((d["duration_sec"] as? Int) ?? 0)

                            if let decodedConf = KaonaConferenceManager.decodeCloudConferencePayload(
                                d,
                                fallbackId: entryId,
                                fallbackCreatedIso: createdIso,
                                fallbackDurationSec: durationSec
                            ) {
                                pulledConferences.append(decodedConf)
                            }
                            #endif

                            let combined = [hybridNotes, compacted, humanNotes, String(transcript.prefix(1800))]
                                .filter { !$0.isEmpty }
                                .joined(separator: "\n\n")
                            if !combined.isEmpty {
                                memoryBatch.append(
                                    KaonaMemoryEntry(
                                        id: "conf_\(entryId)",
                                        kind: "conference",
                                        title: title.isEmpty ? "Réunion" : title,
                                        content: combined,
                                        device: KaonaBrand.account,
                                        appName: "Réunion",
                                        windowTitle: title,
                                        createdAtISO: createdIso,
                                        timestampMs: tsMs
                                    )
                                )
                            }
                            pulled += 1
                        }

                    default:
                        break
                    }
                }
            }
            if let nowVal = page["now"] as? Int64 {
                cur = nowVal
            } else if let nowInt = page["now"] as? Int {
                cur = Int64(nowInt)
            }
            let hasMore = (page["more"] as? Bool) ?? false
            if !hasMore {
                reachedEndOfStream = true
                break
            } else {
                reachedEndOfStream = false
            }
        }
        if useKeyboardCursor {
            keyboardCursor = cur
        } else {
            cursor = cur
            if reachedEndOfStream {
                if !didMigrateMemoryCorpus {
                    KaonaSharedConfig.sharedDefaults.set(true, forKey: "kaona_migrated_memory_v340")
                }
                if !didMigrateStylesAndConfs {
                    KaonaSharedConfig.sharedDefaults.set(true, forKey: "kaona_migrated_styles_v370")
                }
                if !didMigrateRawHist {
                    KaonaSharedConfig.sharedDefaults.set(true, forKey: "kaona_migrated_raw_hist_v371")
                }
            }
        }
        if !memoryBatch.isEmpty || !memoryDeletedIds.isEmpty {
            let batchToCommit = memoryBatch
            let deletedToCommit = memoryDeletedIds
            await MainActor.run {
                KaonaMemoryEngine.shared.upsertBatch(batchToCommit, deletedIds: deletedToCommit)
            }
        }
        #if KAONA_MAIN_APP
        if !pulledConferences.isEmpty || !deletedConferenceKeyIds.isEmpty {
            // A meeting changed while the account was being read stays as it is here, and is sent below.
            let changedMeanwhile = Set(pendingMutations.filter { $0.kind == "conference" && !queuedBefore.contains($0) }.map(\.itemId))
            let confBatch = pulledConferences.filter { !changedMeanwhile.contains(Self.keyId($0.id)) }
            let confDel = deletedConferenceKeyIds.filter {
                !changedMeanwhile.contains($0) && !changedMeanwhile.contains(Self.keyId($0))
            }
            await MainActor.run {
                KaonaConferenceManager.shared.ingestSyncedConferencesFromCloud(
                    confBatch,
                    deletedIdsOrKeyIds: confDel
                )
            }
        }
        #endif

        // An older change waiting in the queue gives way to the account's copy taken above.
        let givenWay = queuedBefore.filter { !$0.deleted && upToDateOnAccount.contains("\($0.kind):\($0.itemId)") }
        changeQueue { $0.removeAll { givenWay.contains($0) } }

        // First complete round after a yes: what this phone holds and the account does not have goes there too
        // (dictations carry their own mark, below).
        if !opened.isDisjoint(with: KaonaAccountChoice.meetingsNotesKinds) && reachedEndOfStream {
            let known = upToDateOnAccount
            enqueue(noteList.filter { !known.contains("note:" + Self.keyId($0.id)) }.map { n in
                Self.mutation(
                    kind: "note",
                    naturalKey: n.id,
                    dataDict: [
                        "id": n.id,
                        "title": n.title,
                        "content": n.content,
                        "created_at": n.createdAt,
                        "updated_at": n.updatedAt,
                        "timestamp_ms": n.timestampMs
                    ],
                    deleted: false
                )
            })
            #if KAONA_MAIN_APP
            await MainActor.run {
                KaonaConferenceManager.shared.queueForCloud { !known.contains("conference:" + $0) }
            }
            #endif
        }
        // Same answers as when the round began: another one starts over.
        if !opened.isEmpty && reachedEndOfStream && accountChoice == choice {
            accountChoice.readFromStart.formUnion(opened)
            if !opened.isDisjoint(with: KaonaAccountChoice.meetingsNotesKinds) { changesKeptHere = [:] }
        }

        // Sort history & notes newest-first
        histList.sort { $0.timestampMs > $1.timestampMs }
        histList = Array(histList.prefix(100))
        noteList.sort { $0.timestampMs > $1.timestampMs }

        // 2. Send what waits here. What was read stays read when this fails, and the rest waits for the next round.
        var pushed = 0
        var sendError: Error?
        do {
            pushed = try await sendQueue(bearer: tok, replacedHere: replacedHere)
        } catch {
            guard token == tok else { throw error }
            sendError = error
        }
        // Then the older notes can leave the phone: the account has them, or they still wait here. Not before the
        // round that puts all of them in the queue: a yes given while this one ran starts with the next one.
        let waiting = Set(pendingMutations.filter { $0.kind == "note" && !$0.deleted }.map(\.itemId))
        let copied = accountChoice.allows("note") && !accountChoice.newlyOpened.contains("note")
        noteList = KaonaSyncRules.latest(noteList, room: 150, here: Set(currentNotes.map(\.id))) {
            !copied || waiting.contains(Self.keyId($0))
        }

        let nowTs = Date().timeIntervalSince1970
        if sendError == nil { KaonaSharedConfig.sharedDefaults.set(nowTs, forKey: "kaona_id_last_sync_ts") }
        KaonaSharedConfig.sharedDefaults.set(pulled, forKey: "kaona_id_last_pulled")
        KaonaSharedConfig.sharedDefaults.set(pushed, forKey: "kaona_id_last_pushed")

        if KaonaSharedConfig.isPokemonGoAuthorizedUser {
            await KaonaPogoSearchCatalog.syncLiveFromPogoSphereAPI()
        }

        return SyncOutcome(
            dictionary: dictList,
            snippets: snipList,
            styles: styleList,
            history: histList,
            notes: noteList,
            pulled: pulled,
            pushed: pushed,
            sendError: sendError
        )
    }

    /// Lightweight direct Kaolu Account sync callable from `KaonaSpeechKeyboard` so dictionary words,
    /// text replacements, custom styles, and `+ Dico` learned entries stay 100% synced
    /// with PC/Mac even when `KaonaSpeechApp` has not been opened in the foreground yet.
    @discardableResult
    public func syncFromKeyboardExtensionIfStale(minIntervalSeconds: TimeInterval = 35.0) async -> Bool {
        guard isAuthenticated else { return false }
        let hasPending = !pendingMutations.isEmpty
        let lastKbSync = Double(KaonaSharedConfig.getSharedKeychainString(forKey: "kaona_id_kb_last_sync_kc") ?? "0")
            ?? KaonaSharedConfig.sharedDefaults.double(forKey: "kaona_id_kb_last_sync_ts")
        if !hasPending && (Date().timeIntervalSince1970 - lastKbSync) < minIntervalSeconds {
            return false
        }

        guard tryAcquireExtensionSync() else {
            return false
        }
        defer {
            releaseExtensionSync()
        }

        let curDict = KaonaSharedConfig.customDictionary
        let curSnips = KaonaSharedConfig.customSnippets
        let curStyles = KaonaSharedConfig.syncedStyleProfiles
        let curHist = KaonaSharedConfig.savedHistory
        let curNotes = KaonaSharedConfig.savedNotes

        do {
            let outcome = try await syncNow(
                currentDictionary: curDict,
                currentSnippets: curSnips,
                currentStyles: curStyles,
                currentHistory: curHist,
                currentNotes: curNotes,
                useKeyboardCursor: true
            )
            let nowStr = String(format: "%.1f", Date().timeIntervalSince1970)
            KaonaSharedConfig.sharedDefaults.set(Date().timeIntervalSince1970, forKey: "kaona_id_kb_last_sync_ts")
            KaonaSharedConfig.setSharedKeychainString(nowStr, forKey: "kaona_id_kb_last_sync_kc")

            var changed = false
            if outcome.dictionary != curDict {
                KaonaSharedConfig.customDictionary = outcome.dictionary
                changed = true
            }
            if outcome.snippets != curSnips {
                KaonaSharedConfig.customSnippets = outcome.snippets
                changed = true
            }
            if outcome.styles != curStyles {
                KaonaSharedConfig.syncedStyleProfiles = outcome.styles
                changed = true
            }
            if outcome.history != curHist {
                KaonaSharedConfig.savedHistory = outcome.history
            }
            // A share or the app may have written notes meanwhile: the list is read again just before it is written.
            let liveNotes = KaonaSharedConfig.savedNotes
            let notes = Self.withLiveChanges(outcome.notes, from: curNotes, live: liveNotes)
            if notes != liveNotes {
                KaonaSharedConfig.savedNotes = notes
            }
            return changed
        } catch {
            return false
        }
    }

    private func requestJSON(method: String, path: String, body: [String: Any]?, bearer: String?, session: URLSession? = nil) async throws -> [String: Any] {
        let session = session ?? self.session
        guard !baseURL.isEmpty else {
            throw NSError(domain: "KaonaID", code: 503, userInfo: [NSLocalizedDescriptionKey: "Le Compte Kaolu n'est pas configuré dans cette version."])
        }
        guard let url = URL(string: baseURL + path) else {
            throw NSError(domain: "KaonaID", code: 400, userInfo: [NSLocalizedDescriptionKey: "URL invalide."])
        }
        var req = URLRequest(url: url)
        req.httpMethod = method
        if let bearer = bearer, !bearer.isEmpty {
            req.setValue("Bearer \(bearer)", forHTTPHeaderField: "Authorization")
        }
        if let body = body {
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        let (data, resp) = try await KaonaNetworkGate.data(for: req, session: session)
        let status = (resp as? HTTPURLResponse)?.statusCode ?? 0
        if status == 401 && bearer != nil {
            self.token = nil
            throw NSError(domain: "KaonaID", code: 401, userInfo: [NSLocalizedDescriptionKey: "Session Compte Kaolu expirée. Reconnecte-toi."])
        }
        let parsed = (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
        if status >= 400 {
            let errMsg = (parsed["error"] as? String) ?? (parsed["detail"] as? String) ?? "Erreur Compte Kaolu (\(status))"
            throw NSError(domain: "KaonaID", code: status, userInfo: [NSLocalizedDescriptionKey: errMsg])
        }
        return parsed
    }

    private static func shortTime(fromISO iso: String) -> String {
        let f1 = ISO8601DateFormatter()
        f1.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let d = f1.date(from: iso) ?? ISO8601DateFormatter().date(from: iso) {
            let df = DateFormatter()
            df.dateFormat = "HH:mm"
            return df.string(from: d)
        }
        if let tRange = iso.range(of: "T") {
            let sub = iso[tRange.upperBound...]
            if sub.count >= 5 { return String(sub.prefix(5)) }
        }
        return "Sync"
    }
}
