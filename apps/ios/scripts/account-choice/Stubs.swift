// What Shared/KaonaIdClient.swift needs around it, in memory: storage, models, and an account that answers
// like GET and PUT /v1/me/speech (the newest `at` wins, a deletion leaves a marker).
import Foundation

enum KaonaBrand {
    static let account = "Kaolu Account"
}

public struct KaonaDictEntry: Codable, Equatable {
    var word: String
    var replacement: String
}

public struct KaonaSnippetEntry: Codable, Equatable {
    var trigger: String
    var expansion: String
}

public struct KaonaSyncedStyleProfile: Codable, Equatable {
    var id: String
    var name: String
    var description: String
    var appPatterns: String
    var tonePrompt: String
    var autoFormatLists: Bool
    var preserveTechnicalTerms: Bool
    var language: String
    var isBuiltin: Bool
}

public struct KaonaHistoryEntry: Codable, Equatable {
    var id: String
    var text: String
    var rawText: String? = nil
    var audioFileName: String? = nil
    var time: String = ""
    var createdAtISO: String = "2026-01-05T10:00:00Z"
    var timestampMs: Int64 = 0
    var ms: Int = 0
    var engine: String = ""
    var device: String = "iPhone"
    var syncedToPC: Bool = false
    var syncedToCloud: Bool = false
}

public struct KaonaNoteEntry: Codable, Equatable, Identifiable {
    public var id: String
    var title: String
    var content: String
    var createdAt: String = "2026-01-05T10:00:00Z"
    var updatedAt: String = "2026-01-05T10:00:00Z"
    var timestampMs: Int64 = 0
}

struct KaonaMemoryEntry {
    var id: String
    var kind: String
    var title: String
    var content: String
    var device: String
    var appName: String
    var windowTitle: String
    var createdAtISO: String
    var timestampMs: Int64
}

@MainActor
final class KaonaMemoryEngine {
    static let shared = KaonaMemoryEngine()
    var ids: Set<String> = []
    func upsertBatch(_ batch: [KaonaMemoryEntry], deletedIds: Set<String>) {
        ids.formUnion(batch.map(\.id))
        ids.subtract(deletedIds)
    }
}

enum KaonaPogoSearchCatalog {
    static func syncLiveFromPogoSphereAPI() async {}
}

public enum KaonaSharedConfig {
    nonisolated(unsafe) static var keychain: [String: Data] = [:]
    nonisolated(unsafe) static let sharedDefaults = UserDefaults(suiteName: "kaona.account-choice.test")!
    static let kaonaApiBaseURL = "https://api.example.com"
    static let darwinSettingsChanged = "settings"
    static let hasV3Pairing = true
    static let isPokemonGoAuthorizedUser = false
    /// iOS refuses to read the keychain.
    nonisolated(unsafe) static var isKeychainLocked = false
    nonisolated(unsafe) static var isKaonaAdminSession = false
    nonisolated(unsafe) static var engineBaseURL = ""
    nonisolated(unsafe) static var tailscaleEngineBaseURL = ""
    nonisolated(unsafe) static var mobileEngineToken = ""
    nonisolated(unsafe) static var pairedPcName = ""
    nonisolated(unsafe) static var useHomePcWhenAvailable = false
    nonisolated(unsafe) static var geminiApiKey = ""
    nonisolated(unsafe) static var groqApiKey = ""
    nonisolated(unsafe) static var customDictionary: [KaonaDictEntry] = []
    nonisolated(unsafe) static var customSnippets: [KaonaSnippetEntry] = []
    nonisolated(unsafe) public static var syncedStyleProfiles: [KaonaSyncedStyleProfile] = []
    nonisolated(unsafe) static var savedHistory: [KaonaHistoryEntry] = []
    nonisolated(unsafe) static var fullNotes: [KaonaNoteEntry] = []
    /// As an extension reads and writes it: the latest notes only, the older ones stay after them.
    static var savedNotes: [KaonaNoteEntry] {
        get { Array(fullNotes.prefix(65)) }
        set { fullNotes = KaonaSyncRules.withOlder(newValue, view: savedNotes, full: fullNotes) }
    }

    static func postDarwinNotification(_ name: String) {}
    static func getSharedKeychainData(forKey key: String) -> Data? { isKeychainLocked ? nil : keychain[key] }
    static func setSharedKeychainData(_ data: Data?, forKey key: String) { keychain[key] = data }
    static func getSharedKeychainString(forKey key: String) -> String? {
        getSharedKeychainData(forKey: key).flatMap { String(data: $0, encoding: .utf8) }
    }
    static func readSharedKeychain(forKey key: String) -> KaonaStored {
        isKeychainLocked ? .unreadable : getSharedKeychainString(forKey: key).map(KaonaStored.value) ?? .nothing
    }
    static func setSharedKeychainString(_ value: String?, forKey key: String) {
        keychain[key] = value?.data(using: .utf8)
    }
}

struct KaonaConferenceRecord: Equatable {
    var id: String
    var title: String
    var updatedAt: String? = nil
}

@MainActor
final class KaonaConferenceManager {
    static let shared = KaonaConferenceManager()
    var conferences: [KaonaConferenceRecord] = []

    nonisolated static func decodeCloudConferencePayload(
        _ d: [String: Any], fallbackId: String, fallbackCreatedIso: String, fallbackDurationSec: Double
    ) -> KaonaConferenceRecord? {
        KaonaConferenceRecord(id: fallbackId, title: (d["title"] as? String) ?? "", updatedAt: d["updated_at"] as? String)
    }

    func ingestSyncedConferencesFromCloud(_ pulled: [KaonaConferenceRecord], deletedIdsOrKeyIds: Set<String>) {
        conferences.removeAll { deletedIdsOrKeyIds.contains($0.id) || deletedIdsOrKeyIds.contains(KaonaIdClient.keyId($0.id)) }
        for incoming in pulled {
            conferences.removeAll { $0.id == incoming.id }
            conferences.append(incoming)
        }
    }

    func queueForCloud(where needed: (String) -> Bool) {
        for c in conferences where needed(KaonaIdClient.keyId(c.id)) { enqueue(c) }
    }

    /// What the app does after a change in a meeting.
    func edit(_ id: String, title: String, updatedAt: String = ISO8601DateFormatter().string(from: Date())) {
        conferences.removeAll { $0.id == id }
        conferences.append(KaonaConferenceRecord(id: id, title: title, updatedAt: updatedAt))
        enqueue(conferences.last!)
    }

    private func enqueue(_ c: KaonaConferenceRecord) {
        var data: [String: Any] = ["id": c.id, "title": c.title]
        data["updated_at"] = c.updatedAt
        KaonaIdClient.shared.enqueueMutation(kind: "conference", naturalKey: c.id, dataDict: data, deleted: false)
    }

    func delete(_ id: String) {
        conferences.removeAll { $0.id == id }
        KaonaIdClient.shared.enqueueMutation(kind: "conference", naturalKey: id, dataDict: nil, deleted: true)
    }
}

/// The account, and the only network the client sees here.
enum KaonaNetworkGate {
    struct Row {
        var kind: String
        var id: String
        var data: [String: Any]?
        var at: Int64
        var deleted: Bool
        var saved: Int64
    }

    nonisolated(unsafe) static var isStrictMode = false
    nonisolated(unsafe) static var rows: [String: Row] = [:]
    nonisolated(unsafe) static var received: [[String: Any]] = []
    nonisolated(unsafe) static var clock: Int64 = 0
    /// How far the clock of the account is ahead of the one of this phone, in milliseconds.
    nonisolated(unsafe) static var ahead: Int64 = 0
    /// Error of every PUT /v1/me/speech, nil when the account takes them.
    nonisolated(unsafe) static var refusal: Int?
    /// The answer of GET /v1/auth/me, and its status (0: no network).
    nonisolated(unsafe) static var me: [String: Any] = [:]
    nonisolated(unsafe) static var meStatus = 200
    nonisolated(unsafe) static var requests = 0
    /// Every path the client asked for.
    nonisolated(unsafe) static var paths: Set<String> = []
    /// Runs once, after the next GET /v1/me/speech has been answered.
    nonisolated(unsafe) static var afterNextRead: (() -> Void)?
    /// Runs once, before the next PUT /v1/me/speech is answered.
    nonisolated(unsafe) static var duringNextWrite: (() -> Void)?

    static func ensureAllowed() throws {}

    static func reset() {
        rows = [:]
        received = []
        afterNextRead = nil
        duringNextWrite = nil
        ahead = 0
        refusal = nil
        me = [:]
        meStatus = 200
        requests = 0
        paths = []
    }

    static func now() -> Int64 { Int64(Date().timeIntervalSince1970 * 1000) + ahead }

    static func put(_ kind: String, _ id: String, _ data: [String: Any]?, at: Int64, deleted: Bool = false) {
        let key = "\(kind):\(id)"
        if let old = rows[key], old.at >= at { return }
        clock += 1
        rows[key] = Row(kind: kind, id: id, data: deleted ? nil : data, at: min(at, now() + 60_000), deleted: deleted, saved: clock)
    }

    static func data(for req: URLRequest, session: URLSession) async throws -> (Data, URLResponse) {
        let url = req.url!
        var body: [String: Any] = [:]
        var status = 200
        paths.insert(url.path)
        switch (req.httpMethod ?? "GET", url.path) {
        case ("GET", "/v1/me/speech"):
            let since = Int64(URLComponents(url: url, resolvingAgainstBaseURL: false)!.queryItems!.first!.value!)!
            let items = rows.values.filter { $0.saved > since }.sorted { $0.saved < $1.saved }.map { r -> [String: Any] in
                var it: [String: Any] = ["kind": r.kind, "id": r.id, "at": r.at, "deleted": r.deleted]
                if let d = r.data { it["data"] = d }
                return it
            }
            body = ["items": items, "now": clock, "more": false]
            defer { let run = afterNextRead; afterNextRead = nil; run?() }
        case ("PUT", "/v1/me/speech"):
            let sent = (try JSONSerialization.jsonObject(with: req.httpBody!) as! [String: Any])["items"] as! [[String: Any]]
            requests += 1
            let tooLong = try sent.contains { it in
                guard let d = it["data"] else { return false }
                return try JSONSerialization.data(withJSONObject: d).count > 256 * 1024
            }
            status = refusal ?? (sent.count > 500 || tooLong ? 400 : 200)
            for it in sent where status == 200 {
                received.append(it)
                put(it["kind"] as! String, it["id"] as! String, it["data"] as? [String: Any],
                    at: (it["at"] as! NSNumber).int64Value, deleted: (it["deleted"] as? Bool) ?? false)
            }
            let run = duringNextWrite
            duringNextWrite = nil
            run?()
        case ("GET", "/v1/auth/me"):
            if meStatus == 0 { throw URLError(.notConnectedToInternet) }
            body = me
            status = meStatus
        case ("GET", "/v1/me/speech/keys"):
            body = ["keys": ["gemini": "account-gemini", "groq": "account-groq"]]
        case ("POST", "/v1/auth/magic-link/verify"):
            let who = (try JSONSerialization.jsonObject(with: req.httpBody!) as! [String: Any])["email"] as! String
            body = ["token": "test-\(who)", "user": ["id": who, "email": who]]
        default:
            break
        }
        let resp = HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: nil)!
        return (try JSONSerialization.data(withJSONObject: body), resp)
    }
}
