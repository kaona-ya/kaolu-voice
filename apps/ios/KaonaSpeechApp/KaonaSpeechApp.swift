import SwiftUI
import AppIntents
import AVFoundation
import PhotosUI
import Speech
import UIKit

// MARK: - iPhone 16 Pro Max Action Button & Siri Shortcuts AppIntents
@available(iOS 16.0, *)
struct KaonaToggleDictationIntent: AppIntent {
    static var title: LocalizedStringResource = "Dictate with Kaolu Voice"
    static var description = IntentDescription("Starts or finishes a Kaolu Voice voice dictation (Action Button, Back Tap, or Shortcuts).")
    static var openAppWhenRun: Bool = false

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        let daemon = FlowAudioDaemon.shared
        if !daemon.isDaemonRunning {
            daemon.startBackgroundFlowSession()
        }
        daemon.toggleRecording(asVoiceNote: false)
        let lang = daemon.uiLanguage
        let msg = daemon.state == "listening"
            ? KaonaL10n.speakNowPrompt(lang)
            : KaonaL10n.aiCleanupPrompt(lang)
        return .result(dialog: IntentDialog(stringLiteral: msg))
    }
}

@available(iOS 16.0, *)
struct KaonaVoiceNoteIntent: AppIntent {
    static var title: LocalizedStringResource = "New Voice Note in Kaolu Voice"
    static var description = IntentDescription("Dictates and saves a quick Voice Note synced via Kaolu Account.")
    static var openAppWhenRun: Bool = false

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        let daemon = FlowAudioDaemon.shared
        if !daemon.isDaemonRunning {
            daemon.startBackgroundFlowSession()
        }
        daemon.toggleRecording(asVoiceNote: true)
        let lang = daemon.uiLanguage
        let msg = daemon.state == "listening"
            ? KaonaL10n.speakNowPrompt(lang)
            : KaonaL10n.aiCleanupPrompt(lang)
        return .result(dialog: IntentDialog(stringLiteral: msg))
    }
}

@available(iOS 16.0, *)
struct KaonaAskAssistantIntent: AppIntent {
    static var title: LocalizedStringResource = "Ask Kaolu (Voice Agent)"
    static var description = IntentDescription("Triggers the 'Dis Kaolu / Hey Kaolu' voice agent to create calendar events, reminders, notes, translations, or PC tasks.")
    static var openAppWhenRun: Bool = true

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        NotificationCenter.default.post(name: .kaonaSelectDashboardTab, object: 0)
        KaonaAssistantAgent.shared.startVoicePrompt()
        let lang = FlowAudioDaemon.shared.uiLanguage
        let msg = KaonaL10n.tr("assistant.listening", lang)
        return .result(dialog: IntentDialog(stringLiteral: msg))
    }
}

@available(iOS 16.0, *)
struct KaonaPromptArchitectIntent: AppIntent {
    static var title: LocalizedStringResource = "Dictate a Prompt"
    static var description = IntentDescription("Opens Prompt Architect: speak freely, then send the prompt to your computer.")
    static var openAppWhenRun: Bool = true

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        NotificationCenter.default.post(name: .kaonaSelectDashboardTab, object: 0)
        NotificationCenter.default.post(name: .kaonaOpenPromptArchitect, object: true)
        let lang = FlowAudioDaemon.shared.uiLanguage
        let msg = KaonaL10n.tr("architect.ready", lang)
        return .result(dialog: IntentDialog(stringLiteral: msg))
    }
}

@available(iOS 16.0, *)
struct KaonaTimeMachineShortcutIntent: AppIntent {
    static var title: LocalizedStringResource = "Rewind 30 Seconds"
    static var description = IntentDescription("Turns the last 30 or 60 seconds into a note, and copies it. Rewind must be on.")
    static var openAppWhenRun: Bool = false

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        let daemon = FlowAudioDaemon.shared
        let lang = daemon.uiLanguage
        if let text = await daemon.captureTimeMachineRetroactive(injectToKeyboard: true), !text.isEmpty {
            return .result(dialog: IntentDialog(stringLiteral: text))
        }
        let msg = KaonaL10n.tr("rewind.nothing", lang)
        return .result(dialog: IntentDialog(stringLiteral: msg))
    }
}

@available(iOS 16.0, *)
enum KaonaHostAppChoice: String, AppEnum {
    case claude = "claude"
    case messages = "messages"
    case discord = "discord"
    case whatsapp = "whatsapp"
    case telegram = "telegram"
    case messenger = "messenger"
    case mail = "mail"
    case gmail = "gmail"
    case outlook = "outlook"
    case slack = "slack"
    case notion = "notion"
    case notes = "notes"
    case chatgpt = "chatgpt"
    case instagram = "instagram"
    case chrome = "chrome"
#if !KAONA_APP_STORE
    case pokemongo = "pokemongo"
#endif

    static var typeDisplayRepresentation: TypeDisplayRepresentation = "Host App"

#if KAONA_APP_STORE
    static var caseDisplayRepresentations: [KaonaHostAppChoice: DisplayRepresentation] = [
        .claude: "Claude",
        .messages: "Messages",
        .discord: "Discord",
        .whatsapp: "WhatsApp",
        .telegram: "Telegram",
        .messenger: "Messenger",
        .mail: "Mail",
        .gmail: "Gmail",
        .outlook: "Outlook",
        .slack: "Slack",
        .notion: "Notion",
        .notes: "Notes",
        .chatgpt: "ChatGPT",
        .instagram: "Instagram",
        .chrome: "Chrome"
    ]
#else
    static var caseDisplayRepresentations: [KaonaHostAppChoice: DisplayRepresentation] = [
        .claude: "Claude",
        .messages: "Messages",
        .discord: "Discord",
        .whatsapp: "WhatsApp",
        .telegram: "Telegram",
        .messenger: "Messenger",
        .mail: "Mail",
        .gmail: "Gmail",
        .outlook: "Outlook",
        .slack: "Slack",
        .notion: "Notion",
        .notes: "Notes",
        .chatgpt: "ChatGPT",
        .instagram: "Instagram",
        .chrome: "Chrome",
        .pokemongo: "Pokémon GO"
    ]
#endif
}

@available(iOS 16.0, *)
struct KaonaRememberHostAppIntent: AppIntent {
    static var title: LocalizedStringResource = "Remember Active App for Auto-Return"
    static var description = IntentDescription("Silently records the foreground app in Kaolu Voice so any Cold-Start keyboard dictation bounces right back to that app automatically.")
    static var openAppWhenRun: Bool = false

    @Parameter(title: "Opened App")
    var app: KaonaHostAppChoice

    @MainActor
    func perform() async throws -> some IntentResult {
        KaonaSharedConfig.recordForegroundHostApp(id: app.rawValue)
        return .result()
    }
}

@available(iOS 16.0, *)
struct KaonaTrackOpenedAppIntent: AppIntent {
    static var title: LocalizedStringResource = "Track Opened App Dynamically (Shortcut Input)"
    static var description = IntentDescription("Pass 'Shortcut Input' in a single multi-app iOS Personal Automation ('App -> Is Opened -> Run Immediately') so Kaolu Voice always knows the exact previous app to bounce back to.")
    static var openAppWhenRun: Bool = false

    @Parameter(title: "Opened App Name (Shortcut Input)")
    var appName: String

    @MainActor
    func perform() async throws -> some IntentResult {
        KaonaSharedConfig.recordForegroundHostApp(id: appName)
        return .result()
    }
}

@available(iOS 16.0, *)
struct KaonaShortcutsProvider: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: KaonaToggleDictationIntent(),
            phrases: [
                "Dictate with \(.applicationName)",
                "Dicter avec \(.applicationName)"
            ],
            shortTitle: "Dictate (Kaolu)",
            systemImageName: "waveform.circle.fill"
        )
        AppShortcut(
            intent: KaonaTimeMachineShortcutIntent(),
            phrases: [
                "Catch last 30 seconds with \(.applicationName)",
                "Rattraper avec \(.applicationName)"
            ],
            shortTitle: "Rewind 30 s",
            systemImageName: "gobackward.30"
        )
        AppShortcut(
            intent: KaonaPromptArchitectIntent(),
            phrases: [
                "Prompt Architect with \(.applicationName)",
                "Architecte prompt \(.applicationName)"
            ],
            shortTitle: "Prompt Architect",
            systemImageName: "terminal.fill"
        )
        AppShortcut(
            intent: KaonaAskAssistantIntent(),
            phrases: [
                "Ask \(.applicationName)",
                "Hey \(.applicationName)",
                "Demander à \(.applicationName)"
            ],
            shortTitle: "Dis Kaolu",
            systemImageName: "waveform"
        )
        AppShortcut(
            intent: KaonaVoiceNoteIntent(),
            phrases: [
                "Voice note with \(.applicationName)",
                "Note vocale avec \(.applicationName)"
            ],
            shortTitle: "Voice Note",
            systemImageName: "note.text.badge.plus"
        )
    }
}

private extension Notification.Name {
    static let kaonaSelectDashboardTab = Notification.Name("fr.lucasmoreau.kaonaspeech.selectDashboardTab")
    static let kaonaSelectNotesSubMode = Notification.Name("fr.lucasmoreau.kaonaspeech.selectNotesSubMode")
    static let kaonaOpenPromptArchitect = Notification.Name("fr.lucasmoreau.kaonaspeech.openPromptArchitect")
    static let kaonaOpenClipboardVault = Notification.Name("fr.lucasmoreau.kaonaspeech.openClipboardVault")
}

// MARK: - Main App
public struct KaonaPendingPairing: Identifiable {
    public let id = UUID()
    public let host: String
    public let port: String
    public let psk: String
    public let pcName: String
}

@main
struct KaonaSpeechApp: App {
    init() {
        // Before anything reads the keychain.
        KaonaInstallMark.thisInstallation?.run()
        #if !KAONA_APP_STORE
        KaonaClosingLog.shared.open()
        #endif
        #if targetEnvironment(simulator)
        KaonaDebugDemo.seedIfRequested()
        #endif
    }

    @StateObject private var daemon = FlowAudioDaemon.shared
    @State private var pendingPairing: KaonaPendingPairing? = nil
    /// Lien d'appairage v3 en attente de confirmation et du code affiché sur le PC.
    @State private var pendingPairingV3: KaonaGatewayPairingV3.Link? = nil
    /// Lien à l'ancien format refusé, car un appairage v3 existe.
    @State private var legacyPairingBlocked: Bool = false

    private func isPrivateOrTailscaleHost(_ rawHost: String) -> Bool {
        KaonaGatewayPairingV3.isPrivateOrTailscaleHost(rawHost)
    }

    /// `kaonaspeech://pair` : v3 (`v=3`, TLS épinglé, code saisi) ou ancien format v2 (`psk`).
    /// Un lien v3 ne retombe jamais sur le chemin v2.
    private func handlePairLink(_ url: URL) {
        guard let comps = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return }
        // Une clé en double (`host=a&host=b`) faisait planter
        // uniqueKeysWithValues ; on garde la première valeur.
        let q = Dictionary((comps.queryItems ?? []).compactMap { item in
            item.value.map { (item.name, $0) }
        }, uniquingKeysWith: { first, _ in first })

        let version = q["v"]?.trimmingCharacters(in: .whitespacesAndNewlines)
        if version == "3" {
            if let link = KaonaGatewayPairingV3.parseLink(q) {
                pendingPairingV3 = link
            }
            return
        }
        guard version == nil || version == "2" else { return }
        // Tant qu'un appairage v3 (TLS épinglé) existe, un lien à l'ancien format
        // (HTTP clair, psk) est refusé ; sinon un lien reçu d'ailleurs rétrograderait en silence.
        // Pour revenir à l'ancien format : « Oublier ce PC » dans les réglages, puis le lien.
        if KaonaSharedConfig.hasV3Pairing {
            legacyPairingBlocked = true
            return
        }

        // Format v2: Secret must be in `psk`, host must be private/mesh-VPN,
        // and confirmation alert must be displayed before applying.
        // L'hôte ne contient que des caractères de nom ou d'IPv4, et le
        // port est un entier. Sinon `host=evil.com/a.local` ou `port=1@evil.com`
        // passaient le contrôle et envoyaient dictées et secret vers un autre serveur.
        if let host = q["host"], KaonaGatewayPairingV3.hasSafeHostCharacters(host),
           let token = q["psk"], !token.isEmpty,
           isPrivateOrTailscaleHost(host),
           let portNum = Int(q["port"] ?? "18766"), (1...65535).contains(portNum) {
            let port = String(portNum)
            let pc = q["pc"] ?? q["name"] ?? "PC"
            pendingPairing = KaonaPendingPairing(host: host, port: port, psk: token, pcName: pc)
        }
    }

    var body: some Scene {
        WindowGroup {
            KaonaSpeechDashboardView()
                .environmentObject(daemon)
                .environment(\.layoutDirection, daemon.uiLanguage.isRTL ? .rightToLeft : .leftToRight)
                // Texts follow the size chosen in the iPhone's Settings, up to the first accessibility size.
                .dynamicTypeSize(...DynamicTypeSize.accessibility1)
                .preferredColorScheme(.dark)
                .alert(item: $pendingPairing) { pairing in
                    let title = KaonaL10n.tr("pair.title")
                    let msg = KaonaL10n.tr("pair.legacy_message", with: [pairing.pcName, pairing.host, pairing.port])
                    let btnText = KaonaL10n.tr("pair.confirm")
                    return Alert(
                        title: Text(title),
                        message: Text(msg),
                        primaryButton: .default(Text(btnText), action: {
                            // Jamais par-dessus un appairage v3 (contrôlé encore ici, au
                            // moment d'appliquer).
                            if KaonaSharedConfig.hasV3Pairing {
                                legacyPairingBlocked = true
                                return
                            }
                            let endpoint = "http://\(pairing.host):\(pairing.port)"
                            KaonaSharedConfig.engineBaseURL = endpoint
                            KaonaSharedConfig.mobileEngineToken = pairing.psk
                            KaonaSharedConfig.pairedPcName = pairing.pcName
                            KaonaSharedConfig.useHomePcWhenAvailable = true
                            daemon.probePcReachabilityInBackground(force: true)
                            UINotificationFeedbackGenerator().notificationOccurred(.success)
                            KaonaSharedConfig.postDarwinNotification(KaonaSharedConfig.darwinSettingsChanged)
                        }),
                        secondaryButton: .cancel()
                    )
                }
                .alert(
                    KaonaL10n.tr("pair.refused_title", daemon.uiLanguage),
                    isPresented: $legacyPairingBlocked
                ) {
                    Button("OK", role: .cancel) {}
                } message: {
                    Text(KaonaL10n.tr("pair.refused_message", daemon.uiLanguage))
                }
                .sheet(item: $pendingPairingV3) { link in
                    KaonaGatewayPairingV3Sheet(
                        link: link,
                        onPaired: {
                            pendingPairingV3 = nil
                            daemon.probePcReachabilityInBackground(force: true)
                            UINotificationFeedbackGenerator().notificationOccurred(.success)
                            KaonaSharedConfig.postDarwinNotification(KaonaSharedConfig.darwinSettingsChanged)
                        },
                        onCancel: { pendingPairingV3 = nil }
                    )
                }
                .onOpenURL { url in
                    switch url.host {
                    case "start-flow-session":
                        NotificationCenter.default.post(name: .kaonaSelectDashboardTab, object: 0)
                        let comps = URLComponents(url: url, resolvingAgainstBaseURL: false)
                        let isAutoHop = comps?.queryItems?.contains(where: { $0.name == "autohop" && $0.value == "1" }) ?? false
                        let hostHint = comps?.queryItems?.first(where: { $0.name == "host" })?.value
                        daemon.handleAutoHopColdStartURL(isAutoHop: isAutoHop, hostHint: hostHint)
                    case "translate":
                        NotificationCenter.default.post(name: .kaonaSelectDashboardTab, object: 1)
                    case "conference", "meeting":
                        NotificationCenter.default.post(name: .kaonaSelectDashboardTab, object: 2)
                    case "ask-kaona":
                        NotificationCenter.default.post(name: .kaonaSelectDashboardTab, object: 0)
                        KaonaAssistantAgent.shared.startVoicePrompt()
                    case "new-voice-note":
                        NotificationCenter.default.post(name: .kaonaSelectDashboardTab, object: 3)
                        NotificationCenter.default.post(name: .kaonaSelectNotesSubMode, object: 0)
                        daemon.startBackgroundFlowSession()
                        if daemon.state != "listening" && daemon.state != "processing" {
                            daemon.toggleRecording(asVoiceNote: true)
                        }
                    case "open-notes":
                        NotificationCenter.default.post(name: .kaonaSelectDashboardTab, object: 3)
                        NotificationCenter.default.post(name: .kaonaSelectNotesSubMode, object: 0)
                        daemon.ingestExtensionAddedNotes()
                    case "memory", "ask-memory":
                        NotificationCenter.default.post(name: .kaonaSelectDashboardTab, object: 3)
                        NotificationCenter.default.post(name: .kaonaSelectNotesSubMode, object: 2)
                    case "prompt-architect", "architect":
                        NotificationCenter.default.post(name: .kaonaSelectDashboardTab, object: 0)
                        NotificationCenter.default.post(name: .kaonaOpenPromptArchitect, object: true)
                    case "clipboard-vault", "clipboard", "vault":
                        NotificationCenter.default.post(name: .kaonaSelectDashboardTab, object: 0)
                        NotificationCenter.default.post(name: .kaonaOpenClipboardVault, object: url.host == "vault" ? 2 : 0)
                    case "unlock-vault":
                        let comps = URLComponents(url: url, resolvingAgainstBaseURL: false)
                        let isAutoHop = comps?.queryItems?.contains(where: { $0.name == "autohop" && $0.value == "1" }) ?? false
                        let hostHint = comps?.queryItems?.first(where: { $0.name == "host" })?.value
                        Task { @MainActor in
                            let reason = KaonaL10n.tr("vault.unlock_reason", daemon.uiLanguage)
                            let res = await KaonaClipboardVaultStore.authenticateVaultWithBiometrics(reason: reason)
                            if res.success {
                                UINotificationFeedbackGenerator().notificationOccurred(.success)
                                if isAutoHop, let hint = hostHint, hint != "__none__",
                                   let target = KaonaHostAppTarget.target(for: hint),
                                   let targetURL = target.launchURL {
                                    await UIApplication.shared.open(targetURL)
                                } else {
                                    NotificationCenter.default.post(name: .kaonaOpenClipboardVault, object: 2)
                                }
                            } else {
                                NotificationCenter.default.post(name: .kaonaOpenClipboardVault, object: 2)
                            }
                        }
                    case "kaona-id":
                        KaonaScreenRequest.opensAccount = true
                        NotificationCenter.default.post(name: .kaonaSelectDashboardTab, object: 4)
                    case "pair":
                        handlePairLink(url)
                    default:
                        break
                    }
                }
                .onAppear {
                    // Creating the policy copies the strict no-network flag to the shared Keychain,
                    // where the keyboard and the share extension read it (no app group).
                    _ = KaonaOfflinePolicy.shared
                    daemon.requestPermissionsAndStartSession()
                }
        }
    }
}

// MARK: - Appairage v3 : confirmation + code affiché sur le PC
/// Montre le nom du PC et son adresse, demande un groupe de l'empreinte et le code à 8 chiffres
/// affichés sur le PC, puis inscrit l'appareil en TLS épinglé sur l'empreinte du lien.
/// L'empreinte du lien n'est pas affichée (l'utilisateur la recopierait) ; le groupe
/// demandé est tiré au hasard et comparé au lien avant tout envoi.
/// En cas de refus, le texte `detail` du PC s'affiche et l'utilisateur peut réessayer.
struct KaonaGatewayPairingV3Sheet: View {
    let link: KaonaGatewayPairingV3.Link
    let onPaired: () -> Void
    let onCancel: () -> Void

    @State private var code: String = ""
    @State private var fingerprintGroupInput: String = ""
    @State private var fingerprintGroup: Int = KaonaGatewayPairingV3.randomFingerprintGroup()
    @State private var busy: Bool = false
    @State private var errorText: String? = nil

    private var digitsCount: Int {
        code.filter { $0.isASCII && $0.isNumber }.count
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    LabeledContent(KaonaL10n.tr("pair.name"), value: link.pcName)
                    LabeledContent(KaonaL10n.tr("pair.address"), value: "\(link.host):\(link.port)")
                } footer: {
                    Text(KaonaL10n.tr("pair.encrypted_note"))
                }

                Section {
                    TextField(KaonaL10n.tr("pair.group", with: [fingerprintGroup + 1]), text: $fingerprintGroupInput)
                        .textInputAutocapitalization(.characters)
                        .autocorrectionDisabled()
                        .font(.system(.title3, design: .monospaced))
                        .disabled(busy)
                } header: {
                    Text(KaonaL10n.tr("pair.fingerprint"))
                } footer: {
                    Text(KaonaL10n.tr("pair.fingerprint_hint", with: [fingerprintGroup + 1]))
                }

                Section {
                    TextField(KaonaL10n.tr("pair.code"), text: $code)
                        .keyboardType(.numberPad)
                        .textContentType(.oneTimeCode)
                        .font(.system(.title3, design: .monospaced))
                        .disabled(busy)
                } header: {
                    Text(KaonaL10n.tr("pair.code"))
                } footer: {
                    if let errorText = errorText {
                        Text(errorText)
                            .foregroundColor(.red)
                    }
                }

                Section {
                    Button(action: submit) {
                        HStack {
                            Text(KaonaL10n.tr("pair.confirm"))
                            if busy {
                                Spacer()
                                ProgressView()
                            }
                        }
                    }
                    .disabled(busy || digitsCount < 8)
                }
            }
            .navigationTitle(KaonaL10n.tr("pair.title"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(KaonaL10n.tr("common.cancel")) { onCancel() }
                        .disabled(busy)
                }
            }
        }
        .interactiveDismissDisabled(busy)
    }

    private func submit() {
        guard !busy else { return }
        guard KaonaGatewayPairingV3.fingerprintGroupMatches(link.fingerprint, group: fingerprintGroup, typed: fingerprintGroupInput) else {
            // Rien n'est envoyé : le lien ne correspond pas à l'écran du PC.
            errorText = KaonaL10n.tr("pair.mismatch")
            return
        }
        busy = true
        errorText = nil
        let typed = code
        let deviceName = UIDevice.current.name
        Task { @MainActor in
            do {
                let enrollment = try await KaonaGatewayPairingV3.enroll(
                    link: link,
                    code: typed,
                    deviceName: deviceName
                )
                KaonaGatewayPairingV3.apply(enrollment, link: link)
                busy = false
                onPaired()
            } catch {
                busy = false
                code = ""
                errorText = (error as? KaonaGatewayPairingV3.EnrollError)?.message
                    ?? KaonaL10n.tr("pair.failed")
            }
        }
    }
}

// MARK: - 4-Tab Kaolu Suite iOS Dashboard (v3.0)
struct KaonaSpeechDashboardView: View {
    @EnvironmentObject var daemon: FlowAudioDaemon
    @ObservedObject private var modelManager = KaonaLocalModelManager.shared
    @ObservedObject private var memoryEngine = KaonaMemoryEngine.shared
    @ObservedObject private var promptArchitect = KaonaPromptArchitectCoordinator.shared
    @ObservedObject private var offlinePolicy = KaonaOfflinePolicy.shared
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.scenePhase) private var scenePhase
    @AppStorage(KaonaDictationLook.storageKey) private var dictationLook: KaonaDictationLook = .dawnAndCursor
    @ScaledMetric(relativeTo: .title2) private var liveWordsSize: CGFloat = 23
    @State private var caretSpot = KaonaCaretSpot()

    @State private var selectedTab: Int = KaonaDebugLaunch.initialTab
    /// Bumped after the administrator flag is re-read from the account, so the settings redraw.
    @State private var adminFlagRevision: Int = 0
    @State private var notesSubMode: Int = 1
    @State private var showPromptArchitectSheet: Bool = false
    @State private var showDictionarySheet: Bool = false
    @State private var dictionarySheetTab: Int = 0
    @State private var dictionarySearch: String = ""
    @State private var showClipboardVaultSheet: Bool = false
    @State private var clipboardVaultTab: Int = 0
    @State private var clipboardItems: [KaonaClipboardItem] = KaonaClipboardVaultStore.loadItems()
    @State private var vaultItems: [KaonaVaultItem] = KaonaClipboardVaultStore.loadVaultItems()
    @State private var isVaultUnlockedInApp: Bool = KaonaClipboardVaultStore.isVaultCurrentlyUnlocked
    @State private var newVaultLabel: String = ""
    @State private var newVaultValue: String = ""
    @State private var newVaultCategory: KaonaVaultCategory = .bank
    @State private var newVaultRequiresBiometrics: Bool = true
    @State private var revealedVaultItemIds: Set<String> = []
    @State private var selectedClipboardPhotoItem: PhotosPickerItem? = nil
    @State private var clipboardSheetStatus: String = ""
    @State private var showAdvancedDictateTools: Bool = false
    @State private var sandboxText: String = ""
    @State private var noteDraft: String = ""
    @State private var historySearch: String = ""
    @State private var showClearHistoryConfirm: Bool = false
    @State private var copiedHistoryBadgeKey: String? = nil

    // Ask Kaolu Memory (v3.4 Cross-Device PC + Mac + iPhone Semantic Q&A)
    @State private var memoryQuestionInput: String = ""
    @State private var memoryFilter: KaonaMemoryFilterKind = .all
    @State private var isAskingMemory: Bool = false
    @State private var currentMemoryAnswer: KaonaMemoryAnswer? = nil
    @State private var expandedMemorySourceId: String? = nil

    // Settings Inputs
    @State private var groqKeyInput: String = KaonaSharedConfig.storedGroqApiKey
    @State private var geminiKeyInput: String = KaonaSharedConfig.storedGeminiApiKey
    // App Store 5.1.2(i): nothing goes to Groq / Google before the user says yes.
    @State private var cloudAIConsentGranted: Bool = KaonaSharedConfig.cloudAIConsent == true
    @State private var showCloudAIConsentAlert: Bool = false
    @State private var saveKeysAfterCloudAIConsent: Bool = false
    @State private var useHomePc: Bool = KaonaSharedConfig.useHomePcWhenAvailable
    @State private var serverURL: String = KaonaSharedConfig.engineBaseURL
    @State private var mobileTokenInput: String = KaonaSharedConfig.mobileEngineToken
    @State private var showSavedKeysBanner: Bool = false

    // Dictionary & Snippets Inputs
    @State private var newDictWord: String = ""
    @State private var newDictRepl: String = ""
    @State private var newSnippetTrigger: String = ""
    @State private var newSnippetExpansion: String = ""
    @State private var syncedAppleReplacements: [KaonaSnippetEntry] = KaonaSharedConfig.syncedAppleTextReplacements

    // Synced Custom Style Creator (Kaolu Account)
    @State private var showCreateCustomStyleForm: Bool = false
    @State private var newStyleName: String = ""
    @State private var newStyleTonePrompt: String = ""
    @State private var newStyleLanguage: String = ""
#if !KAONA_APP_STORE
    @State private var isSyncingPogoSphere: Bool = false
    @State private var pogoSyncedJustNow: Bool = false
    @State private var pogoUsernameDraft: String = KaonaSharedConfig.pogoProfileUsername
#endif

    // Kaolu Account Auth Inputs
    @State private var kaonaEmailInput: String = KaonaIdClient.shared.email ?? ""
    @State private var kaonaCodeInput: String = ""
    @State private var kaonaCodeSent: Bool = false
    @State private var kaonaAuthBusy: Bool = false
    @State private var kaonaAuthError: String = ""
    @State private var showDeleteAccountConfirm: Bool = false
    @State private var deleteAccountBusy: Bool = false
    @State private var deleteAccountError: String = ""
    @State private var accountDeletedNotice: Bool = false
    @State private var accountSessionEndedNotice: Bool = false

    // Bug Report Modal State (secure relay to the Kaona team)
    @State private var showBugReportSheet: Bool = false
    @State private var bugCategory: KaonaBugCategory = .bug
    @State private var bugMessage: String = ""
    @State private var bugContact: String = ""
    @State private var isSubmittingBug: Bool = false
    @State private var bugSentSuccess: Bool = false
    @State private var bugErrorText: String = ""

    @FocusState private var isSandboxFocused: Bool

    private var lang: KaonaUILanguage { daemon.uiLanguage }

    private var filteredHistory: [KaonaHistoryEntry] {
        let q = historySearch.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !q.isEmpty else { return daemon.history }
        return daemon.history.filter {
            $0.text.lowercased().contains(q)
                || ($0.rawText ?? "").lowercased().contains(q)
                || $0.device.lowercased().contains(q)
                || $0.engine.lowercased().contains(q)
        }
    }

    var body: some View {
        TabView(selection: $selectedTab) {
            AnyView(dictateTab)
                .tint(KaonaTheme.control)
                .tabItem {
                    Label(KaonaL10n.tr("tab.dictate", lang), systemImage: "waveform.circle.fill")
                }
                .tag(0)

            KaonaTranslateTabView()
                .tint(KaonaTheme.control)
                .tabItem {
                    Label(KaonaL10n.tr("tab.translate", lang), systemImage: "character.bubble.fill")
                }
                .tag(1)

            KaonaConferenceTabView()
                .tint(KaonaTheme.control)
                .tabItem {
                    Label(KaonaL10n.tr("tab.conference", lang), systemImage: "person.3.fill")
                }
                .tag(2)

            AnyView(notesAndHistoryTab)
                .tint(KaonaTheme.control)
                .tabItem {
                    Label(KaonaL10n.tr("tab.history", lang), systemImage: "clock.arrow.circlepath")
                }
                .tag(3)

            AnyView(settingsTab)
                .tint(KaonaTheme.control)
                .tabItem {
                    Label(KaonaL10n.tr("tab.settings", lang), systemImage: "gearshape.fill")
                }
                .tag(4)
        }
        .tint(KaonaTheme.accent)
        .sheet(isPresented: $showBugReportSheet) {
            AnyView(kaonaBugReportModalView)
                .presentationDetents([.medium, .large])
                .preferredColorScheme(.dark)
        }
        .sheet(isPresented: $showPromptArchitectSheet) {
            KaonaPromptArchitectSheetView()
                .presentationDetents([.large])
                .preferredColorScheme(.dark)
        }
        .sheet(isPresented: $showDictionarySheet) {
            AnyView(personalDictionarySheetView)
                .presentationDetents([.large])
                .preferredColorScheme(.dark)
        }
        .sheet(isPresented: $showClipboardVaultSheet) {
            AnyView(clipboardVaultSheetView)
                .presentationDetents([.large])
                .preferredColorScheme(.dark)
        }
        .onReceive(NotificationCenter.default.publisher(for: .kaonaOpenClipboardVault)) { note in
            if let tab = note.object as? Int {
                clipboardVaultTab = tab
            }
            clipboardItems = KaonaClipboardVaultStore.loadItems()
            vaultItems = KaonaClipboardVaultStore.loadVaultItems()
            isVaultUnlockedInApp = KaonaClipboardVaultStore.isVaultCurrentlyUnlocked
            showClipboardVaultSheet = true
        }
        .onReceive(NotificationCenter.default.publisher(for: .kaonaOpenPromptArchitect)) { note in
            showPromptArchitectSheet = true
            if (note.object as? Bool) == true && !promptArchitect.isRecording {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) {
                    if !promptArchitect.isRecording {
                        promptArchitect.startContinuousThoughtCapture()
                    }
                }
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: .kaonaSelectDashboardTab)) { note in
            if let tab = note.object as? Int {
                selectedTab = tab
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: .kaonaSelectNotesSubMode)) { note in
            if let sub = note.object as? Int {
                notesSubMode = sub
            }
        }
        .alert(KaonaL10n.tr("consent.cloud_title", lang), isPresented: $showCloudAIConsentAlert) {
            Button(KaonaL10n.tr("consent.cloud_allow", lang)) {
                KaonaSharedConfig.cloudAIConsent = true
                cloudAIConsentGranted = true
                if saveKeysAfterCloudAIConsent { saveCloudKeysAndEngine() }
                saveKeysAfterCloudAIConsent = false
            }
            Button(KaonaL10n.tr("consent.cloud_deny", lang), role: .cancel) {
                KaonaSharedConfig.cloudAIConsent = false
                cloudAIConsentGranted = false
                if saveKeysAfterCloudAIConsent { saveCloudKeysAndEngine() }
                saveKeysAfterCloudAIConsent = false
            }
        } message: {
            Text(KaonaL10n.tr("consent.cloud_message", lang))
        }
        // Asked once per account. It closes only with an answer; until then nothing of it is sent.
        .alert(KaonaL10n.tr("sync.meetings_notes_title", lang), isPresented: Binding(
            get: { daemon.kaonaIdStatus.asksMeetingsNotes && !showCloudAIConsentAlert && scenePhase == .active },
            set: { _ in }
        )) {
            Button(KaonaL10n.tr("sync.meetings_notes_yes", lang)) { daemon.answerMeetingsNotes(true) }
            Button(KaonaL10n.tr("sync.meetings_notes_no", lang), role: .cancel) { daemon.answerMeetingsNotes(false) }
        } message: {
            Text(String(format: KaonaL10n.tr("sync.meetings_notes_message", lang), daemon.kaonaIdStatus.email ?? KaonaBrand.accountName(lang)))
        }
        .modifier(KaonaPcOrderAlert(lang: lang, waits: showCloudAIConsentAlert || daemon.kaonaIdStatus.asksMeetingsNotes))
        .onAppear {
            if KaonaDebugLaunch.startsDictation {
                DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) {
                    if !KaonaDebugLaunch.sayWords(to: daemon) { daemon.startRecording() }
                }
            }
            consumePendingControlCenterActionIfNeeded()
            if KaonaSharedConfig.needsCloudAIConsentPrompt { showCloudAIConsentAlert = true }
            syncedAppleReplacements = KaonaSharedConfig.syncedAppleTextReplacements
            memoryEngine.loadIfNeeded()
            Task {
                await KaonaIdClient.shared.refreshAdminFlag()
                adminFlagRevision += 1
                await KaonaPogoSearchCatalog.syncLiveFromPogoSphereAPI()
            }
        }
        .onChange(of: offlinePolicy.strictMode) { _, isStrict in
            // The account could not be reached in strict mode: read the administrator flag now.
            guard !isStrict else { return }
            Task {
                await KaonaIdClient.shared.refreshAdminFlag()
                adminFlagRevision += 1
            }
        }
        .onChange(of: scenePhase) { _, newPhase in
            if newPhase == .active {
                daemon.refreshKeyboardStatus()
                daemon.ingestExtensionAddedNotes()
                daemon.probePcReachabilityInBackground(force: true)
                consumePendingControlCenterActionIfNeeded()
                groqKeyInput = KaonaSharedConfig.storedGroqApiKey
                geminiKeyInput = KaonaSharedConfig.storedGeminiApiKey
                cloudAIConsentGranted = KaonaSharedConfig.cloudAIConsent == true
                if KaonaSharedConfig.needsCloudAIConsentPrompt { showCloudAIConsentAlert = true }
                syncedAppleReplacements = KaonaSharedConfig.syncedAppleTextReplacements
                clipboardItems = KaonaClipboardVaultStore.loadItems()
                vaultItems = KaonaClipboardVaultStore.loadVaultItems()
                isVaultUnlockedInApp = KaonaClipboardVaultStore.isVaultCurrentlyUnlocked
                Task {
                    await KaonaIdClient.shared.refreshAdminFlag()
                    adminFlagRevision += 1
                    await daemon.syncAll()
                    adminFlagRevision += 1
                    await KaonaPogoSearchCatalog.syncLiveFromPogoSphereAPI()
                    await promptArchitect.flushQueuedPrompts()
                }
            } else if newPhase == .background {
                if daemon.isAutoHopBannerVisible {
                    daemon.isAutoHopBannerVisible = false
                }
            }
        }
    }

    private func consumePendingControlCenterActionIfNeeded() {
        guard let pending = KaonaSharedConfig.getSharedKeychainString(forKey: "kaona_pending_launch_action"),
              !pending.isEmpty else { return }
        KaonaSharedConfig.setSharedKeychainString(nil, forKey: "kaona_pending_launch_action")
        daemon.startBackgroundFlowSession()
        if pending == "voicenote" {
            selectedTab = 3
            notesSubMode = 0
            if daemon.state != "listening" && daemon.state != "processing" {
                daemon.toggleRecording(asVoiceNote: true)
            }
        } else if pending == "dictate" {
            selectedTab = 0
            if daemon.state != "listening" && daemon.state != "processing" {
                daemon.captureNextDictationAsNote = false
                daemon.startRecording()
            }
        }
    }

    private func openBugReport() {
        bugErrorText = ""
        bugSentSuccess = false
        showBugReportSheet = true
    }

    // MARK: - Tab 1: Dictate (Clean, Scannable Dashboard + 1-Tap Personal Dictionary & Recent Dictations)
    private var dictateTab: some View {
        NavigationStack {
            ZStack {
                kaonaAmbientBackground

                ScrollView {
                    LazyVStack(spacing: 12) {
                        AnyView(dictateHeaderRow)
                        if daemon.kaonaIdStatus.sessionEnded {
                            AnyView(sessionEndCard)
                        }
                        if daemon.isAutoHopBannerVisible {
                            AnyView(autoHopActiveBanner)
                        }
                        AnyView(voiceOrbCard)
                        if !daemon.lastTranscript.isEmpty {
                            AnyView(aiRewriteCard)
                        }
                        AnyView(dictateQuickShortcutsRow)

                        Button(action: {
                            withAnimation(.easeInOut(duration: 0.2)) {
                                showAdvancedDictateTools.toggle()
                            }
                        }) {
                            HStack(spacing: 10) {
                                Text(KaonaL10n.tr("dictate.more_tools", lang))
                                Spacer()
                                Image(systemName: showAdvancedDictateTools ? "chevron.up" : "chevron.down")
                                    .font(.system(.caption, weight: .semibold))
                                    .foregroundColor(KaonaTheme.textDim)
                            }
                            .frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.kaonaSecondary)

                        if showAdvancedDictateTools {
                            AnyView(clipboardVaultQuickBarCard)
                            AnyView(liveDictationAndTimeMachineCard)
                            KaonaAssistantCardView()
                            AnyView(styleProfileQuickCard)
                            AnyView(micSensitivityGateCard)
                            AnyView(continuityQuickCard)
                            AnyView(keyboardSandboxCard)
                        }
                    }
                    .padding(.horizontal, 16)
                    .padding(.top, 8)
                    .padding(.bottom, 28)
                }
            }
            .toolbar(.hidden, for: .navigationBar)
        }
    }

    private func settingsSectionHeader(icon: String, title: String, tint: Color) -> some View {
        HStack(spacing: 6) {
            Image(systemName: icon)
                .font(.system(.caption, weight: .bold))
                .foregroundColor(tint)
            Text(title)
                .font(.system(.caption, weight: .bold))
                .foregroundColor(Color(white: 0.78))
            Spacer()
        }
        .padding(.horizontal, 4)
        .padding(.top, 6)
    }

    private var dictateQuickShortcutsRow: some View {
        let dictCount = daemon.customDictionary.count
        let queuedCount = promptArchitect.queuedPrompts.count
        return HStack(spacing: 10) {
            KaonaToolTile(
                symbol: "character.book.closed",
                title: KaonaL10n.tr("dictionary.title", lang),
                detail: KaonaL10n.tr("dictionary.subtitle", lang),
                count: dictCount
            ) {
                UIImpactFeedbackGenerator(style: .light).impactOccurred()
                dictionarySheetTab = 0
                showDictionarySheet = true
            }
            // Shown only once a computer is paired: without one the tile leads nowhere.
            if !KaonaSharedConfig.pairedPcName.isEmpty {
                KaonaToolTile(
                    symbol: "terminal",
                    title: "Prompt Architect",
                    detail: KaonaL10n.tr("architect.subtitle", lang),
                    count: queuedCount
                ) {
                    UIImpactFeedbackGenerator(style: .light).impactOccurred()
                    showPromptArchitectSheet = true
                }
            }
        }
    }

    private var clipboardVaultQuickBarCard: some View {
        let recentCount = clipboardItems.filter { !$0.isPinned }.count
        let pinnedCount = clipboardItems.filter(\.isPinned).count
        let vaultCount = vaultItems.count
        return Button(action: {
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
            clipboardItems = KaonaClipboardVaultStore.loadItems()
            vaultItems = KaonaClipboardVaultStore.loadVaultItems()
            isVaultUnlockedInApp = KaonaClipboardVaultStore.isVaultCurrentlyUnlocked
            showClipboardVaultSheet = true
        }) {
            HStack(spacing: 12) {
                Image(systemName: "doc.on.clipboard")
                    .font(.system(.body, weight: .medium))
                    .foregroundColor(KaonaTheme.accent)
                    .frame(width: 28)

                VStack(alignment: .leading, spacing: 2.5) {
                    Text(KaonaL10n.tr("clips.title", lang))
                        .font(.system(.footnote, weight: .bold))
                        .foregroundColor(.white)
                        .lineLimit(dynamicTypeSize.isAccessibilitySize ? 2 : 1)
                    Text(
                        KaonaL10n.tr("clips.counts", lang, with: [recentCount, pinnedCount, vaultCount])
                    )
                    .font(.caption)
                    .foregroundColor(Color(white: 0.70))
                    .lineLimit(dynamicTypeSize.isAccessibilitySize ? 2 : 1)
                }

                Spacer()

                Image(systemName: "chevron.right")
                    .font(.system(.caption, weight: .bold))
                    .foregroundColor(KaonaTheme.accent)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 12)
            .kaonaCard()
        }
        .buttonStyle(.plain)
    }

    private var clipboardVaultSheetView: some View {
        let recentItems = clipboardItems.filter { !$0.isPinned }
        let pinnedItems = clipboardItems.filter(\.isPinned)
        return NavigationStack {
            ZStack {
                kaonaAmbientBackground

                ScrollView {
                    VStack(spacing: 14) {
                        Picker("", selection: $clipboardVaultTab) {
                            Text(KaonaL10n.tr("clips.recent_n", lang, with: [recentItems.count])).tag(0)
                            Text(KaonaL10n.tr("clips.pinned_n", lang, with: [pinnedItems.count])).tag(1)
                            Text(KaonaL10n.tr("clips.vault_n", lang, with: [vaultItems.count])).tag(2)
                        }
                        .pickerStyle(.segmented)

                        if !clipboardSheetStatus.isEmpty {
                            Text(clipboardSheetStatus)
                                .font(.system(.caption, weight: .semibold))
                                .foregroundColor(KaonaTheme.accent)
                                .padding(.horizontal, 12)
                                .padding(.vertical, 8)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .background(
                                    RoundedRectangle(cornerRadius: 12)
                                        .fill(Color(white: 0.296).opacity(0.55))
                                )
                        }

                        if clipboardVaultTab == 0 || clipboardVaultTab == 1 {
                            // Capture Current Clipboard (Text OR Image) + Pick Photo from Library
                            HStack(spacing: 9) {
                                Button(action: {
                                    if KaonaClipboardVaultStore.isSystemPasteboardConcealed() {
                                        flashClipboardSheetStatus(KaonaL10n.tr("clips.password_skipped", lang))
                                    } else if let captured = KaonaClipboardVaultStore.captureSystemPasteboardIfChanged(force: true) {
                                        clipboardItems = KaonaClipboardVaultStore.loadItems()
                                        UINotificationFeedbackGenerator().notificationOccurred(.success)
                                        flashClipboardSheetStatus(
                                            captured.kind == .image
                                                ? (KaonaL10n.tr("clips.image_saved", lang))
                                                : (KaonaL10n.tr("clips.text_saved", lang))
                                        )
                                    } else {
                                        flashClipboardSheetStatus(KaonaL10n.tr("clips.empty_clipboard", lang))
                                    }
                                }) {
                                    HStack(spacing: 6) {
                                        Image(systemName: "arrow.down.doc.fill")
                                            .font(.system(.caption, weight: .bold))
                                        Text(KaonaL10n.tr("clips.capture", lang))
                                            .font(.system(.footnote, weight: .bold))
                                    }
                                    .foregroundColor(.black)
                                    .frame(maxWidth: .infinity)
                                    .padding(.vertical, 11)
                                    .background(RoundedRectangle(cornerRadius: 14).fill(KaonaTheme.accent))
                                }
                                .buttonStyle(.plain)

                                PhotosPicker(selection: $selectedClipboardPhotoItem, matching: .images) {
                                    HStack(spacing: 5) {
                                        Image(systemName: "photo.badge.plus")
                                            .font(.system(.footnote, weight: .bold))
                                        Text(KaonaL10n.tr("clips.add_photo", lang))
                                            .font(.system(.footnote, weight: .bold))
                                    }
                                    .foregroundColor(.white)
                                    .padding(.horizontal, 14)
                                    .padding(.vertical, 11)
                                    .background(RoundedRectangle(cornerRadius: 14).fill(Color.white.opacity(0.14)))
                                }
                                .buttonStyle(.plain)
                            }
                            .onChange(of: selectedClipboardPhotoItem) { _, newItem in
                                guard let item = newItem else { return }
                                Task {
                                    if let data = try? await item.loadTransferable(type: Data.self),
                                       let uiImg = UIImage(data: data) {
                                        await MainActor.run {
                                            _ = KaonaClipboardVaultStore.storeImageItem(uiImg, pinned: clipboardVaultTab == 1)
                                            clipboardItems = KaonaClipboardVaultStore.loadItems()
                                            selectedClipboardPhotoItem = nil
                                            UINotificationFeedbackGenerator().notificationOccurred(.success)
                                            flashClipboardSheetStatus(
                                                KaonaL10n.tr("clips.photo_added", lang)
                                            )
                                        }
                                    }
                                }
                            }

                            // Helpful iOS Paste Permission Tip
                            HStack(alignment: .top, spacing: 8) {
                                Image(systemName: "sparkles")
                                    .font(.caption)
                                    .foregroundColor(KaonaTheme.accent)
                                    .padding(.top, 1)
                                Text(
                                    KaonaL10n.tr("clips.paste_tip", lang)
                                )
                                .font(.caption)
                                .foregroundColor(Color(white: 0.68))
                                .fixedSize(horizontal: false, vertical: true)
                            }
                            .padding(10)
                            .background(Color.black.opacity(0.28))
                            .cornerRadius(13)

                            let activeList = (clipboardVaultTab == 0) ? recentItems : pinnedItems
                            if activeList.isEmpty {
                                Text(
                                    clipboardVaultTab == 0
                                        ? (KaonaL10n.tr("clips.no_recent", lang))
                                        : (KaonaL10n.tr("clips.no_pinned", lang))
                                )
                                .font(.footnote)
                                .foregroundColor(Color(white: 0.58))
                                .padding(.vertical, 26)
                            } else {
                                ForEach(activeList) { item in
                                    appClipboardItemCard(item)
                                }

                                if clipboardVaultTab == 0 {
                                    Button(action: {
                                        clipboardItems = KaonaClipboardVaultStore.clearRecentUnpinned()
                                        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
                                    }) {
                                        Label(
                                            KaonaL10n.tr("clips.clear_recent", lang),
                                            systemImage: "trash"
                                        )
                                        .font(.system(.caption, weight: .semibold))
                                        .foregroundColor(Color(red: 1.0, green: 0.56, blue: 0.56))
                                        .padding(.vertical, 10)
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                        } else {
                            // Vault Tab (Face ID Protected)
                            AnyView(appVaultManagerSection)
                        }
                    }
                    .padding(16)
                }
            }
            .navigationTitle(KaonaL10n.tr("clips.title", lang))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button(KaonaL10n.tr("common.close", lang)) {
                        showClipboardVaultSheet = false
                    }
                    .font(.system(.subheadline, weight: .bold))
                    .foregroundColor(KaonaTheme.accent)
                }
            }
        }
    }

    private func appClipboardItemCard(_ item: KaonaClipboardItem) -> some View {
        HStack(spacing: 10) {
            if item.kind == .image, let thumb = KaonaClipboardVaultStore.loadThumbnailImage(for: item.id) {
                Image(uiImage: thumb)
                    .resizable()
                    .scaledToFill()
                    .frame(width: 56, height: 56)
                    .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 10, style: .continuous)
                            .stroke(Color.white.opacity(0.16), lineWidth: 0.8)
                    )
            }

            VStack(alignment: .leading, spacing: 4) {
                if item.kind == .image {
                    Text(KaonaL10n.tr("clips.image_label", lang, with: [item.text]))
                        .font(.system(.footnote, weight: .semibold))
                        .foregroundColor(.white)
                    Text(String(format: "%.0f Ko · %@", Double(item.imageBytes) / 1024.0, item.relativeTimeBadge))
                        .font(.caption)
                        .foregroundColor(Color(white: 0.62))
                } else {
                    Text(item.text)
                        .font(.footnote)
                        .foregroundColor(.white)
                        .lineLimit(3)
                    HStack(spacing: 6) {
                        if !item.sourceHint.isEmpty {
                            Text(item.sourceHint)
                                .font(.system(.caption, weight: .bold))
                                .foregroundColor(KaonaTheme.accent)
                                .padding(.horizontal, 6)
                                .padding(.vertical, 2)
                                .background(Capsule().fill(Color.white.opacity(0.10)))
                        }
                        Text(item.relativeTimeBadge)
                            .font(.caption)
                            .foregroundColor(Color(white: 0.55))
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)

            VStack(spacing: 6) {
                HStack(spacing: 6) {
                    Button(action: {
                        if item.kind == .image {
                            _ = KaonaClipboardVaultStore.writeImageItemToSystemPasteboard(item)
                            flashClipboardSheetStatus(KaonaL10n.tr("clips.image_copied", lang))
                        } else {
                            UIPasteboard.general.string = item.text
                            KaonaClipboardVaultStore.lastCapturedChangeCount = UIPasteboard.general.changeCount
                            flashClipboardSheetStatus(KaonaL10n.tr("clips.text_copied", lang))
                        }
                        UINotificationFeedbackGenerator().notificationOccurred(.success)
                    }) {
                        Image(systemName: "doc.on.doc")
                            .font(.system(.caption, weight: .semibold))
                            .foregroundColor(.white)
                            .kaonaSmallButton(square: true)
                            .background(Circle().fill(Color.white.opacity(0.12)))
                    }
                    .buttonStyle(.plain)

                    Button(action: {
                        clipboardItems = KaonaClipboardVaultStore.togglePin(id: item.id)
                        UIImpactFeedbackGenerator(style: .light).impactOccurred()
                    }) {
                        Image(systemName: item.isPinned ? "pin.fill" : "pin")
                            .font(.system(.caption, weight: .semibold))
                            .foregroundColor(item.isPinned ? KaonaTheme.accent : Color(white: 0.72))
                            .kaonaSmallButton(square: true)
                            .background(Circle().fill(Color.white.opacity(0.10)))
                    }
                    .buttonStyle(.plain)

                    Button(action: {
                        withAnimation(.easeInOut(duration: 0.16)) {
                            clipboardItems = KaonaClipboardVaultStore.deleteItem(id: item.id)
                        }
                    }) {
                        Image(systemName: "trash")
                            .font(.system(.caption, weight: .semibold))
                            .foregroundColor(Color(red: 1.0, green: 0.56, blue: 0.56))
                            .kaonaSmallButton(square: true)
                            .background(Circle().fill(Color.red.opacity(0.14)))
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .padding(12)
        .background(KaonaTheme.glass)
        .cornerRadius(16)
        .overlay(
            RoundedRectangle(cornerRadius: 16)
                .stroke(Color.white.opacity(0.10), lineWidth: 0.9)
        )
    }

    private var appVaultManagerSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            // Face ID Status & Lock/Unlock Header
            HStack(spacing: 10) {
                Image(systemName: isVaultUnlockedInApp ? "lock.open.fill" : "faceid")
                    .font(.system(.title3, weight: .semibold))
                    .foregroundColor(isVaultUnlockedInApp ? Color(red: 0.45, green: 0.94, blue: 0.72) : KaonaTheme.accent)
                VStack(alignment: .leading, spacing: 2) {
                    Text(
                        isVaultUnlockedInApp
                            ? (KaonaL10n.tr("vault.unlocked", lang))
                            : (KaonaL10n.tr("vault.locked", lang))
                    )
                    .font(.system(.footnote, weight: .bold))
                    .foregroundColor(.white)
                    Text(
                        KaonaL10n.tr("vault.desc", lang)
                    )
                    .font(.caption)
                    .foregroundColor(Color(white: 0.68))
                }
                Spacer()
                Button(action: {
                    if isVaultUnlockedInApp {
                        KaonaClipboardVaultStore.lockVaultImmediately()
                        isVaultUnlockedInApp = false
                        revealedVaultItemIds.removeAll()
                        UIImpactFeedbackGenerator(style: .light).impactOccurred()
                    } else {
                        Task { @MainActor in
                            let res = await KaonaClipboardVaultStore.authenticateVaultWithBiometrics(
                                reason: KaonaL10n.tr("vault.open_reason", lang)
                            )
                            isVaultUnlockedInApp = res.success
                            if res.success {
                                UINotificationFeedbackGenerator().notificationOccurred(.success)
                            }
                        }
                    }
                }) {
                    Text(isVaultUnlockedInApp ? (KaonaL10n.tr("vault.lock", lang)) : "Face ID")
                        .font(.system(.caption, weight: .bold))
                        .foregroundColor(.black)
                        .padding(.horizontal, 12)
                        .kaonaSmallButton()
                        .background(Capsule().fill(isVaultUnlockedInApp ? Color.orange : KaonaTheme.accent))
                }
                .buttonStyle(.plain)
            }
            .padding(14)
            .background(KaonaTheme.glass)
            .cornerRadius(18)
            .overlay(
                RoundedRectangle(cornerRadius: 18)
                    .stroke(KaonaTheme.accent.opacity(0.32), lineWidth: 1)
            )

            // Add New Vault Secret Form
            VStack(alignment: .leading, spacing: 10) {
                Text(KaonaL10n.tr("vault.add_title", lang))
                    .font(.system(.caption, weight: .bold))
                    .foregroundColor(KaonaTheme.accent)

                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        ForEach(KaonaVaultCategory.allCases) { cat in
                            let active = newVaultCategory == cat
                            Button(action: {
                                newVaultCategory = cat
                                if cat == .link {
                                    newVaultRequiresBiometrics = false
                                } else if cat == .bank || cat == .identity {
                                    newVaultRequiresBiometrics = true
                                }
                            }) {
                                HStack(spacing: 4) {
                                    Image(systemName: cat.sfSymbol)
                                        .font(.system(.caption, weight: .semibold))
                                    Text(cat.title(for: lang))
                                        .font(.system(.caption, weight: .semibold))
                                }
                                .foregroundColor(active ? .black : .white)
                                .padding(.horizontal, 10)
                                .kaonaSmallButton()
                                .background(Capsule().fill(active ? KaonaTheme.accent : Color.white.opacity(0.11)))
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }

                TextField(
                    KaonaL10n.tr("vault.name_hint", lang),
                    text: $newVaultLabel
                )
                .font(.footnote)
                .padding(11)
                .background(Color.black.opacity(0.38))
                .foregroundColor(.white)
                .cornerRadius(12)

                TextField(
                    KaonaL10n.tr("vault.value_hint", lang),
                    text: $newVaultValue
                )
                .font(.footnote)
                .padding(11)
                .background(Color.black.opacity(0.38))
                .foregroundColor(.white)
                .cornerRadius(12)

                Toggle(isOn: $newVaultRequiresBiometrics) {
                    Text(KaonaL10n.tr("vault.require_faceid", lang))
                        .font(.footnote)
                        .foregroundColor(.white)
                }
                .tint(KaonaTheme.control)

                Button(action: {
                    guard !newVaultLabel.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
                          !newVaultValue.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
                    vaultItems = KaonaClipboardVaultStore.addVaultItem(
                        label: newVaultLabel,
                        value: newVaultValue,
                        category: newVaultCategory,
                        requiresBiometrics: newVaultRequiresBiometrics
                    )
                    newVaultLabel = ""
                    newVaultValue = ""
                    UINotificationFeedbackGenerator().notificationOccurred(.success)
                    flashClipboardSheetStatus(KaonaL10n.tr("vault.added", lang))
                }) {
                    HStack(spacing: 6) {
                        Image(systemName: "plus.circle.fill")
                            .font(.system(.footnote, weight: .bold))
                        Text(KaonaL10n.tr("vault.save", lang))
                            .font(.system(.footnote, weight: .bold))
                    }
                    .foregroundColor(.black)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 11)
                    .background(RoundedRectangle(cornerRadius: 13).fill(KaonaTheme.accent))
                }
                .buttonStyle(.plain)
            }
            .padding(14)
            .background(KaonaTheme.glass)
            .cornerRadius(18)
            .overlay(
                RoundedRectangle(cornerRadius: 18)
                    .stroke(Color.white.opacity(0.11), lineWidth: 1)
            )

            // Vault Items List
            if vaultItems.isEmpty {
                Text(KaonaL10n.tr("vault.empty", lang))
                    .font(.footnote)
                    .foregroundColor(Color(white: 0.58))
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 16)
            } else {
                ForEach(vaultItems) { vItem in
                    let canReveal = isVaultUnlockedInApp || !vItem.requiresBiometrics
                    let isRevealed = canReveal && revealedVaultItemIds.contains(vItem.id)
                    HStack(spacing: 10) {
                        Image(systemName: vItem.category.sfSymbol)
                            .font(.system(.subheadline, weight: .semibold))
                            .foregroundColor(KaonaTheme.accent)
                            .frame(width: 30, height: 30)
                            .background(RoundedRectangle(cornerRadius: 8).fill(Color.white.opacity(0.10)))

                        VStack(alignment: .leading, spacing: 2) {
                            HStack(spacing: 5) {
                                Text(vItem.label)
                                    .font(.system(.footnote, weight: .semibold))
                                    .foregroundColor(.white)
                                if vItem.requiresBiometrics {
                                    Image(systemName: "faceid")
                                        .font(.caption)
                                        .foregroundColor(KaonaTheme.accent)
                                }
                            }
                            Text(isRevealed ? vItem.value : vItem.maskedPreview)
                                .font(.caption.monospacedDigit())
                                .foregroundColor(Color(white: 0.72))
                                .lineLimit(2)
                        }
                        Spacer()

                        if canReveal {
                            Button(action: {
                                if revealedVaultItemIds.contains(vItem.id) {
                                    revealedVaultItemIds.remove(vItem.id)
                                } else {
                                    revealedVaultItemIds.insert(vItem.id)
                                }
                            }) {
                                Image(systemName: isRevealed ? "eye.slash" : "eye")
                                    .font(.caption)
                                    .foregroundColor(Color(white: 0.78))
                                    .kaonaSmallButton(square: true)
                                    .background(Circle().fill(Color.white.opacity(0.10)))
                            }
                            .buttonStyle(.plain)

                            Button(action: {
                                UIPasteboard.general.string = vItem.value
                                KaonaClipboardVaultStore.lastCapturedChangeCount = UIPasteboard.general.changeCount
                                UINotificationFeedbackGenerator().notificationOccurred(.success)
                                flashClipboardSheetStatus(KaonaL10n.tr("vault.copied", lang, with: [vItem.label]))
                            }) {
                                Image(systemName: "doc.on.doc")
                                    .font(.caption)
                                    .foregroundColor(.white)
                                    .kaonaSmallButton(square: true)
                                    .background(Circle().fill(Color.white.opacity(0.12)))
                            }
                            .buttonStyle(.plain)
                        }

                        Button(action: {
                            withAnimation(.easeInOut(duration: 0.16)) {
                                vaultItems = KaonaClipboardVaultStore.deleteVaultItem(id: vItem.id)
                            }
                        }) {
                            Image(systemName: "trash")
                                .font(.caption)
                                .foregroundColor(Color(red: 1.0, green: 0.56, blue: 0.56))
                                .kaonaSmallButton(square: true)
                                .background(Circle().fill(Color.red.opacity(0.14)))
                        }
                        .buttonStyle(.plain)
                    }
                    .padding(12)
                    .background(KaonaTheme.glass)
                    .cornerRadius(15)
                    .overlay(
                        RoundedRectangle(cornerRadius: 15)
                            .stroke(Color.white.opacity(0.09), lineWidth: 0.8)
                    )
                }
            }
        }
    }

    private func flashClipboardSheetStatus(_ text: String) {
        clipboardSheetStatus = text
        DispatchQueue.main.asyncAfter(deadline: .now() + 2.8) {
            if clipboardSheetStatus == text {
                clipboardSheetStatus = ""
            }
        }
    }

    private var filteredDictionaryEntries: [KaonaDictEntry] {
        let q = dictionarySearch.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !q.isEmpty else { return daemon.customDictionary }
        return daemon.customDictionary.filter {
            $0.word.lowercased().contains(q) || $0.replacement.lowercased().contains(q)
        }
    }

    private var personalDictionarySheetView: some View {
        NavigationStack {
            ZStack {
                kaonaAmbientBackground

                ScrollView {
                    VStack(spacing: 14) {
                        Picker("", selection: $dictionarySheetTab) {
                            Text(KaonaL10n.tr("dictionary.count", lang, with: [daemon.customDictionary.count])).tag(0)
                            Text(KaonaL10n.tr("snippets.count", lang, with: [daemon.customSnippets.count + syncedAppleReplacements.count])).tag(1)
                        }
                        .pickerStyle(.segmented)

                        if dictionarySheetTab == 0 {
                            // Clean Quick-Add Box
                            VStack(alignment: .leading, spacing: 10) {
                                Text(KaonaL10n.tr("dictionary.add_title", lang))
                                    .font(.system(.caption, weight: .bold))
                                    .foregroundColor(KaonaTheme.accent)

                                TextField(
                                    KaonaL10n.tr("dictionary.word_hint", lang),
                                    text: $newDictWord
                                )
                                .font(.subheadline)
                                .padding(11)
                                .background(Color.black.opacity(0.38))
                                .foregroundColor(.white)
                                .cornerRadius(12)

                                HStack(spacing: 8) {
                                    TextField(
                                        KaonaL10n.tr("dictionary.replace_hint", lang),
                                        text: $newDictRepl
                                    )
                                    .font(.footnote)
                                    .padding(11)
                                    .background(Color.black.opacity(0.38))
                                    .foregroundColor(.white)
                                    .cornerRadius(12)

                                    Button(action: {
                                        let trimmed = newDictWord.trimmingCharacters(in: .whitespacesAndNewlines)
                                        guard !trimmed.isEmpty else { return }
                                        daemon.addDictionaryEntry(word: trimmed, replacement: newDictRepl)
                                        newDictWord = ""
                                        newDictRepl = ""
                                        UINotificationFeedbackGenerator().notificationOccurred(.success)
                                    }) {
                                        HStack(spacing: 4) {
                                            Image(systemName: "plus")
                                                .font(.system(.footnote, weight: .bold))
                                            Text(KaonaL10n.tr("common.add", lang))
                                                .font(.system(.footnote, weight: .bold))
                                        }
                                        .foregroundColor(.black)
                                        .padding(.horizontal, 14)
                                        .padding(.vertical, 11)
                                        .background(Capsule().fill(KaonaTheme.accent))
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                            .padding(14)
                            .background(KaonaTheme.glass)
                            .cornerRadius(20)
                            .overlay(
                                RoundedRectangle(cornerRadius: 20)
                                    .stroke(KaonaTheme.accent.opacity(0.28), lineWidth: 1)
                            )

                            // Search Bar
                            HStack(spacing: 8) {
                                Image(systemName: "magnifyingglass")
                                    .font(.footnote)
                                    .foregroundColor(Color(white: 0.6))
                                TextField(
                                    KaonaL10n.tr("dictionary.search", lang),
                                    text: $dictionarySearch
                                )
                                .font(.footnote)
                                .foregroundColor(.white)
                                if !dictionarySearch.isEmpty {
                                    Button(action: { dictionarySearch = "" }) {
                                        Image(systemName: "xmark.circle.fill")
                                            .foregroundColor(Color(white: 0.55))
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                            .padding(11)
                            .background(Color.black.opacity(0.34))
                            .cornerRadius(13)

                            // Full Dictionary List
                            VStack(spacing: 8) {
                                if filteredDictionaryEntries.isEmpty {
                                    Text(KaonaL10n.tr("dictionary.none", lang))
                                        .font(.footnote)
                                        .foregroundColor(Color(white: 0.6))
                                        .padding(.vertical, 18)
                                } else {
                                    ForEach(filteredDictionaryEntries) { item in
                                        let isProtectedOnly = item.word.caseInsensitiveCompare(item.replacement) == .orderedSame
                                        HStack(spacing: 10) {
                                            VStack(alignment: .leading, spacing: 2) {
                                                if isProtectedOnly {
                                                    Text(item.replacement)
                                                        .font(.system(.subheadline, weight: .semibold))
                                                        .foregroundColor(.white)
                                                } else {
                                                    Text("\(item.word) → **\(item.replacement)**")
                                                        .font(.subheadline)
                                                        .foregroundColor(.white)
                                                }
                                            }
                                            Spacer()
                                            Text(isProtectedOnly ? (KaonaL10n.tr("dictionary.kept", lang)) : (KaonaL10n.tr("dictionary.replaced", lang)))
                                                .font(.system(.caption, weight: .bold))
                                                .foregroundColor(isProtectedOnly ? KaonaTheme.accent : Color(white: 0.72))
                                                .padding(.horizontal, 8)
                                                .padding(.vertical, 3)
                                                .background(Capsule().fill(Color.white.opacity(0.09)))

                                            Button(action: {
                                                withAnimation(.easeInOut(duration: 0.16)) {
                                                    daemon.removeDictionaryEntry(id: item.id)
                                                }
                                            }) {
                                                Image(systemName: "trash")
                                                    .font(.caption)
                                                    .foregroundColor(Color(red: 1.0, green: 0.56, blue: 0.56))
                                                    .kaonaSmallButton(square: true)
                                                    .background(Circle().fill(Color.red.opacity(0.14)))
                                            }
                                            .buttonStyle(.plain)
                                        }
                                        .padding(.horizontal, 13)
                                        .padding(.vertical, 10)
                                        .background(KaonaTheme.glass)
                                        .cornerRadius(14)
                                        .overlay(
                                            RoundedRectangle(cornerRadius: 14)
                                                .stroke(Color.white.opacity(0.09), lineWidth: 0.8)
                                        )
                                    }
                                }
                            }
                        } else {
                            // Snippets & Apple Text Replacements Tab
                            VStack(alignment: .leading, spacing: 10) {
                                Text(KaonaL10n.tr("snippets.add_title", lang))
                                    .font(.system(.caption, weight: .bold))
                                    .foregroundColor(KaonaTheme.accent)

                                HStack(spacing: 8) {
                                    TextField(KaonaL10n.tr("settings.snip_trig", lang), text: $newSnippetTrigger)
                                        .font(.footnote)
                                        .padding(10)
                                        .background(Color.black.opacity(0.38))
                                        .foregroundColor(.white)
                                        .cornerRadius(11)
                                    TextField(KaonaL10n.tr("settings.snip_exp", lang), text: $newSnippetExpansion)
                                        .font(.footnote)
                                        .padding(10)
                                        .background(Color.black.opacity(0.38))
                                        .foregroundColor(.white)
                                        .cornerRadius(11)
                                    Button(action: {
                                        daemon.addSnippetEntry(trigger: newSnippetTrigger, expansion: newSnippetExpansion)
                                        newSnippetTrigger = ""
                                        newSnippetExpansion = ""
                                        UINotificationFeedbackGenerator().notificationOccurred(.success)
                                    }) {
                                        Image(systemName: "plus")
                                            .font(.system(.subheadline, weight: .bold))
                                            .foregroundColor(.black)
                                            .frame(width: 36, height: 36)
                                            .background(Circle().fill(KaonaTheme.accent))
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                            .padding(14)
                            .background(KaonaTheme.glass)
                            .cornerRadius(20)

                            ForEach(daemon.customSnippets) { snip in
                                HStack {
                                    Text("« \(snip.trigger) » → **\(snip.expansion)**")
                                        .font(.footnote)
                                        .foregroundColor(.white)
                                    Spacer()
                                    Button(action: { daemon.removeSnippetEntry(id: snip.id) }) {
                                        Image(systemName: "trash")
                                            .font(.caption)
                                            .foregroundColor(Color(red: 1.0, green: 0.56, blue: 0.56))
                                    }
                                    .buttonStyle(.plain)
                                }
                                .padding(.horizontal, 13)
                                .padding(.vertical, 10)
                                .background(KaonaTheme.glass)
                                .cornerRadius(14)
                            }

                            if !syncedAppleReplacements.isEmpty {
                                settingsSectionHeader(
                                    icon: "apple.logo",
                                    title: "\(KaonaL10n.tr("settings.apple_repl_badge", lang)) (\(syncedAppleReplacements.count))",
                                    tint: KaonaTheme.accent
                                )
                                ForEach(syncedAppleReplacements) { appleSnip in
                                    HStack {
                                        Text("« \(appleSnip.trigger) » → **\(appleSnip.expansion)**")
                                            .font(.footnote)
                                            .foregroundColor(Color(white: 0.88))
                                        Spacer()
                                        Text("iOS")
                                            .font(.system(.caption, weight: .bold).monospacedDigit())
                                            .foregroundColor(KaonaTheme.accent)
                                            .padding(.horizontal, 7)
                                            .padding(.vertical, 3)
                                            .background(Capsule().fill(Color.white.opacity(0.09)))
                                    }
                                    .padding(.horizontal, 13)
                                    .padding(.vertical, 9)
                                    .background(Color.black.opacity(0.28))
                                    .cornerRadius(13)
                                }
                            }
                        }
                    }
                    .padding(16)
                }
            }
            .navigationTitle(KaonaL10n.tr("settings.lexicon", lang))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button(KaonaL10n.tr("common.close", lang)) {
                        showDictionarySheet = false
                    }
                    .font(.system(.subheadline, weight: .semibold))
                    .foregroundColor(KaonaTheme.accent)
                }
            }
        }
    }

    private var autoHopActiveBanner: some View {
        let installedApps = daemon.installedHostReturnApps()
        let pinnedId = daemon.keyboardSettings.preferredReturnAppId
        return VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Image(systemName: "arrow.uturn.backward.circle.fill")
                    .font(.system(.title3, weight: .bold))
                    .foregroundColor(Color(red: 0.30, green: 0.88, blue: 0.66))
                Text(KaonaL10n.tr("autohop.title", lang))
                    .font(.system(.footnote, weight: .bold))
                    .foregroundColor(.white)
                Spacer()
                Button(action: {
                    daemon.isAutoHopBannerVisible = false
                }) {
                    Image(systemName: "xmark")
                        .font(.system(.caption, weight: .bold))
                        .foregroundColor(Color(white: 0.72))
                        .kaonaSmallButton(square: true)
                        .background(Circle().fill(Color.white.opacity(0.10)))
                }
                .buttonStyle(.plain)
            }

            Text(KaonaL10n.tr("autohop.subtitle", lang))
                .font(.caption)
                .foregroundColor(Color(white: 0.86))
                .fixedSize(horizontal: false, vertical: true)

            if !installedApps.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    Text(
                        KaonaL10n.tr("autohop.quick", lang)
                    )
                    .font(.system(.caption, weight: .bold))
                    .foregroundColor(Color(red: 0.56, green: 0.94, blue: 0.80))

                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 7) {
                            ForEach(installedApps) { target in
                                let isPinned = (pinnedId == target.id)
                                Button(action: {
                                    UIImpactFeedbackGenerator(style: .medium).impactOccurred()
                                    daemon.jumpToHostApp(target, pinAsDefault: false)
                                }) {
                                    HStack(spacing: 5) {
                                        Image(systemName: "arrow.uturn.backward")
                                            .font(.system(.caption, weight: .bold))
                                        Text(target.displayName)
                                            .font(.system(.caption, weight: .bold))
                                        if isPinned {
                                            Image(systemName: "pin.fill")
                                                .font(.caption)
                                        }
                                    }
                                    .foregroundColor(.black)
                                    .padding(.horizontal, 11)
                                    .kaonaSmallButton()
                                    .background(
                                        Capsule().fill(
                                            isPinned
                                                ? Color(red: 0.36, green: 0.94, blue: 0.72)
                                                : Color.white.opacity(0.94)
                                        )
                                    )
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                }
            }
        }
        .padding(14)
        .background(
            RoundedRectangle(cornerRadius: 20, style: .continuous)
                .fill(Color(white: 0.203).opacity(0.94))
        )
        .overlay(
            RoundedRectangle(cornerRadius: 20, style: .continuous)
                .stroke(Color(red: 0.30, green: 0.88, blue: 0.66).opacity(0.55), lineWidth: 1.2)
        )
    }

    // MARK: - v3.5: Prompt Architect Mobile → Direct Injection into Antigravity / Claude Code on PC
    private var promptArchitectQuickCard: some View {
        let fgTarget = promptArchitect.openTargets.first(where: { $0.isForeground }) ?? promptArchitect.openTargets.first
        let queuedCount = promptArchitect.queuedPrompts.count
        return Button(action: {
            UIImpactFeedbackGenerator(style: .medium).impactOccurred()
            showPromptArchitectSheet = true
        }) {
            VStack(alignment: .leading, spacing: 9) {
                HStack(spacing: 8) {
                    ZStack {
                        RoundedRectangle(cornerRadius: 10, style: .continuous)
                            .fill(
                                LinearGradient(
                                    colors: [Color(white: 0.446), Color(red: 0.94, green: 0.54, blue: 0.24)],
                                    startPoint: .topLeading,
                                    endPoint: .bottomTrailing
                                )
                            )
                            .frame(width: 32, height: 32)
                        Image(systemName: "terminal.fill")
                            .font(.system(.subheadline, weight: .bold))
                            .foregroundColor(.white)
                    }

                    VStack(alignment: .leading, spacing: 2) {
                        HStack(spacing: 6) {
                            Text("Prompt Architect")
                                .font(.system(.subheadline, weight: .bold))
                                .foregroundColor(.white)
                            if queuedCount > 0 {
                                Text(KaonaL10n.tr("architect.queued", lang, with: [queuedCount]))
                                    .font(.system(.caption, weight: .bold))
                                    .foregroundColor(.black)
                                    .padding(.horizontal, 6.5)
                                    .padding(.vertical, 2)
                                    .background(Capsule().fill(Color.orange))
                            }
                        }
                        Text(
                            KaonaL10n.tr("architect.pitch", lang)
                        )
                        .font(.caption)
                        .foregroundColor(Color(white: 0.72))
                        .lineLimit(1)
                    }

                    Spacer()

                    Image(systemName: "chevron.right.circle.fill")
                        .font(.title3)
                        .foregroundColor(Color(white: 0.603))
                }

                HStack(spacing: 6) {
                    Circle()
                        .fill(promptArchitect.pcReachable ? Color.green : Color(white: 0.45))
                        .frame(width: 6.5, height: 6.5)
                    if let fg = fgTarget, promptArchitect.pcReachable {
                        Text(
                            KaonaL10n.tr("architect.target", lang, with: [fg.agentLabel, fg.repoName.isEmpty ? fg.conversationHint : fg.repoName])
                        )
                        .font(.system(.caption, weight: .semibold))
                        .foregroundColor(KaonaTheme.accent)
                        .lineLimit(1)
                    } else {
                        Text(
                            KaonaL10n.tr("architect.choose", lang)
                        )
                        .font(.system(.caption, weight: .medium))
                        .foregroundColor(Color(white: 0.66))
                        .lineLimit(1)
                    }
                }
            }
            .padding(14)
            .background(KaonaTheme.glass)
            .cornerRadius(22)
            .overlay(
                RoundedRectangle(cornerRadius: 22)
                    .stroke(Color(white: 0.55).opacity(0.36), lineWidth: 1.1)
            )
        }
        .buttonStyle(.plain)
    }

    // MARK: - v3.7: Automatic & Kaolu Account Synced Style Profiles Card
    private var styleProfileQuickCard: some View {
        let selected = daemon.keyboardSettings.defaultStyleProfile
        let selectedCustomId = daemon.keyboardSettings.selectedCustomStyleId
        let activeCustom = KaonaSharedConfig.resolvedActiveCustomStyle()
        let effective = KaonaSharedConfig.resolvedEffectiveStyleProfile()
        return VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 6) {
                Image(systemName: "paintpalette.fill")
                    .font(.system(.caption, weight: .semibold))
                    .foregroundColor(Color(white: 0.832))
                Text(KaonaL10n.tr("style.section", lang))
                    .font(.system(.caption, weight: .semibold))
                    .foregroundColor(Color(white: 0.65))
                    .lineLimit(2)
                Spacer()
                if let custom = activeCustom {
                    let langSuffix = custom.normalizedLanguageCode.map { " · \($0.uppercased())" } ?? ""
                    Text("\(custom.name)\(langSuffix)")
                        .font(.system(.caption, weight: .semibold))
                        .foregroundColor(Color(white: 0.669))
                        .padding(.horizontal, 8)
                        .padding(.vertical, 3)
                        .background(Capsule().fill(Color.white.opacity(0.09)))
                } else if selected == .auto {
                    Text("Auto → \(effective.shortTitle(for: lang))")
                        .font(.system(.caption, weight: .semibold))
                        .foregroundColor(KaonaTheme.accent)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 3)
                        .background(Capsule().fill(Color.white.opacity(0.09)))
                }
                Button(action: {
                    withAnimation(.easeInOut(duration: 0.18)) {
                        showCreateCustomStyleForm.toggle()
                    }
                }) {
                    Image(systemName: showCreateCustomStyleForm ? "xmark.circle.fill" : "plus.circle.fill")
                        .font(.system(.subheadline, weight: .semibold))
                        .foregroundColor(Color(white: 0.832))
                }
                .buttonStyle(.plain)
            }

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 7) {
                    ForEach(KaonaStyleProfile.allCases) { profile in
                        let isSel = selectedCustomId.isEmpty && (selected == profile)
                        Button(action: {
                            var next = daemon.keyboardSettings
                            next.defaultStyleProfile = profile
                            next.selectedCustomStyleId = ""
                            daemon.updateKeyboardSettings(next)
                            UIImpactFeedbackGenerator(style: .light).impactOccurred()
                        }) {
                            HStack(spacing: 5) {
                                Image(systemName: profile.sfSymbol)
                                    .font(.system(.caption, weight: .semibold))
                                Text(profile.shortTitle(for: lang))
                                    .font(.system(.caption, weight: isSel ? .bold : .medium))
                            }
                            .foregroundColor(isSel ? .black : .white)
                            .padding(.horizontal, 11)
                            .kaonaSmallButton()
                            .background(
                                Capsule().fill(
                                    isSel
                                        ? KaonaTheme.accent
                                        : Color.white.opacity(0.09)
                                )
                            )
                        }
                        .buttonStyle(.plain)
                    }

                    ForEach(daemon.syncedStyles) { custom in
                        let isSel = (selectedCustomId == custom.id)
                        HStack(spacing: 4) {
                            Button(action: {
                                var next = daemon.keyboardSettings
                                next.selectedCustomStyleId = isSel ? "" : custom.id
                                daemon.updateKeyboardSettings(next)
                                UIImpactFeedbackGenerator(style: .light).impactOccurred()
                            }) {
                                HStack(spacing: 5) {
                                    Image(systemName: "icloud.fill")
                                        .font(.system(.caption, weight: .semibold))
                                    Text(custom.name)
                                        .font(.system(.caption, weight: isSel ? .bold : .medium))
                                    if let code = custom.normalizedLanguageCode {
                                        Text(code.uppercased())
                                            .font(.system(.caption, weight: .heavy))
                                            .padding(.horizontal, 4)
                                            .padding(.vertical, 1.5)
                                            .background(Capsule().fill(Color.black.opacity(isSel ? 0.18 : 0.35)))
                                    }
                                }
                                .foregroundColor(isSel ? .black : .white)
                                .padding(.horizontal, 11)
                                .kaonaSmallButton()
                                .background(
                                    Capsule().fill(
                                        isSel
                                            ? Color(white: 0.669)
                                            : Color(white: 0.442).opacity(0.24)
                                    )
                                )
                            }
                            .buttonStyle(.plain)

                            if isSel && !custom.isBuiltin {
                                Button(action: {
                                    daemon.deleteCustomStyleProfile(id: custom.id)
                                    UIImpactFeedbackGenerator(style: .rigid).impactOccurred()
                                }) {
                                    Image(systemName: "trash.circle.fill")
                                        .font(.subheadline)
                                        .foregroundColor(Color.red.opacity(0.85))
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                }
            }

            if showCreateCustomStyleForm {
                VStack(alignment: .leading, spacing: 8) {
                    Text(KaonaL10n.tr("style.synced_badge", lang))
                        .font(.system(.caption, weight: .bold))
                        .foregroundColor(Color(white: 0.669))

                    TextField(KaonaL10n.tr("style.name_placeholder", lang), text: $newStyleName)
                        .font(.footnote)
                        .padding(9)
                        .background(RoundedRectangle(cornerRadius: 10).fill(Color.white.opacity(0.07)))
                        .foregroundColor(.white)

                    TextField(KaonaL10n.tr("style.prompt_placeholder", lang), text: $newStyleTonePrompt, axis: .vertical)
                        .lineLimit(2...4)
                        .font(.footnote)
                        .padding(9)
                        .background(RoundedRectangle(cornerRadius: 10).fill(Color.white.opacity(0.07)))
                        .foregroundColor(.white)

                    HStack(spacing: 8) {
                        Text(KaonaL10n.tr("style.lang_lock", lang))
                            .font(.system(.caption, weight: .medium))
                            .foregroundColor(Color(white: 0.72))
                        Picker("", selection: $newStyleLanguage) {
                            Text(KaonaL10n.tr("style.lang_auto", lang)).tag("")
                            ForEach(KaonaUILanguage.allCases) { itemLang in
                                Text("\(itemLang.nativeLabel) (\(itemLang.rawValue.uppercased()))").tag(itemLang.rawValue)
                            }
                        }
                        .pickerStyle(.menu)
                        .tint(Color(white: 0.832))

                        Spacer()

                        Button(action: {
                            let trimmedName = newStyleName.trimmingCharacters(in: .whitespacesAndNewlines)
                            guard !trimmedName.isEmpty else { return }
                            let profile = KaonaSyncedStyleProfile(
                                name: trimmedName,
                                description: newStyleTonePrompt.trimmingCharacters(in: .whitespacesAndNewlines),
                                tonePrompt: newStyleTonePrompt.trimmingCharacters(in: .whitespacesAndNewlines),
                                language: newStyleLanguage
                            )
                            daemon.saveCustomStyleProfile(profile, selectImmediately: true)
                            newStyleName = ""
                            newStyleTonePrompt = ""
                            newStyleLanguage = ""
                            showCreateCustomStyleForm = false
                            UINotificationFeedbackGenerator().notificationOccurred(.success)
                        }) {
                            Text(KaonaL10n.tr("settings.save", lang))
                                .font(.system(.caption, weight: .bold))
                                .foregroundColor(.black)
                                .padding(.horizontal, 12)
                                .kaonaSmallButton()
                                .background(Capsule().fill(KaonaTheme.accent))
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(10)
                .background(RoundedRectangle(cornerRadius: 14).fill(Color.black.opacity(0.26)))
            }

            if let custom = activeCustom {
                let sub = custom.tonePrompt.isEmpty ? custom.description : custom.tonePrompt
                Text(sub.isEmpty ? KaonaL10n.tr("style.synced_badge", lang) : sub)
                    .font(.caption)
                    .foregroundColor(Color(white: 0.68))
                    .lineLimit(2)
            } else {
                Text(selected.subtitle(for: lang))
                    .font(.caption)
                    .foregroundColor(Color(white: 0.68))
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(14)
        .background(KaonaTheme.glass)
        .cornerRadius(22)
        .overlay(
            RoundedRectangle(cornerRadius: 22)
                .stroke(Color.white.opacity(0.12), lineWidth: 1)
        )
    }

    // MARK: - Tab 4: Ask Kaolu Memory (``) + Voice Notes + Searchable Dictation History
    private var notesAndHistoryTabTitle: String {
        switch notesSubMode {
        case 2: return KaonaL10n.tr("tab.memory", lang)
        case 0: return KaonaL10n.tr("tab.notes", lang)
        default: return KaonaL10n.tr("tab.history", lang)
        }
    }

    private var notesAndHistoryTab: some View {
        NavigationStack {
            ZStack {
                kaonaAmbientBackground

                VStack(spacing: 0) {
                    Picker("", selection: $notesSubMode) {
                        Text(KaonaL10n.tr("tab.history", lang)).tag(1)
                        Text(KaonaL10n.tr("tab.notes", lang)).tag(0)
                        Text(KaonaL10n.tr("tab.memory", lang)).tag(2)
                    }
                    .pickerStyle(.segmented)
                    .padding(.horizontal, 16)
                    .padding(.top, 8)
                    .padding(.bottom, 4)

                    if notesSubMode == 2 {
                        AnyView(memoryContentScroll)
                    } else if notesSubMode == 0 {
                        AnyView(notesContentScroll)
                    } else {
                        AnyView(historyContentScroll)
                    }
                }
            }
            .navigationTitle(notesAndHistoryTabTitle)
            .navigationBarTitleDisplayMode(.inline)
        }
    }

    private func triggerMemoryAsk(_ customQuestion: String? = nil) {
        let q = (customQuestion ?? memoryQuestionInput).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty, !isAskingMemory else { return }
        if customQuestion != nil {
            memoryQuestionInput = q
        }
        isAskingMemory = true
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        Task {
            let answer = await memoryEngine.ask(question: q, filterKind: memoryFilter, lang: lang)
            await MainActor.run {
                self.currentMemoryAnswer = answer
                self.isAskingMemory = false
                UINotificationFeedbackGenerator().notificationOccurred(.success)
            }
        }
    }

    private func toggleVoiceMemoryQuestion() {
        if daemon.state == "listening" && daemon.isMemoryVoiceQuerySession {
            daemon.stopAndTranscribe()
            return
        }
        guard daemon.state != "listening" && daemon.state != "processing" else { return }
        daemon.isMemoryVoiceQuerySession = true
        daemon.onMemoryVoiceQuestionCaptured = { capturedQ in
            self.memoryQuestionInput = capturedQ
            self.triggerMemoryAsk(capturedQ)
        }
        daemon.captureNextDictationAsNote = false
        daemon.startRecording()
        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
    }

    private var memoryStarterPrompts: [String] {
        [
            KaonaL10n.tr("keyboard.q_computer_full", lang),
            KaonaL10n.tr("keyboard.q_notes_full", lang),
            KaonaL10n.tr("keyboard.q_meetings_full", lang),
            KaonaL10n.tr("memory.q_yesterday", lang)
        ]
    }

    private var memoryContentScroll: some View {
        let isRecordingQuestion = (daemon.state == "listening" && daemon.isMemoryVoiceQuerySession)
        let isSpeakingAnswer = (daemon.speakingItemId == "memory_answer")
        return ScrollView {
            VStack(spacing: 15) {
                // 1. Ask Kaolu Memory Query Card
                VStack(alignment: .leading, spacing: 12) {
                    HStack(spacing: 8) {
                        Image(systemName: "brain.head.profile")
                            .font(.system(.body, weight: .bold))
                            .foregroundColor(KaonaTheme.accent)
                        Text(KaonaL10n.tr("memory.title", lang))
                            .font(.system(.subheadline, weight: .bold))
                            .foregroundColor(.white)
                        Spacer()
                        Text(KaonaL10n.tr("memory.count", lang, with: [memoryEngine.totalCount]))
                            .font(.system(.caption, weight: .semibold))
                            .foregroundColor(KaonaTheme.accent)
                            .padding(.horizontal, 9)
                            .padding(.vertical, 4)
                            .background(Capsule().fill(KaonaTheme.accent.opacity(0.14)))
                    }

                    Text(KaonaL10n.tr("memory.desc", lang))
                        .font(.caption)
                        .foregroundColor(Color(white: 0.72))
                        .fixedSize(horizontal: false, vertical: true)

                    // Source Filter Pills
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 7) {
                            ForEach(KaonaMemoryFilterKind.allCases) { f in
                                let isSel = (memoryFilter == f)
                                Button(action: {
                                    memoryFilter = f
                                    if !memoryQuestionInput.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && currentMemoryAnswer != nil {
                                        triggerMemoryAsk()
                                    }
                                }) {
                                    Text(f.title(for: lang))
                                        .font(.system(.caption, weight: isSel ? .bold : .medium))
                                        .foregroundColor(isSel ? .black : Color(white: 0.88))
                                        .padding(.horizontal, 11)
                                        .kaonaSmallButton()
                                        .background(
                                            Capsule().fill(
                                                isSel
                                                    ? KaonaTheme.accent
                                                    : Color.white.opacity(0.09)
                                            )
                                        )
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }

                    // Question Input + Voice Mic + Ask Button
                    HStack(spacing: 8) {
                        TextField(KaonaL10n.tr("memory.placeholder", lang), text: $memoryQuestionInput)
                            .font(.footnote)
                            .foregroundColor(.white)
                            .submitLabel(.search)
                            .onSubmit {
                                triggerMemoryAsk()
                            }
                            .padding(.horizontal, 12)
                            .padding(.vertical, 10)
                            .background(Color.black.opacity(0.36))
                            .cornerRadius(14)
                            .overlay(
                                RoundedRectangle(cornerRadius: 14)
                                    .stroke(Color.white.opacity(0.14), lineWidth: 1)
                            )

                        Button(action: {
                            toggleVoiceMemoryQuestion()
                        }) {
                            Image(systemName: isRecordingQuestion ? "stop.fill" : "mic.fill")
                                .font(.system(.subheadline, weight: .bold))
                                .foregroundColor(isRecordingQuestion ? .white : .black)
                                .frame(width: 40, height: 40)
                                .background(
                                    Circle().fill(
                                        isRecordingQuestion
                                            ? Color(red: 0.90, green: 0.24, blue: 0.18)
                                            : Color.white
                                    )
                                )
                        }
                        .buttonStyle(.plain)

                        Button(action: {
                            triggerMemoryAsk()
                        }) {
                            if isAskingMemory {
                                ProgressView()
                                    .tint(.black)
                                    .frame(width: 42, height: 40)
                                    .background(RoundedRectangle(cornerRadius: 13).fill(KaonaTheme.accent))
                            } else {
                                Image(systemName: "arrow.up.circle.fill")
                                    .font(.system(.title3, weight: .bold))
                                    .foregroundColor(.black)
                                    .frame(width: 42, height: 40)
                                    .background(RoundedRectangle(cornerRadius: 13).fill(KaonaTheme.accent))
                            }
                        }
                        .buttonStyle(.plain)
                        .disabled(isAskingMemory || memoryQuestionInput.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    }

                    if isRecordingQuestion {
                        HStack(spacing: 6) {
                            Circle()
                                .fill(Color.red)
                                .frame(width: 7, height: 7)
                            Text(daemon.livePartialTranscript.isEmpty
                                 ? (KaonaL10n.tr("memory.speak", lang))
                                 : daemon.livePartialTranscript)
                                .font(.system(.caption, weight: .medium))
                                .foregroundColor(Color(red: 0.98, green: 0.78, blue: 0.72))
                                .lineLimit(2)
                        }
                    }

                    // Quick Starter Prompts
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 7) {
                            ForEach(memoryStarterPrompts, id: \.self) { prompt in
                                Button(action: {
                                    triggerMemoryAsk(prompt)
                                }) {
                                    HStack(spacing: 4) {
                                        Image(systemName: "sparkles")
                                            .font(.system(.caption, weight: .semibold))
                                        Text(prompt)
                                            .font(.system(.caption, weight: .medium))
                                            .lineLimit(1)
                                    }
                                    .foregroundColor(Color(white: 0.86))
                                    .padding(.horizontal, 10)
                                    .kaonaSmallButton()
                                    .background(Capsule().fill(Color.white.opacity(0.08)))
                                    .overlay(Capsule().stroke(Color.white.opacity(0.11), lineWidth: 0.8))
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                }
                .padding(16)
                .background(KaonaTheme.glass)
                .cornerRadius(24)
                .overlay(
                    RoundedRectangle(cornerRadius: 24)
                        .stroke(Color.white.opacity(0.12), lineWidth: 1)
                )

                // 2. Grounded Answer Card + Cited Sources
                if let ans = currentMemoryAnswer {
                    VStack(alignment: .leading, spacing: 12) {
                        HStack(spacing: 8) {
                            Label(ans.engineUsed, systemImage: "sparkles")
                                .font(.system(.caption, weight: .bold))
                                .foregroundColor(KaonaTheme.accent)
                                .padding(.horizontal, 8)
                                .padding(.vertical, 3.5)
                                .background(Capsule().fill(KaonaTheme.accent.opacity(0.14)))
                            Spacer()
                            Button(action: {
                                daemon.toggleSpeak(text: ans.answerText, itemId: "memory_answer")
                            }) {
                                HStack(spacing: 4) {
                                    Image(systemName: isSpeakingAnswer ? "stop.fill" : "speaker.wave.2.fill")
                                        .font(.system(.caption, weight: .bold))
                                    Text(KaonaL10n.tr(isSpeakingAnswer ? "tts.stop" : "tts.speak", lang))
                                        .font(.system(.caption, weight: .semibold))
                                }
                                .foregroundColor(isSpeakingAnswer ? .black : .white)
                                .padding(.horizontal, 9)
                                .kaonaSmallButton()
                                .background(
                                    Capsule().fill(
                                        isSpeakingAnswer
                                            ? KaonaTheme.accent
                                            : Color.white.opacity(0.12)
                                    )
                                )
                            }
                            .buttonStyle(.plain)

                            Button(action: {
                                UIPasteboard.general.string = ans.answerText
                                UINotificationFeedbackGenerator().notificationOccurred(.success)
                            }) {
                                HStack(spacing: 4) {
                                    Image(systemName: "doc.on.doc")
                                        .font(.system(.caption, weight: .bold))
                                    Text(KaonaL10n.tr("sandbox.copy", lang))
                                        .font(.system(.caption, weight: .semibold))
                                }
                                .foregroundColor(KaonaTheme.accent)
                                .padding(.horizontal, 9)
                                .kaonaSmallButton()
                                .background(Capsule().fill(Color.white.opacity(0.10)))
                            }
                            .buttonStyle(.plain)
                        }

                        Text(ans.answerText)
                            .font(.subheadline)
                            .foregroundColor(.white)
                            .textSelection(.enabled)
                            .fixedSize(horizontal: false, vertical: true)
                            .padding(12)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(Color.black.opacity(0.32))
                            .cornerRadius(16)

                        if !ans.sources.isEmpty {
                            Text("\(KaonaL10n.tr("memory.sources_label", lang)) (\(ans.sources.count))")
                                .font(.system(.caption, weight: .bold))
                                .foregroundColor(Color(white: 0.62))
                                .padding(.top, 2)

                            ForEach(ans.sources) { src in
                                let isExp = (expandedMemorySourceId == src.id)
                                Button(action: {
                                    withAnimation(.easeInOut(duration: 0.16)) {
                                        expandedMemorySourceId = isExp ? nil : src.id
                                    }
                                }) {
                                    VStack(alignment: .leading, spacing: 5) {
                                        HStack(spacing: 6) {
                                            Text(src.sourceBadge)
                                                .font(.system(.caption, weight: .bold))
                                                .foregroundColor(Color(white: 0.832))
                                            if !src.windowTitle.isEmpty {
                                                Text("• \(src.windowTitle)")
                                                    .font(.system(.caption, weight: .medium))
                                                    .foregroundColor(Color(white: 0.68))
                                                    .lineLimit(1)
                                            }
                                            Spacer()
                                            Text(src.formattedDateLabel)
                                                .font(.system(.caption, weight: .medium))
                                                .foregroundColor(Color(white: 0.55))
                                        }
                                        Text(src.content)
                                            .font(.caption)
                                            .foregroundColor(Color(white: 0.88))
                                            .lineLimit(isExp ? 16 : 2)
                                            .multilineTextAlignment(.leading)
                                    }
                                    .padding(10)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .background(Color.white.opacity(0.06))
                                    .cornerRadius(12)
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                    .padding(16)
                    .background(KaonaTheme.glass)
                    .cornerRadius(24)
                    .overlay(
                        RoundedRectangle(cornerRadius: 24)
                            .stroke(KaonaTheme.accent.opacity(0.28), lineWidth: 1)
                    )
                } else if !memoryEngine.recentPreviewEntries.isEmpty {
                    // 3. Recent Indexed Cross-Device Memories Preview
                    VStack(alignment: .leading, spacing: 10) {
                        HStack {
                            Text(KaonaL10n.tr("memory.recent", lang))
                                .font(.system(.caption, weight: .semibold))
                                .foregroundColor(Color(white: 0.60))
                            Spacer()
                            Button(action: {
                                Task { await daemon.syncAll() }
                            }) {
                                Image(systemName: "arrow.clockwise")
                                    .font(.system(.caption, weight: .bold))
                                    .foregroundColor(Color(white: 0.72))
                            }
                            .buttonStyle(.plain)
                        }

                        ForEach(memoryEngine.recentPreviewEntries) { item in
                            VStack(alignment: .leading, spacing: 5) {
                                HStack(spacing: 6) {
                                    Text(item.sourceBadge)
                                        .font(.system(.caption, weight: .bold))
                                        .foregroundColor(KaonaTheme.accent)
                                    if !item.windowTitle.isEmpty {
                                        Text("• \(item.windowTitle)")
                                            .font(.caption)
                                            .foregroundColor(Color(white: 0.65))
                                            .lineLimit(1)
                                    }
                                    Spacer()
                                    Text(item.formattedDateLabel)
                                        .font(.caption)
                                        .foregroundColor(Color(white: 0.52))
                                }
                                Text(item.content)
                                    .font(.footnote)
                                    .foregroundColor(Color(white: 0.90))
                                    .lineLimit(3)
                            }
                            .padding(12)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(KaonaTheme.glass)
                            .cornerRadius(16)
                            .overlay(
                                RoundedRectangle(cornerRadius: 16)
                                    .stroke(Color.white.opacity(0.10), lineWidth: 0.8)
                            )
                        }
                    }
                } else {
                    Text(KaonaL10n.tr("memory.empty_corpus", lang))
                        .font(.footnote)
                        .foregroundColor(Color(white: 0.58))
                        .multilineTextAlignment(.center)
                        .padding(.vertical, 28)
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 10)
            .padding(.bottom, 28)
        }
    }

    private var notesContentScroll: some View {
        ScrollView {
                    VStack(spacing: 16) {
                        VStack(alignment: .leading, spacing: 10) {
                            HStack {
                                Text(KaonaL10n.tr("notes.title", lang))
                                    .font(.system(.caption, weight: .semibold))
                                    .foregroundColor(Color(white: 0.62))
                                Spacer()
                                Button(action: {
                                    daemon.toggleRecording(asVoiceNote: true)
                                }) {
                                    HStack(spacing: 5) {
                                        Image(systemName: daemon.state == "listening" ? "stop.fill" : "mic.fill")
                                            .font(.system(.caption, weight: .bold))
                                        Text(daemon.state == "listening" ? KaonaL10n.finishButton(lang) : KaonaL10n.dictateButton(lang))
                                            .font(.system(.caption, weight: .semibold))
                                    }
                                    .foregroundColor(daemon.state == "listening" ? .white : .black)
                                    .padding(.horizontal, 11)
                                    .kaonaSmallButton()
                                    .background(
                                        Capsule().fill(
                                            daemon.state == "listening"
                                                ? Color(red: 0.88, green: 0.22, blue: 0.16)
                                                : Color.white
                                        )
                                    )
                                }
                                .buttonStyle(.plain)
                            }

                            ZStack(alignment: .topLeading) {
                                if noteDraft.isEmpty {
                                    Text(KaonaL10n.tr("notes.new_placeholder", lang))
                                        .font(.footnote)
                                        .foregroundColor(Color(white: 0.45))
                                        .padding(.horizontal, 14)
                                        .padding(.vertical, 16)
                                }
                                TextEditor(text: $noteDraft)
                                    .frame(height: 92)
                                    .scrollContentBackground(.hidden)
                                    .padding(8)
                                    .foregroundColor(.white)
                            }
                            .background(Color.black.opacity(0.35))
                            .cornerRadius(16)
                            .overlay(
                                RoundedRectangle(cornerRadius: 16)
                                    .stroke(Color.white.opacity(0.12), lineWidth: 1)
                            )

                            if !noteDraft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                                HStack {
                                    Spacer()
                                    Button(action: {
                                        daemon.saveVoiceNote(content: noteDraft)
                                        noteDraft = ""
                                        UINotificationFeedbackGenerator().notificationOccurred(.success)
                                    }) {
                                        HStack(spacing: 5) {
                                            Image(systemName: "checkmark.circle.fill")
                                            Text(KaonaL10n.tr("notes.save", lang))
                                        }
                                        .font(.system(.footnote, weight: .semibold))
                                        .foregroundColor(.black)
                                        .padding(.horizontal, 14)
                                        .kaonaSmallButton()
                                        .background(Capsule().fill(KaonaTheme.accent))
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                        }
                        .padding(16)
                        .background(KaonaTheme.glass)
                        .cornerRadius(24)
                        .overlay(
                            RoundedRectangle(cornerRadius: 24)
                                .stroke(Color.white.opacity(0.12), lineWidth: 1)
                        )

                        if daemon.notes.isEmpty {
                            Text(KaonaL10n.tr("notes.empty", lang))
                                .font(.footnote)
                                .foregroundColor(Color(white: 0.55))
                                .multilineTextAlignment(.center)
                                .padding(.vertical, 28)
                                .padding(.horizontal, 20)
                        } else {
                            ForEach(daemon.notes) { note in
                                let isDigesting = (daemon.structuringNoteId == note.id)
                                let isSpeakingNote = (daemon.speakingItemId == note.id)
                                VStack(alignment: .leading, spacing: 8) {
                                    HStack(spacing: 6) {
                                        Text(note.title)
                                            .font(.system(.subheadline, weight: .semibold))
                                            .foregroundColor(KaonaTheme.accent)
                                            .lineLimit(1)
                                        Spacer()

                                        Button(action: {
                                            Task { await daemon.structureNoteAsMeetingDigest(noteId: note.id) }
                                        }) {
                                            HStack(spacing: 4) {
                                                if isDigesting {
                                                    ProgressView()
                                                        .scaleEffect(0.65)
                                                }
                                                Text(KaonaL10n.tr(isDigesting ? "notes.digesting" : "notes.digest_btn", lang))
                                                    .font(.system(.caption, weight: .semibold))
                                                    .lineLimit(1)
                                            }
                                            .foregroundColor(KaonaTheme.accent)
                                            .padding(.horizontal, 9)
                                            .kaonaSmallButton()
                                            .background(Capsule().fill(Color(white: 0.683).opacity(0.16)))
                                            .overlay(
                                                Capsule().stroke(KaonaTheme.accent.opacity(0.32), lineWidth: 0.8)
                                            )
                                        }
                                        .buttonStyle(.plain)
                                        .disabled(isDigesting)

                                        Button(action: {
                                            daemon.toggleSpeak(text: note.content, itemId: note.id)
                                        }) {
                                            Image(systemName: isSpeakingNote ? "stop.fill" : "speaker.wave.2.fill")
                                                .font(.caption)
                                                .foregroundColor(isSpeakingNote ? KaonaTheme.accent : .white)
                                                .kaonaSmallButton(square: true)
                                                .background(
                                                    Circle().fill(
                                                        isSpeakingNote
                                                            ? Color(white: 0.683).opacity(0.24)
                                                            : Color.white.opacity(0.12)
                                                    )
                                                )
                                        }
                                        .buttonStyle(.plain)

                                        Button(action: {
                                            UIPasteboard.general.string = note.content
                                            UINotificationFeedbackGenerator().notificationOccurred(.success)
                                        }) {
                                            Image(systemName: "doc.on.doc")
                                                .font(.footnote)
                                                .foregroundColor(.white)
                                                .kaonaSmallButton(square: true)
                                                .background(Circle().fill(Color.white.opacity(0.12)))
                                        }
                                        .buttonStyle(.plain)

                                        ShareLink(item: note.content) {
                                            Image(systemName: "square.and.arrow.up")
                                                .font(.footnote)
                                                .foregroundColor(.white)
                                                .kaonaSmallButton(square: true)
                                                .background(Circle().fill(Color.white.opacity(0.12)))
                                        }
                                        .buttonStyle(.plain)

                                        Button(action: {
                                            daemon.deleteVoiceNote(id: note.id)
                                        }) {
                                            Image(systemName: "trash")
                                                .font(.caption)
                                                .foregroundColor(Color(white: 0.58))
                                                .kaonaSmallButton(square: true)
                                                .background(Circle().fill(Color.white.opacity(0.08)))
                                        }
                                        .buttonStyle(.plain)
                                    }

                                    Text(note.content)
                                        .font(.footnote)
                                        .foregroundColor(.white)
                                        .fixedSize(horizontal: false, vertical: true)

                                    KaonaQuickScheduleStripView(sourceText: note.content, lang: lang)
                                }
                                .padding(14)
                                .background(KaonaTheme.glass)
                                .cornerRadius(20)
                                .overlay(
                                    RoundedRectangle(cornerRadius: 20)
                                        .stroke(Color.white.opacity(0.10), lineWidth: 1)
                                )
                            }
                        }
                    }
                    .padding(.horizontal, 16)
                    .padding(.top, 8)
                    .padding(.bottom, 28)
        }
    }

    private var historyContentScroll: some View {
        ScrollView {
                    LazyVStack(spacing: 12) {
                        HStack(spacing: 8) {
                            HStack(spacing: 6) {
                                Image(systemName: "magnifyingglass")
                                    .font(.footnote)
                                    .foregroundColor(Color(white: 0.55))
                                TextField(KaonaL10n.tr("history.search", lang), text: $historySearch)
                                    .font(.footnote)
                                    .foregroundColor(.white)
                            }
                            .padding(.horizontal, 12)
                            .frame(minHeight: KaonaTheme.minTouch)
                            .kaonaCard(radius: KaonaTheme.controlRadius)

                            Button(action: {
                                Task { await daemon.syncAll() }
                            }) {
                                Image(systemName: "arrow.triangle.2.circlepath")
                            }
                            .buttonStyle(.kaonaIcon)
                            .disabled(daemon.isSyncingHistory)
                            .accessibilityLabel(KaonaL10n.tr("common.sync", lang))

                            if !daemon.history.isEmpty {
                                Button(KaonaL10n.tr("history.clear", lang)) {
                                    showClearHistoryConfirm = true
                                }
                                .buttonStyle(.kaonaQuiet)
                                .alert(KaonaL10n.tr("history.clear_title", lang), isPresented: $showClearHistoryConfirm) {
                                    Button(KaonaL10n.tr("confirm.delete", lang), role: .destructive) {
                                        daemon.clearHistory()
                                    }
                                    Button(KaonaL10n.cancelButton(lang), role: .cancel) {}
                                } message: {
                                    Text(String(format: KaonaL10n.tr(daemon.kaonaIdStatus.syncsHistory ? "history.clear_msg_synced" : "history.clear_msg_local", lang), daemon.history.count))
                                }
                            }
                        }

                        if filteredHistory.isEmpty {
                            Text(KaonaL10n.tr("history.empty", lang))
                                .font(.footnote)
                                .foregroundColor(Color(white: 0.55))
                                .padding(.vertical, 32)
                        } else {
                            ForEach(filteredHistory) { item in
                                historyEntryRowView(item, compact: false)
                            }
                        }
                    }
                    .padding(.horizontal, 16)
                    .padding(.top, 8)
                    .padding(.bottom, 28)
        }
    }

    // MARK: - v3.7.1: Direct Dictation History on Dictate Tab + Verbatim Voice Recovery
    private func triggerCopiedBadge(_ key: String) {
        copiedHistoryBadgeKey = key
        UINotificationFeedbackGenerator().notificationOccurred(.success)
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) {
            if copiedHistoryBadgeKey == key {
                copiedHistoryBadgeKey = nil
            }
        }
    }

    private var recentDictationsCard: some View {
        let recentItems = Array(daemon.history.prefix(6))
        return VStack(alignment: .leading, spacing: 11) {
            HStack(spacing: 8) {
                Image(systemName: "clock.arrow.circlepath")
                    .font(.system(.footnote, weight: .bold))
                    .foregroundColor(KaonaTheme.accent)
                Text(KaonaL10n.tr("history.recent_title", lang))
                    .font(.system(.footnote, weight: .bold))
                    .foregroundColor(.white)
                if !daemon.history.isEmpty {
                    Text("\(daemon.history.count)")
                        .font(.system(.caption, weight: .bold).monospacedDigit())
                        .foregroundColor(Color(white: 0.72))
                        .padding(.horizontal, 7)
                        .padding(.vertical, 2)
                        .background(Capsule().fill(Color.white.opacity(0.10)))
                }
                Spacer()
                if !daemon.history.isEmpty {
                    Button(action: {
                        notesSubMode = 1
                        selectedTab = 3
                        UIImpactFeedbackGenerator(style: .light).impactOccurred()
                    }) {
                        HStack(spacing: 4) {
                            Text(KaonaL10n.tr("history.see_all", lang))
                                .font(.system(.caption, weight: .semibold))
                            Image(systemName: "chevron.right")
                                .font(.system(.caption, weight: .bold))
                        }
                        .foregroundColor(Color(white: 0.843))
                        .padding(.horizontal, 9)
                        .kaonaSmallButton()
                        .background(Capsule().fill(Color.white.opacity(0.09)))
                    }
                    .buttonStyle(.plain)
                }
            }

            if recentItems.isEmpty {
                Text(KaonaL10n.tr("history.empty", lang))
                    .font(.footnote)
                    .foregroundColor(Color(white: 0.58))
                    .padding(.vertical, 8)
            } else {
                VStack(spacing: 9) {
                    ForEach(recentItems) { item in
                        historyEntryRowView(item, compact: true)
                    }
                }
            }
        }
        .padding(15)
        .background(KaonaTheme.glass)
        .cornerRadius(24)
        .overlay(
            RoundedRectangle(cornerRadius: 24)
                .stroke(Color.white.opacity(0.12), lineWidth: 1)
        )
    }

    private func toggleHistoryAudio(_ item: KaonaHistoryEntry) {
        if daemon.hasLocalDictationAudio(for: item) {
            daemon.togglePlayOriginalAudio(for: item)
        } else {
            daemon.toggleSpeak(text: item.rawText ?? item.text, itemId: item.id)
        }
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
    }

    private func deleteHistoryItem(_ item: KaonaHistoryEntry) {
        withAnimation(.easeInOut(duration: 0.18)) {
            daemon.deleteHistoryEntry(id: item.id)
        }
        UIImpactFeedbackGenerator(style: .rigid).impactOccurred()
    }

    private func historyEntryRowView(_ item: KaonaHistoryEntry, compact: Bool) -> some View {
        let hasWav = daemon.hasLocalDictationAudio(for: item)
        let isPlayingThis = daemon.speakingItemId == "raw_audio_\(item.id)" || daemon.speakingItemId == item.id
        let mainCopyKey = "main_\(item.id)"
        let rawCopyKey = "raw_\(item.id)"

        return VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Text("\(item.device.hasPrefix("iPhone") ? "iPhone" : item.device) · \(item.time)")
                    .font(.caption.monospacedDigit())
                    .foregroundColor(Color(white: 0.66))
                    .lineLimit(1)
                    .truncationMode(.middle)

                Spacer(minLength: 4)

                if isPlayingThis {
                    Button {
                        toggleHistoryAudio(item)
                    } label: {
                        Image(systemName: "stop.fill")
                            .font(.system(.caption, weight: .bold))
                            .foregroundColor(.black)
                            .kaonaSmallButton(square: true)
                            .background(Circle().fill(KaonaTheme.accent))
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(KaonaL10n.tr("tts.stop", lang))
                }

                Button(action: {
                    UIPasteboard.general.string = item.text
                    triggerCopiedBadge(mainCopyKey)
                }) {
                    HStack(spacing: 5) {
                        Image(systemName: copiedHistoryBadgeKey == mainCopyKey ? "checkmark" : "doc.on.doc")
                            .font(.system(.caption, weight: .bold))
                        Text(KaonaL10n.tr(copiedHistoryBadgeKey == mainCopyKey ? "history.copied" : "sandbox.copy", lang))
                            .font(.system(.footnote, weight: .semibold))
                            .lineLimit(1)
                            .fixedSize()
                    }
                    .foregroundColor(copiedHistoryBadgeKey == mainCopyKey ? .black : .white)
                    .padding(.horizontal, 12)
                    .kaonaSmallButton()
                    .background(
                        Capsule().fill(
                            copiedHistoryBadgeKey == mainCopyKey
                                ? KaonaTheme.accent
                                : Color.white.opacity(0.14)
                        )
                    )
                }
                .buttonStyle(.plain)

                Menu {
                    Section(item.engine) {
                        Button {
                            toggleHistoryAudio(item)
                        } label: {
                            Label(KaonaL10n.tr("tts.speak", lang), systemImage: hasWav ? "waveform" : "speaker.wave.2")
                        }
                        ShareLink(item: item.text) {
                            Label(KaonaL10n.tr("common.share", lang), systemImage: "square.and.arrow.up")
                        }
                        Button(role: .destructive) {
                            deleteHistoryItem(item)
                        } label: {
                            Label(KaonaL10n.tr("history.delete_one", lang), systemImage: "trash")
                        }
                    }
                } label: {
                    Image(systemName: "ellipsis")
                        .font(.system(.footnote, weight: .bold))
                        .foregroundColor(.white)
                        .kaonaSmallButton(square: true)
                        .background(Circle().fill(Color.white.opacity(0.12)))
                }
                .accessibilityLabel(KaonaL10n.tr("common.more", lang))
            }

            Text(item.text)
                .font(compact ? .footnote : .subheadline)
                .foregroundColor(.white)
                .textSelection(.enabled)
                .fixedSize(horizontal: false, vertical: true)

            if item.hasDistinctRawText, let rawVerbatim = item.rawText?.trimmingCharacters(in: .whitespacesAndNewlines), !rawVerbatim.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    HStack(spacing: 6) {
                        Text(KaonaL10n.tr("history.verbatim_label", lang))
                            .font(.system(.caption, weight: .bold))
                            .foregroundColor(KaonaTheme.accent)
                            .lineLimit(1)

                        Spacer()

                        Button(action: {
                            UIPasteboard.general.string = rawVerbatim
                            triggerCopiedBadge(rawCopyKey)
                        }) {
                            HStack(spacing: 3) {
                                Image(systemName: copiedHistoryBadgeKey == rawCopyKey ? "checkmark" : "doc.on.doc.fill")
                                    .font(.system(.caption, weight: .bold))
                                Text(KaonaL10n.tr(copiedHistoryBadgeKey == rawCopyKey ? "history.copied" : "history.copy_original", lang))
                                    .font(.system(.caption, weight: .bold))
                            }
                            .foregroundColor(copiedHistoryBadgeKey == rawCopyKey ? .black : KaonaTheme.accent)
                            .padding(.horizontal, 8)
                            .kaonaSmallButton()
                            .background(
                                Capsule().fill(
                                    copiedHistoryBadgeKey == rawCopyKey
                                        ? KaonaTheme.accent
                                        : Color(white: 0.715).opacity(0.18)
                                )
                            )
                        }
                        .buttonStyle(.plain)
                    }

                    Text(rawVerbatim)
                        .font(.footnote)
                        .foregroundColor(Color(white: 0.88))
                        .textSelection(.enabled)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .padding(10)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(
                    RoundedRectangle(cornerRadius: 13, style: .continuous)
                        .fill(Color.black.opacity(0.32))
                )
                .overlay(
                    RoundedRectangle(cornerRadius: 13, style: .continuous)
                        .stroke(Color(white: 0.783).opacity(0.28), lineWidth: 1)
                )
            }
        }
        .padding(compact ? 11.5 : 13)
        .background(compact ? AnyShapeStyle(Color.black.opacity(0.26)) : AnyShapeStyle(KaonaTheme.glass))
        .cornerRadius(compact ? 16 : 18)
        .overlay(
            RoundedRectangle(cornerRadius: compact ? 16 : 18)
                .stroke(Color.white.opacity(0.09), lineWidth: 1)
        )
        .contextMenu {
            Button {
                UIPasteboard.general.string = item.text
                triggerCopiedBadge(mainCopyKey)
            } label: {
                Label(KaonaL10n.tr("sandbox.copy", lang), systemImage: "doc.on.doc")
            }

            if item.hasDistinctRawText, let rawVerbatim = item.rawText?.trimmingCharacters(in: .whitespacesAndNewlines), !rawVerbatim.isEmpty {
                Button {
                    UIPasteboard.general.string = rawVerbatim
                    triggerCopiedBadge(rawCopyKey)
                } label: {
                    Label(KaonaL10n.tr("history.copy_original", lang), systemImage: "doc.on.doc.fill")
                }
            }

            Button(role: .destructive) {
                deleteHistoryItem(item)
            } label: {
                Label(KaonaL10n.tr("history.delete_one", lang), systemImage: "trash")
            }
        }
    }

    // MARK: - Tab 5: Settings (Grouped, Clean & Scannable — Personal Dictionary Front & Center!)
    private var settingsTab: some View {
        NavigationStack {
            ZStack {
                kaonaAmbientBackground

                ScrollViewReader { scrollProxy in
                    ScrollView {
                        VStack(spacing: 14) {
                            AnyView(bugReportSettingsRow)

                            AnyView(lexiconAndSnippetsCard)

                            settingsSectionHeader(
                                icon: "keyboard.fill",
                                title: KaonaL10n.tr("settings.section_keyboard", lang),
                                tint: Color(white: 0.803)
                            )
                            AnyView(languageAndLayoutCard)
                                .id("language")
                            AnyView(keyboardExperienceCard)
                            AnyView(batteryAndPerformanceMonitorCard)

#if !KAONA_APP_STORE
                            if adminFlagRevision >= 0 && KaonaSharedConfig.isPokemonGoAvailableInBuild {
                                AnyView(pokemonGoKeyboardCard)
                            } else if offlinePolicy.strictMode && KaonaIdClient.shared.isAuthenticated {
                                Text(KaonaL10n.tr("strict.admin", lang))
                                    .font(.footnote)
                                    .foregroundColor(Color(white: 0.75))
                                    .frame(maxWidth: .infinity, alignment: .leading)
                            }
#endif

                            settingsSectionHeader(
                                icon: "waveform",
                                title: KaonaL10n.tr("settings.section_audio", lang),
                                tint: Color(white: 0.669)
                            )
                            AnyView(dictationLookCard)
                                .id("look")
                            AnyView(micSensitivityGateCard)
                            AnyView(localNeuralModelsCard)
                                .id("models")
                            AnyView(continuityQuickCard)

                            settingsSectionHeader(
                                icon: "person.crop.circle.fill",
                                title: KaonaL10n.tr("settings.section_account", lang),
                                tint: Color(red: 0.96, green: 0.78, blue: 0.44)
                            )
                            AnyView(kaonaIdSyncCard)
                                .id("account")
                            AnyView(apiKeysAndPrivacyCard)
                        }
                        .padding(.horizontal, 16)
                        .padding(.top, 8)
                        .padding(.bottom, 32)
                    }
                    .onAppear {
                        if let anchor = KaonaDebugLaunch.scrollAnchor {
                            DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) {
                                scrollProxy.scrollTo(anchor, anchor: .top)
                            }
                        }
                        showAccountIfAsked(scrollProxy)
                    }
                    .onReceive(NotificationCenter.default.publisher(for: .kaonaSelectDashboardTab)) { _ in
                        showAccountIfAsked(scrollProxy)
                    }
                }
            }
            .navigationTitle(KaonaL10n.tr("tab.settings", lang))
            .navigationBarTitleDisplayMode(.inline)
        }
    }

    /// Scrolls the settings to the Kaolu Account card when the keyboard or the message of the first tab asked for it.
    private func showAccountIfAsked(_ scrollProxy: ScrollViewProxy) {
        guard KaonaScreenRequest.opensAccount else { return }
        KaonaScreenRequest.opensAccount = false
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) {
            withAnimation { scrollProxy.scrollTo("account", anchor: .top) }
        }
    }

    // MARK: - Shared Subviews
    private var kaonaAmbientBackground: some View {
        ZStack {
            LinearGradient(
                colors: [KaonaTheme.backgroundTop, KaonaTheme.background],
                startPoint: .top,
                endPoint: .center
            )
            .ignoresSafeArea()

            RadialGradient(
                colors: [
                    Color.white.opacity(daemon.state == "listening" ? 0.10 : 0.045),
                    Color.clear
                ],
                center: .top,
                startRadius: 0,
                endRadius: 360
            )
            .ignoresSafeArea()
            .allowsHitTesting(false)
        }
    }

    /// Libellé court de l'état du micro : (titre, détail) tirés de la phrase « A • B ».
    private var standbyStatusText: (title: String, detail: String?) {
        if isMicrophoneRefused { return (KaonaL10n.tr("mic.refused", lang), nil) }
        let isSilentBridge = !daemon.isStandbyMicWarm && daemon.isSilentKeepAliveActive
        let key: String
        if daemon.state == "listening" { key = "pill.listening" }
        else if daemon.state == "processing" { key = "pill.processing" }
        else if daemon.isStandbyMicWarm { key = "pill.warm" }
        else if isSilentBridge { key = "pill.silent_bridge" }
        else { key = "pill.idle" }
        let parts = KaonaL10n.tr(key, lang)
            .components(separatedBy: " • ")
            .map { $0.trimmingCharacters(in: .whitespaces) }
            .filter { !$0.isEmpty }
        guard let first = parts.first else { return ("", nil) }
        // En écoute, la phrase commence par « Dynamic Island » : l'action passe devant.
        if daemon.state == "listening", parts.count > 1 {
            return (parts[1], parts[0])
        }
        return (first, parts.count > 1 ? parts[1] : nil)
    }

    /// En-tête de la page Dictée : le nom de l'appli à gauche, l'état du micro sur la même ligne.
    private var dictateHeaderRow: some View {
        HStack(spacing: 12) {
            KaonaHeaderTitle()
                .layoutPriority(1)
            Spacer(minLength: 8)
            standbyStatusChip
        }
        .padding(.top, 4)
        .padding(.bottom, 4)
    }

    private var standbyStatusChip: some View {
        let isSilentBridge = !daemon.isStandbyMicWarm && daemon.isSilentKeepAliveActive
        let listening = daemon.state == "listening"
        let symbol = listening
            ? "mic.fill"
            : (daemon.isStandbyMicWarm ? "waveform" : (isSilentBridge ? "checkmark.circle" : "mic.slash"))
        let tint: Color = listening
            ? Color(red: 1.0, green: 0.48, blue: 0.42)
            : (daemon.isStandbyMicWarm || isSilentBridge ? KaonaTheme.accent : Color(white: 0.70))
        let text = standbyStatusText
        return Button(action: {
            if isMicrophoneRefused { openPhoneSettings() } else { daemon.toggleRecording(asVoiceNote: false) }
        }) {
            HStack(spacing: 8) {
                Image(systemName: symbol)
                    .font(.system(.footnote, weight: .semibold))
                    .foregroundColor(tint)
                    .frame(width: 18)
                VStack(alignment: .leading, spacing: 1) {
                    Text(text.title)
                        .font(.system(.footnote, weight: .semibold))
                        .foregroundColor(.white)
                        .lineLimit(text.detail == nil || dynamicTypeSize.isAccessibilitySize ? 2 : 1)
                        .minimumScaleFactor(0.85)
                        .fixedSize(horizontal: false, vertical: true)
                    if let detail = text.detail, !dynamicTypeSize.isAccessibilitySize {
                        Text(detail)
                            .font(.caption)
                            .foregroundColor(KaonaTheme.textDim)
                            .lineLimit(1)
                            .minimumScaleFactor(0.85)
                    }
                }
            }
            .padding(.leading, 12)
            .padding(.trailing, 14)
            .frame(minHeight: KaonaTheme.minTouch)
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .kaonaGlass(in: Capsule(), tint: listening ? Color.red : nil, interactive: true)
        .contextMenu {
            if daemon.isStandbyMicWarm {
                Button(action: { daemon.cutMicrophoneStandby(allowSilentKeepAlive: true) }) {
                    Label(KaonaL10n.tr("pill.cut", lang), systemImage: "moon.zzz")
                }
            }
        }
        .accessibilityLabel([text.title, text.detail].compactMap { $0 }.joined(separator: ", "))
    }

    private var isMicrophoneRefused: Bool {
        AVAudioApplication.shared.recordPermission == .denied
    }

    private func openPhoneSettings() {
        if let url = URL(string: UIApplication.openSettingsURLString) {
            UIApplication.shared.open(url)
        }
    }

    private var voiceOrbCard: some View {
        let listening = daemon.state == "listening"
        let showsLiveText = !daemon.shownLiveWords.isEmpty && (listening || daemon.state == "processing")
        let statusLine: String? = daemon.state == "processing"
            ? KaonaL10n.aiCleanupPrompt(lang)
            : (isMicrophoneRefused
                ? KaonaL10n.tr("err.mic_perm", lang)
                : (!daemon.statusMessage.isEmpty ? daemon.statusMessage : nil))

        let look = dictationLook
        let busy = listening || daemon.state == "processing"
        // Hauteur réservée aux mots et à la lumière : la carte ne saute pas quand la dictée commence.
        let scale = min(liveWordsSize, 34) / 23
        let words: CGFloat = look == .cursor ? 150 * scale : 90 * scale
        let zone: CGFloat = look == .cursor ? words + 12 : words + 72
        // En grand, l'en-tête dit déjà « Mise au propre » : seul un vrai message prend la place des mots.
        let notice = daemon.state == "processing" ? nil : statusLine

        return VStack(spacing: 14) {
            if look.writesBig {
                ZStack(alignment: .topLeading) {
                    KaonaLiveWords(
                        text: showsLiveText ? daemon.shownLiveWords : "",
                        fontSize: 23 * scale,
                        room: 34,
                        gap: look == .cursor ? 8.5 : 6,
                        origin: CGPoint(x: 20, y: 18),
                        caret: caretSpot
                    )
                    .frame(height: words)
                    if !showsLiveText, let notice {
                        Text(notice)
                            .font(.system(.subheadline, weight: .medium))
                            .foregroundColor(Color.orange)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .padding(.horizontal, 2)
                .frame(maxWidth: .infinity, minHeight: zone, alignment: .topLeading)
            } else {
                Color.clear.frame(height: 104)
                ZStack(alignment: .top) {
                    Color.clear.frame(height: 40)
                    if showsLiveText {
                        Text(daemon.shownLiveWords)
                            .font(.system(.subheadline, weight: .medium))
                            .foregroundColor(KaonaTheme.accent)
                            .lineLimit(2)
                            .truncationMode(.head)
                    } else if let statusLine {
                        Text(statusLine)
                            .font(.system(.footnote, weight: .medium))
                            .foregroundColor(!daemon.statusMessage.isEmpty || isMicrophoneRefused ? Color.orange : Color(white: 0.82))
                    }
                }
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity)
            }

            if listening {
                HStack(spacing: 10) {
                    KaonaGlassCapsuleButton(
                        symbol: "xmark",
                        title: KaonaL10n.cancelButton(lang),
                        minHeight: 52,
                        fontSize: 16,
                        action: { daemon.cancelRecording() }
                    )
                    KaonaGlassCapsuleButton(
                        symbol: "stop.fill",
                        title: KaonaL10n.finishButton(lang),
                        tint: KaonaTheme.accent,
                        minHeight: 52,
                        fontSize: 16,
                        action: { daemon.stopAndTranscribe() }
                    )
                }
            } else if isMicrophoneRefused {
                KaonaGlassCapsuleButton(
                    symbol: "gearshape",
                    title: KaonaL10n.tr("common.open_ios_settings", lang),
                    tint: KaonaTheme.accent,
                    minHeight: 52,
                    action: { openPhoneSettings() }
                )
            } else {
                KaonaGlassCapsuleButton(
                    symbol: "mic.fill",
                    title: KaonaL10n.dictateButton(lang),
                    tint: KaonaTheme.accent,
                    minHeight: 52,
                    fontSize: 17,
                    action: { daemon.toggleRecording(asVoiceNote: false) }
                )
                .disabled(daemon.state == "processing")

                if daemon.hasRecoverableAudio && daemon.state == "idle" {
                    HStack(spacing: 10) {
                        KaonaGlassCapsuleButton(
                            symbol: "arrow.clockwise",
                            title: KaonaL10n.tr("orb.recover", lang),
                            fontSize: 14,
                            action: { daemon.retryLastRecording() }
                        )
                        KaonaGlassIconButton(
                            symbol: "xmark",
                            label: KaonaL10n.cancelButton(lang),
                            action: { daemon.dismissRecoverable() }
                        )
                    }
                }
            }
        }
        .frame(maxWidth: .infinity)
        .padding(18)
        .background {
            ZStack {
                Color.black.opacity(busy ? look.night : 0)
                    .animation(.easeInOut(duration: 0.5), value: busy)
                KaonaVoiceLight(
                    look: look,
                    listening: listening,
                    processing: daemon.state == "processing",
                    horizon: look == .dawn ? 106 : 10 + zone,
                    caret: caretSpot,
                    showsCaret: showsLiveText || notice == nil
                )
            }
            .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
        }
        .kaonaCard(radius: 22)
    }

    /// Le choix de l'apparence de la carte de dictée, avec une vignette de chacune.
    private var dictationLookCard: some View {
        VStack(alignment: .leading, spacing: 11) {
            Text(KaonaL10n.tr("look.title", lang))
                .font(.system(.caption, weight: .semibold))
                .foregroundColor(Color(white: 0.62))
            HStack(alignment: .top, spacing: 10) {
                ForEach(KaonaDictationLook.allCases) { look in
                    let chosen = look == dictationLook
                    let shape = RoundedRectangle(cornerRadius: 12, style: .continuous)
                    Button {
                        UISelectionFeedbackGenerator().selectionChanged()
                        dictationLook = look
                    } label: {
                        VStack(spacing: 7) {
                            KaonaDictationLookPreview(look: look)
                                .clipShape(shape)
                                .background(shape.fill(KaonaTheme.glass))
                                .overlay(shape.strokeBorder(chosen ? KaonaTheme.accent : KaonaTheme.edge, lineWidth: chosen ? 1.5 : 1))
                            Text(KaonaL10n.tr(look.titleKey, lang))
                                .font(.system(.footnote, weight: chosen ? .semibold : .regular))
                                .foregroundColor(chosen ? .white : KaonaTheme.textDim)
                                .multilineTextAlignment(.center)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        .frame(maxWidth: .infinity)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(chosen ? .isSelected : [])
                }
            }
        }
        .padding(16)
        .kaonaCard()
    }

    private var bugReportSettingsRow: some View {
        Button(action: openBugReport) {
            HStack(spacing: 12) {
                Image(systemName: "ladybug")
                    .font(.system(.body, weight: .medium))
                    .foregroundColor(Color(red: 1.0, green: 0.62, blue: 0.52))
                    .frame(width: 24)
                VStack(alignment: .leading, spacing: 2) {
                    Text(KaonaL10n.tr("bug.button", lang))
                        .font(.system(.subheadline, weight: .semibold))
                        .foregroundColor(.white)
                    Text(KaonaL10n.tr("bug.row_subtitle", lang))
                        .font(.caption)
                        .foregroundColor(KaonaTheme.textDim)
                }
                Spacer()
                Image(systemName: "chevron.right")
                    .font(.system(.caption, weight: .semibold))
                    .foregroundColor(KaonaTheme.textDim)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .kaonaCard()
            .contentShape(RoundedRectangle(cornerRadius: KaonaTheme.cardRadius, style: .continuous))
        }
        .buttonStyle(.plain)
    }

    // MARK: - Mic Input Sensitivity, Noise Gate & Whisper Mode Card (v3.1)
    private var micSensitivityGateCard: some View {
        let gateEnabled = daemon.keyboardSettings.noiseGateEnabled
        let thresholdDb = daemon.keyboardSettings.inputNoiseGateDb
        let liveDb = daemon.liveInputDb
        let isAbove = !gateEnabled || (liveDb >= thresholdDb)
        let normLive = CGFloat(max(0.0, min(1.0, (liveDb + 60.0) / 60.0)))
        let normThreshold = CGFloat(max(0.0, min(1.0, (thresholdDb + 60.0) / 60.0)))

        return VStack(alignment: .leading, spacing: 10) {
            HStack {
                HStack(spacing: 6) {
                    Image(systemName: "slider.horizontal.3")
                        .font(.system(.caption, weight: .semibold))
                        .foregroundColor(KaonaTheme.accent)
                    Text(KaonaL10n.tr("mic_gate.title", lang))
                        .font(.system(.caption, weight: .semibold))
                        .foregroundColor(Color(white: 0.65))
                        .lineLimit(1)
                }
                Spacer()
                HStack(spacing: 5) {
                    Circle()
                        .fill(isAbove ? Color(red: 0.30, green: 0.88, blue: 0.58) : Color(white: 0.42))
                        .frame(width: 6.5, height: 6.5)
                    Text(String(format: "%.0f dB", liveDb))
                        .font(.system(.caption, weight: .bold).monospacedDigit())
                        .foregroundColor(isAbove ? Color(red: 0.56, green: 0.96, blue: 0.74) : Color(white: 0.62))
                }
                .padding(.horizontal, 8)
                .padding(.vertical, 3.5)
                .background(Capsule().fill(Color.white.opacity(0.09)))
            }

            Text(KaonaL10n.tr("mic_gate.desc", lang))
                .font(.caption)
                .foregroundColor(Color(white: 0.72))

            // Live input bar with threshold marker
            GeometryReader { geo in
                let w = max(1, geo.size.width)
                let fillW = max(4, w * normLive)
                let markerX = min(w - 3, max(2, w * normThreshold))
                ZStack(alignment: .leading) {
                    Capsule()
                        .fill(Color.black.opacity(0.42))
                        .frame(height: 12)

                    if gateEnabled {
                        Capsule()
                            .fill(Color.orange.opacity(0.14))
                            .frame(width: markerX, height: 12)
                    }

                    Capsule()
                        .fill(
                            isAbove
                                ? LinearGradient(
                                    colors: [Color(red: 0.24, green: 0.78, blue: 0.56), Color(red: 0.52, green: 0.95, blue: 0.78)],
                                    startPoint: .leading,
                                    endPoint: .trailing
                                )
                                : LinearGradient(
                                    colors: [Color(white: 0.34), Color(white: 0.48)],
                                    startPoint: .leading,
                                    endPoint: .trailing
                                )
                        )
                        .frame(width: fillW, height: 12)
                        .animation(.linear(duration: 0.09), value: normLive)

                    if gateEnabled {
                        RoundedRectangle(cornerRadius: 2)
                            .fill(Color.white)
                            .frame(width: 3, height: 18)
                            .shadow(color: Color.black.opacity(0.6), radius: 2, x: 0, y: 1)
                            .offset(x: markerX - 1.5)
                    }
                }
            }
            .frame(height: 18)

            if gateEnabled {
                HStack(spacing: 10) {
                    Text("\(KaonaL10n.tr("mic_gate.threshold", lang)) : \(Int(thresholdDb)) dB")
                        .font(.system(.caption, weight: .medium).monospacedDigit())
                        .foregroundColor(Color(white: 0.84))
                    Slider(
                        value: Binding(
                            get: { daemon.keyboardSettings.inputNoiseGateDb },
                            set: { val in
                                var next = daemon.keyboardSettings
                                next.inputNoiseGateDb = val
                                daemon.updateKeyboardSettings(next)
                            }
                        ),
                        in: -58.0 ... -22.0,
                        step: 1.0
                    )
                    .tint(KaonaTheme.control)
                }
            }

            kbToggleRow(titleKey: "mic_gate.toggle", get: \.noiseGateEnabled) { s, v in
                s.noiseGateEnabled = v
            }

            VStack(alignment: .leading, spacing: 2) {
                kbToggleRow(titleKey: "mic_gate.whisper", get: \.whisperBoostEnabled) { s, v in
                    s.whisperBoostEnabled = v
                }
                Text(KaonaL10n.tr("mic_gate.whisper_sub", lang))
                    .font(.caption)
                    .foregroundColor(Color(white: 0.58))
            }

            Divider().background(Color.white.opacity(0.10))

            VStack(alignment: .leading, spacing: 2) {
                kbToggleRow(titleKey: "mic_gate.bt_hfp", get: \.useBluetoothMicHFP) { s, v in
                    s.useBluetoothMicHFP = v
                }
                Text(KaonaL10n.tr("mic_gate.bt_hfp_sub", lang))
                    .font(.caption)
                    .foregroundColor(Color(white: 0.58))
            }
        }
        .padding(15)
        .background(KaonaTheme.glass)
        .cornerRadius(24)
        .overlay(
            RoundedRectangle(cornerRadius: 24)
                .stroke(Color.white.opacity(0.12), lineWidth: 1)
        )
    }

    // MARK: - Piste C: Continuity Wireless Mic Card (iPhone -> PC / Mac)
    private var continuityQuickCard: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                HStack(spacing: 6) {
                    Image(systemName: "laptopcomputer.and.iphone")
                        .font(.system(.caption, weight: .semibold))
                        .foregroundColor(Color(white: 0.791))
                    Text(KaonaL10n.tr("continuity.title", lang))
                        .font(.system(.caption, weight: .semibold))
                        .foregroundColor(Color(white: 0.65))
                        .lineLimit(2)
                }
                Spacer()
                HStack(spacing: 5) {
                    Circle()
                        .fill(daemon.isPcConnected ? Color.green : Color(white: 0.42))
                        .frame(width: 6.5, height: 6.5)
                    Text(
                        daemon.isPcConnected
                            ? KaonaL10n.tr("continuity.connected", lang)
                            : KaonaL10n.tr("continuity.offline", lang)
                    )
                    .font(.system(.caption, weight: .semibold))
                    .foregroundColor(daemon.isPcConnected ? Color(red: 0.62, green: 0.94, blue: 0.78) : Color(white: 0.62))
                    .lineLimit(1)
                }
                .padding(.horizontal, 8)
                .padding(.vertical, 3.5)
                .background(Capsule().fill(Color.white.opacity(0.09)))
            }

            Text(KaonaL10n.tr("continuity.desc", lang))
                .font(.caption)
                .foregroundColor(Color(white: 0.72))

            kbToggleRow(titleKey: "continuity.toggle", get: \.continuityMicEnabled) { s, v in
                s.continuityMicEnabled = v
                if v && !KaonaSharedConfig.useHomePcWhenAvailable {
                    KaonaSharedConfig.useHomePcWhenAvailable = true
                    useHomePc = true
                }
            }

            if daemon.keyboardSettings.continuityMicEnabled {
                kbToggleRow(titleKey: "continuity.vad", get: \.continuityHandsFreeVAD) { s, v in
                    s.continuityHandsFreeVAD = v
                }
            }
        }
        .padding(15)
        .background(KaonaTheme.glass)
        .cornerRadius(24)
        .overlay(
            RoundedRectangle(cornerRadius: 24)
                .stroke(
                    daemon.keyboardSettings.continuityMicEnabled
                        ? Color(white: 0.709).opacity(0.38)
                        : Color.white.opacity(0.12),
                    lineWidth: 1
                )
        )
    }

    private var aiRewriteCard: some View {
        let isSpeakingLast = (daemon.speakingItemId == "last_transcript")
        return VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 10) {
                Text(KaonaL10n.tr("ai.title", lang))
                    .font(.system(.caption, weight: .semibold))
                    .foregroundColor(Color(white: 0.62))
                Spacer()
                if daemon.isRewritingAI {
                    ProgressView()
                        .scaleEffect(0.75)
                } else {
                    Button(action: {
                        daemon.toggleSpeak(text: daemon.lastTranscript, itemId: "last_transcript")
                    }) {
                        HStack(spacing: 4) {
                            Image(systemName: isSpeakingLast ? "stop.fill" : "speaker.wave.2.fill")
                                .font(.system(.caption, weight: .bold))
                            Text(KaonaL10n.tr(isSpeakingLast ? "tts.stop" : "tts.speak", lang))
                                .font(.system(.caption, weight: .semibold))
                        }
                        .foregroundColor(isSpeakingLast ? .black : .white)
                        .padding(.horizontal, 9)
                        .kaonaSmallButton()
                        .background(
                            Capsule().fill(
                                isSpeakingLast
                                    ? KaonaTheme.accent
                                    : Color.white.opacity(0.14)
                            )
                        )
                    }
                    .buttonStyle(.plain)

                    Button(KaonaL10n.tr("sandbox.copy", lang)) {
                        UIPasteboard.general.string = daemon.lastTranscript
                        UINotificationFeedbackGenerator().notificationOccurred(.success)
                    }
                    .font(.system(.caption, weight: .semibold))
                    .foregroundColor(KaonaTheme.accent)
                }
            }

            Text(daemon.lastTranscript)
                .font(.footnote)
                .foregroundColor(.white)
                .textSelection(.enabled)
                .lineLimit(6)
                .padding(10)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Color.black.opacity(0.28))
                .cornerRadius(14)

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 7) {
                    aiChip(style: .fixGrammar, icon: "sparkles", labelKey: "ai.fix")
                    aiChip(style: .concise, icon: "arrow.down.right.and.arrow.up.left", labelKey: "ai.concise")
                    aiChip(style: .proEmail, icon: "envelope.fill", labelKey: "ai.email")
                    aiChip(style: .translateEN, icon: "globe", labelKey: "ai.translate_en")
                    aiChip(style: .translateFR, icon: "globe.europe.africa.fill", labelKey: "ai.translate_fr")
                    aiChip(style: .bulletList, icon: "list.bullet", labelKey: "ai.bullets")
                }
            }

            // Native Bridge to iOS Reminders, Apple Calendar & Google Calendar (`v3.5`)
            KaonaQuickScheduleStripView(
                sourceText: daemon.lastTranscript,
                lang: lang,
                alwaysShowCompactTrigger: true
            )
        }
        .padding(15)
        .background(KaonaTheme.glass)
        .cornerRadius(24)
        .overlay(
            RoundedRectangle(cornerRadius: 24)
                .stroke(Color.white.opacity(0.12), lineWidth: 1)
        )
    }

    private func aiChip(style: KaonaAIRewriteStyle, icon: String, labelKey: String) -> some View {
        Button(action: {
            Task { await daemon.rewriteLastTranscript(style: style) }
        }) {
            HStack(spacing: 5) {
                Image(systemName: icon)
                    .font(.system(.caption, weight: .semibold))
                Text(KaonaL10n.tr(labelKey, lang))
                    .font(.system(.caption, weight: .semibold))
            }
            .foregroundColor(.white)
            .padding(.horizontal, 11)
            .kaonaSmallButton()
            .background(Capsule().fill(Color.white.opacity(0.12)))
        }
        .buttonStyle(.plain)
        .disabled(daemon.isRewritingAI)
    }

    private var keyboardSandboxCard: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 10) {
                Text(KaonaL10n.tr("sandbox.title", lang))
                    .font(.system(.caption, weight: .semibold))
                    .foregroundColor(Color(white: 0.62))
                    .lineLimit(2)
                Spacer()
                if isSandboxFocused {
                    Button(KaonaL10n.tr("sandbox.close", lang)) {
                        isSandboxFocused = false
                    }
                    .font(.system(.caption, weight: .semibold))
                    .foregroundColor(Color(white: 0.78))
                } else {
                    Button(KaonaL10n.tr("sandbox.open", lang)) {
                        isSandboxFocused = true
                    }
                    .font(.system(.caption, weight: .semibold))
                    .foregroundColor(KaonaTheme.accent)
                }
                if !sandboxText.isEmpty {
                    Button(KaonaL10n.tr("sandbox.copy", lang)) {
                        UIPasteboard.general.string = sandboxText
                        UINotificationFeedbackGenerator().notificationOccurred(.success)
                    }
                    .font(.system(.caption, weight: .semibold))
                    .foregroundColor(.white)

                    Button(KaonaL10n.tr("sandbox.clear", lang)) {
                        sandboxText = ""
                    }
                    .font(.caption)
                    .foregroundColor(Color(white: 0.55))
                }
            }

            TextEditor(text: $sandboxText)
                .focused($isSandboxFocused)
                .frame(height: 88)
                .scrollContentBackground(.hidden)
                .padding(10)
                .background(Color.black.opacity(0.35))
                .foregroundColor(.white)
                .cornerRadius(18)
                .overlay(
                    RoundedRectangle(cornerRadius: 18)
                        .stroke(Color.white.opacity(0.12), lineWidth: 1)
                )
        }
        .padding(16)
        .background(KaonaTheme.glass)
        .cornerRadius(24)
        .overlay(
            RoundedRectangle(cornerRadius: 24)
                .stroke(Color.white.opacity(0.12), lineWidth: 1)
        )
    }

    // MARK: - Settings Cards
    /// Nom de langue sans drapeau, pour les réglages.
    private func plainLanguageName(_ item: KaonaUILanguage) -> String {
        let parts = item.nativeLabel.split(separator: " ", maxSplits: 1)
        return parts.count == 2 ? String(parts[1]) : item.nativeLabel
    }

    private var languagePreferenceLabel: String {
        let pref = daemon.languagePreference
        if let item = KaonaUILanguage.allCases.first(where: { $0.rawValue == pref }) {
            return plainLanguageName(item)
        }
        return KaonaL10n.tr("settings.auto_detect", lang)
    }

    private func layoutLabel(_ layout: KaonaPhysicalLayout) -> String {
        if layout == .auto {
            let resolved = KaonaPhysicalLayout.auto.resolved(for: lang).rawValue.uppercased()
            return (KaonaL10n.tr("common.automatic", lang)) + " (\(resolved))"
        }
        return layout.rawValue.uppercased()
    }

    /// Ligne de réglage : libellé à gauche, valeur à droite dans un menu, même corps de texte.
    private func settingsMenuRow<Content: View>(
        title: String,
        value: String,
        @ViewBuilder content: () -> Content
    ) -> some View {
        // In very large text the value goes under its title.
        let row = dynamicTypeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 0))
            : AnyLayout(HStackLayout(spacing: 12))
        return row {
            Text(title)
                .font(.subheadline)
                .foregroundColor(.white)
                .fixedSize(horizontal: false, vertical: true)
            if !dynamicTypeSize.isAccessibilitySize { Spacer(minLength: 8) }
            Menu {
                content()
            } label: {
                HStack(spacing: 5) {
                    Text(value)
                        .font(.subheadline)
                        .lineLimit(1)
                        .fixedSize()
                    Image(systemName: "chevron.up.chevron.down")
                        .font(.system(.caption, weight: .semibold))
                }
                .foregroundColor(KaonaTheme.accent)
                .frame(minHeight: KaonaTheme.minTouch)
                .contentShape(Rectangle())
            }
        }
    }

    private var languageAndLayoutCard: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .center) {
                Text(KaonaL10n.tr("settings.lang_section", lang))
                    .font(.system(.caption, weight: .semibold))
                    .foregroundColor(Color(white: 0.62))
                Spacer()
                Button(action: {
                    if let url = URL(string: UIApplication.openSettingsURLString) {
                        UIApplication.shared.open(url)
                    }
                }) {
                    HStack(spacing: 5) {
                        Image(systemName: daemon.isKeyboardAddedInSettings ? "checkmark" : "arrow.up.forward")
                            .font(.system(.caption, weight: .bold))
                            .foregroundColor(daemon.isKeyboardAddedInSettings ? KaonaTheme.accent : Color.orange)
                        Text(
                            daemon.isKeyboardAddedInSettings
                                ? (KaonaL10n.tr("keyboard.on", lang))
                                : (KaonaL10n.tr("keyboard.open_settings", lang))
                        )
                        .font(.system(.caption, weight: .medium))
                        .foregroundColor(.white)
                    }
                    .padding(.horizontal, 10)
                    .frame(minHeight: 28)
                    .contentShape(Capsule())
                }
                .buttonStyle(.plain)
                .kaonaGlass(in: Capsule(), interactive: true)
            }
            .padding(.bottom, 4)

            settingsMenuRow(title: KaonaL10n.tr("settings.ui_lang", lang), value: languagePreferenceLabel) {
                Picker(
                    "",
                    selection: Binding(
                        get: { daemon.languagePreference },
                        set: { daemon.setLanguagePreference($0) }
                    )
                ) {
                    Text(KaonaL10n.tr("settings.auto_detect", lang)).tag("auto")
                    ForEach(KaonaUILanguage.allCases) { item in
                        Text(plainLanguageName(item)).tag(item.rawValue)
                    }
                }
            }

            Divider().background(Color.white.opacity(0.12))

            settingsMenuRow(title: KaonaL10n.tr("settings.kb_layout", lang), value: layoutLabel(daemon.layoutPreference)) {
                Picker(
                    "",
                    selection: Binding(
                        get: { daemon.layoutPreference },
                        set: { daemon.setLayoutPreference($0) }
                    )
                ) {
                    Text(layoutLabel(.auto)).tag(KaonaPhysicalLayout.auto)
                    Text("AZERTY").tag(KaonaPhysicalLayout.azerty)
                    Text("QWERTY").tag(KaonaPhysicalLayout.qwerty)
                    Text("QWERTZ").tag(KaonaPhysicalLayout.qwertz)
                }
            }
        }
        .padding(16)
        .background(KaonaTheme.glass)
        .cornerRadius(24)
        .overlay(
            RoundedRectangle(cornerRadius: 24)
                .stroke(Color.white.opacity(0.12), lineWidth: 1)
        )
    }

    private var batteryAndPerformanceMonitorCard: some View {
        let isWarm = daemon.isStandbyMicWarm || daemon.state == "listening"
        let isSilentBridge = !isWarm && daemon.isSilentKeepAliveActive
        let warmMins = daemon.warmMicSecondsToday / 60.0
        let warmLabel = warmMins < 1.0
            ? "\(Int(daemon.warmMicSecondsToday)) s"
            : String(format: "%.1f min", warmMins)
        let drainPct = daemon.estimatedBatteryDrainPercentToday
        let remSec = daemon.standbyRemainingSeconds
        let remLabel: String = {
            guard isWarm else { return "" }
            if daemon.keyboardSettings.standbyTimeoutMinutes == 0 {
                return " • ∞"
            }
            if remSec > 0 {
                return String(format: " • %dm%02ds", remSec / 60, remSec % 60)
            }
            return ""
        }()

        return VStack(alignment: .leading, spacing: 11) {
            HStack {
                HStack(spacing: 6) {
                    Image(systemName: isWarm ? "bolt.badge.clock.fill" : "leaf.fill")
                        .font(.system(.caption, weight: .semibold))
                        .foregroundColor(isWarm ? Color.orange : Color(red: 0.36, green: 0.90, blue: 0.62))
                    Text(KaonaL10n.tr("battery.card_title", lang))
                        .font(.system(.caption, weight: .semibold))
                        .foregroundColor(Color(white: 0.65))
                }
                Spacer()
                if isWarm && daemon.state == "idle" {
                    Button(action: {
                        UIImpactFeedbackGenerator(style: .light).impactOccurred()
                        daemon.cutMicrophoneStandby(allowSilentKeepAlive: true)
                    }) {
                        HStack(spacing: 4) {
                            Image(systemName: "power")
                                .font(.system(.caption, weight: .bold))
                            Text(KaonaL10n.tr("battery.cut_now", lang))
                                .font(.system(.caption, weight: .bold))
                        }
                        .foregroundColor(.white)
                        .padding(.horizontal, 10)
                        .kaonaSmallButton()
                        .background(Capsule().fill(Color.orange.opacity(0.32)))
                    }
                    .buttonStyle(.plain)
                } else if isSilentBridge && daemon.state == "idle" {
                    Button(action: {
                        UIImpactFeedbackGenerator(style: .light).impactOccurred()
                        daemon.cutMicrophoneStandby(allowSilentKeepAlive: false)
                    }) {
                        HStack(spacing: 4) {
                            Image(systemName: "moon.zzz.fill")
                                .font(.system(.caption, weight: .bold))
                            Text(KaonaL10n.tr("pill.cut", lang))
                                .font(.system(.caption, weight: .semibold))
                        }
                        .foregroundColor(Color(white: 0.78))
                        .padding(.horizontal, 9)
                        .kaonaSmallButton()
                        .background(Capsule().fill(Color.white.opacity(0.12)))
                    }
                    .buttonStyle(.plain)
                }
            }

            HStack(spacing: 8) {
                Circle()
                    .fill(isWarm ? Color.orange : Color(red: 0.30, green: 0.88, blue: 0.58))
                    .frame(width: 8, height: 8)
                Text(
                    isWarm
                        ? "\(KaonaL10n.tr("battery.mic_warm", lang))\(remLabel)"
                        : isSilentBridge
                        ? KaonaL10n.tr("battery.silent_bridge", lang)
                        : KaonaL10n.tr("battery.deep_sleep", lang)
                )
                .font(.system(.footnote, weight: .semibold))
                .foregroundColor(.white)
            }
            .padding(10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Color.black.opacity(0.32))
            .cornerRadius(13)

            HStack(spacing: 8) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(KaonaL10n.tr("battery.warm_today", lang))
                        .font(.caption)
                        .foregroundColor(Color(white: 0.58))
                    Text(warmLabel)
                        .font(.system(.footnote, weight: .bold).monospacedDigit())
                        .foregroundColor(.white)
                }
                .frame(maxWidth: .infinity, alignment: .leading)

                VStack(alignment: .leading, spacing: 2) {
                    Text(KaonaL10n.tr("battery.est_drain", lang))
                        .font(.caption)
                        .foregroundColor(Color(white: 0.58))
                    Text(String(format: "~%.1f %%", drainPct))
                        .font(.system(.footnote, weight: .bold).monospacedDigit())
                        .foregroundColor(drainPct < 3.0 ? Color(red: 0.45, green: 0.92, blue: 0.72) : Color.orange)
                }
                .frame(maxWidth: .infinity, alignment: .leading)

                VStack(alignment: .leading, spacing: 2) {
                    Text(KaonaL10n.tr("battery.ram_thermal", lang))
                        .font(.caption)
                        .foregroundColor(Color(white: 0.58))
                    Text(KaonaL10n.tr("battery.memory_value", lang, with: [Int(daemon.processMemoryMB), KaonaL10n.tr("heat.\(daemon.thermalStateBadge)", lang)]))
                        .font(.system(.caption, weight: .semibold).monospacedDigit())
                        .foregroundColor(.white)
                        .lineLimit(1)
                        .minimumScaleFactor(0.75)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .padding(16)
        .background(KaonaTheme.glass)
        .cornerRadius(24)
        .overlay(
            RoundedRectangle(cornerRadius: 24)
                .stroke(Color.white.opacity(0.12), lineWidth: 1)
        )
    }

    private var keyboardExperienceCard: some View {
        VStack(alignment: .leading, spacing: 11) {
            Text(KaonaL10n.tr("settings.kb_prefs", lang))
                .font(.system(.caption, weight: .semibold))
                .foregroundColor(Color(white: 0.62))

            // Highlighted Auto-Correction, Live Field Dictation & Key Haptic Feedback Controls (`v3.6`)
            kbToggleRow(titleKey: "settings.live_field_stream", get: \.liveFieldStreamingDictation) { s, v in
                s.liveFieldStreamingDictation = v
                KaonaSharedConfig.postDarwinNotification(KaonaSharedConfig.darwinSettingsChanged)
            }
            Text(KaonaL10n.tr("settings.live_field_stream_sub", lang))
                .font(.caption)
                .foregroundColor(Color(white: 0.62))
                .padding(.bottom, 2)

            kbToggleRow(titleKey: "settings.eco_autoflush", get: \.ecoMobileDataAutoFlushEnabled) { s, v in
                s.ecoMobileDataAutoFlushEnabled = v
            }
            Text(KaonaL10n.tr("settings.eco_autoflush_sub", lang))
                .font(.caption)
                .foregroundColor(Color(white: 0.62))
                .padding(.bottom, 2)

            HStack(spacing: 8) {
                Text(KaonaL10n.tr("rewind.window", lang))
                    .font(.subheadline)
                    .foregroundColor(Color(white: 0.84))
                Spacer()
                Picker(
                    "",
                    selection: Binding(
                        get: { daemon.keyboardSettings.timeMachineWindowSeconds },
                        set: { sec in
                            var next = daemon.keyboardSettings
                            next.timeMachineWindowSeconds = sec
                            daemon.updateKeyboardSettings(next)
                        }
                    )
                ) {
                    Text(KaonaL10n.tr("rewind.30s", lang)).tag(30)
                    Text(KaonaL10n.tr("rewind.60s", lang)).tag(60)
                }
                .pickerStyle(.segmented)
                .frame(width: 196)
            }
            .padding(.vertical, 2)

            Divider().background(Color.white.opacity(0.12))

            HStack(spacing: 8) {
                Text(KaonaL10n.tr("keyboard.look", lang))
                    .font(.subheadline)
                    .foregroundColor(Color(white: 0.84))
                Spacer()
                Picker(
                    "",
                    selection: Binding(
                        get: { daemon.keyboardSettings.keyboardThemeMode },
                        set: { mode in
                            var next = daemon.keyboardSettings
                            next.keyboardThemeMode = mode
                            daemon.updateKeyboardSettings(next)
                        }
                    )
                ) {
                    Text("Auto").tag("auto")
                    Text(KaonaL10n.tr("common.dark", lang)).tag("dark")
                    Text(KaonaL10n.tr("common.light", lang)).tag("light")
                }
                .pickerStyle(.segmented)
                .frame(width: 196)
            }
            .padding(.vertical, 2)

            kbToggleRow(titleKey: "settings.autocorrect", get: \.autoCorrectEnabled) { s, v in s.autoCorrectEnabled = v }

            VStack(alignment: .leading, spacing: 2) {
                Toggle(
                    isOn: Binding(
                        get: { daemon.keyboardSettings.contextualGrammarEnabled },
                        set: { v in
                            var next = daemon.keyboardSettings
                            next.contextualGrammarEnabled = v
                            daemon.updateKeyboardSettings(next)
                        }
                    )
                ) {
                    Text(KaonaL10n.tr("keyboard.french_grammar", lang))
                        .font(.subheadline)
                        .foregroundColor(.white)
                }
                .tint(KaonaTheme.control)
                Text(
                    KaonaL10n.tr("keyboard.french_grammar_hint", lang)
                )
                .font(.caption)
                .foregroundColor(Color(white: 0.60))
            }

            VStack(alignment: .leading, spacing: 2) {
                Toggle(
                    isOn: Binding(
                        get: { daemon.keyboardSettings.smartClipboardEnabled },
                        set: { v in
                            var next = daemon.keyboardSettings
                            next.smartClipboardEnabled = v
                            daemon.updateKeyboardSettings(next)
                        }
                    )
                ) {
                    Text(KaonaL10n.tr("clips.title", lang))
                        .font(.subheadline)
                        .foregroundColor(.white)
                }
                .tint(KaonaTheme.control)
                Text(
                    KaonaL10n.tr("clips.keyboard_hint", lang)
                )
                .font(.caption)
                .foregroundColor(Color(white: 0.60))
            }

            kbToggleRow(titleKey: "settings.haptics", get: \.hapticFeedbackEnabled) { s, v in
                s.hapticFeedbackEnabled = v
                if v {
                    UIImpactFeedbackGenerator(style: .light).impactOccurred(intensity: 0.55)
                }
            }

            if daemon.keyboardSettings.hapticFeedbackEnabled {
                HStack(spacing: 8) {
                    Text(KaonaL10n.tr("keyboard.vibration", lang))
                        .font(.subheadline)
                        .foregroundColor(Color(white: 0.80))
                    Spacer()
                    Picker(
                        "",
                        selection: Binding(
                            get: { daemon.keyboardSettings.hapticStrength },
                            set: { strength in
                                var next = daemon.keyboardSettings
                                next.hapticStrength = strength
                                daemon.updateKeyboardSettings(next)
                                switch strength {
                                case "strong":
                                    UIImpactFeedbackGenerator(style: .medium).impactOccurred(intensity: 0.95)
                                case "medium":
                                    UIImpactFeedbackGenerator(style: .light).impactOccurred(intensity: 0.82)
                                default:
                                    UIImpactFeedbackGenerator(style: .light).impactOccurred(intensity: 0.45)
                                }
                            }
                        )
                    ) {
                        Text(KaonaL10n.tr("keyboard.vib_light", lang)).tag("light")
                        Text(KaonaL10n.tr("keyboard.vib_medium", lang)).tag("medium")
                        Text(KaonaL10n.tr("keyboard.vib_strong", lang)).tag("strong")
                    }
                    .pickerStyle(.segmented)
                    .frame(width: 196)
                }
                .padding(.vertical, 2)
            }

            Divider().background(Color.white.opacity(0.12))

            kbToggleRow(titleKey: "settings.bilingual", get: \.bilingualKeyboardEnabled) { s, v in s.bilingualKeyboardEnabled = v }
            kbToggleRow(titleKey: "settings.text_replacements", get: \.textReplacementsEnabled) { s, v in s.textReplacementsEnabled = v }
            kbToggleRow(titleKey: "settings.autocap", get: \.autoCapitalizeEnabled) { s, v in s.autoCapitalizeEnabled = v }
            kbToggleRow(titleKey: "settings.doublespace", get: \.doubleSpacePeriodEnabled) { s, v in s.doubleSpacePeriodEnabled = v }
            kbToggleRow(titleKey: "settings.predictions", get: \.showPredictionsBar) { s, v in s.showPredictionsBar = v }
            kbToggleRow(titleKey: "settings.trackpad", get: \.spaceTrackpadEnabled) { s, v in s.spaceTrackpadEnabled = v }
            kbToggleRow(titleKey: "settings.smart_reply", get: \.smartReplyBarEnabled) { s, v in s.smartReplyBarEnabled = v }
            kbToggleRow(titleKey: "settings.swipe_type", get: \.swipeToTypeEnabled) { s, v in s.swipeToTypeEnabled = v }
            kbToggleRow(titleKey: "assistant.toggle_cmd", get: \.heyKaonaEnabled) { s, v in s.heyKaonaEnabled = v }

            Divider().background(Color.white.opacity(0.12))

            kbToggleRow(titleKey: "settings.bg_mic_keep_warm", get: \.backgroundMicKeepWarmEnabled) { s, v in
                s.backgroundMicKeepWarmEnabled = v
            }

            if daemon.keyboardSettings.backgroundMicKeepWarmEnabled {
                HStack {
                    Text(KaonaL10n.tr("settings.standby_timeout", lang))
                        .font(.subheadline)
                        .foregroundColor(Color(white: 0.88))
                    Spacer()
                    Picker(
                        "",
                        selection: Binding(
                            get: { daemon.keyboardSettings.standbyTimeoutMinutes },
                            set: { mins in
                                var next = daemon.keyboardSettings
                                next.standbyTimeoutMinutes = mins
                                daemon.updateKeyboardSettings(next)
                            }
                        )
                    ) {
                        Text("1m").tag(1)
                        Text("5m").tag(5)
                        Text("15m").tag(15)
                        Text("30m").tag(30)
                        Text("∞").tag(0)
                    }
                    .pickerStyle(.segmented)
                    .frame(width: 205)
                }

                kbToggleRow(titleKey: "settings.dynamic_island_standby", get: \.showStandbyInDynamicIsland) { s, v in
                    s.showStandbyInDynamicIsland = v
                }
            }

            HStack(alignment: .top, spacing: 8) {
                Image(systemName: "info.circle.fill")
                    .font(.footnote)
                    .foregroundColor(KaonaTheme.accent)
                    .padding(.top, 1)
                Text(KaonaL10n.tr("settings.standby_explain", lang))
                    .font(.caption)
                    .foregroundColor(Color(white: 0.68))
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(10)
            .background(Color.black.opacity(0.28))
            .cornerRadius(13)
        }
        .padding(16)
        .background(KaonaTheme.glass)
        .cornerRadius(24)
        .overlay(
            RoundedRectangle(cornerRadius: 24)
                .stroke(Color.white.opacity(0.12), lineWidth: 1)
        )
    }

    private func kbToggleRow(
        titleKey: String,
        get: KeyPath<KaonaKeyboardSettings, Bool>,
        set: @escaping (inout KaonaKeyboardSettings, Bool) -> Void
    ) -> some View {
        Toggle(
            isOn: Binding(
                get: { daemon.keyboardSettings[keyPath: get] },
                set: { newVal in
                    var next = daemon.keyboardSettings
                    set(&next, newVal)
                    daemon.updateKeyboardSettings(next)
                }
            )
        ) {
            Text(KaonaL10n.tr(titleKey, lang))
                .font(.subheadline)
                .foregroundColor(Color(white: 0.90))
        }
    }

    /// « iPhone 16 Pro Max · A18 Pro · 8 Go », ou l'identifiant brut pour un modèle inconnu.
    private var deviceChipSummary: String {
        let device = modelManager.device
        let memory = device.memoryGB.rounded() == device.memoryGB
            ? String(Int(device.memoryGB))
            : String(format: "%.1f", device.memoryGB)
        let memoryLabel = KaonaL10n.tr("models.memory", lang, with: [memory])
        return [device.modelName ?? device.identifier, device.chipName, memoryLabel]
            .compactMap { $0 }
            .joined(separator: " · ")
    }

    // MARK: - On-Device Models Card (filtered for this iPhone's chip)
    private var localNeuralModelsCard: some View {
        VStack(alignment: .leading, spacing: 11) {
            HStack {
                Image(systemName: "cpu")
                    .font(.system(.caption, weight: .semibold))
                    .foregroundColor(KaonaTheme.accent)
                Text(KaonaL10n.tr("local_models.title", lang))
                    .font(.system(.caption, weight: .semibold))
                    .foregroundColor(Color(white: 0.65))
            }

            Text(deviceChipSummary)
                .font(.system(.subheadline, weight: .semibold))
                .foregroundColor(.white)
                .fixedSize(horizontal: false, vertical: true)

            Text(KaonaL10n.tr("local_models.desc", lang))
                .font(.caption)
                .foregroundColor(Color(white: 0.72))
                .fixedSize(horizontal: false, vertical: true)

            ForEach(modelManager.availableModels) { spec in
                let isCompatible = modelManager.isCompatible(spec)
                let isInstalled = modelManager.installedModelIds.contains(spec.id) || spec.isBuiltIn
                let isActive = (modelManager.activeModelId == spec.id)
                let isBusy = modelManager.isDownloading.contains(spec.id)
                let prog = modelManager.downloadProgress[spec.id] ?? 0.0

                VStack(alignment: .leading, spacing: 6) {
                    HStack(spacing: 8) {
                        VStack(alignment: .leading, spacing: 2) {
                            HStack(alignment: .firstTextBaseline, spacing: 6) {
                                Text(spec.name)
                                    .font(.system(.subheadline, weight: .semibold))
                                    .foregroundColor(.white)
                                    .fixedSize(horizontal: false, vertical: true)
                            }
                            Text(
                                isCompatible
                                    ? (spec.isBuiltIn
                                        ? KaonaL10n.tr("models.sub_\(spec.id)", lang)
                                        : KaonaL10n.tr("models.sub_\(spec.id)", lang) + " · "
                                            + (modelManager.diskUsageString(for: spec.id) ?? spec.sizeLabel).replacingOccurrences(of: "MB", with: KaonaL10n.tr("unit.mb", lang)))
                                    : (KaonaL10n.tr("models.too_heavy", lang))
                            )
                                .font(.caption)
                                .foregroundColor(isCompatible ? Color(white: 0.62) : Color.orange)
                                .fixedSize(horizontal: false, vertical: true)
                        }

                        Spacer()

                        if isBusy {
                            Button(action: {
                                modelManager.cancelDownload(spec.id)
                            }) {
                                HStack(spacing: 4) {
                                    Text("\(Int(prog * 100))%")
                                        .font(.system(.caption, weight: .bold).monospacedDigit())
                                    Image(systemName: "xmark.circle.fill")
                                        .font(.caption)
                                }
                                .foregroundColor(.white)
                                .padding(.horizontal, 9)
                                .kaonaSmallButton()
                                .background(Capsule().fill(Color.white.opacity(0.14)))
                            }
                            .buttonStyle(.plain)
                        } else if isActive {
                            Text(KaonaL10n.tr("local_models.active", lang))
                                .font(.system(.caption, weight: .bold))
                                .foregroundColor(.black)
                                .padding(.horizontal, 10)
                                .padding(.vertical, 5)
                                .background(Capsule().fill(KaonaTheme.accent))
                        } else if !isCompatible {
                            EmptyView()
                        } else if isInstalled {
                            Button(action: {
                                modelManager.selectModel(spec.id)
                                daemon.keyboardSettings = KaonaSharedConfig.keyboardSettings
                            }) {
                                Text(KaonaL10n.tr("local_models.use", lang))
                                    .font(.system(.caption, weight: .semibold))
                                    .foregroundColor(.white)
                                    .padding(.horizontal, 10)
                                    .kaonaSmallButton()
                                    .background(Capsule().fill(Color.white.opacity(0.16)))
                            }
                            .buttonStyle(.plain)
                        } else {
                            Button(action: {
                                Task { await modelManager.downloadModel(spec.id) }
                            }) {
                                HStack(spacing: 4) {
                                    Image(systemName: "arrow.down.circle.fill")
                                        .font(.caption)
                                    Text(KaonaL10n.tr("local_models.download", lang))
                                        .font(.system(.caption, weight: .semibold))
                                }
                                .foregroundColor(.black)
                                .padding(.horizontal, 10)
                                .kaonaSmallButton()
                                .background(Capsule().fill(Color.white))
                            }
                            .buttonStyle(.plain)
                        }

                        if isInstalled && !spec.isBuiltIn && !isBusy {
                            Button(action: {
                                modelManager.removeModel(spec.id)
                                daemon.keyboardSettings = KaonaSharedConfig.keyboardSettings
                            }) {
                                Image(systemName: "trash")
                                    .font(.caption)
                                    .foregroundColor(Color(white: 0.58))
                                    .kaonaSmallButton(square: true)
                                    .background(Circle().fill(Color.white.opacity(0.08)))
                            }
                            .buttonStyle(.plain)
                        }
                    }

                    if isBusy {
                        ProgressView(value: prog)
                            .tint(KaonaTheme.control)
                    }
                }
                .padding(10)
                .background(Color.black.opacity(0.28))
                .cornerRadius(14)
                .overlay(
                    RoundedRectangle(cornerRadius: 14)
                        .stroke(
                            isActive
                                ? KaonaTheme.accent.opacity(0.45)
                                : Color.white.opacity(0.08),
                            lineWidth: 1
                        )
                )
            }

            if modelManager.hiddenModelCount > 0 {
                Text(
                    KaonaL10n.tr("models.hidden", lang, with: [modelManager.hiddenModelCount])
                )
                .font(.caption)
                .foregroundColor(Color(white: 0.58))
            }

            if let err = modelManager.lastError, !err.isEmpty {
                Text(err)
                    .font(.caption)
                    .foregroundColor(.orange)
            }
        }
        .padding(16)
        .background(KaonaTheme.glass)
        .cornerRadius(24)
        .overlay(
            RoundedRectangle(cornerRadius: 24)
                .stroke(Color.white.opacity(0.12), lineWidth: 1)
        )
    }

    /// One kind of content the person may copy to their account.
    private func accountSyncToggle(title: String, hint: String, isOn: Binding<Bool>) -> some View {
        Toggle(isOn: isOn) {
            VStack(alignment: .leading, spacing: 2) {
                Text(KaonaL10n.tr(title, lang))
                    .font(.footnote)
                    .foregroundColor(Color(white: 0.88))
                Text(KaonaL10n.tr(hint, lang))
                    .font(.caption)
                    .foregroundColor(Color(white: 0.58))
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .tint(KaonaTheme.control)
    }

    private var sessionEndCard: some View {
        HStack(spacing: 12) {
            Text(KaonaL10n.tr("account.session_closed", lang))
                .font(.footnote)
                .foregroundColor(Color.white.opacity(0.82))
                .frame(maxWidth: .infinity, alignment: .leading)
                .fixedSize(horizontal: false, vertical: true)
            KaonaGlassCapsuleButton(
                symbol: "person.crop.circle",
                title: KaonaL10n.tr("account.sign_in_again", lang),
                fontSize: 14
            ) {
                KaonaScreenRequest.opensAccount = true
                selectedTab = 4
            }
            .fixedSize()
        }
        .padding(14)
        .kaonaCard()
    }

    private var kaonaIdSyncCard: some View {
        VStack(alignment: .leading, spacing: 11) {
            HStack {
                Text(KaonaL10n.tr("settings.kaona_id", lang))
                    .font(.system(.caption, weight: .semibold))
                    .foregroundColor(Color(white: 0.62))
                Spacer()
                HStack(spacing: 5) {
                    Circle()
                        .fill(daemon.kaonaIdStatus.connected ? Color.green : Color(white: 0.45))
                        .frame(width: 7, height: 7)
                    Text(daemon.kaonaIdStatus.connected ? (daemon.kaonaIdStatus.email ?? KaonaBrand.accountName(lang)) : KaonaL10n.tr("account.signed_out", lang))
                        .font(.system(.caption, weight: .semibold))
                        .foregroundColor(.white)
                }
                .padding(.horizontal, 9)
                .padding(.vertical, 4)
                .background(Capsule().fill(Color.white.opacity(0.12)))
            }

            Text(KaonaL10n.tr("settings.kaona_id.desc", lang))
                .font(.caption)
                .foregroundColor(Color(white: 0.70))

            if daemon.kaonaIdStatus.connected {
                HStack(spacing: 10) {
                    Button(action: {
                        Task {
                            await daemon.syncAll()
                            groqKeyInput = KaonaSharedConfig.storedGroqApiKey
                            geminiKeyInput = KaonaSharedConfig.storedGeminiApiKey
                        }
                    }) {
                        HStack(spacing: 5) {
                            Image(systemName: "arrow.triangle.2.circlepath")
                            Text(daemon.isSyncingHistory ? "…" : KaonaL10n.tr("settings.sync_now", lang))
                        }
                        .font(.system(.caption, weight: .semibold))
                        .foregroundColor(.black)
                        .padding(.horizontal, 14)
                        .kaonaSmallButton()
                        .background(Capsule().fill(KaonaTheme.accent))
                    }
                    .buttonStyle(.plain)

                    Button(KaonaL10n.tr("settings.logout", lang)) {
                        Task { await daemon.logoutKaonaId() }
                    }
                    .font(.system(.caption, weight: .medium))
                    .foregroundColor(Color(white: 0.65))
                }

                accountSyncToggle(
                    title: "sync.meetings_notes_switch",
                    hint: "sync.meetings_notes_hint",
                    isOn: Binding(
                        get: { daemon.kaonaIdStatus.syncsMeetingsNotes },
                        set: { daemon.answerMeetingsNotes($0) }
                    )
                )
                accountSyncToggle(
                    title: "sync.history_switch",
                    hint: "sync.history_hint",
                    isOn: Binding(
                        get: { daemon.kaonaIdStatus.syncsHistory },
                        set: { daemon.setHistorySync($0) }
                    )
                )

                // App Store 5.1.1(v) : le compte et tout ce qu'il garde, effacés sur kaona-api pour toutes les applis.
                Button(role: .destructive, action: {
                    deleteAccountError = ""
                    showDeleteAccountConfirm = true
                }) {
                    Text(deleteAccountBusy ? "…" : KaonaL10n.tr("account.delete", lang))
                        .font(.system(.caption, weight: .medium))
                        .foregroundColor(Color(red: 1.0, green: 0.45, blue: 0.42))
                }
                .buttonStyle(.plain)
                .disabled(deleteAccountBusy)

                if !deleteAccountError.isEmpty {
                    Text(KaonaL10n.tr("account.delete_failed", lang) + " " + deleteAccountError)
                        .font(.caption)
                        .foregroundColor(.orange)
                }
            } else {
                // The question of a refused deletion says more: one message at a time.
                if daemon.kaonaIdStatus.sessionEnded && !accountSessionEndedNotice {
                    Text(KaonaL10n.tr("account.session_closed", lang))
                        .font(.caption)
                        .foregroundColor(.orange)
                        .fixedSize(horizontal: false, vertical: true)
                }

                HStack(spacing: 8) {
                    TextField(KaonaL10n.tr("settings.email_placeholder", lang), text: $kaonaEmailInput)
                        .textContentType(.emailAddress)
                        .keyboardType(.emailAddress)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .font(.footnote)
                        .padding(9)
                        .background(Color.black.opacity(0.35))
                        .foregroundColor(.white)
                        .cornerRadius(11)

                    Button(action: {
                        kaonaAuthBusy = true
                        kaonaAuthError = ""
                        Task {
                            let err = await daemon.sendKaonaIdCode(email: kaonaEmailInput)
                            kaonaAuthBusy = false
                            if let err = err {
                                kaonaAuthError = err
                            } else {
                                kaonaCodeSent = true
                            }
                        }
                    }) {
                        Text(kaonaAuthBusy ? "…" : KaonaL10n.tr("settings.send_code", lang))
                            .font(.system(.caption, weight: .semibold))
                            .foregroundColor(.black)
                            .padding(.horizontal, 12)
                            .padding(.vertical, 9)
                            .background(Capsule().fill(Color.white))
                    }
                    .buttonStyle(.plain)
                    .disabled(kaonaAuthBusy)
                }

                if kaonaCodeSent {
                    HStack(spacing: 8) {
                        TextField("123456", text: $kaonaCodeInput)
                            // iOS offers the code of the message that just arrived in Mail or Messages.
                            .textContentType(.oneTimeCode)
                            .keyboardType(.numberPad)
                            .font(.system(.subheadline, weight: .semibold).monospacedDigit())
                            .padding(9)
                            .background(Color.black.opacity(0.35))
                            .foregroundColor(.white)
                            .cornerRadius(11)

                        Button(action: {
                            kaonaAuthBusy = true
                            kaonaAuthError = ""
                            Task {
                                let err = await daemon.verifyKaonaIdCode(email: kaonaEmailInput, code: kaonaCodeInput)
                                kaonaAuthBusy = false
                                if let err = err {
                                    kaonaAuthError = err
                                } else {
                                    kaonaCodeSent = false
                                    kaonaCodeInput = ""
                                    accountDeletedNotice = false
                                    accountSessionEndedNotice = false
                                    groqKeyInput = KaonaSharedConfig.storedGroqApiKey
                                    geminiKeyInput = KaonaSharedConfig.storedGeminiApiKey
                                }
                            }
                        }) {
                            Text(KaonaL10n.tr("settings.verify_code", lang))
                                .font(.system(.caption, weight: .bold))
                                .foregroundColor(.black)
                                .padding(.horizontal, 14)
                                .padding(.vertical, 9)
                                .background(Capsule().fill(KaonaTheme.accent))
                        }
                        .buttonStyle(.plain)
                        .disabled(kaonaAuthBusy)
                    }
                }

                if !kaonaAuthError.isEmpty {
                    Text(kaonaAuthError)
                        .font(.caption)
                        .foregroundColor(.orange)
                }

                if accountDeletedNotice {
                    Text(KaonaL10n.tr("account.deleted", lang))
                        .font(.caption)
                        .foregroundColor(Color(white: 0.70))
                }

                // Session refusée pendant la suppression : on ne sait pas si le compte existe encore.
                if accountSessionEndedNotice {
                    Text(KaonaL10n.tr("account.session_ended", lang))
                        .font(.caption)
                        .foregroundColor(.orange)
                }
            }
        }
        .padding(16)
        .background(KaonaTheme.glass)
        .cornerRadius(24)
        .overlay(
            RoundedRectangle(cornerRadius: 24)
                .stroke(Color.white.opacity(0.12), lineWidth: 1)
        )
        .alert(KaonaL10n.tr("account.delete_title", lang), isPresented: $showDeleteAccountConfirm) {
            Button(KaonaL10n.tr("account.delete_confirm", lang), role: .destructive) {
                deleteAccountBusy = true
                deleteAccountError = ""
                Task {
                    let result = await daemon.deleteKaonaIdAccount()
                    deleteAccountBusy = false
                    switch result {
                    case .failed(let err):
                        deleteAccountError = err
                    case .deleted, .sessionEnded:
                        // Déconnecté dans les deux cas : la carte passe au formulaire, le message y est affiché.
                        if case .deleted = result {
                            accountDeletedNotice = true
                        } else {
                            accountSessionEndedNotice = true
                        }
                        kaonaCodeSent = false
                        kaonaCodeInput = ""
                        kaonaEmailInput = ""
                    }
                }
            }
            Button(KaonaL10n.tr("account.delete_cancel", lang), role: .cancel) {}
        } message: {
            Text(String(format: KaonaL10n.tr("account.delete_message", lang),
                        daemon.kaonaIdStatus.email ?? KaonaBrand.accountName(lang)))
        }
    }

#if !KAONA_APP_STORE
    // MARK: - Pokémon GO Keyboard Mode & PogoSphere Live Sync Card (Kaona administrator session only)
    private var pokemonGoKeyboardCard: some View {
        let pogoUser = KaonaSharedConfig.pogoProfileUsername
        let profileCount = KaonaPogoSearchCatalog.cachedPogoProfileSnapshot()?.missingByAttr.count ?? 0
        let remoteCount = KaonaPogoSearchCatalog.cachedRemoteKeywords().count
        return VStack(alignment: .leading, spacing: 11) {
            HStack {
                HStack(spacing: 7) {
                    Circle()
                        .fill(
                            LinearGradient(
                                colors: [Color(red: 0.94, green: 0.22, blue: 0.24), Color.white],
                                startPoint: .top,
                                endPoint: .bottom
                            )
                        )
                        .frame(width: 14, height: 14)
                        .overlay(Circle().stroke(Color.black.opacity(0.75), lineWidth: 1))
                    Text(pogoUser.isEmpty
                         ? KaonaL10n.tr("settings.pogo_title", lang)
                         : "\(KaonaL10n.tr("settings.pogo_title", lang)) • \(pogoUser.uppercased())")
                        .font(.system(.caption, weight: .semibold))
                        .foregroundColor(Color(white: 0.65))
                        .lineLimit(1)
                }
                Spacer()
                Button(action: {
                    isSyncingPogoSphere = true
                    Task {
                        await KaonaPogoSearchCatalog.syncLiveFromPogoSphereAPI()
                        isSyncingPogoSphere = false
                        pogoSyncedJustNow = true
                        UINotificationFeedbackGenerator().notificationOccurred(.success)
                    }
                }) {
                    HStack(spacing: 4) {
                        Image(systemName: "arrow.triangle.2.circlepath")
                            .font(.system(.caption, weight: .bold))
                        Text(
                            isSyncingPogoSphere
                                ? "…"
                                : (pogoSyncedJustNow
                                    ? KaonaL10n.tr("settings.pogo_synced", lang)
                                    : KaonaL10n.tr("settings.pogo_sync_btn", lang))
                        )
                        .font(.system(.caption, weight: .semibold))
                    }
                    .foregroundColor(.white)
                    .padding(.horizontal, 9)
                    .kaonaSmallButton()
                    .background(Capsule().fill(Color.white.opacity(0.13)))
                }
                .buttonStyle(.plain)
                .disabled(pogoUser.isEmpty || isSyncingPogoSphere)
            }

            Text(KaonaL10n.tr("settings.pogo_desc", lang))
                .font(.caption)
                .foregroundColor(Color(white: 0.72))

            HStack(spacing: 8) {
                TextField(
                    KaonaL10n.tr("pogo.username", lang),
                    text: $pogoUsernameDraft
                )
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled(true)
                .font(.caption)
                .padding(.horizontal, 10)
                .padding(.vertical, 7)
                .background(Color.black.opacity(0.28))
                .cornerRadius(10)
                .onSubmit {
                    KaonaSharedConfig.pogoProfileUsername = pogoUsernameDraft
                    pogoUsernameDraft = KaonaSharedConfig.pogoProfileUsername
                }
                Button(KaonaL10n.tr("common.save", lang)) {
                    KaonaSharedConfig.pogoProfileUsername = pogoUsernameDraft
                    pogoUsernameDraft = KaonaSharedConfig.pogoProfileUsername
                    pogoSyncedJustNow = false
                    guard !pogoUsernameDraft.isEmpty else { return }
                    isSyncingPogoSphere = true
                    Task {
                        await KaonaPogoSearchCatalog.syncLiveFromPogoSphereAPI()
                        isSyncingPogoSphere = false
                        pogoSyncedJustNow = true
                    }
                }
                .font(.system(.caption, weight: .semibold))
                .buttonStyle(.plain)
                .foregroundColor(.white)
                .padding(.horizontal, 10)
                .padding(.vertical, 6)
                .background(Capsule().fill(Color.white.opacity(0.13)))
            }

            kbToggleRow(titleKey: "settings.pogo_toggle", get: \.pokemonGoModeEnabled) { s, v in
                s.pokemonGoModeEnabled = v
            }

            if daemon.keyboardSettings.pokemonGoModeEnabled {
                kbToggleRow(titleKey: "settings.pogo_always_btn", get: \.alwaysShowPogoButtonInKeyboard) { s, v in
                    s.alwaysShowPogoButtonInKeyboard = v
                }
            }

            HStack(alignment: .top, spacing: 8) {
                Image(systemName: "person.crop.circle.badge.checkmark")
                    .font(.footnote)
                    .foregroundColor(KaonaTheme.accent)
                    .padding(.top, 1)
                VStack(alignment: .leading, spacing: 4) {
                    Text(
                        lang == .fr
                            ? (pogoUser.isEmpty
                                ? "Le bouton Poké Ball du clavier propose les mots-clés PogoSphere. Indique ton pseudo pour y ajouter les filtres de ton profil (Shiny, Chanceux, XXL, XXS, Obscur, Purifié et 100%), synchronisés en direct."
                                : "Synchronisé en direct avec ton profil PogoSphere (Shiny, Chanceux, XXL, XXS, Obscur, Purifié et 100%).")
                            : (pogoUser.isEmpty
                                ? "The keyboard's Poké Ball button offers PogoSphere keywords. Enter your username to add your profile filters (Shiny, Lucky, XXL, XXS, Shadow, Purified & 100%), live-synced."
                                : "Live-synced with your PogoSphere profile (Shiny, Lucky, XXL, XXS, Shadow, Purified & 100%).")
                    )
                    .font(.caption)
                    .foregroundColor(Color(white: 0.72))
                    .fixedSize(horizontal: false, vertical: true)
                    HStack(spacing: 8) {
                        if let profileURL = KaonaPogoSearchCatalog.profilePageURL {
                            Link("pogosphere.com/u/\(pogoUser) ↗", destination: profileURL)
                                .font(.system(.caption, weight: .semibold))
                                .foregroundColor(KaonaTheme.accent)
                        }
                        Text(KaonaL10n.tr("pogo.presets", lang, with: [profileCount, remoteCount]))
                            .font(.caption.monospacedDigit())
                            .foregroundColor(Color(white: 0.55))
                    }
                }
            }
            .padding(10)
            .background(Color.black.opacity(0.28))
            .cornerRadius(13)
        }
        .padding(16)
        .background(KaonaTheme.glass)
        .cornerRadius(24)
        .overlay(
            RoundedRectangle(cornerRadius: 24)
                .stroke(Color.white.opacity(0.12), lineWidth: 1)
        )
    }
#endif

    private var lexiconAndSnippetsCard: some View {
        VStack(alignment: .leading, spacing: 11) {
            HStack(spacing: 8) {
                HStack(spacing: 6) {
                    Image(systemName: "character.book.closed.fill")
                        .font(.system(.footnote, weight: .bold))
                        .foregroundColor(KaonaTheme.accent)
                    Text("\(KaonaL10n.tr("settings.lexicon", lang)) (\(daemon.customDictionary.count))")
                        .font(.system(.footnote, weight: .bold))
                        .foregroundColor(.white)
                }
                Spacer()
                Button(action: {
                    dictionarySheetTab = 0
                    showDictionarySheet = true
                }) {
                    HStack(spacing: 4) {
                        Text(KaonaL10n.tr("dictionary.manage", lang))
                            .font(.system(.caption, weight: .bold))
                        Image(systemName: "chevron.right")
                            .font(.system(.caption, weight: .bold))
                    }
                    .foregroundColor(.black)
                    .padding(.horizontal, 11)
                    .kaonaSmallButton()
                    .background(Capsule().fill(KaonaTheme.accent))
                }
                .buttonStyle(.plain)
            }

            HStack(spacing: 6) {
                TextField(
                    KaonaL10n.tr("dictionary.word_hint", lang),
                    text: $newDictWord
                )
                .font(.footnote)
                .padding(9)
                .background(Color.black.opacity(0.35))
                .foregroundColor(.white)
                .cornerRadius(10)
                TextField(
                    KaonaL10n.tr("dictionary.replace_short", lang),
                    text: $newDictRepl
                )
                .font(.footnote)
                .padding(9)
                .background(Color.black.opacity(0.35))
                .foregroundColor(.white)
                .cornerRadius(10)
                Button("+") {
                    guard !newDictWord.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
                    daemon.addDictionaryEntry(word: newDictWord, replacement: newDictRepl)
                    newDictWord = ""
                    newDictRepl = ""
                    UINotificationFeedbackGenerator().notificationOccurred(.success)
                }
                .font(.system(.subheadline, weight: .bold))
                .frame(width: 34, height: 34)
                .background(Circle().fill(KaonaTheme.accent))
                .foregroundColor(.black)
            }

            // Compact preview of latest 5 protected/dictionary words (full searchable list opens via "Tout gérer")
            ForEach(daemon.customDictionary.prefix(5)) { item in
                let isProtectedOnly = item.word.caseInsensitiveCompare(item.replacement) == .orderedSame
                HStack {
                    if isProtectedOnly {
                        Text("**\(item.replacement)**")
                            .font(.footnote)
                            .foregroundColor(.white)
                        Text(KaonaL10n.tr("dictionary.kept_dot", lang))
                            .font(.caption)
                            .foregroundColor(KaonaTheme.accent)
                    } else {
                        Text("\(item.word) → **\(item.replacement)**")
                            .font(.footnote)
                            .foregroundColor(.white)
                    }
                    Spacer()
                    Button(action: { daemon.removeDictionaryEntry(id: item.id) }) {
                        Image(systemName: "trash")
                            .font(.caption)
                            .foregroundColor(Color(white: 0.55))
                    }
                }
                .padding(.vertical, 2)
            }

            HStack(spacing: 8) {
                Button(action: {
                    dictionarySheetTab = 0
                    showDictionarySheet = true
                }) {
                    Text(
                        KaonaL10n.tr("dictionary.see_all", lang, with: [daemon.customDictionary.count])
                    )
                    .font(.system(.caption, weight: .semibold))
                    .foregroundColor(KaonaTheme.accent)
                }
                .buttonStyle(.plain)
                Spacer()
                Button(action: {
                    dictionarySheetTab = 1
                    showDictionarySheet = true
                }) {
                    Text(
                        KaonaL10n.tr("snippets.count", lang, with: [daemon.customSnippets.count + syncedAppleReplacements.count])
                    )
                    .font(.system(.caption, weight: .semibold))
                    .foregroundColor(Color(white: 0.78))
                }
                .buttonStyle(.plain)
            }
            .padding(.top, 2)
        }
        .padding(16)
        .background(KaonaTheme.glass)
        .cornerRadius(24)
        .overlay(
            RoundedRectangle(cornerRadius: 24)
                .stroke(KaonaTheme.accent.opacity(0.28), lineWidth: 1)
        )
    }

    private func saveCloudKeysAndEngine() {
        KaonaSharedConfig.storedGroqApiKey = groqKeyInput
        KaonaSharedConfig.storedGeminiApiKey = geminiKeyInput
        if KaonaSharedConfig.hasV3Pairing {
            // Appairage v3 : l'adresse et le secret viennent du QR Code du PC. Les
            // champs peuvent dater d'avant l'appairage (adresse HTTP, ancien secret) : on ne les
            // écrit pas, on les remet à jour.
            serverURL = KaonaSharedConfig.engineBaseURL
            mobileTokenInput = ""
        } else {
            KaonaSharedConfig.engineBaseURL = serverURL
            KaonaSharedConfig.mobileEngineToken = mobileTokenInput
        }
        daemon.probePcReachabilityInBackground(force: true)
        showSavedKeysBanner = true
        UINotificationFeedbackGenerator().notificationOccurred(.success)
        DispatchQueue.main.asyncAfter(deadline: .now() + 2.0) {
            showSavedKeysBanner = false
        }
    }

    private var apiKeysAndPrivacyCard: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(KaonaL10n.tr("settings.cloud_keys", lang))
                .font(.system(.caption, weight: .semibold))
                .foregroundColor(Color(white: 0.62))

            HStack {
                Text(KaonaL10n.tr("keys.groq", lang))
                    .font(.system(.caption, weight: .semibold))
                    .foregroundColor(Color(white: 0.85))
                Spacer()
                Link(KaonaL10n.tr("keys.get", lang), destination: URL(string: "https://console.groq.com/keys")!)
                    .font(.system(.caption, weight: .semibold))
                    .foregroundColor(KaonaTheme.accent)
            }
            SecureField("gsk_...", text: $groqKeyInput)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .font(.caption.monospacedDigit())
                .padding(9)
                .background(Color.black.opacity(0.35))
                .foregroundColor(.white)
                .cornerRadius(10)

            HStack {
                Text(KaonaL10n.tr("keys.gemini", lang))
                    .font(.system(.caption, weight: .semibold))
                    .foregroundColor(Color(white: 0.85))
                Spacer()
                Link(KaonaL10n.tr("keys.get", lang), destination: URL(string: "https://aistudio.google.com/apikey")!)
                    .font(.system(.caption, weight: .semibold))
                    .foregroundColor(KaonaTheme.accent)
            }
            SecureField("AIza...", text: $geminiKeyInput)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .font(.caption.monospacedDigit())
                .padding(9)
                .background(Color.black.opacity(0.35))
                .foregroundColor(.white)
                .cornerRadius(10)

            Toggle(isOn: $cloudAIConsentGranted) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(KaonaL10n.tr("consent.cloud_toggle", lang))
                        .font(.footnote)
                        .foregroundColor(Color(white: 0.88))
                    Text(KaonaL10n.tr("consent.cloud_toggle_hint", lang))
                        .font(.caption)
                        .foregroundColor(Color(white: 0.58))
                }
            }
            .onChange(of: cloudAIConsentGranted) { _, newValue in
                guard newValue != (KaonaSharedConfig.cloudAIConsent == true) else { return }
                if newValue {
                    // Turning it on goes through the same explicit question.
                    cloudAIConsentGranted = false
                    showCloudAIConsentAlert = true
                } else {
                    KaonaSharedConfig.cloudAIConsent = false
                }
            }

            Divider().background(Color.white.opacity(0.12))

            Toggle(isOn: $useHomePc) {
                Text(KaonaL10n.tr("keys.computer", lang))
                    .font(.footnote)
                    .foregroundColor(Color(white: 0.88))
            }
            .onChange(of: useHomePc) { _, newValue in
                KaonaSharedConfig.useHomePcWhenAvailable = newValue
                daemon.probePcReachabilityInBackground(force: true)
            }

            if useHomePc {
                if !KaonaSharedConfig.pairedPcName.isEmpty {
                    HStack(spacing: 6) {
                        Circle()
                            .fill(daemon.isPcConnected ? Color.green : Color.orange)
                            .frame(width: 7, height: 7)
                        Text(
                            daemon.isPcConnected
                                ? "Relié à \(KaonaSharedConfig.pairedPcName) (Zero-Trust Agent actif)"
                                : "\(KaonaSharedConfig.pairedPcName) jumelé (hors ligne Wi-Fi / Tailscale)"
                        )
                        .font(.system(.caption, weight: .semibold))
                        .foregroundColor(Color(white: 0.85))
                    }
                }
                TextField("http://192.0.2.10:18766", text: $serverURL)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .font(.caption.monospacedDigit())
                    .padding(9)
                    .background(Color.black.opacity(0.35))
                    .foregroundColor(.white)
                    .cornerRadius(10)

                SecureField("Secret d'appairage PC (auto via QR / Compte Kaolu)", text: $mobileTokenInput)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .font(.caption.monospacedDigit())
                    .padding(9)
                    .background(Color.black.opacity(0.35))
                    .foregroundColor(.white)
                    .cornerRadius(10)

                if KaonaSharedConfig.hasV3Pairing {
                    // Seul moyen de quitter l'appairage v3 (un lien à l'ancien format
                    // est refusé tant qu'il existe).
                    Button(role: .destructive) {
                        KaonaSharedConfig.clearV3Pairing()
                        daemon.probePcReachabilityInBackground(force: true)
                    } label: {
                        Text(KaonaL10n.tr("pair.forget", daemon.uiLanguage))
                            .font(.system(.caption, weight: .semibold))
                    }
                }
            }

            HStack {
                Button(action: {
                    let hasKey = !(groqKeyInput.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                        && geminiKeyInput.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    if hasKey && KaonaSharedConfig.cloudAIConsent == nil {
                        saveKeysAfterCloudAIConsent = true
                        showCloudAIConsentAlert = true
                    } else {
                        saveCloudKeysAndEngine()
                    }
                }) {
                    Text(showSavedKeysBanner ? (KaonaL10n.tr("share.saved", lang)) : KaonaL10n.tr("settings.save", lang))
                        .font(.system(.caption, weight: .bold))
                        .foregroundColor(.black)
                        .padding(.horizontal, 16)
                        .kaonaSmallButton()
                        .background(Capsule().fill(Color.white))
                }
                .buttonStyle(.plain)

                Spacer()
            }

            Text(KaonaL10n.tr("settings.privacy_note", lang))
                .font(.caption)
                .foregroundColor(Color(white: 0.60))
                .padding(.top, 4)

            if let privacyURL = KaonaServices.privacyPolicyURL {
                Link(destination: privacyURL) {
                    Label(KaonaL10n.tr("settings.privacy_policy", lang), systemImage: "hand.raised")
                        .font(.system(.caption, weight: .semibold))
                        .foregroundColor(.white)
                        .frame(minHeight: 44)
                }
            }
        }
        .padding(16)
        .background(KaonaTheme.glass)
        .cornerRadius(24)
        .overlay(
            RoundedRectangle(cornerRadius: 24)
                .stroke(Color.white.opacity(0.12), lineWidth: 1)
        )
    }

    // MARK: - Secure Bug Report Modal (`POST <relay>/api/kaona-os/bug-report`, KaonaServices.relayBase)
    private var kaonaBugReportModalView: some View {
        NavigationStack {
            ZStack {
                Color(white: 0.053).ignoresSafeArea()

                ScrollView {
                    VStack(alignment: .leading, spacing: 14) {
                        Text(KaonaL10n.tr("bug.subtitle", lang))
                            .font(.footnote)
                            .foregroundColor(Color(white: 0.68))

                        HStack {
                            Text(KaonaL10n.tr("bug.category", lang))
                                .font(.system(.footnote, weight: .semibold))
                                .foregroundColor(.white)
                            Spacer()
                            Picker("", selection: $bugCategory) {
                                ForEach(KaonaBugCategory.allCases) { cat in
                                    Text(KaonaL10n.tr("bug.cat.\(cat.rawValue)", lang)).tag(cat)
                                }
                            }
                            .pickerStyle(.menu)
                            .tint(KaonaTheme.accent)
                        }
                        .padding(12)
                        .background(Color.white.opacity(0.06))
                        .cornerRadius(14)

                        ZStack(alignment: .topLeading) {
                            if bugMessage.isEmpty {
                                Text(KaonaL10n.tr("bug.message_placeholder", lang))
                                    .font(.footnote)
                                    .foregroundColor(Color(white: 0.45))
                                    .padding(.horizontal, 14)
                                    .padding(.vertical, 16)
                            }
                            TextEditor(text: $bugMessage)
                                .frame(height: 120)
                                .scrollContentBackground(.hidden)
                                .padding(8)
                                .foregroundColor(.white)
                        }
                        .background(Color.white.opacity(0.06))
                        .cornerRadius(16)
                        .overlay(
                            RoundedRectangle(cornerRadius: 16)
                                .stroke(Color.white.opacity(0.12), lineWidth: 1)
                        )

                        TextField(KaonaL10n.tr("bug.contact_placeholder", lang), text: $bugContact)
                            .font(.footnote)
                            .padding(12)
                            .background(Color.white.opacity(0.06))
                            .foregroundColor(.white)
                            .cornerRadius(14)

                        if !bugErrorText.isEmpty {
                            Text(bugErrorText)
                                .font(.caption)
                                .foregroundColor(.orange)
                        }

                        if bugSentSuccess {
                            HStack(spacing: 6) {
                                Image(systemName: "checkmark.circle.fill")
                                    .foregroundColor(KaonaTheme.accent)
                                Text(KaonaL10n.tr("bug.sent", lang))
                                    .font(.system(.footnote, weight: .semibold))
                                    .foregroundColor(.white)
                            }
                            .padding(.top, 4)
                        }

                        Button(action: {
                            submitBugReport()
                        }) {
                            HStack {
                                Spacer()
                                if isSubmittingBug {
                                    ProgressView()
                                        .tint(.black)
                                } else {
                                    Text(KaonaL10n.tr("bug.send", lang))
                                        .font(.system(.subheadline, weight: .bold))
                                        .foregroundColor(.black)
                                }
                                Spacer()
                            }
                            .padding(.vertical, 12)
                            .background(
                                Capsule().fill(
                                    bugMessage.trimmingCharacters(in: .whitespacesAndNewlines).count >= 8
                                        ? KaonaTheme.accent
                                        : Color.white.opacity(0.25)
                                )
                            )
                        }
                        .buttonStyle(.plain)
                        .disabled(isSubmittingBug || bugMessage.trimmingCharacters(in: .whitespacesAndNewlines).count < 8)
                    }
                    .padding(18)
                }
            }
            .navigationTitle(KaonaL10n.tr("bug.title", lang))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button(KaonaL10n.cancelButton(lang)) {
                        showBugReportSheet = false
                    }
                    .foregroundColor(Color(white: 0.78))
                }
            }
        }
        .environment(\.layoutDirection, lang.isRTL ? .rightToLeft : .leftToRight)
    }

    private var liveDictationAndTimeMachineCard: some View {
        let isLiveField = daemon.keyboardSettings.liveFieldStreamingDictation
        let tmWindow = daemon.keyboardSettings.timeMachineWindowSeconds
        let bufSec = min(tmWindow, daemon.timeMachineBufferedSeconds)
        let pendingTotal = daemon.pendingHomeRtxUpgradesCount + KaonaPromptArchitectCoordinator.shared.queuedPrompts.count

        return VStack(alignment: .leading, spacing: 12) {
            // 1. Live Field Streaming vs Kaona AI Cleanup Mode Switcher
            HStack(spacing: 7) {
                Image(systemName: isLiveField ? "bolt.fill" : "sparkles")
                    .font(.system(.footnote, weight: .bold))
                    .foregroundColor(isLiveField ? KaonaTheme.accent : Color(white: 0.696))
                Text(KaonaL10n.tr("dictation.mode", lang))
                    .font(.system(.caption, weight: .bold))
                    .foregroundColor(Color(white: 0.65))
                Spacer()
            }

            HStack(spacing: 8) {
                Button(action: {
                    var next = daemon.keyboardSettings
                    next.liveFieldStreamingDictation = true
                    daemon.updateKeyboardSettings(next)
                    KaonaSharedConfig.postDarwinNotification(KaonaSharedConfig.darwinSettingsChanged)
                    UIImpactFeedbackGenerator(style: .light).impactOccurred()
                }) {
                    HStack(spacing: 5) {
                        Image(systemName: "bolt.fill")
                            .font(.system(.caption, weight: .bold))
                        Text(KaonaL10n.tr("dictation.live", lang))
                            .font(.system(.caption, weight: .bold))
                            .lineLimit(2)
                            .minimumScaleFactor(0.8)
                    }
                    .foregroundColor(isLiveField ? .black : .white)
                    .frame(maxWidth: .infinity, minHeight: KaonaTheme.minTouch)
                    .background(
                        RoundedRectangle(cornerRadius: 12, style: .continuous)
                            .fill(isLiveField ? KaonaTheme.accent : Color.white.opacity(0.08))
                    )
                }
                .buttonStyle(.plain)

                Button(action: {
                    var next = daemon.keyboardSettings
                    next.liveFieldStreamingDictation = false
                    daemon.updateKeyboardSettings(next)
                    KaonaSharedConfig.postDarwinNotification(KaonaSharedConfig.darwinSettingsChanged)
                    UIImpactFeedbackGenerator(style: .light).impactOccurred()
                }) {
                    HStack(spacing: 5) {
                        Image(systemName: "sparkles")
                            .font(.system(.caption, weight: .bold))
                        Text(KaonaL10n.tr("dictation.clean", lang))
                            .font(.system(.caption, weight: .bold))
                            .lineLimit(2)
                            .minimumScaleFactor(0.8)
                    }
                    .foregroundColor(!isLiveField ? .white : Color(white: 0.82))
                    .frame(maxWidth: .infinity, minHeight: KaonaTheme.minTouch)
                    .background(
                        RoundedRectangle(cornerRadius: 12, style: .continuous)
                            .fill(!isLiveField ? Color(white: 0.37) : Color.white.opacity(0.08))
                    )
                }
                .buttonStyle(.plain)
            }

            Text(
                isLiveField
                    ? (KaonaL10n.tr("dictation.live_hint", lang))
                    : (KaonaL10n.tr("dictation.clean_hint", lang))
            )
            .font(.caption)
            .foregroundColor(Color(white: 0.72))
            .fixedSize(horizontal: false, vertical: true)

            Divider().background(Color.white.opacity(0.12))

            // 2. Retroactive Audio Time-Machine (-30s / -60s Circular RAM Ring Buffer + Auto-Cutout Walk Mode)
            HStack(spacing: 7) {
                Image(systemName: "gobackward.30")
                    .font(.system(.footnote, weight: .bold))
                    .foregroundColor(.orange)
                Text(KaonaL10n.tr("timemachine.title", lang))
                    .font(.system(.caption, weight: .bold))
                    .foregroundColor(Color(white: 0.65))
                Spacer()
                Text(
                    daemon.isStandbyMicWarm
                        ? (KaonaL10n.tr("rewind.kept", lang, with: [bufSec, tmWindow]))
                        : (KaonaL10n.tr("rewind.off", lang))
                )
                .font(.system(.caption, weight: .semibold))
                .foregroundColor(daemon.isStandbyMicWarm ? .orange : Color(white: 0.58))
                .padding(.horizontal, 8)
                .padding(.vertical, 3)
                .background(Capsule().fill(Color.white.opacity(0.08)))
            }

            HStack(spacing: 8) {
                Button(action: {
                    Task {
                        _ = await daemon.captureTimeMachineRetroactive(seconds: tmWindow, injectToKeyboard: false)
                    }
                }) {
                    HStack(spacing: 6) {
                        if daemon.isCapturingTimeMachine {
                            ProgressView().scaleEffect(0.75).tint(.black)
                        } else {
                            Image(systemName: "gobackward.30")
                                .font(.system(.footnote, weight: .bold))
                        }
                        Text(
                            KaonaL10n.tr("rewind.catch", lang, with: [bufSec >= 2 ? bufSec : tmWindow])
                        )
                        .font(.system(.footnote, weight: .bold))
                        .minimumScaleFactor(0.6)
                    }
                    .foregroundColor(bufSec >= 2 ? .black : Color(white: 0.85))
                    .lineLimit(1)
                    .frame(maxWidth: .infinity, minHeight: KaonaTheme.minTouch)
                    .background(
                        RoundedRectangle(cornerRadius: 12, style: .continuous)
                            .fill(bufSec >= 2 ? Color.orange : Color.white.opacity(0.10))
                    )
                }
                .buttonStyle(.plain)
                .disabled(daemon.isCapturingTimeMachine)

                if daemon.isTimeMachineWalkArmed {
                    Button(action: {
                        daemon.disarmTimeMachineWalkMode()
                    }) {
                        HStack(spacing: 5) {
                            Image(systemName: "stop.circle.fill")
                            Text(
                                KaonaL10n.tr("rewind.stop", lang, with: [max(1, daemon.timeMachineWalkRemainingSec / 60)])
                            )
                            .font(.system(.caption, weight: .bold))
                            .lineLimit(1)
                        }
                        .foregroundColor(.white)
                        .frame(maxWidth: .infinity, minHeight: KaonaTheme.minTouch)
                        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(Color.red.opacity(0.72)))
                    }
                    .buttonStyle(.plain)
                } else {
                    Menu {
                        Button(KaonaL10n.tr("rewind.15", lang)) {
                            daemon.armTimeMachineWalkMode(minutes: 15)
                        }
                        Button(KaonaL10n.tr("rewind.30", lang)) {
                            daemon.armTimeMachineWalkMode(minutes: 30)
                        }
                        Button(KaonaL10n.tr("rewind.60", lang)) {
                            daemon.armTimeMachineWalkMode(minutes: 60)
                        }
                    } label: {
                        HStack(spacing: 5) {
                            Image(systemName: "figure.walk")
                                .font(.system(.caption, weight: .bold))
                            Text(KaonaL10n.tr("rewind.start", lang))
                                .font(.system(.caption, weight: .semibold))
                                .lineLimit(1)
                        }
                        .foregroundColor(.white)
                        .frame(maxWidth: .infinity, minHeight: KaonaTheme.minTouch)
                        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(Color.white.opacity(0.10)))
                    }
                }
            }

            // 3. Home Wi-Fi Auto-Flush & 4G/5G Zero-Data Live Status Strip
            if daemon.keyboardSettings.ecoMobileDataAutoFlushEnabled {
                HStack(spacing: 7) {
                    Image(systemName: daemon.isOnCellularOnly ? "antenna.radiowaves.left.and.right" : "wifi")
                        .font(.system(.caption, weight: .bold))
                        .foregroundColor(daemon.isOnCellularOnly ? .yellow : KaonaTheme.accent)
                    Text(
                        pendingTotal == 0
                            ? KaonaL10n.tr(daemon.isPcConnected ? "eco.ready" : "eco.none", lang)
                            : daemon.isOnCellularOnly
                            ? (KaonaL10n.tr("eco.mobile", lang, with: [pendingTotal]))
                            : (daemon.isPcConnected
                                ? (KaonaL10n.tr("eco.ready", lang))
                                : (KaonaL10n.tr("eco.waiting", lang, with: [pendingTotal])))
                    )
                    .font(.system(.caption, weight: .medium))
                    .foregroundColor(Color(white: 0.78))
                    .lineLimit(1)
                    Spacer()

                    if pendingTotal > 0 && !daemon.isOnCellularOnly {
                        Button(action: {
                            Task {
                                await daemon.triggerHomeWiFiAutoFlushIfNeeded(reason: "manual")
                            }
                        }) {
                            Text(daemon.isAutoFlushingHome ? "…" : KaonaL10n.tr("eco.send_now", lang))
                                .font(.system(.caption, weight: .bold))
                                .foregroundColor(.black)
                                .padding(.horizontal, 8)
                                .kaonaSmallButton()
                                .background(Capsule().fill(KaonaTheme.accent))
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.top, 2)
            }
        }
        .padding(16)
        .background(KaonaTheme.glass)
        .cornerRadius(24)
        .overlay(
            RoundedRectangle(cornerRadius: 24)
                .stroke(Color.white.opacity(0.12), lineWidth: 1)
        )
    }

    private func submitBugReport() {
        isSubmittingBug = true
        bugErrorText = ""
        let diagnostics: [String: String] = [
            "ios": UIDevice.current.systemVersion,
            "device": UIDevice.current.model,
            "state": daemon.state,
            "standbyWarm": daemon.isStandbyMicWarm ? "true" : "false",
            "localModel": modelManager.activeModelId,
            "kbAdded": daemon.isKeyboardAddedInSettings ? "true" : "false",
            "pcConnected": daemon.isPcConnected ? "true" : "false"
        ]
        Task { @MainActor in
            do {
                try await KaonaBugReportClient.submit(
                    category: bugCategory,
                    message: bugMessage,
                    contact: bugContact,
                    locale: lang.rawValue,
                    version: (Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String) ?? "3.10.1",
                    diagnostics: diagnostics
                )
                isSubmittingBug = false
                bugSentSuccess = true
                bugMessage = ""
                UINotificationFeedbackGenerator().notificationOccurred(.success)
                DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) {
                    showBugReportSheet = false
                }
            } catch {
                isSubmittingBug = false
                bugErrorText = error.localizedDescription
            }
        }
    }
}

#if targetEnvironment(simulator)
/// Invented dictations and meetings for the App Store captures (`-KaonaDebugDemo 1`).
/// Compiled in simulator builds only, never into a build for a real iPhone.
enum KaonaDebugDemo {
    static func seedIfRequested() {
        guard UserDefaults.standard.bool(forKey: "KaonaDebugDemo") else { return }
        let dictations: [(String, String)] = [
            ("9:38", "Remind me to send the updated floor plan to Marta before Thursday, and ask her whether the studio is free on the 14th."),
            ("9:12", "Quick idea for the newsletter: open with the lighthouse photo, then three short paragraphs about the autumn trip, and end with the signup link."),
            ("8:47", "Thanks for the quick reply. I will review the draft this afternoon and send my comments by tomorrow morning."),
            ("8:20", "Grocery list: oat milk, two lemons, basil, brown rice, a pack of coffee filters and something sweet for Sunday."),
            ("Yesterday", "Meeting notes with Jonas: move the launch to the second week of March, keep the beta group small, and book the review for Friday."),
            ("Yesterday", "Hi Clara, I am running ten minutes late. Please start without me and I will join as soon as I arrive."),
        ]
        let entries = dictations.enumerated().map { (i, d) in
            KaonaHistoryEntry(
                id: "demo-\(i)",
                text: d.1,
                rawText: d.1,
                time: d.0,
                timestampMs: Int64(Date().timeIntervalSince1970 * 1000.0) - Int64(i) * 1_800_000,
                ms: 140 + i * 17,
                engine: "On-device"
            )
        }
        KaonaSharedConfig.savedHistory = entries

        let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first!
        let dir = docs.appendingPathComponent("Conferences", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        func seg(_ i: Int, _ start: Double, _ speaker: String, _ cluster: Int, _ text: String) -> KaonaConferenceSegment {
            KaonaConferenceSegment(
                startSec: start, endSec: start + 14,
                clockTime: String(format: "%02d:%02d", Int(start) / 60, Int(start) % 60),
                speaker: speaker, speakerClusterId: cluster, speakerConfirmed: true,
                text: text, detectedLang: "en")
        }
        let planning = KaonaConferenceRecord(
            id: "demo-meeting-1",
            title: "Spring launch planning",
            createdAt: ISO8601DateFormatter().string(from: Date().addingTimeInterval(-3600)),
            durationSec: 1860,
            participants: ["Jonas", "Clara", "Me"],
            segments: [
                seg(0, 0, "Jonas", 0, "Let us start with the timeline. The beta can open next week if the onboarding fixes are in."),
                seg(1, 18, "Clara", 1, "They are in. I would keep the group under fifty people so feedback stays easy to follow."),
                seg(2, 41, "Me", 2, "Agreed. I will prepare the invitation and the short survey, and share both on Wednesday."),
                seg(3, 66, "Jonas", 0, "Then the public launch moves to the second week of March. Clara, can you confirm the press list?"),
                seg(4, 90, "Clara", 1, "Yes, I will confirm it on Friday and send the final text for review."),
            ],
            humanNotes: "Beta next week, group under fifty. Launch in the second week of March.",
            granolaEnrichedNotes: "Beta opens next week with a small group. Public launch planned for the second week of March. Invitation and survey on Wednesday, press list on Friday.",
            aiExecutiveDigest: "The team agreed to open a small beta next week and to launch publicly in the second week of March.",
            compacted: KaonaConferenceCompactedData(
                autoTitle: "Spring launch planning",
                contextOverview: "Three people plan the beta and the public launch.",
                compactedNarrative: "The beta opens next week with fewer than fifty people. The public launch moves to the second week of March.",
                keyPoints: ["Beta opens next week", "Group kept under fifty people", "Public launch in the second week of March"],
                bySpeaker: ["Jonas": ["Beta timeline", "Launch date"], "Clara": ["Group size", "Press list"], "Me": ["Invitation and survey"]],
                speakerStats: [
                    KaonaSpeakerStat(speaker: "Jonas", turns: 2, words: 38, sharePercent: 40),
                    KaonaSpeakerStat(speaker: "Clara", turns: 2, words: 33, sharePercent: 35),
                    KaonaSpeakerStat(speaker: "Me", turns: 1, words: 24, sharePercent: 25),
                ],
                compactedTurns: [],
                actionItems: ["Send the invitation and the survey on Wednesday", "Confirm the press list on Friday"],
                topics: ["Beta", "Launch date", "Press"]
            )
        )
        let review = KaonaConferenceRecord(
            id: "demo-meeting-2",
            title: "Weekly design review",
            createdAt: ISO8601DateFormatter().string(from: Date().addingTimeInterval(-90000)),
            durationSec: 1320,
            participants: ["Marta", "Me"],
            segments: [
                seg(0, 0, "Marta", 0, "The new home screen is ready for a first look. I simplified the header and the colors."),
                seg(1, 22, "Me", 1, "It feels calmer. Let us test the larger buttons with two people this week."),
            ],
            humanNotes: "",
            granolaEnrichedNotes: "Home screen simplified. Larger buttons to be tested with two people.",
            aiExecutiveDigest: "The home screen redesign is ready; larger buttons will be tested this week.",
            compacted: KaonaConferenceCompactedData(
                autoTitle: "Weekly design review",
                contextOverview: "A short review of the new home screen.",
                compactedNarrative: "The home screen was simplified. Larger buttons will be tested.",
                keyPoints: ["Home screen simplified", "Test larger buttons"],
                bySpeaker: [:],
                speakerStats: [],
                compactedTurns: [],
                actionItems: ["Test larger buttons with two people"],
                topics: ["Design"]
            )
        )
        if let data = try? JSONEncoder().encode([planning, review]) {
            try? data.write(to: dir.appendingPathComponent("conferences_v1.json"), options: .atomic)
        }
    }
}
#endif

/// Lancement au simulateur pour les captures d'écran : `-KaonaDebugTab 4 -KaonaDebugScroll models`.
/// Sans effet sur un vrai iPhone.
@MainActor
enum KaonaScreenRequest {
    /// Settings open on the Kaolu Account card. Kept here: at a cold start the link arrives before the settings exist.
    static var opensAccount = false
}

enum KaonaDebugLaunch {
    static var initialTab: Int {
        #if targetEnvironment(simulator)
        if UserDefaults.standard.object(forKey: "KaonaDebugTab") != nil {
            return UserDefaults.standard.integer(forKey: "KaonaDebugTab")
        }
        #endif
        return 0
    }

    /// Niveau de micro simulé, de 0 à 1, pour capturer l'onde en mouvement.
    static var fakeLevel: Double? {
        #if targetEnvironment(simulator)
        guard UserDefaults.standard.object(forKey: "KaonaDebugLevel") != nil else { return nil }
        return UserDefaults.standard.double(forKey: "KaonaDebugLevel")
        #else
        return nil
        #endif
    }

    /// Démarre une dictée au lancement, pour capturer l'écran d'écoute.
    static var startsDictation: Bool {
        #if targetEnvironment(simulator)
        return UserDefaults.standard.bool(forKey: "KaonaDebugDictate")
        #else
        return false
        #endif
    }

    /// Montre des mots inventés un par un sans ouvrir le micro, puis passe à la mise au propre si
    /// `KaonaDebugTidy` le demande. Rend faux quand aucun mot n'est donné.
    @MainActor static func sayWords(to daemon: FlowAudioDaemon) -> Bool {
        #if targetEnvironment(simulator)
        guard let text = UserDefaults.standard.string(forKey: "KaonaDebugWords") else { return false }
        daemon.state = "listening"
        let words = text.split(separator: " ")
        Task { @MainActor in
            for n in 1...max(1, words.count) {
                try? await Task.sleep(for: .milliseconds(280))
                daemon.livePartialTranscript = words.prefix(n).joined(separator: " ")
            }
            if UserDefaults.standard.bool(forKey: "KaonaDebugTidy") { daemon.state = "processing" }
        }
        return true
        #else
        return false
        #endif
    }

    static var scrollAnchor: String? {
        #if targetEnvironment(simulator)
        return UserDefaults.standard.string(forKey: "KaonaDebugScroll")
        #else
        return nil
        #endif
    }
}
