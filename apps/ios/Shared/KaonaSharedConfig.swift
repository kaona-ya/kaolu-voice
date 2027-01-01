import CryptoKit
import Foundation
import Security
import os
#if KAONA_MAIN_APP
import AVFoundation
#endif
#if canImport(WidgetKit) && !os(watchOS)
import WidgetKit
#endif
#if canImport(Vision) && canImport(UIKit) && !os(watchOS)
import UIKit
import Vision
#endif

/// Names of the app and of its suite (same values as apps/desktop/electron/brand.json).
public enum KaonaBrand {
    public static let name = "Kaolu"
    public static let app = "Kaolu Voice"
    public static let suite = "Kaolu Suite"
    public static let signIn = "Kaolu ID"
    public static let account = "Kaolu Account"
    public static let accountFr = "Compte Kaolu"

    public static func accountName(_ lang: KaonaUILanguage) -> String {
        lang == .fr ? accountFr : account
    }
}

public struct KaonaHostAppTarget: Codable, Equatable, Identifiable, Sendable {
    public let id: String
    public let displayName: String
    public let urlScheme: String
    public let sfSymbol: String
    public let aliases: [String]

    public init(id: String, displayName: String, urlScheme: String, sfSymbol: String, aliases: [String] = []) {
        self.id = id
        self.displayName = displayName
        self.urlScheme = urlScheme
        self.sfSymbol = sfSymbol
        self.aliases = aliases
    }

    public var launchURL: URL? {
        URL(string: "\(urlScheme)://")
    }

    public static let catalog: [KaonaHostAppTarget] = [
        KaonaHostAppTarget(id: "discord", displayName: "Discord", urlScheme: "discord", sfSymbol: "bubble.left.and.bubble.right.fill", aliases: ["com.hammerandchisel.discord"]),
        KaonaHostAppTarget(id: "messages", displayName: "Messages", urlScheme: "sms", sfSymbol: "message.fill", aliases: ["imessage", "sms", "com.apple.mobilesms"]),
        KaonaHostAppTarget(id: "whatsapp", displayName: "WhatsApp", urlScheme: "whatsapp", sfSymbol: "phone.bubble.fill", aliases: ["whats app", "net.whatsapp.whatsapp"]),
        KaonaHostAppTarget(id: "claude", displayName: "Claude", urlScheme: "claude", sfSymbol: "sparkles", aliases: ["com.anthropic.claude"]),
        KaonaHostAppTarget(id: "telegram", displayName: "Telegram", urlScheme: "tg", sfSymbol: "paperplane.fill", aliases: ["tg", "ph.telegra.telegraph"]),
        KaonaHostAppTarget(id: "messenger", displayName: "Messenger", urlScheme: "fb-messenger", sfSymbol: "bolt.horizontal.circle.fill", aliases: ["facebook messenger", "com.facebook.messenger"]),
        KaonaHostAppTarget(id: "mail", displayName: "Mail", urlScheme: "message", sfSymbol: "envelope.fill", aliases: ["apple mail", "com.apple.mobilemail"]),
        KaonaHostAppTarget(id: "gmail", displayName: "Gmail", urlScheme: "googlegmail", sfSymbol: "envelope.badge.fill", aliases: ["google mail", "com.google.gmail"]),
        KaonaHostAppTarget(id: "outlook", displayName: "Outlook", urlScheme: "ms-outlook", sfSymbol: "tray.full.fill", aliases: ["microsoft outlook", "com.microsoft.office.outlook"]),
        KaonaHostAppTarget(id: "slack", displayName: "Slack", urlScheme: "slack", sfSymbol: "number", aliases: ["com.tinyspeck.chatlyio"]),
        KaonaHostAppTarget(id: "notion", displayName: "Notion", urlScheme: "notion", sfSymbol: "doc.text.fill", aliases: ["notion.id"]),
        KaonaHostAppTarget(id: "notes", displayName: "Notes", urlScheme: "mobilenotes", sfSymbol: "note.text", aliases: ["apple notes", "com.apple.mobilenotes"]),
        KaonaHostAppTarget(id: "chatgpt", displayName: "ChatGPT", urlScheme: "chatgpt", sfSymbol: "bubble.left.fill", aliases: ["chat gpt", "openai", "com.openai.chat"]),
        KaonaHostAppTarget(id: "instagram", displayName: "Instagram", urlScheme: "instagram", sfSymbol: "camera.fill", aliases: ["insta", "com.burbn.instagram"]),
        KaonaHostAppTarget(id: "chrome", displayName: "Chrome", urlScheme: "googlechrome", sfSymbol: "globe", aliases: ["google chrome", "com.google.chrome.ios"]),
        KaonaHostAppTarget(id: "firefox", displayName: "Firefox", urlScheme: "firefox", sfSymbol: "globe", aliases: ["org.mozilla.ios.firefox"]),
        KaonaHostAppTarget(id: "brave", displayName: "Brave", urlScheme: "brave", sfSymbol: "shield.lefthalf.filled", aliases: ["com.brave.ios.browser"]),
        KaonaHostAppTarget(id: "signal", displayName: "Signal", urlScheme: "sgnl", sfSymbol: "lock.circle.fill", aliases: ["org.whispersystems.signal"]),
        KaonaHostAppTarget(id: "twitter", displayName: "X (Twitter)", urlScheme: "twitter", sfSymbol: "at", aliases: ["x", "twitter", "com.atebits.tweetie2"]),
        KaonaHostAppTarget(id: "reddit", displayName: "Reddit", urlScheme: "reddit", sfSymbol: "bubble.middle.bottom.fill", aliases: ["com.reddit.reddit"]),
        KaonaHostAppTarget(id: "youtube", displayName: "YouTube", urlScheme: "youtube", sfSymbol: "play.rectangle.fill", aliases: ["com.google.ios.youtube"]),
        KaonaHostAppTarget(id: "twitch", displayName: "Twitch", urlScheme: "twitch", sfSymbol: "video.bubble.fill", aliases: ["tv.twitch"]),
        KaonaHostAppTarget(id: "linkedin", displayName: "LinkedIn", urlScheme: "linkedin", sfSymbol: "briefcase.fill", aliases: ["com.linkedin.linkedin"]),
        KaonaHostAppTarget(id: "tiktok", displayName: "TikTok", urlScheme: "snssdk1233", sfSymbol: "music.note", aliases: ["com.zhiliaoapp.musically"]),
        KaonaHostAppTarget(id: "snapchat", displayName: "Snapchat", urlScheme: "snapchat", sfSymbol: "camera.viewfinder", aliases: ["snap", "com.toyopagroup.picaboo"])
    ] + adminOnlyCatalog

    // App Store builds leave this entry out.
    #if KAONA_APP_STORE
    private static let adminOnlyCatalog: [KaonaHostAppTarget] = []
    #else
    private static let adminOnlyCatalog: [KaonaHostAppTarget] = [
        KaonaHostAppTarget(id: "pokemongo", displayName: "Pokémon GO", urlScheme: "pokemongo", sfSymbol: "circle.circle.fill", aliases: ["pokemon go", "pokémon go", "com.nianticlabs.pokemongo"])
    ]
    #endif

    public static func target(for rawInput: String) -> KaonaHostAppTarget? {
        let folded = rawInput
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .folding(options: [.caseInsensitive, .diacriticInsensitive], locale: .current)
            .lowercased()
        guard !folded.isEmpty else { return nil }
        if let exact = catalog.first(where: {
            $0.id == folded
                || $0.displayName.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: .current).lowercased() == folded
                || $0.aliases.contains(where: { $0.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: .current).lowercased() == folded })
        }) {
            return exact
        }
        return catalog.first(where: { item in
            let disp = item.displayName.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: .current).lowercased()
            return folded.contains(item.id) || disp.contains(folded) || item.aliases.contains(where: { folded.contains($0.lowercased()) })
        })
    }
}

public struct KaonaAutoLearnCandidate: Codable, Equatable {
    public let original: String
    public let corrected: String

    public init(original: String, corrected: String) {
        self.original = original
        self.corrected = corrected
    }
}

public struct KaonaDictEntry: Codable, Identifiable, Equatable {
    public var id: String
    public var word: String
    public var replacement: String

    public init(id: String = UUID().uuidString, word: String, replacement: String) {
        self.id = id
        self.word = word
        self.replacement = replacement
    }
}

public struct KaonaSnippetEntry: Codable, Identifiable, Equatable {
    public var id: String
    public var trigger: String
    public var expansion: String

    public init(id: String = UUID().uuidString, trigger: String, expansion: String) {
        self.id = id
        self.trigger = trigger
        self.expansion = expansion
    }
}

public struct KaonaNoteEntry: Codable, Identifiable, Equatable {
    public var id: String
    public var title: String
    public var content: String
    public var createdAt: String
    public var updatedAt: String
    public var timestampMs: Int64

    public init(
        id: String = UUID().uuidString,
        title: String,
        content: String,
        createdAt: String? = nil,
        updatedAt: String? = nil,
        timestampMs: Int64? = nil
    ) {
        let nowIso = ISO8601DateFormatter().string(from: Date())
        let nowMs = Int64(Date().timeIntervalSince1970 * 1000.0)
        self.id = id
        self.title = title
        self.content = content
        self.createdAt = createdAt ?? nowIso
        self.updatedAt = updatedAt ?? KaonaSharedConfig.changeDate()
        self.timestampMs = timestampMs ?? nowMs
    }
}

public struct KaonaHistoryEntry: Codable, Identifiable, Equatable {
    public var id: String
    public var text: String
    public var rawText: String?
    public var audioFileName: String?
    public var time: String
    public var createdAtISO: String
    public var timestampMs: Int64
    public var ms: Int
    public var engine: String
    public var device: String
    public var syncedToPC: Bool
    public var syncedToCloud: Bool

    public init(
        id: String = UUID().uuidString,
        text: String,
        rawText: String? = nil,
        audioFileName: String? = nil,
        time: String,
        createdAtISO: String? = nil,
        timestampMs: Int64? = nil,
        ms: Int,
        engine: String,
        device: String = "iPhone",
        syncedToPC: Bool = false,
        syncedToCloud: Bool = false
    ) {
        let now = Date()
        let cleanRaw = rawText?.trimmingCharacters(in: .whitespacesAndNewlines)
        let cleanAudio = audioFileName?.trimmingCharacters(in: .whitespacesAndNewlines)
        self.id = id
        self.text = text
        self.rawText = (cleanRaw?.isEmpty == false) ? cleanRaw : nil
        self.audioFileName = (cleanAudio?.isEmpty == false) ? cleanAudio : nil
        self.time = time
        self.createdAtISO = createdAtISO ?? ISO8601DateFormatter().string(from: now)
        self.timestampMs = timestampMs ?? Int64(now.timeIntervalSince1970 * 1000.0)
        self.ms = ms
        self.engine = engine
        self.device = device
        self.syncedToPC = syncedToPC
        self.syncedToCloud = syncedToCloud
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let now = Date()
        let decodedRaw = (try? c.decodeIfPresent(String.self, forKey: .rawText))?.trimmingCharacters(in: .whitespacesAndNewlines)
        let decodedAudio = (try? c.decodeIfPresent(String.self, forKey: .audioFileName))?.trimmingCharacters(in: .whitespacesAndNewlines)
        self.id = (try? c.decode(String.self, forKey: .id)) ?? UUID().uuidString
        self.text = (try? c.decode(String.self, forKey: .text)) ?? ""
        self.rawText = (decodedRaw?.isEmpty == false) ? decodedRaw : nil
        self.audioFileName = (decodedAudio?.isEmpty == false) ? decodedAudio : nil
        self.time = (try? c.decode(String.self, forKey: .time)) ?? ""
        self.createdAtISO = (try? c.decode(String.self, forKey: .createdAtISO)) ?? ISO8601DateFormatter().string(from: now)
        self.timestampMs = (try? c.decode(Int64.self, forKey: .timestampMs)) ?? Int64(now.timeIntervalSince1970 * 1000.0)
        self.ms = (try? c.decode(Int.self, forKey: .ms)) ?? 0
        self.engine = (try? c.decode(String.self, forKey: .engine)) ?? "Kaolu Voice"
        self.device = (try? c.decode(String.self, forKey: .device)) ?? "iPhone"
        self.syncedToPC = (try? c.decode(Bool.self, forKey: .syncedToPC)) ?? false
        self.syncedToCloud = (try? c.decode(Bool.self, forKey: .syncedToCloud)) ?? false
    }

    private static func lexicalWordTokens(_ input: String) -> [String] {
        let folded = input.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: .current)
        return folded
            .components(separatedBy: CharacterSet.alphanumerics.inverted)
            .filter { !$0.isEmpty }
    }

    /// True whenever the original verbatim voice transcript (`rawText`) differs in actual words from `text`
    /// (e.g. AI reformulation, snippet expansion, dictionary replacement, or truncation).
    public var hasDistinctRawText: Bool {
        guard let raw = rawText?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty else {
            return false
        }
        let cleanFinal = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard raw.caseInsensitiveCompare(cleanFinal) != .orderedSame else {
            return false
        }
        return Self.lexicalWordTokens(raw) != Self.lexicalWordTokens(cleanFinal)
    }
}

public enum KaonaStyleProfile: String, Codable, CaseIterable, Identifiable {
    case auto = "auto"
    case personal = "personal"
    case workEmail = "work_email"
    case formalVous = "formal_vous"
    case aiPrompt = "ai_prompt"
    case raw = "raw"

    public var id: String { rawValue }

    public var sfSymbol: String {
        switch self {
        case .auto: return "sparkles"
        case .personal: return "bubble.left.fill"
        case .workEmail: return "envelope.fill"
        case .formalVous: return "person.text.rectangle.fill"
        case .aiPrompt: return "terminal.fill"
        case .raw: return "waveform"
        }
    }

    public func shortTitle(for lang: KaonaUILanguage) -> String {
        switch self {
        case .auto:
            return "Auto"
        case .personal:
            return KaonaL10n.tr("style.personal", lang)
        case .workEmail:
            return KaonaL10n.tr("style.email", lang)
        case .formalVous:
            return KaonaL10n.tr("style.formal", lang)
        case .aiPrompt:
            return KaonaL10n.tr("style.prompt", lang)
        case .raw:
            return KaonaL10n.tr("style.raw", lang)
        }
    }

    public func subtitle(for lang: KaonaUILanguage) -> String {
        switch self {
        case .auto:
            return KaonaL10n.tr("style.auto_hint", lang)
        case .personal:
            return KaonaL10n.tr("style.personal_hint", lang)
        case .workEmail:
            return KaonaL10n.tr("style.email_hint", lang)
        case .formalVous:
            return KaonaL10n.tr("style.formal_hint", lang)
        case .aiPrompt:
            return KaonaL10n.tr("style.prompt_hint", lang)
        case .raw:
            return KaonaL10n.tr("style.raw_hint", lang)
        }
    }

    public var llmInstruction: String? {
        switch self {
        case .auto, .personal, .raw:
            return nil
        case .workEmail:
            return "Format and lightly polish the dictated text as a clear, natural, professional email or work message (keep the exact same language, facts, names, and intent; split into clean short paragraphs if needed; never invent a subject line or fake signature unless spoken)."
        case .formalVous:
            return "Rewrite the dictated text into a polite, courteous, well-written register using 'vous' (vouvoiement) if in French (or polite formal register in the spoken language), preserving 100% of the meaning, names, and facts without adding filler."
        case .aiPrompt:
            return "Clean and structure the dictated text as a crisp, unambiguous technical instruction / AI coding prompt (preserve every technical term, identifier, file name, and requirement accurately; use bullet points only when listing multiple distinct requirements)."
        }
    }
}

public struct KaonaSyncedStyleProfile: Codable, Identifiable, Equatable {
    public var id: String
    public var name: String
    public var description: String
    public var appPatterns: String
    public var tonePrompt: String
    public var autoFormatLists: Bool
    public var preserveTechnicalTerms: Bool
    public var language: String
    public var isBuiltin: Bool

    public init(
        id: String = UUID().uuidString,
        name: String,
        description: String = "",
        appPatterns: String = "",
        tonePrompt: String = "",
        autoFormatLists: Bool = true,
        preserveTechnicalTerms: Bool = true,
        language: String = "",
        isBuiltin: Bool = false
    ) {
        self.id = id
        self.name = name
        self.description = description
        self.appPatterns = appPatterns
        self.tonePrompt = tonePrompt
        self.autoFormatLists = autoFormatLists
        self.preserveTechnicalTerms = preserveTechnicalTerms
        self.language = language
        self.isBuiltin = isBuiltin
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.id = (try? c.decode(String.self, forKey: .id)) ?? UUID().uuidString
        self.name = (try? c.decode(String.self, forKey: .name)) ?? "Style"
        self.description = (try? c.decode(String.self, forKey: .description)) ?? ""
        self.appPatterns = (try? c.decode(String.self, forKey: .appPatterns)) ?? ""
        self.tonePrompt = (try? c.decode(String.self, forKey: .tonePrompt)) ?? ""
        self.autoFormatLists = (try? c.decode(Bool.self, forKey: .autoFormatLists)) ?? true
        self.preserveTechnicalTerms = (try? c.decode(Bool.self, forKey: .preserveTechnicalTerms)) ?? true
        self.language = (try? c.decode(String.self, forKey: .language)) ?? ""
        self.isBuiltin = (try? c.decode(Bool.self, forKey: .isBuiltin)) ?? false
    }

    public var normalizedLanguageCode: String? {
        let trimmed = language.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !trimmed.isEmpty, trimmed != "auto", trimmed != "default" else { return nil }
        return trimmed
    }
}

public struct KaonaPendingVoiceEditRequest: Codable, Equatable {
    public let id: String
    public let targetText: String
    public let conversationContext: String
    public let timestamp: TimeInterval

    public init(
        id: String = UUID().uuidString,
        targetText: String,
        conversationContext: String = "",
        timestamp: TimeInterval = Date().timeIntervalSince1970
    ) {
        self.id = id
        self.targetText = targetText
        self.conversationContext = conversationContext
        self.timestamp = timestamp
    }
}

public struct KaonaKeyboardSettings: Codable, Equatable {
    public var hapticFeedbackEnabled: Bool
    public var hapticStrength: String
    public var autoCorrectEnabled: Bool
    public var autoCapitalizeEnabled: Bool
    public var doubleSpacePeriodEnabled: Bool
    public var showPredictionsBar: Bool
    public var spaceTrackpadEnabled: Bool
    public var swipeToTypeEnabled: Bool
    public var smartReplyBarEnabled: Bool
    public var bilingualKeyboardEnabled: Bool
    public var noiseGateEnabled: Bool
    public var inputNoiseGateDb: Double
    public var whisperBoostEnabled: Bool
    public var heyKaonaEnabled: Bool
    public var heyKaonaHandsFreeStandby: Bool
    public var continuityMicEnabled: Bool
    public var continuityHandsFreeVAD: Bool
    public var preferredLocalModelId: String
    public var standbyTimeoutMinutes: Int
    public var backgroundMicKeepWarmEnabled: Bool
    public var showStandbyInDynamicIsland: Bool
    public var autoReturnShortcutEnabled: Bool
    public var autoReturnShortcutName: String
    public var useBluetoothMicHFP: Bool
    public var textReplacementsEnabled: Bool
    public var pokemonGoModeEnabled: Bool
    public var alwaysShowPogoButtonInKeyboard: Bool
    public var defaultStyleProfile: KaonaStyleProfile
    public var selectedCustomStyleId: String
    public var liveFieldStreamingDictation: Bool
    public var ecoMobileDataAutoFlushEnabled: Bool
    public var timeMachineWindowSeconds: Int
    public var timeMachineWalkDurationMinutes: Int
    public var keyboardThemeMode: String
    public var preferredReturnAppId: String
    public var contextualGrammarEnabled: Bool
    public var smartClipboardEnabled: Bool

    public init(
        hapticFeedbackEnabled: Bool = true,
        hapticStrength: String = "light",
        autoCorrectEnabled: Bool = true,
        autoCapitalizeEnabled: Bool = true,
        doubleSpacePeriodEnabled: Bool = true,
        showPredictionsBar: Bool = true,
        spaceTrackpadEnabled: Bool = true,
        swipeToTypeEnabled: Bool = false,
        smartReplyBarEnabled: Bool = true,
        bilingualKeyboardEnabled: Bool = true,
        noiseGateEnabled: Bool = true,
        inputNoiseGateDb: Double = -45.0,
        whisperBoostEnabled: Bool = false,
        heyKaonaEnabled: Bool = true,
        heyKaonaHandsFreeStandby: Bool = false,
        continuityMicEnabled: Bool = false,
        continuityHandsFreeVAD: Bool = false,
        preferredLocalModelId: String = "apple_ane",
        standbyTimeoutMinutes: Int = 15,
        backgroundMicKeepWarmEnabled: Bool = true,
        showStandbyInDynamicIsland: Bool = false,
        autoReturnShortcutEnabled: Bool = false,
        autoReturnShortcutName: String = "Kaona Return",
        useBluetoothMicHFP: Bool = false,
        textReplacementsEnabled: Bool = true,
        pokemonGoModeEnabled: Bool = true,
        alwaysShowPogoButtonInKeyboard: Bool = true,
        defaultStyleProfile: KaonaStyleProfile = .auto,
        selectedCustomStyleId: String = "",
        liveFieldStreamingDictation: Bool = true,
        ecoMobileDataAutoFlushEnabled: Bool = true,
        timeMachineWindowSeconds: Int = 30,
        timeMachineWalkDurationMinutes: Int = 30,
        keyboardThemeMode: String = "auto",
        preferredReturnAppId: String = "",
        contextualGrammarEnabled: Bool = true,
        smartClipboardEnabled: Bool = true
    ) {
        self.hapticFeedbackEnabled = hapticFeedbackEnabled
        self.hapticStrength = hapticStrength
        self.autoCorrectEnabled = autoCorrectEnabled
        self.autoCapitalizeEnabled = autoCapitalizeEnabled
        self.doubleSpacePeriodEnabled = doubleSpacePeriodEnabled
        self.showPredictionsBar = showPredictionsBar
        self.spaceTrackpadEnabled = spaceTrackpadEnabled
        self.swipeToTypeEnabled = swipeToTypeEnabled
        self.smartReplyBarEnabled = smartReplyBarEnabled
        self.bilingualKeyboardEnabled = bilingualKeyboardEnabled
        self.noiseGateEnabled = noiseGateEnabled
        self.inputNoiseGateDb = inputNoiseGateDb
        self.whisperBoostEnabled = whisperBoostEnabled
        self.heyKaonaEnabled = heyKaonaEnabled
        self.heyKaonaHandsFreeStandby = heyKaonaHandsFreeStandby
        self.continuityMicEnabled = continuityMicEnabled
        self.continuityHandsFreeVAD = continuityHandsFreeVAD
        self.preferredLocalModelId = preferredLocalModelId
        self.standbyTimeoutMinutes = standbyTimeoutMinutes
        self.backgroundMicKeepWarmEnabled = backgroundMicKeepWarmEnabled
        self.showStandbyInDynamicIsland = showStandbyInDynamicIsland
        self.autoReturnShortcutEnabled = autoReturnShortcutEnabled
        self.autoReturnShortcutName = autoReturnShortcutName
        self.useBluetoothMicHFP = useBluetoothMicHFP
        self.textReplacementsEnabled = textReplacementsEnabled
        self.pokemonGoModeEnabled = pokemonGoModeEnabled
        self.alwaysShowPogoButtonInKeyboard = alwaysShowPogoButtonInKeyboard
        self.defaultStyleProfile = defaultStyleProfile
        self.selectedCustomStyleId = selectedCustomStyleId
        self.liveFieldStreamingDictation = liveFieldStreamingDictation
        self.ecoMobileDataAutoFlushEnabled = ecoMobileDataAutoFlushEnabled
        self.timeMachineWindowSeconds = timeMachineWindowSeconds
        self.timeMachineWalkDurationMinutes = timeMachineWalkDurationMinutes
        self.keyboardThemeMode = keyboardThemeMode
        self.preferredReturnAppId = preferredReturnAppId
        self.contextualGrammarEnabled = contextualGrammarEnabled
        self.smartClipboardEnabled = smartClipboardEnabled
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.hapticFeedbackEnabled = (try? c.decode(Bool.self, forKey: .hapticFeedbackEnabled)) ?? true
        self.hapticStrength = (try? c.decode(String.self, forKey: .hapticStrength)) ?? "light"
        self.autoCorrectEnabled = (try? c.decode(Bool.self, forKey: .autoCorrectEnabled)) ?? true
        self.autoCapitalizeEnabled = (try? c.decode(Bool.self, forKey: .autoCapitalizeEnabled)) ?? true
        self.doubleSpacePeriodEnabled = (try? c.decode(Bool.self, forKey: .doubleSpacePeriodEnabled)) ?? true
        self.showPredictionsBar = (try? c.decode(Bool.self, forKey: .showPredictionsBar)) ?? true
        self.spaceTrackpadEnabled = (try? c.decode(Bool.self, forKey: .spaceTrackpadEnabled)) ?? true
        self.swipeToTypeEnabled = (try? c.decode(Bool.self, forKey: .swipeToTypeEnabled)) ?? false
        self.smartReplyBarEnabled = (try? c.decode(Bool.self, forKey: .smartReplyBarEnabled)) ?? true
        self.bilingualKeyboardEnabled = (try? c.decode(Bool.self, forKey: .bilingualKeyboardEnabled)) ?? true
        self.noiseGateEnabled = (try? c.decode(Bool.self, forKey: .noiseGateEnabled)) ?? true
        self.inputNoiseGateDb = (try? c.decode(Double.self, forKey: .inputNoiseGateDb)) ?? -45.0
        self.whisperBoostEnabled = (try? c.decode(Bool.self, forKey: .whisperBoostEnabled)) ?? false
        self.heyKaonaEnabled = (try? c.decode(Bool.self, forKey: .heyKaonaEnabled)) ?? true
        self.heyKaonaHandsFreeStandby = (try? c.decode(Bool.self, forKey: .heyKaonaHandsFreeStandby)) ?? false
        self.continuityMicEnabled = (try? c.decode(Bool.self, forKey: .continuityMicEnabled)) ?? false
        self.continuityHandsFreeVAD = (try? c.decode(Bool.self, forKey: .continuityHandsFreeVAD)) ?? false
        self.preferredLocalModelId = (try? c.decode(String.self, forKey: .preferredLocalModelId)) ?? "apple_ane"
        self.standbyTimeoutMinutes = (try? c.decode(Int.self, forKey: .standbyTimeoutMinutes)) ?? 15
        self.backgroundMicKeepWarmEnabled = (try? c.decode(Bool.self, forKey: .backgroundMicKeepWarmEnabled)) ?? true
        self.showStandbyInDynamicIsland = (try? c.decode(Bool.self, forKey: .showStandbyInDynamicIsland)) ?? false
        self.autoReturnShortcutEnabled = (try? c.decode(Bool.self, forKey: .autoReturnShortcutEnabled)) ?? false
        self.autoReturnShortcutName = (try? c.decode(String.self, forKey: .autoReturnShortcutName)) ?? "Kaona Return"
        self.useBluetoothMicHFP = (try? c.decode(Bool.self, forKey: .useBluetoothMicHFP)) ?? false
        self.textReplacementsEnabled = (try? c.decode(Bool.self, forKey: .textReplacementsEnabled)) ?? true
        self.pokemonGoModeEnabled = (try? c.decode(Bool.self, forKey: .pokemonGoModeEnabled)) ?? true
        self.alwaysShowPogoButtonInKeyboard = (try? c.decode(Bool.self, forKey: .alwaysShowPogoButtonInKeyboard)) ?? true
        self.defaultStyleProfile = (try? c.decode(KaonaStyleProfile.self, forKey: .defaultStyleProfile)) ?? .auto
        self.selectedCustomStyleId = (try? c.decode(String.self, forKey: .selectedCustomStyleId)) ?? ""
        self.liveFieldStreamingDictation = (try? c.decode(Bool.self, forKey: .liveFieldStreamingDictation)) ?? true
        self.ecoMobileDataAutoFlushEnabled = (try? c.decode(Bool.self, forKey: .ecoMobileDataAutoFlushEnabled)) ?? true
        self.timeMachineWindowSeconds = (try? c.decode(Int.self, forKey: .timeMachineWindowSeconds)) ?? 30
        self.timeMachineWalkDurationMinutes = (try? c.decode(Int.self, forKey: .timeMachineWalkDurationMinutes)) ?? 30
        self.keyboardThemeMode = (try? c.decode(String.self, forKey: .keyboardThemeMode)) ?? "auto"
        self.preferredReturnAppId = (try? c.decode(String.self, forKey: .preferredReturnAppId)) ?? ""
        self.contextualGrammarEnabled = (try? c.decode(Bool.self, forKey: .contextualGrammarEnabled)) ?? true
        self.smartClipboardEnabled = (try? c.decode(Bool.self, forKey: .smartClipboardEnabled)) ?? true
    }
}

public struct KaonaPendingRtxUpgradeItem: Codable, Equatable, Identifiable {
    public var id: String
    public var noteId: String
    public var audioFileName: String
    public var createdAt: TimeInterval
    public var language: String

    public init(
        id: String = UUID().uuidString,
        noteId: String,
        audioFileName: String,
        createdAt: TimeInterval = Date().timeIntervalSince1970,
        language: String = "fr+en"
    ) {
        self.id = id
        self.noteId = noteId
        self.audioFileName = audioFileName
        self.createdAt = createdAt
        self.language = language
    }
}

public struct KaonaPendingInjection: Codable, Equatable {
    public let id: String
    public let text: String
    public let timestamp: TimeInterval
    public let isReplaceField: Bool
    public let badgeLabel: String?
    /// The number of the dictation these words come from.
    public let dictation: String?
    /// Said in a password field.
    public let isPrivate: Bool
    /// What was heard live: a keyboard that started again since finds its words in the field with it. Never for a
    /// password field.
    public let live: String?

    public init(
        id: String = UUID().uuidString,
        text: String,
        timestamp: TimeInterval = Date().timeIntervalSince1970,
        isReplaceField: Bool = false,
        badgeLabel: String? = nil,
        dictation: String? = nil,
        isPrivate: Bool = false,
        live: String? = nil
    ) {
        self.id = id
        self.text = text
        self.timestamp = timestamp
        self.isReplaceField = isReplaceField
        self.badgeLabel = badgeLabel
        self.dictation = dictation
        self.isPrivate = isPrivate
        self.live = isPrivate ? nil : live
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.id = (try? c.decode(String.self, forKey: .id)) ?? UUID().uuidString
        self.text = (try? c.decode(String.self, forKey: .text)) ?? ""
        self.timestamp = (try? c.decode(TimeInterval.self, forKey: .timestamp)) ?? Date().timeIntervalSince1970
        self.isReplaceField = (try? c.decode(Bool.self, forKey: .isReplaceField)) ?? false
        self.badgeLabel = try? c.decodeIfPresent(String.self, forKey: .badgeLabel)
        self.dictation = try? c.decodeIfPresent(String.self, forKey: .dictation)
        self.isPrivate = (try? c.decode(Bool.self, forKey: .isPrivate)) ?? false
        self.live = try? c.decodeIfPresent(String.self, forKey: .live)
    }
}

public enum KaonaBugCategory: String, CaseIterable, Identifiable {
    case bug = "bug"
    case crash = "crash"
    case ui = "ui"
    case performance = "performance"
    case other = "other"

    public var id: String { rawValue }
}

// MARK: - Addresses of the online services
//
// Read from the target's Info.plist (KaonaApiHost, KaonaRelayHost), filled at build time from
// Config/Kaona.xcconfig and the git-ignored Config/Kaona.local.xcconfig. The repository holds none.
// A missing or invalid host is "": the feature that needs it is off, nothing is sent.
public enum KaonaServices {
    /// Kaolu Account server (`https://host`), or "".
    public static let apiBase = origin(host: Bundle.main.object(forInfoDictionaryKey: "KaonaApiHost") as? String)
    /// Bug-report relay (`https://host`), or "".
    public static let relayBase = origin(host: Bundle.main.object(forInfoDictionaryKey: "KaonaRelayHost") as? String)
    /// Public site (`https://host`) that serves the privacy policy, or "".
    public static let siteBase = origin(host: Bundle.main.object(forInfoDictionaryKey: "KaonaSiteHost") as? String)
    /// Kaolu Voice privacy policy, or nil when the build has no site.
    public static var privacyPolicyURL: URL? {
        siteBase.isEmpty ? nil : URL(string: siteBase + "/privacy/kaona-flow")
    }

    /// `https://host` for a plain host name (letters, digits, dots, hyphens, at least one dot), else "".
    public static func origin(host raw: String?) -> String {
        let host = (raw ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard host.range(of: #"^[a-z0-9.-]+\.[a-z0-9-]+$"#, options: .regularExpression) != nil else { return "" }
        return "https://" + host
    }
}

public enum KaonaBugReportClient {
    /// The relay's bug-report endpoint, or nil when the build has no relay.
    public static var relayEndpoint: URL? {
        KaonaServices.relayBase.isEmpty ? nil : URL(string: KaonaServices.relayBase + "/api/kaona-os/bug-report")
    }

    public static func submit(
        category: KaonaBugCategory,
        message: String,
        contact: String,
        locale: String,
        version: String = "3.10.1",
        diagnostics: [String: String] = [:]
    ) async throws {
        let trimmedMsg = message.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmedMsg.count >= 8 else {
            throw NSError(domain: "KaonaBugReport", code: 400, userInfo: [NSLocalizedDescriptionKey: "Message too short (min 8 chars)."])
        }
        guard let endpoint = relayEndpoint else {
            throw NSError(domain: "KaonaBugReport", code: 503, userInfo: [NSLocalizedDescriptionKey: "Bug reports are not configured in this build."])
        }
        var req = URLRequest(url: endpoint)
        req.httpMethod = "POST"
        req.timeoutInterval = 10.0
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")

        let payload: [String: Any] = [
            "app": "kaona-flow",
            "version": version,
            "platform": "ios",
            "locale": locale,
            "category": category.rawValue,
            "message": String(trimmedMsg.prefix(2000)),
            "contact": String(contact.trimmingCharacters(in: .whitespacesAndNewlines).prefix(160)),
            "diagnostics": diagnostics
        ]
        req.httpBody = try JSONSerialization.data(withJSONObject: payload)
        let (_, resp) = try await KaonaNetworkGate.data(for: req)
        guard let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode) else {
            throw NSError(domain: "KaonaBugReport", code: 502, userInfo: [NSLocalizedDescriptionKey: "Relay unavailable."])
        }
    }
}

public enum KaonaSharedConfig {
    /// The date of a change, to the millisecond: it tells which copy of a note or of a meeting is the newer one.
    public static func changeDate(_ date: Date = Date()) -> String {
        let format = ISO8601DateFormatter()
        format.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return format.string(from: date)
    }

    public static let appGroupId = "group.fr.lucasmoreau.kaonaspeech"
    public static let keychainService = "fr.lucasmoreau.kaonaspeech.shared"
    /// Kaolu Account server of the build, or "" (Kaolu Account is then off).
    public static var kaonaApiBaseURL: String { KaonaServices.apiBase }

    public static let darwinToggleRecord    = "fr.lucasmoreau.kaonaspeech.toggleRecording"
    public static let darwinStartRecord     = "fr.lucasmoreau.kaonaspeech.startRecording"
    public static let darwinStopRecord      = "fr.lucasmoreau.kaonaspeech.stopRecording"
    public static let darwinCancelRecord    = "fr.lucasmoreau.kaonaspeech.cancelRecording"
    public static let darwinRetryRecord     = "fr.lucasmoreau.kaonaspeech.retryRecording"
    public static let darwinVoiceNoteStart  = "fr.lucasmoreau.kaonaspeech.startVoiceNote"
    public static let darwinStandbySleep    = "fr.lucasmoreau.kaonaspeech.standbySleep"
    public static let darwinStateChanged    = "fr.lucasmoreau.kaonaspeech.stateChanged"
    public static let darwinTextReady          = "fr.lucasmoreau.kaonaspeech.textReady"
    public static let darwinSettingsChanged    = "fr.lucasmoreau.kaonaspeech.settingsChanged"
    public static let darwinNotesChanged       = "fr.lucasmoreau.kaonaspeech.notesChanged"
    public static let darwinLivePartialUpdated = "fr.lucasmoreau.kaonaspeech.livePartial"
    public static let darwinTimeMachineCapture = "fr.lucasmoreau.kaonaspeech.captureTimeMachine"
    public static let darwinKeyboardCloses     = "fr.lucasmoreau.kaonaspeech.keyboardCloses"
    public static let darwinKeyboardOpens      = "fr.lucasmoreau.kaonaspeech.keyboardOpens"

    public static let defaultLanURL        = ""
    public static let fallbackTailscaleURL = ""

    public static var sharedDefaults: UserDefaults {
        UserDefaults(suiteName: appGroupId) ?? .standard
    }

    public static func reloadWidgetsIfAvailable() {
        #if canImport(WidgetKit) && !os(watchOS)
        if #available(iOS 14.0, *) {
            WidgetCenter.shared.reloadAllTimelines()
        }
        #endif
    }

    // Core vocabulary biased into Apple's Neural Engine (SFSpeechRecognitionRequest.contextualStrings)
    // Only the Kaona app names and generic terms: each user's own words come from
    // their dictionary (speechContextualVocabulary adds them first).
    public static let builtInContextualVocabulary: [String] = [
        "Kaolu", "Kaona", "Kaonaya", "Kaolu Voice", "Kaolu Suite", "Kaolu Lab", "Kaolu Sample", "Kaolu Cam", "Kaolu Player",
        "Kaolu Files", "Kaolu Capture", "Kaolu Ring", "Kaolu ID",
        "Dynamic Island", "AZERTY", "QWERTY"
    ]

    public static var speechContextualVocabulary: [String] {
        var list = builtInContextualVocabulary
        for entry in customDictionary {
            let target = entry.replacement.isEmpty ? entry.word : entry.replacement
            if !target.isEmpty && !list.contains(target) {
                list.insert(target, at: 0)
            }
        }
        return Array(list.prefix(90))
    }

    // MARK: - Shared Keychain Bridge (Works across App, Keyboard, Widgets & Share Extension via Team ID P5XGV7D886)
    public static let sharedKeychainAccessGroup = "P5XGV7D886.fr.lucasmoreau.kaonaspeech.shared"

    public static func setSharedKeychainData(_ data: Data?, forKey key: String) {
        let baseQuery: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: keychainService,
            kSecAttrAccount as String: key
        ]
        var sharedQuery = baseQuery
        sharedQuery[kSecAttrAccessGroup as String] = sharedKeychainAccessGroup
        if let data = data, !data.isEmpty {
            // Changed in place: the other processes never find it missing.
            let change: [String: Any] = [
                kSecValueData as String: data,
                kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlock
            ]
            if SecItemUpdate(sharedQuery as CFDictionary, change as CFDictionary) == errSecSuccess { return }
        }
        SecItemDelete(sharedQuery as CFDictionary)
        SecItemDelete(baseQuery as CFDictionary)

        guard let data = data, !data.isEmpty else { return }

        var addShared = sharedQuery
        addShared[kSecValueData as String] = data
        addShared[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
        let sharedStatus = SecItemAdd(addShared as CFDictionary, nil)
        if sharedStatus != errSecSuccess {
            // Fallback for unsigned Simulator builds lacking `keychain-access-groups` entitlement (`-34018`)
            var addFallback = baseQuery
            addFallback[kSecValueData as String] = data
            addFallback[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
            SecItemAdd(addFallback as CFDictionary, nil)
        }
    }

    public static func getSharedKeychainData(forKey key: String) -> Data? {
        var sharedQuery: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: keychainService,
            kSecAttrAccount as String: key,
            kSecAttrAccessGroup as String: sharedKeychainAccessGroup,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne
        ]
        var sharedResult: AnyObject?
        let sharedStatus = SecItemCopyMatching(sharedQuery as CFDictionary, &sharedResult)
        if sharedStatus == errSecSuccess, let data = sharedResult as? Data {
            return data
        }

        // Seamless auto-migration from legacy per-process Keychain into `P5XGV7D886.fr.lucasmoreau.kaonaspeech.shared`
        let legacyQuery: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: keychainService,
            kSecAttrAccount as String: key,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne
        ]
        var legacyResult: AnyObject?
        let legacyStatus = SecItemCopyMatching(legacyQuery as CFDictionary, &legacyResult)
        guard legacyStatus == errSecSuccess, let legacyData = legacyResult as? Data else {
            return nil
        }
        // An extension reaches items of its own that the app could not clear: those written before go too.
        if sharedStatus == errSecItemNotFound,
           let clearedAt = keychainWriteDate(forKey: previousInstallationClearedKey, in: sharedKeychainAccessGroup),
           let writtenAt = keychainWriteDate(forKey: key), writtenAt < clearedAt {
            setSharedKeychainData(nil, forKey: key)
            return nil
        }

        sharedQuery.removeValue(forKey: kSecReturnData as String)
        sharedQuery.removeValue(forKey: kSecMatchLimit as String)
        sharedQuery[kSecValueData as String] = legacyData
        sharedQuery[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
        if SecItemAdd(sharedQuery as CFDictionary, nil) == errSecSuccess {
            let deleteLegacy: [String: Any] = [
                kSecClass as String: kSecClassGenericPassword,
                kSecAttrService as String: keychainService,
                kSecAttrAccount as String: key
            ]
            SecItemDelete(deleteLegacy as CFDictionary)
        }
        return legacyData
    }

    public static func setSharedKeychainString(_ value: String?, forKey key: String) {
        guard let value = value, !value.isEmpty else {
            setSharedKeychainData(nil, forKey: key)
            return
        }
        setSharedKeychainData(value.data(using: .utf8), forKey: key)
    }

    public static func getSharedKeychainString(forKey key: String) -> String? {
        guard let data = getSharedKeychainData(forKey: key) else { return nil }
        return String(data: data, encoding: .utf8)
    }

    /// Same as `getSharedKeychainString`, which doesn't tell an item that isn't there from one that can't be read.
    public static func readSharedKeychain(forKey key: String) -> KaonaStored {
        if let text = getSharedKeychainString(forKey: key) { return .value(text) }
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: keychainService,
            kSecAttrAccount as String: key,
            kSecMatchLimit as String: kSecMatchLimitOne
        ]
        return SecItemCopyMatching(query as CFDictionary, nil) == errSecItemNotFound ? .nothing : .unreadable
    }

    private static func keychainWriteDate(forKey key: String, in accessGroup: String? = nil) -> Date? {
        var query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: keychainService,
            kSecAttrAccount as String: key,
            kSecReturnAttributes as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne
        ]
        query[kSecAttrAccessGroup as String] = accessGroup
        var result: AnyObject?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess else { return nil }
        return (result as? [String: Any])?[kSecAttrModificationDate as String] as? Date
    }

    /// Whether the app or one of its extensions wrote in the keychain since `date`; nil when it cannot be read.
    public static func isKeychainWritten(since date: Date) -> Bool? {
        let everything: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: keychainService,
            kSecReturnAttributes as String: true,
            kSecMatchLimit as String: kSecMatchLimitAll
        ]
        var result: AnyObject?
        switch SecItemCopyMatching(everything as CFDictionary, &result) {
        case errSecItemNotFound:
            return false
        case errSecSuccess:
            guard let items = result as? [[String: Any]] else { return nil }
            return items.contains { ($0[kSecAttrModificationDate as String] as? Date ?? .distantFuture) >= date }
        default:
            return nil
        }
    }

    private static let previousInstallationClearedKey = "kaona_previous_installation_cleared"

    /// Forgets all that the app and its extensions keep in the keychain. Called by KaonaInstallMark alone.
    public static func forgetPreviousInstallation() {
        let everything: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: keychainService
        ]
        SecItemDelete(everything as CFDictionary)
        setSharedKeychainString("1", forKey: previousInstallationClearedKey)
        postDarwinNotification(darwinSettingsChanged)
        reloadWidgetsIfAvailable()
    }

    // MARK: - Local Loopback IPC Security Token
    public static let localIpcTokenKeychainKey = "kaona_local_ipc_token_v1"

    public static func getOrCreateLocalIpcToken() -> String {
        if let existing = getSharedKeychainString(forKey: localIpcTokenKeychainKey), !existing.isEmpty {
            return existing
        }
        var bytes = [UInt8](repeating: 0, count: 32)
        _ = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
        let token = bytes.map { String(format: "%02x", $0) }.joined()
        setSharedKeychainString(token, forKey: localIpcTokenKeychainKey)
        return token
    }

    public static func getLocalIpcToken() -> String? {
        return getSharedKeychainString(forKey: localIpcTokenKeychainKey)
    }

    public static func configureLocalIPCRequest(_ req: inout URLRequest) {
        let token = getLocalIpcToken() ?? getOrCreateLocalIpcToken()
        req.setValue(token, forHTTPHeaderField: "X-Kaona-IPC-Token")
    }

    /// The headers are there, and all the body that they announce.
    public static func isWholeIPCRequest(_ received: Data) -> Bool {
        guard let end = received.range(of: Data("\r\n\r\n".utf8)) else { return false }
        let length = String(decoding: received[..<end.lowerBound], as: UTF8.self)
            .components(separatedBy: "\r\n")
            .first { $0.lowercased().hasPrefix("content-length:") }
            .flatMap { Int($0.dropFirst(15).trimmingCharacters(in: .whitespaces)) } ?? 0
        return received.distance(from: end.upperBound, to: received.endIndex) >= length
    }

    // MARK: - Cross-Process Keyboard Preferences
    public static var keyboardSettings: KaonaKeyboardSettings {
        get {
            var resolved: KaonaKeyboardSettings? = nil
            if let data = getSharedKeychainData(forKey: "kaona_kb_settings_v1"),
               let decoded = try? JSONDecoder().decode(KaonaKeyboardSettings.self, from: data) {
                resolved = decoded
            } else if let data = sharedDefaults.data(forKey: "kaona_kb_settings_v1"),
                      let decoded = try? JSONDecoder().decode(KaonaKeyboardSettings.self, from: data) {
                resolved = decoded
            }
            if var settings = resolved {
                #if KAONA_MAIN_APP
                // One-time v3.2.3 migration tracked in Shared Keychain so extension cold launches NEVER clobber user settings!
                if getSharedKeychainString(forKey: "kaona_migrated_hifi_v323_kc") != "1"
                    && !sharedDefaults.bool(forKey: "kaona_migrated_hifi_v323") {
                    sharedDefaults.set(true, forKey: "kaona_migrated_hifi_v323")
                    sharedDefaults.set(true, forKey: "kaona_migrated_eco_v322")
                    setSharedKeychainString("1", forKey: "kaona_migrated_hifi_v323_kc")
                    var changed = false
                    if settings.standbyTimeoutMinutes == 0 || settings.standbyTimeoutMinutes == 10 || settings.standbyTimeoutMinutes == 15 {
                        settings.standbyTimeoutMinutes = 1
                        changed = true
                    }
                    if settings.showStandbyInDynamicIsland {
                        settings.showStandbyInDynamicIsland = false
                        changed = true
                    }
                    if changed, let migratedData = try? JSONEncoder().encode(settings) {
                        sharedDefaults.set(migratedData, forKey: "kaona_kb_settings_v1")
                        setSharedKeychainData(migratedData, forKey: "kaona_kb_settings_v1")
                    }
                } else if getSharedKeychainString(forKey: "kaona_migrated_hifi_v323_kc") != "1" {
                    setSharedKeychainString("1", forKey: "kaona_migrated_hifi_v323_kc")
                }
                // One-time v3.7.3 migration: extend 1-min mic standby to 15 min so active Discord/chat sessions stay 100% zero-switch!
                if getSharedKeychainString(forKey: "kaona_migrated_standby15_v373_kc") != "1" {
                    setSharedKeychainString("1", forKey: "kaona_migrated_standby15_v373_kc")
                    if settings.standbyTimeoutMinutes == 1 {
                        settings.standbyTimeoutMinutes = 15
                        if let migratedData = try? JSONEncoder().encode(settings) {
                            sharedDefaults.set(migratedData, forKey: "kaona_kb_settings_v1")
                            setSharedKeychainData(migratedData, forKey: "kaona_kb_settings_v1")
                        }
                    }
                }
                // One-time v3.8.0 migration: clear accidentally pinned Messages cold-start return app & stale lastReturnedHostAppId
                if getSharedKeychainString(forKey: "kaona_migrated_autoreturn_v380_kc") != "1" {
                    setSharedKeychainString("1", forKey: "kaona_migrated_autoreturn_v380_kc")
                    clearTrackedForegroundHostApp()
                    if settings.preferredReturnAppId.lowercased() == "messages" {
                        settings.preferredReturnAppId = ""
                        if let migratedData = try? JSONEncoder().encode(settings) {
                            sharedDefaults.set(migratedData, forKey: "kaona_kb_settings_v1")
                            setSharedKeychainData(migratedData, forKey: "kaona_kb_settings_v1")
                        }
                    }
                }
                // One-time v3.10.1 (build 43) migration: back to the 15-minute standby. The keyboard now dictates
                // by itself when the app isn't running, so the unlimited standby v3.10.1 (build 39) had forced
                // (microphone powered around the clock) is no longer needed. Unlimited stays available in Settings.
                if getSharedKeychainString(forKey: "kaona_migrated_standby15_v3101b43_kc") != "1" {
                    setSharedKeychainString("1", forKey: "kaona_migrated_standby15_v3101b43_kc")
                    if settings.standbyTimeoutMinutes == 0 {
                        settings.standbyTimeoutMinutes = 15
                        if let migratedData = try? JSONEncoder().encode(settings) {
                            sharedDefaults.set(migratedData, forKey: "kaona_kb_settings_v1")
                            setSharedKeychainData(migratedData, forKey: "kaona_kb_settings_v1")
                        }
                    }
                }
                #endif
                return settings
            }
            #if KAONA_MAIN_APP
            sharedDefaults.set(true, forKey: "kaona_migrated_hifi_v323")
            sharedDefaults.set(true, forKey: "kaona_migrated_eco_v322")
            setSharedKeychainString("1", forKey: "kaona_migrated_hifi_v323_kc")
            setSharedKeychainString("1", forKey: "kaona_migrated_standby15_v373_kc")
            setSharedKeychainString("1", forKey: "kaona_migrated_autoreturn_v380_kc")
            #endif
            return KaonaKeyboardSettings()
        }
        set {
            sharedDefaults.set(true, forKey: "kaona_migrated_hifi_v323")
            sharedDefaults.set(true, forKey: "kaona_migrated_eco_v322")
            setSharedKeychainString("1", forKey: "kaona_migrated_hifi_v323_kc")
            setSharedKeychainString("1", forKey: "kaona_migrated_standby15_v373_kc")
            setSharedKeychainString("1", forKey: "kaona_migrated_autoreturn_v380_kc")
            if let data = try? JSONEncoder().encode(newValue) {
                sharedDefaults.set(data, forKey: "kaona_kb_settings_v1")
                setSharedKeychainData(data, forKey: "kaona_kb_settings_v1")
                postDarwinNotification(darwinSettingsChanged)
            }
        }
    }

    // MARK: - Persistent Custom Dictionary, Snippets, Notes & History (Mirrored to Keychain for Extensions)
    public static let defaultDictionary: [KaonaDictEntry] = [
        KaonaDictEntry(word: "Kaonaya", replacement: "Kaonaya"),
        KaonaDictEntry(word: "Kaonaia", replacement: "Kaonaya"),
        KaonaDictEntry(word: "Kona Speech", replacement: "Kaolu Voice"),
        KaonaDictEntry(word: "Kaona Flow", replacement: "Kaolu Voice")
    ]

    private static func encodeBoundedKeychainSlice<T: Encodable>(
        _ items: [T],
        maxItems: Int,
        maxBytes: Int = 45_000
    ) -> Data? {
        var limit = min(items.count, maxItems)
        while limit > 0 {
            let slice = Array(items.prefix(limit))
            if let data = try? JSONEncoder().encode(slice), data.count <= maxBytes {
                return data
            }
            limit /= 2
        }
        return try? JSONEncoder().encode([T]())
    }

    public static var customDictionary: [KaonaDictEntry] {
        get {
            // Shared Keychain (`kaona_custom_dict_kc`) is ALWAYS the authoritative cross-process source
            // so edits, deletions, and clears in `KaonaSpeechApp` propagate 100% to `KaonaSpeechKeyboard`!
            var loaded: [KaonaDictEntry]? = nil
            var loadedFromKeychain = false
            if let kcData = getSharedKeychainData(forKey: "kaona_custom_dict_kc"),
               let kcItems = try? JSONDecoder().decode([KaonaDictEntry].self, from: kcData) {
                loaded = kcItems
                loadedFromKeychain = true
            } else if let data = sharedDefaults.data(forKey: "kaona_custom_dict"),
                      let items = try? JSONDecoder().decode([KaonaDictEntry].self, from: data) {
                loaded = items
            }
            if var items = loaded {
                #if KAONA_MAIN_APP
                if getSharedKeychainString(forKey: "kaona_migrated_dict_v331_kc") != "1"
                    && !sharedDefaults.bool(forKey: "kaona_migrated_dict_v331") {
                    sharedDefaults.set(true, forKey: "kaona_migrated_dict_v331")
                    setSharedKeychainString("1", forKey: "kaona_migrated_dict_v331_kc")
                    var changed = false
                    for seed in defaultDictionary {
                        if !items.contains(where: { $0.word.caseInsensitiveCompare(seed.word) == .orderedSame }) {
                            items.append(seed)
                            changed = true
                        }
                    }
                    if changed, let encoded = try? JSONEncoder().encode(items) {
                        sharedDefaults.set(encoded, forKey: "kaona_custom_dict")
                        if let kcData = encodeBoundedKeychainSlice(items, maxItems: 600) {
                            setSharedKeychainData(kcData, forKey: "kaona_custom_dict_kc")
                        }
                    }
                } else if !loadedFromKeychain {
                    setSharedKeychainString("1", forKey: "kaona_migrated_dict_v331_kc")
                    if let kcData = encodeBoundedKeychainSlice(items, maxItems: 600) {
                        setSharedKeychainData(kcData, forKey: "kaona_custom_dict_kc")
                    }
                }
                if getSharedKeychainString(forKey: "kaona_migrated_kaonaya_v373_kc") != "1" {
                    setSharedKeychainString("1", forKey: "kaona_migrated_kaonaya_v373_kc")
                    var addedKaonaya = false
                    for seed in [
                        KaonaDictEntry(word: "Kaonaya", replacement: "Kaonaya"),
                        KaonaDictEntry(word: "Kaonaia", replacement: "Kaonaya")
                    ] {
                        if !items.contains(where: { $0.word.caseInsensitiveCompare(seed.word) == .orderedSame }) {
                            items.insert(seed, at: 0)
                            addedKaonaya = true
                        }
                    }
                    if addedKaonaya, let encoded = try? JSONEncoder().encode(items) {
                        sharedDefaults.set(encoded, forKey: "kaona_custom_dict")
                        if let kcData = encodeBoundedKeychainSlice(items, maxItems: 600) {
                            setSharedKeychainData(kcData, forKey: "kaona_custom_dict_kc")
                        }
                    }
                }
                #endif
                return items
            }
            #if KAONA_MAIN_APP
            sharedDefaults.set(true, forKey: "kaona_migrated_dict_v331")
            setSharedKeychainString("1", forKey: "kaona_migrated_dict_v331_kc")
            #endif
            return defaultDictionary
        }
        set {
            sharedDefaults.set(true, forKey: "kaona_migrated_dict_v331")
            setSharedKeychainString("1", forKey: "kaona_migrated_dict_v331_kc")
            if let data = try? JSONEncoder().encode(newValue) {
                sharedDefaults.set(data, forKey: "kaona_custom_dict")
                if let kcData = encodeBoundedKeychainSlice(newValue, maxItems: 600) {
                    setSharedKeychainData(kcData, forKey: "kaona_custom_dict_kc")
                }
                postDarwinNotification(darwinSettingsChanged)
            }
        }
    }

    public static let defaultSnippets: [KaonaSnippetEntry] = []

    public static var customSnippets: [KaonaSnippetEntry] {
        get {
            if let kcData = getSharedKeychainData(forKey: "kaona_custom_snippets_kc"),
               let kcItems = try? JSONDecoder().decode([KaonaSnippetEntry].self, from: kcData) {
                return kcItems
            }
            if let data = sharedDefaults.data(forKey: "kaona_custom_snippets"),
               let items = try? JSONDecoder().decode([KaonaSnippetEntry].self, from: data) {
                #if KAONA_MAIN_APP
                if let kcData = encodeBoundedKeychainSlice(items, maxItems: 200) {
                    setSharedKeychainData(kcData, forKey: "kaona_custom_snippets_kc")
                }
                #endif
                return items
            }
            return defaultSnippets
        }
        set {
            if let data = try? JSONEncoder().encode(newValue) {
                sharedDefaults.set(data, forKey: "kaona_custom_snippets")
                if let kcData = encodeBoundedKeychainSlice(newValue, maxItems: 200) {
                    setSharedKeychainData(kcData, forKey: "kaona_custom_snippets_kc")
                }
                postDarwinNotification(darwinSettingsChanged)
            }
        }
    }

    public static var syncedStyleProfiles: [KaonaSyncedStyleProfile] {
        get {
            if let kcData = getSharedKeychainData(forKey: "kaona_synced_styles_kc"),
               let kcItems = try? JSONDecoder().decode([KaonaSyncedStyleProfile].self, from: kcData) {
                return kcItems
            }
            if let data = sharedDefaults.data(forKey: "kaona_synced_styles_v1"),
               let items = try? JSONDecoder().decode([KaonaSyncedStyleProfile].self, from: data) {
                #if KAONA_MAIN_APP
                if let kcData = encodeBoundedKeychainSlice(items, maxItems: 80) {
                    setSharedKeychainData(kcData, forKey: "kaona_synced_styles_kc")
                }
                #endif
                return items
            }
            return []
        }
        set {
            if let data = try? JSONEncoder().encode(newValue) {
                sharedDefaults.set(data, forKey: "kaona_synced_styles_v1")
                if let kcData = encodeBoundedKeychainSlice(newValue, maxItems: 80) {
                    setSharedKeychainData(kcData, forKey: "kaona_synced_styles_kc")
                }
                postDarwinNotification(darwinSettingsChanged)
            }
        }
    }

    // MARK: - Synced Apple iOS Keyboard Text Replacements (`UIInputViewController.requestSupplementaryLexicon`)
    public static var syncedAppleTextReplacements: [KaonaSnippetEntry] {
        get {
            if let data = getSharedKeychainData(forKey: "kaona_apple_lexicon_repl_kc"),
               let items = try? JSONDecoder().decode([KaonaSnippetEntry].self, from: data) {
                return items
            }
            if let data = sharedDefaults.data(forKey: "kaona_apple_lexicon_repl"),
               let items = try? JSONDecoder().decode([KaonaSnippetEntry].self, from: data) {
                return items
            }
            return []
        }
        set {
            let trimmed = Array(newValue.prefix(200))
            if trimmed == syncedAppleTextReplacements {
                return
            }
            if let data = try? JSONEncoder().encode(trimmed) {
                sharedDefaults.set(data, forKey: "kaona_apple_lexicon_repl")
                setSharedKeychainData(data, forKey: "kaona_apple_lexicon_repl_kc")
                postDarwinNotification(darwinSettingsChanged)
            }
        }
    }

    // MARK: - Pokémon GO Mode: Kaona administrator only, with a user-chosen PogoSphere profile
    private static let kaonaAdminFlagKey = "kaona_id_is_admin"
    private static let knownAdminSession = OSAllocatedUnfairLock(initialState: false)

    /// `isAdmin` of kaona-api's GET /v1/auth/me for the signed-in Kaolu Account session, mirrored by the app
    /// into the shared keychain and App Group so the keyboard can read it. Cleared on sign-out.
    /// While the keychain can't be read, the last answer stays.
    public static var isKaonaAdminSession: Bool {
        get {
            // The keychain alone answers: the copy in the preferences of an extension may be older than a sign-out.
            let flag = readSharedKeychain(forKey: kaonaAdminFlagKey)
            let token = readSharedKeychain(forKey: "kaona_id_token")
            return knownAdminSession.withLock { known in
                known = KaonaAdminAccess.isAllowed(token: token, flag: flag, known: known)
                return known
            }
        }
        set {
            if !newValue { knownAdminSession.withLock { $0 = false } }
            // Each sync asks the server again: the keyboard reloads its settings only when the answer changes.
            let stored = readSharedKeychain(forKey: kaonaAdminFlagKey)
            if stored == (newValue ? .value("1") : .nothing), sharedDefaults.bool(forKey: kaonaAdminFlagKey) == newValue { return }
            if newValue {
                setSharedKeychainString("1", forKey: kaonaAdminFlagKey)
                sharedDefaults.set(true, forKey: kaonaAdminFlagKey)
            } else {
                setSharedKeychainString(nil, forKey: kaonaAdminFlagKey)
                sharedDefaults.removeObject(forKey: kaonaAdminFlagKey)
            }
            postDarwinNotification(darwinSettingsChanged)
        }
    }

    private static let pogoProfileUsernameKey = "kaona_pogo_profile_username"

    /// Keeps only what a PogoSphere username can contain (ASCII letters, digits, `_`, `-`, `.`), 40 chars max.
    public static func sanitizedPogoUsername(_ raw: String) -> String {
        let allowed = raw.trimmingCharacters(in: .whitespacesAndNewlines).filter { ch in
            ch.isASCII && (ch.isLetter || ch.isNumber || ch == "_" || ch == "-" || ch == ".")
        }
        return String(allowed.prefix(40))
    }

    /// PogoSphere profile chosen by the user in Settings (shared with the keyboard through the App Group).
    public static var pogoProfileUsername: String {
        // Shared keychain first (what the keyboard extension reliably sees), App Group defaults as fallback.
        get {
            if let kc = getSharedKeychainString(forKey: pogoProfileUsernameKey) {
                return sanitizedPogoUsername(kc)
            }
            return sanitizedPogoUsername(sharedDefaults.string(forKey: pogoProfileUsernameKey) ?? "")
        }
        set {
            let clean = sanitizedPogoUsername(newValue)
            if clean.isEmpty {
                setSharedKeychainString(nil, forKey: pogoProfileUsernameKey)
                sharedDefaults.removeObject(forKey: pogoProfileUsernameKey)
            } else {
                setSharedKeychainString(clean, forKey: pogoProfileUsernameKey)
                sharedDefaults.set(clean, forKey: pogoProfileUsernameKey)
            }
            postDarwinNotification(darwinSettingsChanged)
        }
    }

    /// The Pokémon GO mode exists only outside App Store builds (guidelines 2.3.1, 5.2.1),
    /// and only for a Kaolu Account session that kaona-api reports as administrator.
    public static var isPokemonGoAvailableInBuild: Bool {
        #if KAONA_APP_STORE
        return false
        #else
        return isKaonaAdminSession
        #endif
    }

    public static var authenticatedKaonaEmail: String? {
        if let tok = getSharedKeychainString(forKey: "kaona_id_token"),
           !tok.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            if let kcEmail = getSharedKeychainString(forKey: "kaona_id_email")?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased(),
               !kcEmail.isEmpty {
                return kcEmail
            }
            if let defEmail = sharedDefaults.string(forKey: "kaona_id_authed_email")?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased(),
               !defEmail.isEmpty {
                return defEmail
            }
        }
        // Live loopback IPC mirror (`127.0.0.1:28765/state`) synced directly from `KaonaSpeechApp`
        if sharedDefaults.bool(forKey: "kaona_ipc_has_token"),
           let ipcEmail = sharedDefaults.string(forKey: "kaona_ipc_authed_email")?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased(),
           !ipcEmail.isEmpty {
            return ipcEmail
        }
        return nil
    }

    /// Kept for existing callers: the mode depends on the administrator session only.
    public static func isPokemonGoAuthorizedEmail(_ rawEmail: String?) -> Bool {
        isPokemonGoAuthorizedUser
    }

    /// True outside App Store builds, for a Kaolu Account session that kaona-api reports as administrator.
    /// The PogoSphere username is optional: it only adds the live sync of that profile's filters.
    public static var isPokemonGoAuthorizedUser: Bool {
        isPokemonGoAvailableInBuild
    }

    // MARK: - Screen Conversation OCR Context Bridge (`KaonaCaptureConversationContextIntent`, 5-minute TTL)
    private struct ScreenConversationPayload: Codable {
        let text: String
        let capturedAt: TimeInterval
    }

    public static var recentScreenConversationContext: String? {
        guard let data = getSharedKeychainData(forKey: "kaona_screen_chat_ctx_v1"),
              let payload = try? JSONDecoder().decode(ScreenConversationPayload.self, from: data) else {
            return nil
        }
        guard Date().timeIntervalSince1970 - payload.capturedAt <= 300.0 else {
            return nil
        }
        let cleaned = payload.text.trimmingCharacters(in: .whitespacesAndNewlines)
        return cleaned.isEmpty ? nil : cleaned
    }

    public static func saveScreenConversationContext(_ rawText: String) {
        let cleaned = rawText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleaned.isEmpty else {
            setSharedKeychainData(nil, forKey: "kaona_screen_chat_ctx_v1")
            return
        }
        let payload = ScreenConversationPayload(
            text: String(cleaned.suffix(1400)),
            capturedAt: Date().timeIntervalSince1970
        )
        if let data = try? JSONEncoder().encode(payload) {
            setSharedKeychainData(data, forKey: "kaona_screen_chat_ctx_v1")
            postDarwinNotification(darwinSettingsChanged)
        }
    }

    public static func clearScreenConversationContext() {
        setSharedKeychainData(nil, forKey: "kaona_screen_chat_ctx_v1")
        postDarwinNotification(darwinSettingsChanged)
    }

    /// Automatically separates a user's top reply draft from quoted email / message thread history below it
    /// (Apple Mail, Gmail, Outlook, quoted `>` replies) so Smart Reply immediately understands the incoming email!
    public static func splitQuotedConversationIfPresent(_ rawText: String) -> (draft: String, quotedContext: String)? {
        let normalized = rawText.replacingOccurrences(of: "\r\n", with: "\n")
        let quotePatterns = [
            "(?m)^\\s*Le\\s+.+a\\s+écrit\\s*:\\s*$",
            "(?m)^\\s*On\\s+.+wrote:\\s*$",
            "(?m)^\\s*-{3,}\\s*(?:Original Message|Message d['’]origine)\\s*-{3,}\\s*$",
            "(?m)^\\s*(?:De|From)\\s*:\\s*.+\\n\\s*(?:Envoyé|Sent|Date|À|To|Objet|Subject)\\s*:"
        ]
        for pat in quotePatterns {
            if let rx = try? NSRegularExpression(pattern: pat, options: [.caseInsensitive]),
               let match = rx.firstMatch(in: normalized, options: [], range: NSRange(normalized.startIndex..<normalized.endIndex, in: normalized)),
               let matchRange = Range(match.range, in: normalized) {
                let draftPart = String(normalized[..<matchRange.lowerBound]).trimmingCharacters(in: .whitespacesAndNewlines)
                let quotedPart = String(normalized[matchRange.lowerBound...]).trimmingCharacters(in: .whitespacesAndNewlines)
                if quotedPart.count >= 12 {
                    return (draft: draftPart, quotedContext: String(quotedPart.prefix(2000)))
                }
            }
        }
        // Check contiguous `>` quoted lines block
        let lines = normalized.components(separatedBy: "\n")
        let quoteLines = lines.filter { $0.trimmingCharacters(in: .whitespaces).hasPrefix(">") }
        if quoteLines.count >= 2 {
            let nonQuoteLines = lines.filter { !$0.trimmingCharacters(in: .whitespaces).hasPrefix(">") }
            let draftPart = nonQuoteLines.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
            let quotedPart = quoteLines
                .map { $0.trimmingCharacters(in: .whitespaces).drop(while: { $0 == ">" || $0 == " " }) }
                .joined(separator: "\n")
                .trimmingCharacters(in: .whitespacesAndNewlines)
            if quotedPart.count >= 12 {
                return (draft: draftPart, quotedContext: String(quotedPart.prefix(2000)))
            }
        }
        return nil
    }

    #if canImport(Vision) && canImport(UIKit) && !os(watchOS)
    /// Extracts visible conversation messages from a Discord, Messenger, Messages, WhatsApp, or Mail screenshot
    /// using on-device Apple Vision OCR (`VNRecognizeTextRequest`), filtering out status bar, keyboard keys & UI chrome.
    public static func extractConversationFromCGImage(_ cgImage: CGImage) -> String {
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.recognitionLanguages = ["fr-FR", "en-US"]
        request.usesLanguageCorrection = true
        let handler = VNImageRequestHandler(cgImage: cgImage, options: [:])
        try? handler.perform([request])
        guard let observations = request.results, !observations.isEmpty else {
            return ""
        }

        // Detect whether an on-screen keyboard is visible in the bottom ~38% so we crop right above it
        var minContentY: CGFloat = 0.08
        for obs in observations where obs.boundingBox.midY < 0.40 {
            let txt = (obs.topCandidates(1).first?.string ?? "").lowercased().trimmingCharacters(in: .whitespacesAndNewlines)
            if txt == "espace" || txt == "space" || txt == "fr en" || txt == "123" || txt == "a z e r t y u i o p" {
                minContentY = max(minContentY, 0.39)
            }
        }

        let chromePlaceholders: Set<String> = [
            "imessage", "message texte", "text message", "message", "aa", "envoyer", "send",
            "écrire un message...", "écrire un message", "write a message...", "message...",
            "assistant ia clavier", "ia clavier & smart reply", "mémoire", "abc"
        ]

        let chatObs = observations
            .filter { obs in
                let box = obs.boundingBox
                return box.midY >= minContentY && box.midY <= 0.89 && box.height >= 0.0075
            }
            .sorted { $0.boundingBox.midY > $1.boundingBox.midY } // Top-to-bottom reading order

        var lines: [String] = []
        for obs in chatObs {
            guard let candidate = obs.topCandidates(1).first?.string.trimmingCharacters(in: .whitespacesAndNewlines),
                  candidate.count >= 2 else {
                continue
            }
            let low = candidate.lowercased()
            if chromePlaceholders.contains(low)
                || low.hasPrefix("envoyer un message dans ")
                || low.hasPrefix("message @")
                || low.hasPrefix("message #") {
                continue
            }
            let box = obs.boundingBox
            let speakerTag: String
            if box.minX < 0.22 && box.maxX < 0.84 {
                speakerTag = "[Interlocuteur]"
            } else if box.minX >= 0.28 && box.maxX > 0.76 {
                speakerTag = "[Moi]"
            } else {
                speakerTag = ""
            }
            if speakerTag.isEmpty {
                lines.append(candidate)
            } else {
                lines.append("\(speakerTag) \(candidate)")
            }
        }
        return Array(lines.suffix(16)).joined(separator: "\n")
    }
    #endif

    // MARK: - Pokémon GO Host Context Bridge (`KaonaSetPokemonGoModeIntent` + 2-hour safety expiry)
    public static var isPokemonGoHostActive: Bool {
        get {
            guard isPokemonGoAuthorizedUser else { return false }
            guard let raw = getSharedKeychainString(forKey: "kaona_pogo_host_active_ts"),
                  let ts = Double(raw) else {
                return false
            }
            // Auto-expire after 2 hours in case user only configured an Open automation without a Close automation
            return Date().timeIntervalSince1970 - ts < 7200.0
        }
        set {
            guard isPokemonGoAuthorizedUser else {
                setSharedKeychainString(nil, forKey: "kaona_pogo_host_active_ts")
                return
            }
            if newValue {
                setSharedKeychainString(String(Date().timeIntervalSince1970), forKey: "kaona_pogo_host_active_ts")
            } else {
                setSharedKeychainString(nil, forKey: "kaona_pogo_host_active_ts")
            }
            postDarwinNotification(darwinSettingsChanged)
        }
    }

    /// What the App Group keeps when `list` is written: the app holds the whole list, an extension only its latest
    /// items (`view`, from the shared Keychain).
    private static func fullList<Item: Codable & Identifiable>(
        _ list: [Item], view: @autoclosure () -> [Item], storedAs key: String
    ) -> [Item] where Item.ID == String {
        #if KAONA_MAIN_APP
        return list
        #else
        guard let data = sharedDefaults.data(forKey: key),
              let full = try? JSONDecoder().decode([Item].self, from: data) else { return list }
        return KaonaSyncRules.withOlder(list, view: view(), full: full)
        #endif
    }

    public static var savedNotes: [KaonaNoteEntry] {
        get {
            #if KAONA_MAIN_APP
            let pendingExtIds = Set(extensionAddedNoteIds)
            if let localData = sharedDefaults.data(forKey: "kaona_saved_notes"),
               let localItems = try? JSONDecoder().decode([KaonaNoteEntry].self, from: localData) {
                if !pendingExtIds.isEmpty,
                   let kcData = getSharedKeychainData(forKey: "kaona_saved_notes_kc"),
                   let kcItems = try? JSONDecoder().decode([KaonaNoteEntry].self, from: kcData) {
                    var mergedById: [String: KaonaNoteEntry] = [:]
                    for n in localItems { mergedById[n.id] = n }
                    for n in kcItems where pendingExtIds.contains(n.id) {
                        mergedById[n.id] = n
                    }
                    return mergedById.values.sorted { $0.timestampMs > $1.timestampMs }
                }
                return localItems
            }
            if let kcData = getSharedKeychainData(forKey: "kaona_saved_notes_kc"),
               let kcItems = try? JSONDecoder().decode([KaonaNoteEntry].self, from: kcData) {
                return kcItems
            }
            return []
            #else
            if let kcData = getSharedKeychainData(forKey: "kaona_saved_notes_kc"),
               let kcItems = try? JSONDecoder().decode([KaonaNoteEntry].self, from: kcData) {
                return kcItems
            }
            guard let data = sharedDefaults.data(forKey: "kaona_saved_notes"),
                  let items = try? JSONDecoder().decode([KaonaNoteEntry].self, from: data) else {
                return []
            }
            return items
            #endif
        }
        set {
            // Never cut here: an older note leaves this list once the account has it (KaonaIdClient.syncNow).
            if let data = try? JSONEncoder().encode(fullList(newValue, view: savedNotes, storedAs: "kaona_saved_notes")) {
                sharedDefaults.set(data, forKey: "kaona_saved_notes")
            }
            if let kcData = encodeBoundedKeychainSlice(newValue, maxItems: 65) {
                setSharedKeychainData(kcData, forKey: "kaona_saved_notes_kc")
            }
            reloadWidgetsIfAvailable()
        }
    }

    public static func appendNoteFromExtension(_ note: KaonaNoteEntry) {
        // Queue pending cloud sync id BEFORE writing `savedNotes` so Main App sees the pending ID cleanly
        KaonaSyncRules.add(note, announce: {
            guard !extensionAddedNoteIds.contains(note.id) else { return }
            extensionAddedNoteIds.append(note.id)
        }, read: { savedNotes }, write: { savedNotes = $0 })
        postDarwinNotification(darwinNotesChanged)
    }

    /// The notes added by an extension that the app has not sent to the account yet.
    public static var extensionAddedNoteIds: [String] {
        get {
            getSharedKeychainData(forKey: "kaona_ext_note_ids").flatMap { try? JSONDecoder().decode([String].self, from: $0) } ?? []
        }
        set {
            setSharedKeychainData(newValue.isEmpty ? nil : try? JSONEncoder().encode(newValue), forKey: "kaona_ext_note_ids")
        }
    }

    public static var savedHistory: [KaonaHistoryEntry] {
        get {
            #if KAONA_MAIN_APP
            if let data = sharedDefaults.data(forKey: "kaona_saved_history"),
               let items = try? JSONDecoder().decode([KaonaHistoryEntry].self, from: data) {
                return items
            }
            if let kcData = getSharedKeychainData(forKey: "kaona_saved_history_kc"),
               let kcItems = try? JSONDecoder().decode([KaonaHistoryEntry].self, from: kcData) {
                return kcItems
            }
            return []
            #else
            if let kcData = getSharedKeychainData(forKey: "kaona_saved_history_kc"),
               let kcItems = try? JSONDecoder().decode([KaonaHistoryEntry].self, from: kcData) {
                return kcItems
            }
            if let data = sharedDefaults.data(forKey: "kaona_saved_history"),
               let items = try? JSONDecoder().decode([KaonaHistoryEntry].self, from: data) {
                return items
            }
            return []
            #endif
        }
        set {
            let full = fullList(newValue, view: savedHistory, storedAs: "kaona_saved_history")
            if let data = try? JSONEncoder().encode(Array(full.prefix(100))) {
                sharedDefaults.set(data, forKey: "kaona_saved_history")
            }
            if let kcData = encodeBoundedKeychainSlice(newValue, maxItems: 50) {
                setSharedKeychainData(kcData, forKey: "kaona_saved_history_kc")
            }
            reloadWidgetsIfAvailable()
        }
    }

    // MARK: - Cloud AI consent (App Store 5.1.2(i))
    /// The user's answer to "send my audio and text to Groq / Google Gemini?". `nil` = never asked.
    /// Until it is `true`, `groqApiKey` / `geminiApiKey` read as empty, so every cloud call in the app,
    /// the keyboard and the share extension falls back to the on-device or PC engine.
    public static var cloudAIConsent: Bool? {
        get {
            guard sharedDefaults.object(forKey: "kaona_cloud_ai_consent_v1") != nil else { return nil }
            return sharedDefaults.bool(forKey: "kaona_cloud_ai_consent_v1")
        }
        set {
            if let value = newValue {
                sharedDefaults.set(value, forKey: "kaona_cloud_ai_consent_v1")
            } else {
                sharedDefaults.removeObject(forKey: "kaona_cloud_ai_consent_v1")
            }
            postDarwinNotification(darwinSettingsChanged)
        }
    }

    /// True when a key is saved but the user has not answered the consent question yet.
    public static var needsCloudAIConsentPrompt: Bool {
        cloudAIConsent == nil && !(storedGroqApiKey.isEmpty && storedGeminiApiKey.isEmpty)
    }

    // MARK: - API Keys & Remote Engine Config (Keychain-backed)
    /// Key usable for a cloud call: empty unless the user agreed to send data to Google.
    public static var geminiApiKey: String {
        get { cloudAIConsent == true ? storedGeminiApiKey : "" }
        set { storedGeminiApiKey = newValue }
    }

    /// Key usable for a cloud call: empty unless the user agreed to send data to Groq.
    public static var groqApiKey: String {
        get { cloudAIConsent == true ? storedGroqApiKey : "" }
        set { storedGroqApiKey = newValue }
    }

    /// The key as saved, whatever the consent (only for the settings field).
    public static var storedGeminiApiKey: String {
        get {
            if let kc = getSharedKeychainString(forKey: "kaona_gemini_api_key"), !kc.isEmpty {
                return kc
            }
            return sharedDefaults.string(forKey: "kaona_gemini_api_key") ?? ""
        }
        set {
            let trimmed = newValue.trimmingCharacters(in: .whitespacesAndNewlines)
            sharedDefaults.set(trimmed, forKey: "kaona_gemini_api_key")
            setSharedKeychainString(trimmed, forKey: "kaona_gemini_api_key")
        }
    }

    /// The key as saved, whatever the consent (only for the settings field).
    public static var storedGroqApiKey: String {
        get {
            if let kc = getSharedKeychainString(forKey: "kaona_groq_api_key"), !kc.isEmpty {
                return kc
            }
            return sharedDefaults.string(forKey: "kaona_groq_api_key") ?? ""
        }
        set {
            let trimmed = newValue.trimmingCharacters(in: .whitespacesAndNewlines)
            sharedDefaults.set(trimmed, forKey: "kaona_groq_api_key")
            setSharedKeychainString(trimmed, forKey: "kaona_groq_api_key")
        }
    }

    /// Secret d'appairage de la passerelle PC (format v2). Il sert seulement à signer
    /// les requêtes (`KaonaGatewaySigner`) et n'est jamais envoyé sur le réseau. Il est rangé dans
    /// le trousseau partagé uniquement ; l'ancien jeton (clés v1) a circulé en clair et est effacé.
    public static var mobileEngineToken: String {
        get {
            getSharedKeychainString(forKey: "kaona_mobile_gateway_psk_v2") ?? ""
        }
        set {
            let trimmed = newValue.trimmingCharacters(in: .whitespacesAndNewlines)
            sharedDefaults.removeObject(forKey: "kaona_mobile_engine_token")
            sharedDefaults.removeObject(forKey: "kaona_paired_mobile_token")
            setSharedKeychainString("", forKey: "kaona_mobile_engine_token")
            setSharedKeychainString(trimmed, forKey: "kaona_mobile_gateway_psk_v2")
        }
    }

    // MARK: Appairage v3 de la passerelle PC
    // TLS épinglé sur l'empreinte du certificat du PC, secret propre à cet appareil, réponses
    // signées. Les trois valeurs viennent de l'inscription (`KaonaGatewayPairingV3.enroll`) et
    // vivent uniquement dans le trousseau partagé (app, clavier, extension de partage). Le secret
    // ne circule jamais : il sert seulement à signer (`KaonaGatewaySigner`).

    /// Identifiant de l'appareil attribué par le PC (32 caractères hexadécimaux minuscules).
    public static var gatewayDeviceId: String {
        get { (getSharedKeychainString(forKey: "kaona_gateway_v3_device_id") ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }
        set { setSharedKeychainString(newValue.trimmingCharacters(in: .whitespacesAndNewlines).lowercased(), forKey: "kaona_gateway_v3_device_id") }
    }

    /// Secret propre à cet appareil, reçu à l'inscription.
    public static var gatewayDeviceSecret: String {
        get { (getSharedKeychainString(forKey: "kaona_gateway_v3_device_secret") ?? "").trimmingCharacters(in: .whitespacesAndNewlines) }
        set { setSharedKeychainString(newValue.trimmingCharacters(in: .whitespacesAndNewlines), forKey: "kaona_gateway_v3_device_secret") }
    }

    /// SHA-256 du certificat TLS (DER) du PC, 64 caractères hexadécimaux minuscules.
    public static var gatewayCertFingerprint: String {
        get { (getSharedKeychainString(forKey: "kaona_gateway_v3_cert_sha256") ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }
        set { setSharedKeychainString(newValue.trimmingCharacters(in: .whitespacesAndNewlines).lowercased(), forKey: "kaona_gateway_v3_cert_sha256") }
    }

    /// Vrai quand un appairage v3 complet et bien formé est enregistré.
    public static var hasV3Pairing: Bool {
        KaonaGatewayPairingV3.isValidDeviceId(gatewayDeviceId)
            && !gatewayDeviceSecret.isEmpty
            && KaonaGatewayPairingV3.isValidFingerprint(gatewayCertFingerprint)
    }

    /// Oublie l'appairage v3 (appareil révoqué sur le PC, nouvel appairage v2, etc.). Les adresses
    /// `https://` restent enregistrées : sans empreinte, elles ne passent plus l'épinglage ni la
    /// confiance système (certificat auto-signé), donc rien n'est envoyé au PC tant qu'il n'est pas
    /// réappairé, et le nom du PC reste affiché.
    public static func clearV3Pairing() {
        setSharedKeychainString(nil, forKey: "kaona_gateway_v3_device_id")
        setSharedKeychainString(nil, forKey: "kaona_gateway_v3_device_secret")
        setSharedKeychainString(nil, forKey: "kaona_gateway_v3_cert_sha256")
        postDarwinNotification(darwinSettingsChanged)
    }

    public static func saveV3Pairing(deviceId: String, secret: String, fingerprint: String) {
        gatewayDeviceId = deviceId
        gatewayDeviceSecret = secret
        gatewayCertFingerprint = fingerprint
    }

    public static var useHomePcWhenAvailable: Bool {
        get {
            if let kc = getSharedKeychainString(forKey: "use_home_pc_kc") {
                return kc == "1"
            }
            if sharedDefaults.object(forKey: "use_home_pc") == nil {
                return !engineBaseURL.isEmpty || !tailscaleEngineBaseURL.isEmpty
            }
            return sharedDefaults.bool(forKey: "use_home_pc")
        }
        set {
            sharedDefaults.set(newValue, forKey: "use_home_pc")
            setSharedKeychainString(newValue ? "1" : "0", forKey: "use_home_pc_kc")
        }
    }

    public static var engineBaseURL: String {
        get {
            let raw = (getSharedKeychainString(forKey: "engine_base_url_kc")
                ?? sharedDefaults.string(forKey: "engine_base_url")
                ?? sharedDefaults.string(forKey: "kaona_paired_pc_url")
                ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            if raw == "http://localhost:18765" || raw == "http://127.0.0.1:18765" {
                return ""
            }
            return raw
        }
        set {
            let clean = newValue.trimmingCharacters(in: .whitespacesAndNewlines)
            sharedDefaults.set(clean, forKey: "engine_base_url")
            sharedDefaults.set(clean, forKey: "kaona_paired_pc_url")
            setSharedKeychainString(clean, forKey: "engine_base_url_kc")
        }
    }

    public static var tailscaleEngineBaseURL: String {
        get {
            (getSharedKeychainString(forKey: "tailscale_engine_url_kc")
                ?? sharedDefaults.string(forKey: "tailscale_engine_url")
                ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        }
        set {
            let clean = newValue.trimmingCharacters(in: .whitespacesAndNewlines)
            sharedDefaults.set(clean, forKey: "tailscale_engine_url")
            setSharedKeychainString(clean, forKey: "tailscale_engine_url_kc")
        }
    }

    public static var pairedPcName: String {
        get {
            getSharedKeychainString(forKey: "kaona_paired_pc_name_kc")
                ?? sharedDefaults.string(forKey: "kaona_paired_pc_name")
                ?? ""
        }
        set {
            let clean = newValue.trimmingCharacters(in: .whitespacesAndNewlines)
            sharedDefaults.set(clean, forKey: "kaona_paired_pc_name")
            setSharedKeychainString(clean, forKey: "kaona_paired_pc_name_kc")
        }
    }

    public static func postAgentToastForKeyboard(_ message: String) {
        let ts = Date().timeIntervalSince1970
        sharedDefaults.set(message, forKey: "kaona_last_agent_toast_msg")
        sharedDefaults.set(ts, forKey: "kaona_last_agent_toast_ts")
        setSharedKeychainString("\(String(format: "%.2f", ts))|\(message)", forKey: "kaona_last_agent_toast_kc")
        postDarwinNotification(darwinStateChanged)
    }

    public static var activeAgentToastForKeyboard: String? {
        if let kc = getSharedKeychainString(forKey: "kaona_last_agent_toast_kc"),
           let pipeIdx = kc.firstIndex(of: "|") {
            let tsStr = String(kc[..<pipeIdx])
            let msg = String(kc[kc.index(after: pipeIdx)...])
            if let ts = Double(tsStr), Date().timeIntervalSince1970 - ts <= 5.0, !msg.isEmpty {
                return msg
            }
        }
        let ts = sharedDefaults.double(forKey: "kaona_last_agent_toast_ts")
        if Date().timeIntervalSince1970 - ts <= 5.0,
           let msg = sharedDefaults.string(forKey: "kaona_last_agent_toast_msg"), !msg.isEmpty {
            return msg
        }
        return nil
    }

    public static var dictationLanguage: String {
        get {
            getSharedKeychainString(forKey: "kaona_dictation_lang_kc")
                ?? sharedDefaults.string(forKey: "kaona_dictation_lang")
                ?? "fr+en"
        }
        set {
            sharedDefaults.set(newValue, forKey: "kaona_dictation_lang")
            setSharedKeychainString(newValue, forKey: "kaona_dictation_lang_kc")
        }
    }

    /// What the app last said that it is doing. iOS can end it without a word, even while it listens: without a recent
    /// sign of life, it is doing nothing.
    public static var recordingState: String {
        get {
            guard isFlowDaemonActive else { return "idle" }
            return getSharedKeychainString(forKey: "recording_state")
                ?? sharedDefaults.string(forKey: "recording_state")
                ?? "idle"
        }
        set {
            let prev = getSharedKeychainString(forKey: "recording_state") ?? sharedDefaults.string(forKey: "recording_state")
            sharedDefaults.set(newValue, forKey: "recording_state")
            setSharedKeychainString(newValue, forKey: "recording_state")
            if prev != newValue && (newValue == "listening" || newValue == "idle") {
                reloadWidgetsIfAvailable()
            }
        }
    }

    public static var livePartialShared: String {
        get { sharedDefaults.string(forKey: "live_partial") ?? "" }
        set { sharedDefaults.set(newValue, forKey: "live_partial") }
    }

    public static var hasRecoverableAudio: Bool {
        get { sharedDefaults.bool(forKey: "has_recoverable_audio") }
        set { sharedDefaults.set(newValue, forKey: "has_recoverable_audio") }
    }

    /// The recording to recover comes from a cancelled dictation, not from a failed one.
    public static var recoverableAudioIsCancelled: Bool {
        get { sharedDefaults.bool(forKey: "recoverable_audio_is_cancelled") }
        set { sharedDefaults.set(newValue, forKey: "recoverable_audio_is_cancelled") }
    }

    public static var pendingHomeRtxUpgrades: [KaonaPendingRtxUpgradeItem] {
        get {
            guard let data = sharedDefaults.data(forKey: "kaona_pending_home_rtx_upgrades_v1"),
                  let list = try? JSONDecoder().decode([KaonaPendingRtxUpgradeItem].self, from: data) else {
                return []
            }
            return list
        }
        set {
            if let data = try? JSONEncoder().encode(Array(newValue.suffix(80))) {
                sharedDefaults.set(data, forKey: "kaona_pending_home_rtx_upgrades_v1")
            }
        }
    }

    public static var timeMachineBufferedSecShared: Int {
        get {
            if let kc = getSharedKeychainString(forKey: "kaona_time_machine_sec_kc"),
               let val = Int(kc) {
                return val
            }
            return sharedDefaults.integer(forKey: "kaona_time_machine_sec")
        }
        set {
            let prev = sharedDefaults.integer(forKey: "kaona_time_machine_sec")
            sharedDefaults.set(newValue, forKey: "kaona_time_machine_sec")
            if newValue == 0 || abs(newValue - prev) >= 5 {
                setSharedKeychainString(String(newValue), forKey: "kaona_time_machine_sec_kc")
            }
        }
    }

    /// The seconds since the last sign of life of the app: one every three seconds while its microphone is open.
    public static var flowDaemonSilence: TimeInterval {
        let kcTs = Double(getSharedKeychainString(forKey: "daemon_heartbeat_kc") ?? "0") ?? 0
        let lastHb = max(kcTs, sharedDefaults.double(forKey: "daemon_heartbeat_ts"))
        return Date().timeIntervalSince1970 - lastHb
    }

    public static var isFlowDaemonActive: Bool { flowDaemonSilence < 12.0 }

    public static var isStandbyMicWarmShared: Bool {
        get {
            if let kc = getSharedKeychainString(forKey: "daemon_mic_warm_kc") {
                return kc == "1"
            }
            return sharedDefaults.bool(forKey: "daemon_mic_warm")
        }
        set {
            sharedDefaults.set(newValue, forKey: "daemon_mic_warm")
            setSharedKeychainString(newValue ? "1" : "0", forKey: "daemon_mic_warm_kc")
        }
    }

    public static var isSilentKeepAliveShared: Bool {
        get {
            if let kc = getSharedKeychainString(forKey: "daemon_ipc_alive_kc") {
                return kc == "1"
            }
            return sharedDefaults.bool(forKey: "daemon_ipc_alive")
        }
        set {
            sharedDefaults.set(newValue, forKey: "daemon_ipc_alive")
            setSharedKeychainString(newValue ? "1" : "0", forKey: "daemon_ipc_alive_kc")
        }
    }

    /// True ONLY when `KaonaSpeechApp`'s `.playAndRecord` audio engine is actively warm in background (`isStandbyMicWarmShared`),
    /// because iOS 17–26 forbids upgrading a `.playback` session to `.playAndRecord` microphone capture from background.
    /// Checking `isStandbyMicWarmShared` avoids a failed HTTP `/start` round-trip and triggers the instant Cold-Start Boomerang in 0 ms!
    public static var isFlowDaemonReadyForBackgroundStart: Bool {
        isStandbyMicWarmShared && isFlowDaemonActive
    }

    public static func touchDaemonHeartbeat(micWarm: Bool? = nil, ipcAlive: Bool? = nil) {
        let ts = Date().timeIntervalSince1970
        sharedDefaults.set(ts, forKey: "daemon_heartbeat_ts")
        setSharedKeychainString(String(format: "%.1f", ts), forKey: "daemon_heartbeat_kc")
        if let micWarm = micWarm {
            sharedDefaults.set(micWarm, forKey: "daemon_mic_warm")
            setSharedKeychainString(micWarm ? "1" : "0", forKey: "daemon_mic_warm_kc")
        }
        if let ipcAlive = ipcAlive {
            sharedDefaults.set(ipcAlive, forKey: "daemon_ipc_alive")
            setSharedKeychainString(ipcAlive ? "1" : "0", forKey: "daemon_ipc_alive_kc")
        }
    }

    public static var spectrumBars: [Double] {
        get {
            (sharedDefaults.array(forKey: "spectrum_bars") as? [Double]) ?? Array(repeating: 0.09, count: 16)
        }
        set {
            sharedDefaults.set(newValue, forKey: "spectrum_bars")
        }
    }

    public static var cursorBeforeText: String? {
        get {
            getSharedKeychainString(forKey: "cursor_before_text")
                ?? sharedDefaults.string(forKey: "cursor_before_text")
        }
        set {
            sharedDefaults.set(newValue, forKey: "cursor_before_text")
            if let v = newValue, !v.isEmpty {
                setSharedKeychainString(String(v.suffix(2000)), forKey: "cursor_before_text")
            } else {
                setSharedKeychainString(nil, forKey: "cursor_before_text")
            }
        }
    }

    public static var cursorAfterText: String? {
        get {
            getSharedKeychainString(forKey: "cursor_after_text")
                ?? sharedDefaults.string(forKey: "cursor_after_text")
        }
        set {
            sharedDefaults.set(newValue, forKey: "cursor_after_text")
            if let v = newValue, !v.isEmpty {
                setSharedKeychainString(String(v.prefix(1200)), forKey: "cursor_after_text")
            } else {
                setSharedKeychainString(nil, forKey: "cursor_after_text")
            }
        }
    }

    /// Parity with Android (`EditorInfo` password variations, `node.isPassword`) and
    /// the desktop (`IsPassword`, `AXSecureTextField`): a field is sensitive when it hides what is
    /// typed or when the host tags it as a password or a one-time code. Raw values of
    /// `UITextContentType` (.password, .newPassword, .oneTimeCode) so that this stays Foundation-only.
    public static func isSensitiveInputField(isSecureTextEntry: Bool?, textContentTypeRaw: String?) -> Bool {
        if isSecureTextEntry == true { return true }
        switch textContentTypeRaw ?? "" {
        case "password", "new-password", "one-time-code":
            return true
        default:
            return false
        }
    }

    /// A sign-in field, where the person may want their password manager. iOS shows its suggestions above its own
    /// keyboard only, and gives other keyboards no way to show them or to fill a field: the keyboard offers a key that
    /// goes to the next one. iOS already replaces this keyboard by its own in a password field, a user name field, and an
    /// e-mail field beside a password: the key is left for an address asked for on its own.
    public static func wantsPasswordsKey(isEmailKeyboard: Bool, textContentTypeRaw: String?, isSensitive: Bool) -> Bool {
        if isSensitive { return false }
        switch textContentTypeRaw ?? "" {
        case "username", "email": return true
        case "": return isEmailKeyboard
        default: return false
        }
    }

    /// Set by the keyboard right before a dictation starts, read by the app when the text comes
    /// back: dictations into a password or one-time-code field never reach the history, the memory,
    /// Kaolu Account sync or the clipboard. Fails closed: an unreadable flag counts as sensitive only
    /// when it was written as such, an absent one counts as not sensitive.
    public static var dictationTargetIsSensitiveField: Bool {
        get {
            getSharedKeychainString(forKey: "dictation_target_sensitive") == "1"
                || sharedDefaults.bool(forKey: "dictation_target_sensitive")
        }
        set {
            sharedDefaults.set(newValue, forKey: "dictation_target_sensitive")
            setSharedKeychainString(newValue ? "1" : nil, forKey: "dictation_target_sensitive")
        }
    }

    /// Context of the field the keyboard dictates into. In a sensitive field, nothing of the
    /// field's text leaves the keyboard: the context is emptied and the flag above is raised.
    public static func persistCursorContextForCrossProcess(before: String?, after: String?, sensitive: Bool = false) {
        dictationTargetIsSensitiveField = sensitive
        cursorBeforeText = sensitive ? "" : before
        cursorAfterText = sensitive ? "" : after
    }

    // MARK: - Cold-Start Active Host App Tracking (Auto-Return Bridge)
    public static func recordForegroundHostApp(id: String) {
        let resolvedId = KaonaHostAppTarget.target(for: id)?.id
            ?? id.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !resolvedId.isEmpty, resolvedId != "__none__" else { return }
        let ts = Date().timeIntervalSince1970
        setSharedKeychainString("\(resolvedId)|\(String(format: "%.1f", ts))", forKey: "kaona_recent_host_app_kc")
        sharedDefaults.set(resolvedId, forKey: "kaona_recent_host_app_id")
        sharedDefaults.set(ts, forKey: "kaona_recent_host_app_ts")
    }

    public static func clearTrackedForegroundHostApp() {
        setSharedKeychainString(nil, forKey: "kaona_recent_host_app_kc")
        sharedDefaults.removeObject(forKey: "kaona_recent_host_app_id")
        sharedDefaults.removeObject(forKey: "kaona_recent_host_app_ts")
        lastReturnedHostAppId = nil
    }

    public static func recentForegroundHostAppId(maxAgeSeconds: TimeInterval = 600.0) -> String? {
        if isPokemonGoHostActive {
            return "pokemongo"
        }
        if let raw = getSharedKeychainString(forKey: "kaona_recent_host_app_kc"),
           let pipeIdx = raw.firstIndex(of: "|") {
            let appId = String(raw[..<pipeIdx])
            let tsStr = String(raw[raw.index(after: pipeIdx)...])
            if let ts = Double(tsStr), (Date().timeIntervalSince1970 - ts) <= maxAgeSeconds, !appId.isEmpty, appId != "__none__" {
                return appId
            }
        }
        let defTs = sharedDefaults.double(forKey: "kaona_recent_host_app_ts")
        if defTs > 0,
           (Date().timeIntervalSince1970 - defTs) <= maxAgeSeconds,
           let defId = sharedDefaults.string(forKey: "kaona_recent_host_app_id"),
           !defId.isEmpty, defId != "__none__" {
            return defId
        }
        return nil
    }

    public static var lastReturnedHostAppId: String? {
        get {
            getSharedKeychainString(forKey: "kaona_last_returned_host_kc")
                ?? sharedDefaults.string(forKey: "kaona_last_returned_host_id")
        }
        set {
            let clean = newValue?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            if let clean = clean, !clean.isEmpty {
                setSharedKeychainString(clean, forKey: "kaona_last_returned_host_kc")
                sharedDefaults.set(clean, forKey: "kaona_last_returned_host_id")
            } else {
                setSharedKeychainString(nil, forKey: "kaona_last_returned_host_kc")
                sharedDefaults.removeObject(forKey: "kaona_last_returned_host_id")
            }
        }
    }

    public static var installedHostAppIds: [String] {
        get {
            if let raw = getSharedKeychainString(forKey: "kaona_installed_host_apps_kc"), !raw.isEmpty {
                return raw.split(separator: ",").map(String.init)
            }
            if let arr = sharedDefaults.stringArray(forKey: "kaona_installed_host_apps"), !arr.isEmpty {
                return arr
            }
            return ["discord", "messages", "whatsapp", "claude", "telegram", "messenger", "mail", "slack", "chrome", "chatgpt", "notes"]
        }
        set {
            let joined = newValue.joined(separator: ",")
            sharedDefaults.set(newValue, forKey: "kaona_installed_host_apps")
            setSharedKeychainString(joined, forKey: "kaona_installed_host_apps_kc")
        }
    }

    // MARK: - Idempotent Dictation Injection Delivery (Prevents lost or duplicate insertions)
    public static var pendingInjection: KaonaPendingInjection? {
        get {
            if let data = getSharedKeychainData(forKey: "pending_injection_v2"),
               let payload = try? JSONDecoder().decode(KaonaPendingInjection.self, from: data) {
                if Date().timeIntervalSince1970 - payload.timestamp <= 90.0 {
                    return payload
                }
            }
            if let data = sharedDefaults.data(forKey: "pending_injection_v2_ud"),
               let payload = try? JSONDecoder().decode(KaonaPendingInjection.self, from: data) {
                if Date().timeIntervalSince1970 - payload.timestamp <= 90.0 {
                    return payload
                }
            }
            return nil
        }
        set {
            if let payload = newValue, let data = try? JSONEncoder().encode(payload) {
                setSharedKeychainData(data, forKey: "pending_injection_v2")
                sharedDefaults.set(data, forKey: "pending_injection_v2_ud")
            } else {
                setSharedKeychainData(nil, forKey: "pending_injection_v2")
                sharedDefaults.removeObject(forKey: "pending_injection_v2_ud")
            }
            sharedDefaults.removeObject(forKey: "pending_injected_text")
            setSharedKeychainString(nil, forKey: "pending_injected_text")
        }
    }

    public static func acknowledgeInjection(id: String) {
        if let current = pendingInjection, current.id == id {
            pendingInjection = nil
        }
    }

    // MARK: - App-Context Style Hint & Direct Voice Editing Handshake
    public static var activeHostStyleHint: String {
        get {
            getSharedKeychainString(forKey: "active_host_style_hint")
                ?? sharedDefaults.string(forKey: "active_host_style_hint")
                ?? "personal"
        }
        set {
            sharedDefaults.set(newValue, forKey: "active_host_style_hint")
            setSharedKeychainString(newValue, forKey: "active_host_style_hint")
        }
    }

    public static func resolvedEffectiveStyleProfile() -> KaonaStyleProfile {
        let configured = keyboardSettings.defaultStyleProfile
        guard configured == .auto else { return configured }
        switch activeHostStyleHint {
        case "work_email":
            return .workEmail
        case "formal_vous":
            return .formalVous
        default:
            // Never auto-trigger destructive LLM prompt-rewriting (.aiPrompt) in .auto mode;
            // only apply .aiPrompt when the user explicitly selects it in Settings or Rewrite Studio.
            return .personal
        }
    }

    /// Resolves the active `Kaolu Account` synced custom style profile if explicitly selected by the user,
    /// OR automatically matched via `appPatterns` against `activeHostStyleHint` when in `.auto` mode.
    public static func resolvedActiveCustomStyle() -> KaonaSyncedStyleProfile? {
        let styles = syncedStyleProfiles
        guard !styles.isEmpty else { return nil }
        let selectedId = keyboardSettings.selectedCustomStyleId.trimmingCharacters(in: .whitespacesAndNewlines)
        if !selectedId.isEmpty {
            return styles.first(where: { $0.id == selectedId })
        }
        guard keyboardSettings.defaultStyleProfile == .auto else { return nil }
        let hint = activeHostStyleHint.lowercased()
        let hintTokens: [String]
        switch hint {
        case "work_email":
            hintTokens = ["mail", "gmail", "outlook", "thunderbird", "spark", "proton"]
        case "ai_prompt":
            hintTokens = ["cursor", "code", "vscode", "claude", "antigravity", "windsurf", "terminal", "warp", "xcode"]
        case "personal":
            hintTokens = ["discord", "whatsapp", "telegram", "messages", "imessage", "messenger", "slack", "signal"]
        default:
            hintTokens = []
        }
        guard !hintTokens.isEmpty else { return nil }
        for style in styles where !style.isBuiltin {
            let pat = style.appPatterns.lowercased()
            guard !pat.isEmpty else { continue }
            if hintTokens.contains(where: { pat.contains($0) }) {
                return style
            }
        }
        return nil
    }

    /// Applies deterministic `0 ms` formatting directives from a custom `Kaolu Account` style's `tonePrompt`
    /// (e.g. `sans point` / `no trailing period`, `tout en minuscules` / `all lowercase`, inline `1. ... 2. ...` list splitting).
    public static func applyDeterministicStyleDirectives(
        _ text: String,
        prompt: String,
        autoFormatLists: Bool = false
    ) -> String {
        let out = text
        guard !out.isEmpty else { return out }
        let p = prompt.lowercased()

        // Preserve leading/trailing whitespace envelope around core text
        let leadingCount = out.prefix(while: { $0 == " " }).count
        let trailingCount = out.reversed().prefix(while: { $0 == " " }).count
        let lead = String(repeating: " ", count: leadingCount)
        let trail = out.count > leadingCount ? String(repeating: " ", count: trailingCount) : ""
        var core = out.trimmingCharacters(in: .whitespaces)
        guard !core.isEmpty else { return out }

        if autoFormatLists, !core.contains("\n") {
            if let rx = try? NSRegularExpression(pattern: "(?<=\\S)\\s+(?=(?:2|3|4|5)[.)]\\s+)", options: []) {
                let r = NSRange(core.startIndex..<core.endIndex, in: core)
                if rx.firstMatch(in: core, options: [], range: r) != nil && core.contains("1.") {
                    core = rx.stringByReplacingMatches(in: core, options: [], range: r, withTemplate: "\n")
                    if let firstRx = try? NSRegularExpression(pattern: "(?<=[:;.,])\\s+(?=1[.)]\\s+)", options: []) {
                        let r2 = NSRange(core.startIndex..<core.endIndex, in: core)
                        core = firstRx.stringByReplacingMatches(in: core, options: [], range: r2, withTemplate: "\n")
                    }
                }
            }
        }

        let wantsAllLowercase = p.contains("tout en minuscules")
            || p.contains("all lowercase")
            || p.contains("lowercase only")
            || p.contains("entièrement en minuscules")
        let wantsNoInitialCap = p.contains("sans majuscule")
            || p.contains("pas de majuscule")
            || p.contains("no capital")
        if wantsAllLowercase {
            core = core.lowercased()
        } else if wantsNoInitialCap, let first = core.first, first.isUppercase {
            core = first.lowercased() + core.dropFirst()
        }

        let wantsNoPeriod = p.contains("sans point")
            || p.contains("pas de point")
            || p.contains("no trailing period")
            || p.contains("no period")
            || p.contains("without period")
            || p.contains("aucun point")
        if wantsNoPeriod {
            while core.hasSuffix(".") && !core.hasSuffix("...") {
                core.removeLast()
            }
        }

        return "\(lead)\(core)\(trail)"
    }

    public static func armPendingVoiceEdit(targetText: String, conversationContext: String = "") {
        let trimmed = targetText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else {
            clearPendingVoiceEdit()
            return
        }
        let req = KaonaPendingVoiceEditRequest(
            targetText: String(trimmed.prefix(8000)),
            conversationContext: String(conversationContext.prefix(3000))
        )
        if let data = try? JSONEncoder().encode(req) {
            setSharedKeychainData(data, forKey: "pending_voice_edit_v1")
            sharedDefaults.set(data, forKey: "pending_voice_edit_v1")
        }
    }

    public static func consumePendingVoiceEdit(maxAgeSeconds: TimeInterval = 30.0) -> KaonaPendingVoiceEditRequest? {
        let rawData = getSharedKeychainData(forKey: "pending_voice_edit_v1")
            ?? sharedDefaults.data(forKey: "pending_voice_edit_v1")
        clearPendingVoiceEdit()
        guard let data = rawData,
              let req = try? JSONDecoder().decode(KaonaPendingVoiceEditRequest.self, from: data),
              Date().timeIntervalSince1970 - req.timestamp <= maxAgeSeconds,
              !req.targetText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            return nil
        }
        return req
    }

    public static func clearPendingVoiceEdit() {
        setSharedKeychainData(nil, forKey: "pending_voice_edit_v1")
        sharedDefaults.removeObject(forKey: "pending_voice_edit_v1")
    }

    // MARK: - Fast Leading/Trailing Silence Trimmer for 16kHz PCM (Cuts Upload & ASR Decode Latency by ~45%!)
    public static func trimLeadingAndTrailingSilence(_ samples: [Int16], sampleRate: Int = 16000) -> [Int16] {
        guard samples.count > sampleRate / 2 else { return samples }
        let window = 320 // 20ms @ 16kHz
        let threshold: Float = 210.0 // ~0.0064 normalized amplitude
        let padSamples = sampleRate / 6 // keep 165ms natural breathing pad at boundaries

        var firstVoice = 0
        var idx = 0
        while idx + window < samples.count {
            var sum: Float = 0
            for j in idx..<(idx + window) {
                sum += abs(Float(samples[j]))
            }
            if (sum / Float(window)) >= threshold {
                firstVoice = max(0, idx - padSamples)
                break
            }
            idx += window
        }

        var lastVoice = samples.count - 1
        var rIdx = samples.count - window
        while rIdx >= firstVoice {
            var sum: Float = 0
            for j in rIdx..<(rIdx + window) {
                sum += abs(Float(samples[j]))
            }
            if (sum / Float(window)) >= threshold {
                lastVoice = min(samples.count - 1, rIdx + window + padSamples)
                break
            }
            rIdx -= window
        }

        guard lastVoice > firstVoice + (sampleRate / 5) else { return samples }
        return Array(samples[firstVoice...lastVoice])
    }

    // MARK: - Hallucination & On-Device Text Cleanup Rules
    private static let subtitleHallucinationRegexes: [NSRegularExpression] = {
        let patterns = [
            "(?i)\\bClosed\\s+Caption(?:ing|s|ed)?(?:\\s*,?\\s*(?:Closed\\s+Caption(?:ing|s|ed)?|Inc\\.?|Ltd\\.?|Corp\\.?))*[.,!?\\s]*",
            "(?i)\\b(?:Subtitles?|Captions?|Captioned|Transcribed)\\s+(?:by|par)\\s+[^.!?\\n]{2,50}[.,!?\\s]*",
            "(?i)\\bSous-titr(?:es?|age)s?\\s+(?:réalisés?|de|par|fait\\s+par|Société|Canada|Radio-Canada|Société\\s+Radio-Canada|France\\s+Télévisions|TV5\\s*Monde|ARTE|M6|TF1|ST['’]?\\s*\\d+|Vision\\s+Globale|CNST|france\\.tv|français|FR)(?:\\s+(?:par\\s+)?(?:la\\s+)?(?:communauté\\s+d['’]Amara\\.org|Radio-Canada|Société\\s+Radio-Canada|Canada|France\\s+Télévisions|TV5\\s*Monde|ARTE|M6|TF1|les\\s+téléspectateurs))?[.,!?\\s]*",
            "(?i)(?:^|(?<=[.!?]\\s))(?:Société\\s+)?Radio-Canada\\s*[.,!?]*\\s*",
            "(?i)\\bMerci\\s+d['’]avoir\\s+regardé(?:\\s+cette\\s+vidéo)?[.,!?\\s]*",
            "(?i)\\bThank(?:s|\\s+you)\\s+for\\s+watching(?:\\s+this\\s+video)?[.,!?\\s]*",
            "(?i)\\bAmara\\.org[.,!?\\s]*"
        ]
        return patterns.compactMap { try? NSRegularExpression(pattern: $0, options: []) }
    }()

    private static let explicitQuestionRegexes: [NSRegularExpression] = {
        let patterns = [
            "(?i)^(?:est-ce\\s+que|qu['’]est-ce|comment\\s+(?:est-ce|ça|ca|on|tu|vous|il|elle|ils|elles|faire|peut|se|vas?|allez)|pourquoi\\s+(?:est-ce|ça|ca|on|tu|vous|il|elle|ne|pas)|combien\\s+(?:de|d['’]|ça|ca|coûte|vaut|y)|où\\s+(?:est|sont|va|vas|allez|peut|se\\s+trouve)|quel(?:le)?s?\\s+(?:est|sont|heure|jour)|peux-tu|pourrais-tu|peut-on|veux-tu|voulez-vous|auriez-vous|as-tu|avez-vous|dois-je|faut-il)\\b",
            "(?i)^(?:what\\s+(?:is|are|do|does|did|should|can)|why\\s+(?:is|are|do|does|did)|how\\s+(?:do|does|did|can|could|much|many|is|are)|can\\s+you|could\\s+you|would\\s+you|should\\s+we|is\\s+there|are\\s+there)\\b",
            "(?i)(?:,\\s*non|n['’]est-ce\\s+pas|ou\\s+pas|ou\\s+quoi|tu\\s+penses|tu\\s+vois|right)\\s*[.!?]*$"
        ]
        return patterns.compactMap { try? NSRegularExpression(pattern: $0, options: []) }
    }()

    public static func stripSubtitleHallucinations(_ text: String) -> String {
        var out = text
        for regex in subtitleHallucinationRegexes {
            let range = NSRange(out.startIndex..<out.endIndex, in: out)
            out = regex.stringByReplacingMatches(in: out, options: [], range: range, withTemplate: " ")
        }
        if let multiSpace = try? NSRegularExpression(pattern: " {2,}", options: []) {
            let range = NSRange(out.startIndex..<out.endIndex, in: out)
            out = multiSpace.stringByReplacingMatches(in: out, options: [], range: range, withTemplate: " ")
        }
        return out.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    public static func isSyntacticQuestion(_ text: String) -> Bool {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return false }
        let range = NSRange(trimmed.startIndex..<trimmed.endIndex, in: trimmed)
        for rx in explicitQuestionRegexes {
            if rx.firstMatch(in: trimmed, options: [], range: range) != nil {
                return true
            }
        }
        return false
    }

    public static func applyLocalKaonaRules(
        rawText: String,
        beforeText: String? = nil,
        afterText: String? = nil
    ) -> String {
        var out = stripSubtitleHallucinations(rawText)
        if out.isEmpty { return "" }

        let loweredClean = out.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: " .,!?"))
        for snip in customSnippets {
            let trig = snip.trigger.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            if !trig.isEmpty && !snip.expansion.isEmpty {
                if loweredClean == trig || loweredClean == "insère \(trig)" || loweredClean == "insérer \(trig)" || loweredClean == "colle \(trig)" {
                    return snip.expansion
                }
            }
        }

        let replacements: [(String, String)] = [
            // « ben » et « quoi » sont aussi un prénom et un vrai mot : retirés seulement quand les mots
            // autour ne laissent aucun doute.
            ("(?i)(?:^|(?<=[.!?…]\\s))(?-i:[Bb]on (?:ben|bah))(?![\\w'’-])[,.\\s…]+", ""),
            ("(?i)(?:^|\\b)(?:e+u+h+|h+e+u+|h+u+m+|h+m+m+|u+h+|u+m+|e+r+m+|b+a+h+)(?:\\b|(?=\\.))[,\\s.…]*", " "),
            ("(?i)(?:^|(?<=[.!?…]\\s))(?-i:[Bb]en)\\s+(?=(?:oui|non|ouais|voilà)(?![\\w-]))", ""),
            ("(?i)(?:^[ \\t]*|(?<=,\\s))(?-i:ben)\\s+(?=(?:oui|non|ouais|voilà|si|je|j['’]|tu|il|elle|on|nous|ils|elles|c['’]est|ça)(?![\\w-]))", ""),
            ("(?i)(?<!\\bqui)(?<!\\bquand)(?<!\\boù)(?<!\\bcomment)(?<!\\bpourquoi)(?<!\\bcombien)(?<!\\bquoi),\\s*quoi(?=\\s*(?:\\.(?![.\\w])|$))", ""),
            ("\\.{2,}|…+", " "),
            ("(?i)\\b(dans|sur|vers|avec|pour|chez|sous|depuis)\\s+[^.,;!?\\n]{1,50}?[,\\s.…]+(?:non\\s+attends|attends\\s+non|enfin\\s+non|euh\\s+non|ah\\s+non|non\\s+pardon|euh\\s+pardon)(?:\\s+plutôt(?!\\s+qu(?:e\\b|['’])))?\\s+(?=(?:dans|sur|vers|avec|pour|chez|sous|depuis)\\b)", ""),
            ("(?i)\\bde\\s+du\\b", "du"),
            ("(?i)\\bde\\s+des\\b", "des"),
            // « Prends-le la prochaine fois » : un pronom à trait d'union n'est pas une hésitation.
            ("(?i)(?<![-‑])\\ble\\s+la\\b", "la"),
            ("(?i)(?<![-‑])\\bla\\s+le\\b", "le"),
            ("(?i)\\bun\\s+une\\b", "une"),
            ("(?i)\\bune\\s+un\\b", "un"),
            ("(?i)\\bsi\\s+il\\b", "s'il"),
            ("(?i)\\bsi\\s+ils\\b", "s'ils"),
            ("(?i)\\btu\\s+peux\\s+tu\\s+peux\\b", "tu peux"),
            ("(?i)\\bil\\s+y\\s+a\\s+il\\s+y\\s+a\\b", "il y a"),
            ("(?i)\\bc['’]est\\s+c['’]est\\b", "c'est"),
            ("(?i)\\bje\\s+suis\\s+je\\s+suis\\b", "je suis"),
            // Seuls les articles et prépositions doublés sont fondus : « nous nous » reste entier.
            ("(?i)(?<![\\w'’-])(le|la(?!\\s+la\\s+la\\b)|les|un|une|des|du|de|à|au|aux|je|tu|il|ils|et|que|qui|dans|avec|pour|sur|ce|cette|ces|mon|ma|mes|mais|certains|certaines|the|an|and|of)(?<!\\boh la)(?<!\\bla la)(?:\\s+\\1)+(?![\\w'’-])", "$1"),
            ("(?i)\\b((?:\\S+\\s+){2,11}\\S+)(?:[,\\s]+\\1){2,}\\b", "$1"),
            ("(?i)\\b(?:Kaonaya|Kaonaia|Kaonaïa|Kahonaya|Kahonaia|Konaya|Konaia|Caonaya|Caonaia|Kaonayah|(?:Kaona|Kona|Kahona|Chaona)[,\\s-]+(?:ya|ïa|ia|ja))\\b", "Kaonaya"),
            ("(?i)\\b(?:Kona|Carina|Kahona|Kaona)\\s+(?:Speech|Speach|Spitch)\\b", "Kaolu Voice"),
            ("(?i)\\b[KC]a[oh]\\s?l(?:u|ou)\\b", "Kaolu"),
            ("(?i)\\b(?:Kona|Carina|Kahona|Kaona|Kaolu|Kao)\\s+(?:Voice|Flow|Flot|Speak)\\b", "Kaolu Voice"),
            ("(?i)\\b(?:Kona|Carina|Kahona|Kaona)\\s+(?:Sample|Samples)\\b", "Kaolu Sample"),
            ("(?i)\\b(?:Kona|Carina|Kahona|Kaona)\\s+(?:Player)\\b", "Kaolu Player"),
            ("(?i)\\b(?:Kona|Carina|Kahona|Kaona)\\s+(?:Lens)\\b", "Kaolu Cam"),
            ("(?i)\\b(?:Kona|Carina|Kahona|Kaona)\\s+(?:Files)\\b", "Kaolu Files"),
            ("(?i)\\b(?:Kona|Carina|Kahona|Kaona)\\s+(?:Frame)\\b", "Kaolu Lab"),
            ("(?i)\\b(?:Kona|Carina|Kahona|Kaona|Kaolu|Kao)\\s+(?:Ring|Wheel)\\b", "Kaolu Ring"),
            ("(?i)\\b(?:Kona|Carina|Kahona|Kaona)\\s+(?:Studio)\\b", "Kaolu Suite"),
            ("(?i)\\b(?:Kona|Carina|Kahona|Kaona)\\s+(?:Darkroom)\\b", "Kaolu Lab"),
            ("(?i)\\b(?:Kona|Carina|Kahona|Kaona|Kaolu|Kao)\\s+(?:Capture|Clip)\\b", "Kaolu Capture"),
            ("(?i)\\b(?:Kona|Carina|Kahona|Kaona)\\s+Clipboard\\b", "Kaolu Clipboard"),
            ("(?i)\\b(?:Kona|Carina|Kahona|Kaona)\\s+(?:Video|Vidéo)\\b", "Kaolu Player"),
            ("(?i)\\b(?:Kona|Carina|Kahona|Kaona)\\s+(?:OS)\\b", "Kaolu Suite"),
            ("(?i)\\b(?:Kona|Carina|Kahona|Kaona)\\s+(?:Trail)\\b", "Kaona Trail"),
            ("(?i)\\b(?:Kona|Carina|Kahona|Kaona)\\s+(?:Sun)\\b", "Kaona Sun"),
            ("(?i)\\b(?:Kona|Carina|Kahona)\\b", "Kaona"),
            ("(?i)(?<![/\\._\\-\\w])(?:Upwind|Up\\s+Wind|Eupwind|Opwind|Appwind)\\s+Studio(?![.\\-_\\w])", "Uppwind Studio"),
            ("(?i)(?<![/\\._\\-\\w])(?:Upwind|Up\\s+Wind|Eupwind|Opwind|Appwind)\\s+Link(?![.\\-_\\w])", "Uppwind Link"),
            ("(?i)(?<![/\\._\\-\\w])(?:Upwind|Up\\s+Wind|Eupwind|Opwind|Appwind)\\s+OS(?![.\\-_\\w])", "Uppwind OS"),
            ("(?i)(?<![/\\._\\-\\w])(?:Upwind|Up\\s+Wind|Eupwind|Opwind|Appwind)(?![.\\-_\\w])", "Uppwind"),
            ("(?i)\\b(?:Cloud\\s+Code|Claude\\s+Code)\\b", "Claude Code"),
            ("(?i)\\b(?:Work\\s+tree|Worktree)\\b", "Worktree"),
            ("(?i)\\b(?:anti-gravité|anti-gravity|anti\\s+gravity)\\b", "Antigravity"),
            ("(?i)\\b(?:Dynamic\\s+Island|Dynamique\\s+Island)\\b", "Dynamic Island"),
            ("(?i)\\bV[-\\s]Jewels\\b", "/visuals"),
            ("(?i)\\b(?:x\\s*code|ex\\s*code)\\b", "Xcode"),
            ("\\s{2,}", " "),
            // « fichier .env » : un point collé au mot suivant fait partie du nom.
            ("\\s+(,|\\.(?!\\w))", "$1"),
        ]

        for (pattern, repl) in replacements {
            if let regex = try? NSRegularExpression(pattern: pattern, options: []) {
                let range = NSRange(out.startIndex..<out.endIndex, in: out)
                out = regex.stringByReplacingMatches(in: out, options: [], range: range, withTemplate: repl)
            }
        }

        let sortedDict = customDictionary.sorted { $0.word.count > $1.word.count }
        for item in sortedDict {
            let w = item.word.trimmingCharacters(in: .whitespacesAndNewlines)
            let rep = item.replacement.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !w.isEmpty else { continue }
            let target = rep.isEmpty ? w : rep
            let escaped = NSRegularExpression.escapedPattern(for: w)
            let boundaryPattern = w.contains(".")
                ? "(?i)(?<![/\\\\_\\-\\w])\(escaped)(?![_\\-\\w])"
                : "(?i)(?<![/\\\\._\\-\\w])\(escaped)(?![.\\-_\\w])"
            if let regex = try? NSRegularExpression(pattern: boundaryPattern, options: []) {
                let range = NSRange(out.startIndex..<out.endIndex, in: out)
                out = regex.stringByReplacingMatches(in: out, options: [], range: range, withTemplate: target)
            }
        }

        out = out.trimmingCharacters(in: .whitespacesAndNewlines)
        if out.isEmpty { return "" }

        let explicitQ = isSyntacticQuestion(out)
        if explicitQ && !out.hasSuffix("?") {
            while let last = out.last, ".!,:; ".contains(last) {
                out.removeLast()
            }
            out.append(" ?")
        }

        let firstTok = out.split(separator: " ").first.map(String.init) ?? ""
        let firstIsDomainOrUrl = firstTok.contains(".") || firstTok.lowercased().hasPrefix("http") || firstTok.hasPrefix("/")
        if !firstIsDomainOrUrl, let first = out.first, first.isLowercase {
            out = first.uppercased() + out.dropFirst()
        }

        // No full stop is added at the end of a dictation any more (29/11): in a search field, a message
        // or a list it was always one more character to delete. A period the speech engine or the user
        // dictated ("point") is kept; "sans point" removal below is unchanged.

        var leadSpace = ""
        if let b = beforeText, !b.isEmpty {
            let endsWithSpace = b.last?.isWhitespace == true
            let trimmedB = b.trimmingCharacters(in: .whitespaces)
            if let lastChar = trimmedB.last, !"\n\r([{'’\"/".contains(lastChar) {
                leadSpace = endsWithSpace ? "" : " "
                if ",;:".contains(lastChar) || lastChar.isLetter || lastChar.isNumber {
                    let firstWord = out.split(separator: " ").first.map(String.init) ?? ""
                    let cleanFirstWord = firstWord.trimmingCharacters(in: .punctuationCharacters).lowercased()
                    let properNouns: Set<String> = [
                        "kaona", "kaonaya", "uppwind", "antigravity", "claude",
                        "xcode", "iphone", "ipad", "airpods",
                        "macos", "windows", "worktree", "tailscale"
                    ]
                    let customProper = Set(
                        customDictionary.compactMap { entry -> String? in
                            let t = entry.replacement.isEmpty ? entry.word : entry.replacement
                            guard let f = t.first, f.isUppercase else { return nil }
                            return t.split(separator: " ").first.map { String($0).lowercased() }
                        }
                    )
                    if !firstIsDomainOrUrl && !properNouns.contains(cleanFirstWord) && !customProper.contains(cleanFirstWord),
                       let first = out.first, first.isUppercase {
                        out = first.lowercased() + out.dropFirst()
                    }
                }
            }
        }

        var trailSpace = ""
        if let a = afterText, let firstAfter = a.first {
            if !firstAfter.isWhitespace && !".!,?;:)]}".contains(firstAfter) {
                trailSpace = " "
            }
        }

        return "\(leadSpace)\(out)\(trailSpace)"
    }

    /// Ultra-fast formatter used during real-time live field dictation (`liveFieldStreamingDictation`):
    /// normalizes Kaona proper nouns and custom dictionary words,
    /// while intentionally NOT adding a premature trailing period `.` mid-sentence while the user is still speaking.
    public static func formatLiveStreamingPartial(
        rawText: String,
        shouldCapFirst: Bool
    ) -> String {
        var out = stripSubtitleHallucinations(rawText)
        if out.isEmpty { return "" }

        let fastLiveReplacements: [(String, String)] = [
            ("(?i)\\b(?:Kaonaya|Kaonaia|Kaonaïa|Kahonaya|Kahonaia|Konaya|Konaia|Caonaya|Caonaia|Kaonayah|(?:Kaona|Kona|Kahona|Chaona)[,\\s-]+(?:ya|ïa|ia|ja))\\b", "Kaonaya"),
            ("(?i)\\b(?:Kona|Carina|Kahona|Kaona)\\s+(?:Speech|Speach|Spitch)\\b", "Kaolu Voice"),
            ("(?i)\\b[KC]a[oh]\\s?l(?:u|ou)\\b", "Kaolu"),
            ("(?i)\\b(?:Kona|Carina|Kahona|Kaona|Kaolu|Kao)\\s+(?:Voice|Flow|Flot|Speak)\\b", "Kaolu Voice"),
            ("(?i)\\b(?:Kona|Carina|Kahona|Kaona)\\s+(?:OS)\\b", "Kaolu Suite"),
            ("(?i)\\b(?:Kona|Carina|Kahona)\\b", "Kaona"),
            ("(?i)(?<![/\\._\\-\\w])(?:Upwind|Up\\s+Wind|Eupwind|Opwind|Appwind)(?![.\\-_\\w])", "Uppwind"),
            ("(?i)\\b(?:Cloud\\s+Code|Claude\\s+Code)\\b", "Claude Code"),
            ("(?i)\\b(?:anti-gravité|anti-gravity|anti\\s+gravity)\\b", "Antigravity"),
            ("\\s{2,}", " ")
        ]

        for (pattern, repl) in fastLiveReplacements {
            if let regex = try? NSRegularExpression(pattern: pattern, options: []) {
                let range = NSRange(out.startIndex..<out.endIndex, in: out)
                out = regex.stringByReplacingMatches(in: out, options: [], range: range, withTemplate: repl)
            }
        }

        let sortedDict = customDictionary.sorted { $0.word.count > $1.word.count }
        for item in sortedDict {
            let w = item.word.trimmingCharacters(in: .whitespacesAndNewlines)
            let rep = item.replacement.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !w.isEmpty else { continue }
            let target = rep.isEmpty ? w : rep
            let escaped = NSRegularExpression.escapedPattern(for: w)
            let boundaryPattern = w.contains(".")
                ? "(?i)(?<![/\\\\_\\-\\w])\(escaped)(?![_\\-\\w])"
                : "(?i)(?<![/\\\\._\\-\\w])\(escaped)(?![.\\-_\\w])"
            if let regex = try? NSRegularExpression(pattern: boundaryPattern, options: []) {
                let range = NSRange(out.startIndex..<out.endIndex, in: out)
                out = regex.stringByReplacingMatches(in: out, options: [], range: range, withTemplate: target)
            }
        }

        out = out.trimmingCharacters(in: .whitespacesAndNewlines)
        if out.isEmpty { return "" }

        let firstTok = out.split(separator: " ").first.map(String.init) ?? ""
        let firstIsDomainOrUrl = firstTok.contains(".") || firstTok.lowercased().hasPrefix("http") || firstTok.hasPrefix("/")
        if shouldCapFirst {
            if !firstIsDomainOrUrl, let first = out.first, first.isLowercase {
                out = first.uppercased() + out.dropFirst()
            }
        } else {
            let cleanFirstWord = firstTok.trimmingCharacters(in: .punctuationCharacters).lowercased()
            let properNouns: Set<String> = [
                "kaona", "kaonaya", "uppwind", "antigravity", "claude",
                "xcode", "iphone", "ipad", "airpods",
                "macos", "windows", "worktree", "tailscale"
            ]
            let customProper = Set(
                customDictionary.compactMap { entry -> String? in
                    let t = entry.replacement.isEmpty ? entry.word : entry.replacement
                    guard let f = t.first, f.isUppercase else { return nil }
                    return t.split(separator: " ").first.map { String($0).lowercased() }
                }
            )
            if !firstIsDomainOrUrl && !properNouns.contains(cleanFirstWord) && !customProper.contains(cleanFirstWord),
               let first = out.first, first.isUppercase {
                out = first.lowercased() + out.dropFirst()
            }
        }
        return out
    }

    // MARK: - Post-Dictation Auto-Learn Observer (Proper Nouns & URLs on iOS)
    private static func cleanDictToken(_ raw: String) -> String {
        var t = raw.trimmingCharacters(in: CharacterSet(charactersIn: " \t\r\n.,!?;:()[]{}\"'«»“”"))
        let low = t.lowercased()
        if low.hasPrefix("https://") {
            t = String(t.dropFirst(8))
        } else if low.hasPrefix("http://") {
            t = String(t.dropFirst(7))
        }
        if let slashIdx = t.firstIndex(of: "/"), t[..<slashIdx].contains(".") {
            t = String(t[..<slashIdx])
        }
        return t.trimmingCharacters(in: CharacterSet(charactersIn: ".,!?;:"))
    }

    private static func levenshteinRatio(_ a: String, _ b: String) -> Double {
        let s1 = Array(a.lowercased())
        let s2 = Array(b.lowercased())
        if s1 == s2 { return 1.0 }
        let m = s1.count
        let n = s2.count
        if m == 0 || n == 0 { return 0.0 }
        var prev = Array(0...n)
        var curr = Array(repeating: 0, count: n + 1)
        for i in 1...m {
            curr[0] = i
            for j in 1...n {
                let cost = (s1[i - 1] == s2[j - 1]) ? 0 : 1
                curr[j] = min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost)
            }
            prev = curr
        }
        let maxLen = Double(max(m, n))
        return max(0.0, 1.0 - (Double(prev[n]) / maxLen))
    }

    private static func isOrdinaryFrenchInflection(_ orig: String, _ corr: String) -> Bool {
        // Only treat pure lowercase words without dots as potential French plural/verb inflections
        if orig.contains(".") || corr.contains(".") { return false }
        if orig.contains(where: { $0.isUppercase }) || corr.contains(where: { $0.isUppercase }) {
            return false
        }
        let a = orig.lowercased()
        let b = corr.lowercased()
        let pairs: [(String, String)] = [
            ("", "s"), ("", "x"), ("", "e"), ("", "es"), ("", "nt"),
            ("é", "er"), ("é", "ée"), ("é", "és"), ("é", "ées"), ("er", "ez")
        ]
        for (sa, sb) in pairs {
            if a + sb == b && sa.isEmpty { return true }
            if b + sb == a && sa.isEmpty { return true }
            if !sa.isEmpty {
                if a.hasSuffix(sa) && String(a.dropLast(sa.count)) + sb == b { return true }
                if b.hasSuffix(sa) && String(b.dropLast(sa.count)) + sb == a { return true }
            }
        }
        return false
    }

    public static func detectPostDictationCorrection(
        injectedText: String,
        currentText: String
    ) -> KaonaAutoLearnCandidate? {
        let origTokens = injectedText
            .split(whereSeparator: { $0.isWhitespace })
            .map { cleanDictToken(String($0)) }
            .filter { !$0.isEmpty }
        let currTokens = currentText
            .split(whereSeparator: { $0.isWhitespace })
            .map { cleanDictToken(String($0)) }
            .filter { !$0.isEmpty }

        guard !origTokens.isEmpty, !currTokens.isEmpty, origTokens != currTokens else {
            return nil
        }

        var p = 0
        while p < origTokens.count && p < currTokens.count && origTokens[p] == currTokens[p] {
            p += 1
        }
        var s = 0
        while s < (origTokens.count - p)
            && s < (currTokens.count - p)
            && origTokens[origTokens.count - 1 - s] == currTokens[currTokens.count - 1 - s] {
            s += 1
        }

        let origMid = Array(origTokens[p..<(origTokens.count - s)])
        let currMid = Array(currTokens[p..<(currTokens.count - s)])
        guard !origMid.isEmpty, !currMid.isEmpty, currMid.count <= 2 else {
            return nil
        }

        let corr = currMid.joined(separator: " ")
        let maxOrigWords = (corr.contains(".") && currMid.count == 1) ? 4 : 2
        guard origMid.count <= maxOrigWords else { return nil }
        let orig = origMid.joined(separator: " ")

        guard orig.count >= 3, corr.count >= 3, orig.count <= 64, corr.count <= 64, orig != corr else {
            return nil
        }

        // Prevent mid-backspacing intermediate fragments (e.g. `docs.exam` while editing `docs.exampel.fr`)
        if orig.lowercased().hasPrefix(corr.lowercased()) && corr.count < orig.count {
            return nil
        }
        if orig.contains(".") || corr.contains(".") {
            // Dotted domain candidate must have a complete >= 2-letter TLD (`.fr`, `.com`, `.io`, etc.)
            let parts = corr.split(separator: ".", omittingEmptySubsequences: false)
            guard parts.count >= 2,
                  let tld = parts.last,
                  tld.count >= 2,
                  tld.count <= 10,
                  tld.allSatisfy({ $0.isLetter }) else {
                return nil
            }
        }

        if isOrdinaryFrenchInflection(orig, corr) {
            return nil
        }

        let ratio = levenshteinRatio(orig.replacingOccurrences(of: " point ", with: "."), corr)
        guard ratio >= 0.48 else { return nil }

        // Skip if already present with identical replacement in customDictionary
        if customDictionary.contains(where: {
            $0.word.caseInsensitiveCompare(orig) == .orderedSame && $0.replacement == corr
        }) {
            return nil
        }

        return KaonaAutoLearnCandidate(original: orig, corrected: corr)
    }

    public static func addLearnedDictionaryEntry(original: String, corrected: String) {
        let w = original.trimmingCharacters(in: .whitespacesAndNewlines)
        let r = corrected.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !w.isEmpty, !r.isEmpty else { return }

        var list = customDictionary
        if let idx = list.firstIndex(where: { $0.word.caseInsensitiveCompare(w) == .orderedSame }) {
            list[idx].word = w
            list[idx].replacement = r
        } else {
            list.insert(KaonaDictEntry(word: w, replacement: r), at: 0)
        }
        customDictionary = list

        // Queue outgoing Kaolu Account mutation in Shared Keychain (and mirror to UserDefaults) so App/Daemon pushes it to PC/Mac on sync
        let normalizedKey = w.lowercased()
        let itemId = Insecure.SHA1.hash(data: Data(normalizedKey.utf8)).map { String(format: "%02x", $0) }.joined()
        let payloadObj: [String: Any] = [
            "word": w,
            "replacement": r,
            "category": w.contains(".") || r.contains(".") ? "url" : "general",
            "source": "ios_auto_learn",
            "is_auto_learned": true,
            "is_active": 1
        ]
        let payloadJson = (try? JSONSerialization.data(withJSONObject: payloadObj)).flatMap { String(data: $0, encoding: .utf8) }
        struct LocalPendingMutation: Codable {
            var kind: String
            var itemId: String
            var jsonPayload: String?
            var deleted: Bool
            var atMs: Int64
        }
        var queue: [LocalPendingMutation] = []
        let existingData = getSharedKeychainData(forKey: "kaona_id_pending_mutations")
            ?? sharedDefaults.data(forKey: "kaona_id_pending_mutations")
        if let existingData = existingData,
           let decoded = try? JSONDecoder().decode([LocalPendingMutation].self, from: existingData) {
            queue = decoded.filter { !($0.kind == "dictionary" && $0.itemId == itemId) }
        }
        queue.append(
            LocalPendingMutation(
                kind: "dictionary",
                itemId: itemId,
                jsonPayload: payloadJson,
                deleted: false,
                atMs: nextAccountDate()
            )
        )
        if let encodedQueue = try? JSONEncoder().encode(queue) {
            sharedDefaults.set(encodedQueue, forKey: "kaona_id_pending_mutations")
            setSharedKeychainData(encodedQueue, forKey: "kaona_id_pending_mutations")
        }
        postDarwinNotification(darwinSettingsChanged)
    }

    public static func postDarwinNotification(_ name: String) {
        let center = CFNotificationCenterGetDarwinNotifyCenter()
        CFNotificationCenterPostNotification(center, CFNotificationName(name as CFString), nil, nil, true)
    }

    #if KAONA_MAIN_APP
    /// Configures `.playAndRecord` while preserving 100% Hi-Fi stereo Bluetooth `A2DP` output
    /// (preventing muffled `HFP / SCO` mono call audio on Twitch PiP, YouTube, Spotify, Music)
    /// unless the user explicitly opted into `useBluetoothMicHFP`.
    public static func configureHiFiPlayAndRecordSession(
        mode: AVAudioSession.Mode = .default,
        useBluetoothMicHFP: Bool = KaonaSharedConfig.keyboardSettings.useBluetoothMicHFP
    ) throws {
        let session = AVAudioSession.sharedInstance()
        var opts: AVAudioSession.CategoryOptions = [.defaultToSpeaker, .allowBluetoothA2DP, .mixWithOthers]
        if useBluetoothMicHFP {
            opts.insert(.allowBluetoothHFP)
        }
        try session.setCategory(.playAndRecord, mode: mode, options: opts)
        try session.setActive(true)

        if !useBluetoothMicHFP {
            let hasWiredMic = session.availableInputs?.contains(where: {
                $0.portType == .headsetMic || $0.portType == .usbAudio
            }) ?? false
            if !hasWiredMic,
               let builtInMic = session.availableInputs?.first(where: { $0.portType == .builtInMic }),
               session.preferredInput?.uid != builtInMic.uid {
                try? session.setPreferredInput(builtInMic)
            }
        } else if session.preferredInput != nil {
            try? session.setPreferredInput(nil)
        }
    }
    #endif
}

/// Signature HMAC-SHA256 des requêtes vers la passerelle mobile du PC.
/// Doit rester identique à `engine/mobile_signing.py` (mêmes vecteurs de test :
/// `engine/tests/vectors/gateway_v3.json`).
/// À appeler juste avant l'envoi, après avoir fixé `httpMethod` et `httpBody`,
/// avec le chemin littéral de la route (ex. "/api/mobile/agent") ; une fois par tentative.
/// Le nonce renvoyé sert ensuite à `verifyResponse` pour lier la réponse à cette requête.
///
/// - Appairage v3 (`KaonaSharedConfig.hasV3Pairing`) : KAONA-HMAC-V2 avec `X-Kaona-Device` et le
///   secret de l'appareil ; la passerelle est jointe en HTTPS épinglé (`KaonaNetworkGate`).
/// - Sinon, appairage v1 (psk) : KAONA-HMAC-V1, inchangé.
public enum KaonaGatewaySigner {
    public static let version = "KAONA-HMAC-V1"
    public static let versionV2 = "KAONA-HMAC-V2"
    public static let responseVersionV1 = "KAONA-HMAC-V1-RESP"
    public static let responseVersionV2 = "KAONA-HMAC-V2-RESP"
    public static let responseSignatureHeader = "X-Kaona-Response-Signature"

    private static func hex<D: Sequence>(_ bytes: D) -> String where D.Element == UInt8 {
        bytes.map { String(format: "%02x", $0) }.joined()
    }

    private static func hmacHex(secret: String, message: String) -> String {
        let mac = HMAC<SHA256>.authenticationCode(for: Data(message.utf8), using: SymmetricKey(data: Data(secret.utf8)))
        return hex(mac)
    }

    private static func sha256Hex(_ data: Data) -> String {
        hex(SHA256.hash(data: data))
    }

    public static func signature(secret: String, method: String, path: String, timestamp: String, nonce: String, body: Data) -> String {
        let canonical = [version, method.uppercased(), path, timestamp, nonce, sha256Hex(body)].joined(separator: "\n")
        return hmacHex(secret: secret, message: canonical)
    }

    /// KAONA-HMAC-V2 (appairage v3) : comme la v1, avec l'identifiant de l'appareil en 2e ligne.
    public static func signatureV2(secret: String, deviceId: String, method: String, path: String, timestamp: String, nonce: String, body: Data) -> String {
        let canonical = [versionV2, deviceId, method.uppercased(), path, timestamp, nonce, sha256Hex(body)].joined(separator: "\n")
        return hmacHex(secret: secret, message: canonical)
    }

    /// Signature attendue d'une réponse : KAONA-HMAC-V2-RESP si `deviceId` est donné, sinon V1-RESP.
    public static func responseSignature(secret: String, deviceId: String?, nonce: String, status: Int, body: Data) -> String {
        var parts: [String] = []
        if let deviceId = deviceId, !deviceId.isEmpty {
            parts = [responseVersionV2, deviceId]
        } else {
            parts = [responseVersionV1]
        }
        parts += [nonce, String(status), sha256Hex(body)]
        return hmacHex(secret: secret, message: parts.joined(separator: "\n"))
    }

    /// Comparaison en temps constant de deux chaînes hexadécimales (après mise en minuscules).
    private static func constantTimeEquals(_ a: String, _ b: String) -> Bool {
        let x = Array(a.lowercased().utf8)
        let y = Array(b.lowercased().utf8)
        guard x.count == y.count, !x.isEmpty else { return false }
        var diff: UInt8 = 0
        for i in 0..<x.count {
            diff |= x[i] ^ y[i]
        }
        return diff == 0
    }

    /// Signe la requête et renvoie le nonce utilisé, ou nil si aucun secret n'est enregistré
    /// (requête envoyée sans signature, comme avant).
    @discardableResult
    public static func sign(_ request: inout URLRequest, path: String) -> String? {
        let timestamp = String(Int(Date().timeIntervalSince1970))
        var random = [UInt8](repeating: 0, count: 16)
        let method = (request.httpMethod ?? "GET").uppercased()
        let body = request.httpBody ?? Data()

        if KaonaSharedConfig.hasV3Pairing {
            let deviceId = KaonaSharedConfig.gatewayDeviceId
            let secret = KaonaSharedConfig.gatewayDeviceSecret
            guard SecRandomCopyBytes(kSecRandomDefault, random.count, &random) == errSecSuccess else { return nil }
            let nonce = hex(random)
            let sig = signatureV2(secret: secret, deviceId: deviceId, method: method, path: path, timestamp: timestamp, nonce: nonce, body: body)
            request.setValue(nil, forHTTPHeaderField: "X-Kaona-Mobile-Token")
            request.setValue(deviceId, forHTTPHeaderField: "X-Kaona-Device")
            request.setValue(timestamp, forHTTPHeaderField: "X-Kaona-Timestamp")
            request.setValue(nonce, forHTTPHeaderField: "X-Kaona-Nonce")
            request.setValue(sig, forHTTPHeaderField: "X-Kaona-Signature")
            return nonce
        }

        let secret = KaonaSharedConfig.mobileEngineToken.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !secret.isEmpty else { return nil }
        guard SecRandomCopyBytes(kSecRandomDefault, random.count, &random) == errSecSuccess else { return nil }
        let nonce = hex(random)
        let sig = signature(secret: secret, method: method, path: path, timestamp: timestamp, nonce: nonce, body: body)
        request.setValue(nil, forHTTPHeaderField: "X-Kaona-Mobile-Token")
        request.setValue(nil, forHTTPHeaderField: "X-Kaona-Device")
        request.setValue(timestamp, forHTTPHeaderField: "X-Kaona-Timestamp")
        request.setValue(nonce, forHTTPHeaderField: "X-Kaona-Nonce")
        request.setValue(sig, forHTTPHeaderField: "X-Kaona-Signature")
        return nonce
    }

    /// Whether the computer at `base` keeps nothing of a dictation marked `private`, which its signed ping says.
    /// One that does not know the mark ignores it: a password is then not dictated through it.
    /// Only a v3 pairing has an encrypted link and an answer that is always signed: without it, no computer does.
    public static func keepsNothingOfPrivateDictations(base: String) async -> Bool {
        guard KaonaSharedConfig.hasV3Pairing else { return false }
        guard !base.isEmpty, let url = URL(string: "\(base)/api/mobile/ping") else { return false }
        var req = URLRequest(url: url)
        req.httpMethod = "GET"
        req.timeoutInterval = 1.5
        let nonce = sign(&req, path: "/api/mobile/ping")
        guard let (data, resp) = try? await KaonaNetworkGate.data(for: req),
              (resp as? HTTPURLResponse)?.statusCode == 200,
              verifyResponse(resp, data: data, nonce: nonce),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return false }
        return (json["private_dictation"] as? Bool) == true
    }

    /// Vérifie `X-Kaona-Response-Signature` avant d'utiliser le contenu d'une réponse.
    /// - Réponse non 2xx : renvoie true (elle n'est pas signée ; ne la lire que pour le motif).
    /// - Appairage v3 : la signature est obligatoire ; absente, fausse ou sans nonce -> false.
    /// - Appairage v1 : vérifiée si l'en-tête est présent (fausse -> false) ; absente -> true
    ///   (PC ancien, HTTP non protégé de toute façon).
    public static func verifyResponse(_ response: URLResponse?, data: Data, nonce: String?) -> Bool {
        guard let http = response as? HTTPURLResponse else { return false }
        guard (200...299).contains(http.statusCode) else { return true }
        let got = (http.value(forHTTPHeaderField: responseSignatureHeader) ?? "")
            .trimmingCharacters(in: .whitespacesAndNewlines)

        if KaonaSharedConfig.hasV3Pairing {
            guard let nonce = nonce, !nonce.isEmpty, !got.isEmpty else { return false }
            let expected = responseSignature(
                secret: KaonaSharedConfig.gatewayDeviceSecret,
                deviceId: KaonaSharedConfig.gatewayDeviceId,
                nonce: nonce,
                status: http.statusCode,
                body: data
            )
            return constantTimeEquals(expected, got)
        }

        if got.isEmpty { return true }
        let secret = KaonaSharedConfig.mobileEngineToken.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let nonce = nonce, !nonce.isEmpty, !secret.isEmpty else { return false }
        let expected = responseSignature(secret: secret, deviceId: nil, nonce: nonce, status: http.statusCode, body: data)
        return constantTimeEquals(expected, got)
    }

    /// 401 `unknown_device` (appareil révoqué sur le PC) ou `pairing_upgrade_required` reçu en HTTPS :
    /// oublie l'appairage v3 local et renvoie le texte `detail` du PC (« réappaire ce téléphone »).
    /// Ignoré en HTTP clair, où ce refus pourrait être forgé. Renvoie nil dans tous les autres cas.
    @discardableResult
    public static func handlePairingRejection(_ response: URLResponse?, data: Data) -> String? {
        guard let http = response as? HTTPURLResponse, http.statusCode == 401,
              http.url?.scheme?.lowercased() == "https",
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let reason = json["reason"] as? String,
              reason == "unknown_device" || reason == "pairing_upgrade_required" else {
            return nil
        }
        KaonaSharedConfig.clearV3Pairing()
        let detail = ((json["detail"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return detail.isEmpty ? "Réappaire ce téléphone depuis le PC." : detail
    }
}

/// Appairage v3 : lien `kaonaspeech://pair?v=3&host=&port=&fp=&pc=` puis inscription
/// unique `POST https://host:port/api/mobile/v3/enroll` avec le code affiché sur le PC, en TLS
/// épinglé sur `fp`. Voir `engine/mobile_gateway.py` (enroll) et `engine/gateway_tls.py`.
public enum KaonaGatewayPairingV3 {
    public static let enrollPath = "/api/mobile/v3/enroll"
    // Pas de port par défaut : il vient toujours du lien (`port=`) puis de la réponse d'inscription.

    public struct Link: Identifiable, Equatable {
        public let id = UUID()
        public let host: String
        public let port: Int
        public let fingerprint: String
        public let pcName: String
    }

    public struct Enrollment {
        public let deviceId: String
        public let secret: String
        public let pcName: String
        public let fingerprint: String
        public let port: Int
        public let tailscaleHosts: [String]
    }

    /// Échec de l'inscription ; `message` est prêt à afficher (souvent le `detail` du PC).
    public struct EnrollError: LocalizedError {
        public let message: String
        public var errorDescription: String? { message }
    }

    public static func isValidFingerprint(_ s: String) -> Bool {
        s.range(of: "^[0-9a-f]{64}$", options: .regularExpression) != nil
    }

    public static func isValidDeviceId(_ s: String) -> Bool {
        s.range(of: "^[0-9a-f]{32}$", options: .regularExpression) != nil
    }

    /// Nombre de groupes de 4 caractères de l'empreinte courte affichée par le PC.
    public static let fingerprintGroups = 4

    /// Groupe demandé à l'utilisateur, tiré au hasard une fois par feuille.
    public static func randomFingerprintGroup() -> Int {
        Int.random(in: 0..<fingerprintGroups)
    }

    /// Vrai si `typed` (4 caractères hexadécimaux ASCII, casse et espaces ignorés) est
    /// le groupe `group` (0 à 3) de l'empreinte courte de `fingerprint`, telle que le PC l'affiche.
    /// L'app n'a pas de lecteur de QR Code intégré : un lien v3 peut venir d'une autre app ou d'une
    /// page web. L'utilisateur recopie depuis l'écran du PC un morceau que la feuille n'affiche pas.
    public static func fingerprintGroupMatches(_ fingerprint: String, group: Int, typed: String) -> Bool {
        let fp = fingerprint.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard isValidFingerprint(fp), (0..<fingerprintGroups).contains(group) else { return false }
        let clean = String(typed.unicodeScalars.filter { !CharacterSet.whitespacesAndNewlines.contains($0) }).uppercased()
        guard clean.range(of: "^[0-9A-F]{4}$", options: .regularExpression) != nil else { return false }
        let chars = Array(fp.uppercased())
        let expected = String(chars[(group * 4)..<(group * 4 + 4)])
        return expected == clean
    }

    /// 16 premiers caractères en majuscules, groupés par 4 : `AB12 CD34 EF56 7890`.
    public static func shortFingerprint(_ fp: String) -> String {
        let head = Array(fp.uppercased().prefix(16))
        return stride(from: 0, to: head.count, by: 4)
            .map { String(head[$0..<min($0 + 4, head.count)]) }
            .joined(separator: " ")
    }

    /// Hôte fait seulement de lettres, chiffres, points et tirets (pas de `/`, `@`, `:`).
    public static func hasSafeHostCharacters(_ host: String) -> Bool {
        let allowed = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.-")
        return !host.isEmpty && host.unicodeScalars.allSatisfy { allowed.contains($0) }
    }

    /// Réseau local privé ou VPN maillé (mêmes règles que le lien v2).
    public static func isPrivateOrTailscaleHost(_ rawHost: String) -> Bool {
        let host = rawHost.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if host.isEmpty { return false }
        if host == "localhost" || host == "127.0.0.1" || host == "::1" { return true }
        if host.hasSuffix(".local") || host.hasSuffix(".lan") || host.hasSuffix(".ts.net") { return true }

        let parts = host.split(separator: ".")
        if parts.count == 4,
           let a = Int(parts[0]), let b = Int(parts[1]), let c = Int(parts[2]), let d = Int(parts[3]),
           (0...255).contains(a), (0...255).contains(b), (0...255).contains(c), (0...255).contains(d) {
            if a == 10 { return true } // 10.0.0.0/8
            if a == 172 && (16...31).contains(b) { return true } // 172.16.0.0/12
            if a == 192 && b == 168 { return true } // 192.168.0.0/16
            if a == 127 { return true } // 127.0.0.0/8
            if a == 169 && b == 254 { return true } // 169.254.0.0/16
            if a == 100 && (64...127).contains(b) { return true } // CGNAT 100.64.0.0/10
            return false
        }
        return false
    }

    /// Lit les paramètres d'un lien v3 (`v=3` déjà vérifié par l'appelant). Clé dupliquée : la
    /// première valeur compte. Renvoie nil si un champ est absent ou invalide.
    public static func parseLink(_ q: [String: String]) -> Link? {
        guard q["v"] == "3",
              let host = q["host"]?.trimmingCharacters(in: .whitespacesAndNewlines),
              hasSafeHostCharacters(host), isPrivateOrTailscaleHost(host),
              let portRaw = q["port"], let portNum = Int(portRaw), (1...65535).contains(portNum),
              let fpRaw = q["fp"] else {
            return nil
        }
        let fp = fpRaw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard isValidFingerprint(fp) else { return nil }
        let pc = (q["pc"] ?? q["name"] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return Link(host: host, port: portNum, fingerprint: fp, pcName: pc.isEmpty ? "PC" : String(pc.prefix(80)))
    }

    public static func baseURL(host: String, port: Int) -> String {
        "https://\(host):\(port)"
    }

    /// Inscription : envoie le code (chiffres seulement) en TLS épinglé sur `link.fingerprint`.
    /// Ne modifie aucun réglage : l'appelant enregistre le résultat avec `apply`.
    public static func enroll(link: Link, code: String, deviceName: String) async throws -> Enrollment {
        let digits = code.filter { $0.isASCII && $0.isNumber }
        guard !digits.isEmpty else {
            throw EnrollError(message: KaonaL10n.tr("pair.type_code"))
        }
        var comps = URLComponents()
        comps.scheme = "https"
        comps.host = link.host
        comps.port = link.port
        comps.path = enrollPath
        guard let url = comps.url else {
            throw EnrollError(message: KaonaL10n.tr("pair.bad_address"))
        }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.timeoutInterval = 10.0
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        let payload: [String: Any] = [
            "code": digits,
            "device_name": String(deviceName.prefix(60)),
            "platform": "ios"
        ]
        req.httpBody = try? JSONSerialization.data(withJSONObject: payload)

        let session = KaonaNetworkGate.makePinnedSession(fingerprint: link.fingerprint)
        defer { session.finishTasksAndInvalidate() }

        let result: (Data, URLResponse)
        do {
            result = try await KaonaNetworkGate.data(for: req, session: session)
        } catch let strict as KaonaStrictOfflineError {
            throw EnrollError(message: strict.errorDescription ?? "")
        } catch {
            let ns = error as NSError
            let pinned = ns.domain == NSURLErrorDomain && (ns.code == NSURLErrorCancelled
                || ns.code == NSURLErrorServerCertificateUntrusted
                || ns.code == NSURLErrorSecureConnectionFailed)
            if pinned {
                throw EnrollError(message: KaonaL10n.tr("pair.bad_certificate"))
            }
            throw EnrollError(message: KaonaL10n.tr("pair.unreachable", with: [ns.code]))
        }
        let (data, resp) = result

        guard let http = resp as? HTTPURLResponse else {
            throw EnrollError(message: KaonaL10n.tr("pair.failed"))
        }
        let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
        guard http.statusCode == 200 else {
            let detail = ((json["detail"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            if !detail.isEmpty {
                throw EnrollError(message: detail)
            }
            let reason = (json["reason"] as? String) ?? "http_\(http.statusCode)"
            throw EnrollError(message: KaonaL10n.tr("pair.refused_reason", with: [reason]))
        }

        let deviceId = ((json["device_id"] as? String) ?? "").lowercased()
        let secret = (json["secret"] as? String) ?? ""
        let fp = ((json["fingerprint"] as? String) ?? "").lowercased()
        guard (json["ok"] as? Bool) == true,
              isValidDeviceId(deviceId),
              secret.count >= 32,
              fp == link.fingerprint else {
            throw EnrollError(message: KaonaL10n.tr("pair.failed"))
        }
        let port = (json["port"] as? Int).flatMap { (1...65535).contains($0) ? $0 : nil } ?? link.port
        let tsHosts = ((json["tailscale_hosts"] as? [Any]) ?? [])
            .compactMap { ($0 as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { hasSafeHostCharacters($0) && isPrivateOrTailscaleHost($0) }
        let pcName = ((json["pc"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return Enrollment(
            deviceId: deviceId,
            secret: secret,
            pcName: pcName.isEmpty ? link.pcName : String(pcName.prefix(80)),
            fingerprint: fp,
            port: port,
            tailscaleHosts: tsHosts
        )
    }

    /// Enregistre l'inscription : secret et empreinte dans le trousseau partagé, base principale
    /// `https://host:port`, repli VPN, ancien secret v1 effacé, PC activé.
    public static func apply(_ enrollment: Enrollment, link: Link) {
        // Adresses HTTPS d'abord : à aucun moment l'appairage v3 n'existe avec une base `http://`.
        KaonaSharedConfig.engineBaseURL = baseURL(host: link.host, port: link.port)
        if let ts = enrollment.tailscaleHosts.first {
            KaonaSharedConfig.tailscaleEngineBaseURL = baseURL(host: ts, port: enrollment.port)
        } else {
            KaonaSharedConfig.tailscaleEngineBaseURL = ""
        }
        KaonaSharedConfig.saveV3Pairing(
            deviceId: enrollment.deviceId,
            secret: enrollment.secret,
            fingerprint: enrollment.fingerprint
        )
        KaonaSharedConfig.mobileEngineToken = ""
        KaonaSharedConfig.pairedPcName = enrollment.pcName
        KaonaSharedConfig.useHomePcWhenAvailable = true
        KaonaSharedConfig.postDarwinNotification(KaonaSharedConfig.darwinSettingsChanged)
    }
}
