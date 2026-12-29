import Combine
import Foundation
import Speech
#if canImport(WhisperKit)
import WhisperKit
#endif

/// Thread-safe one-shot state box for `SFSpeechRecognizer` continuation bridging with zero Swift 5.10 Sendable warnings.
private final class LockedSpeechPassState: @unchecked Sendable {
    private let lock = NSLock()
    private var hasResumed = false
    private var bestTranscript = ""
    private weak var taskRef: SFSpeechRecognitionTask?

    func attach(task: SFSpeechRecognitionTask?) {
        lock.lock()
        taskRef = task
        lock.unlock()
    }

    func updateBest(_ candidate: String) {
        lock.lock()
        if !candidate.isEmpty {
            bestTranscript = candidate
        }
        lock.unlock()
    }

    func finishOnce() -> (shouldResume: Bool, text: String, task: SFSpeechRecognitionTask?) {
        lock.lock()
        defer { lock.unlock() }
        if hasResumed {
            return (false, "", nil)
        }
        hasResumed = true
        return (true, bestTranscript, taskRef)
    }
}

@MainActor
public final class KaonaLocalModelManager: ObservableObject {
    public static let shared = KaonaLocalModelManager()

    public struct LocalASRModelSpec: Identifiable, Equatable, Sendable {
        public let id: String
        public let name: String
        public let engineFamily: String
        public let sizeLabel: String
        public let isBuiltIn: Bool
        public let artifactURLs: [URL]
        /// Mémoire vive minimale de l'iPhone, en Go.
        public let minMemoryGB: Double
        /// Génération minimale de la puce (16 pour A16, 18 pour A18…). 0 : toutes.
        public let minChipGeneration: Int

        public init(
            id: String,
            name: String,
            engineFamily: String,
            sizeLabel: String,
            isBuiltIn: Bool,
            artifactURLs: [URL],
            minMemoryGB: Double = 0,
            minChipGeneration: Int = 0
        ) {
            self.minMemoryGB = minMemoryGB
            self.minChipGeneration = minChipGeneration
            self.id = id
            self.name = name
            self.engineFamily = engineFamily
            self.sizeLabel = sizeLabel
            self.isBuiltIn = isBuiltIn
            self.artifactURLs = artifactURLs
        }
    }

    private struct ReadyManifest: Codable {
        let id: String
        let name: String
        let engineFamily: String
        let installedAtISO: String
        let modelFolderPath: String?
        let artifacts: [String]
    }

    public static let builtInModelId = "apple_ane"

    public static let curatedSpecs: [LocalASRModelSpec] = [
        LocalASRModelSpec(
            id: "apple_ane",
            name: "Apple Speech",
            engineFamily: "Apple Speech ANE",
            sizeLabel: "0 MB",
            isBuiltIn: true,
            artifactURLs: []
        ),
        LocalASRModelSpec(
            id: "whisperkit_tiny",
            name: "Whisper Tiny",
            engineFamily: "WhisperKit CoreML",
            sizeLabel: "~76 MB",
            isBuiltIn: false,
            artifactURLs: [
                URL(string: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny-q5_1.bin")!
            ],
            minMemoryGB: 3
        ),
        LocalASRModelSpec(
            id: "whisperkit_base",
            name: "Whisper Base",
            engineFamily: "WhisperKit CoreML",
            sizeLabel: "~145 MB",
            isBuiltIn: false,
            artifactURLs: [
                URL(string: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base-q5_1.bin")!
            ],
            minMemoryGB: 4
        ),
        LocalASRModelSpec(
            id: "whisperkit_turbo",
            name: "Whisper Large v3 Turbo",
            engineFamily: "WhisperKit CoreML",
            sizeLabel: "~615 MB",
            isBuiltIn: false,
            artifactURLs: [
                URL(string: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin")!
            ],
            minMemoryGB: 6,
            minChipGeneration: 16
        ),
        LocalASRModelSpec(
            id: "moonshine_base",
            name: "Moonshine Base",
            engineFamily: "Moonshine ONNX/ANE",
            sizeLabel: "~128 MB",
            isBuiltIn: false,
            artifactURLs: [
                URL(string: "https://huggingface.co/UsefulSensors/moonshine/resolve/main/onnx/merged/base/quantized/encoder_model.onnx")!,
                URL(string: "https://huggingface.co/UsefulSensors/moonshine/resolve/main/onnx/merged/base/quantized/decoder_model_merged.onnx")!,
                URL(string: "https://huggingface.co/UsefulSensors/moonshine/resolve/main/onnx/merged/base/quantized/tokenizer.json")!
            ],
            minMemoryGB: 4
        )
    ]

    /// L'iPhone sur lequel l'appli tourne.
    public let device = KaonaDeviceChip.current

    /// Vrai si ce modèle peut tourner sur cet iPhone.
    public func isCompatible(_ spec: LocalASRModelSpec) -> Bool {
        device.canRun(minMemoryGB: spec.minMemoryGB, minChipGeneration: spec.minChipGeneration)
    }

    /// Modèles écartés (trop lourds pour cet iPhone) et absents de la liste.
    public var hiddenModelCount: Int {
        Self.curatedSpecs.filter { spec in
            !isCompatible(spec) && !availableModels.contains(where: { $0.id == spec.id })
        }.count
    }

    @Published public private(set) var availableModels: [LocalASRModelSpec]
    @Published public private(set) var installedModelIds: Set<String>
    @Published public var activeModelId: String {
        didSet {
            guard oldValue != activeModelId else { return }
            var settings = KaonaSharedConfig.keyboardSettings
            if settings.preferredLocalModelId != activeModelId {
                settings.preferredLocalModelId = activeModelId
                KaonaSharedConfig.keyboardSettings = settings
            }
        }
    }
    @Published public private(set) var downloadProgress: [String: Double] = [:]
    @Published public private(set) var isDownloading: Set<String> = []
    @Published public var lastError: String? = nil

    private var cancelledDownloadIds: Set<String> = []
    #if canImport(WhisperKit)
    private var cachedWhisperInstance: (id: String, pipe: WhisperKit)?
    #endif

    public init() {
        let specs = Self.curatedSpecs
        let chip = KaonaDeviceChip.current
        let compatibleIds = Set(specs.filter {
            chip.canRun(minMemoryGB: $0.minMemoryGB, minChipGeneration: $0.minChipGeneration)
        }.map(\.id))

        var installed: Set<String> = [Self.builtInModelId]
        let rootDir = Self.resolveModelsRootDirectory()
        for spec in specs where !spec.isBuiltIn {
            let marker = rootDir
                .appendingPathComponent(spec.id, isDirectory: true)
                .appendingPathComponent("ready.json", isDirectory: false)
            if FileManager.default.fileExists(atPath: marker.path) {
                installed.insert(spec.id)
            }
        }
        self.installedModelIds = installed
        // Un modèle trop lourd reste listé s'il est déjà installé, pour pouvoir le supprimer.
        self.availableModels = specs.filter { compatibleIds.contains($0.id) || installed.contains($0.id) }

        let preferred = KaonaSharedConfig.keyboardSettings.preferredLocalModelId
        if installed.contains(preferred) && compatibleIds.contains(preferred) {
            self.activeModelId = preferred
        } else {
            self.activeModelId = Self.builtInModelId
            if preferred != Self.builtInModelId {
                var settings = KaonaSharedConfig.keyboardSettings
                settings.preferredLocalModelId = Self.builtInModelId
                KaonaSharedConfig.keyboardSettings = settings
            }
        }
    }

    // MARK: - Selection & Lifecycle

    public func selectModel(_ id: String) {
        guard let spec = availableModels.first(where: { $0.id == id }), isCompatible(spec) else { return }
        guard installedModelIds.contains(id) || id == Self.builtInModelId else { return }
        activeModelId = id
        var settings = KaonaSharedConfig.keyboardSettings
        if settings.preferredLocalModelId != id {
            settings.preferredLocalModelId = id
            KaonaSharedConfig.keyboardSettings = settings
        }
    }

    public func cancelDownload(_ id: String) {
        guard isDownloading.contains(id) else { return }
        cancelledDownloadIds.insert(id)
    }

    public func downloadModel(_ id: String) async {
        if id == Self.builtInModelId {
            installedModelIds.insert(Self.builtInModelId)
            selectModel(Self.builtInModelId)
            return
        }
        guard let spec = availableModels.first(where: { $0.id == id }), isCompatible(spec) else { return }
        guard !isDownloading.contains(id) else { return }
        // Strict no-network mode: no model download at all (WhisperKit and the files below).
        guard !KaonaNetworkGate.isStrictMode else {
            lastError = KaonaStrictOfflineError().localizedDescription
            return
        }

        lastError = nil
        cancelledDownloadIds.remove(id)
        isDownloading.insert(id)
        downloadProgress[id] = 0.01

        let targetDir = modelDirectory(for: id)
        do {
            try prepareDirectory(targetDir)
            let downloadedFolderPath: String?
            let savedFileNames: [String]

            #if canImport(WhisperKit)
            if let variant = Self.whisperKitVariant(for: id) {
                let folderURL = try await WhisperKit.download(
                    variant: variant,
                    downloadBase: targetDir,
                    useBackgroundSession: false
                ) { [weak self] progress in
                    let frac = min(0.99, max(0.01, progress.fractionCompleted))
                    Task { @MainActor [weak self] in
                        guard let self = self, self.isDownloading.contains(id) else { return }
                        self.downloadProgress[id] = frac
                    }
                }
                if isDownloadCancelled(id) {
                    throw CancellationError()
                }
                downloadedFolderPath = folderURL.path
                savedFileNames = [folderURL.lastPathComponent]
            } else {
                downloadedFolderPath = nil
                savedFileNames = try await downloadArtifacts(for: spec, into: targetDir)
            }
            #else
            downloadedFolderPath = nil
            savedFileNames = try await downloadArtifacts(for: spec, into: targetDir)
            #endif

            try Task.checkCancellation()
            if isDownloadCancelled(id) {
                throw CancellationError()
            }

            let manifest = ReadyManifest(
                id: spec.id,
                name: spec.name,
                engineFamily: spec.engineFamily,
                installedAtISO: ISO8601DateFormatter().string(from: Date()),
                modelFolderPath: downloadedFolderPath,
                artifacts: savedFileNames
            )
            let manifestData = try JSONEncoder().encode(manifest)
            let markerURL = readyMarkerURL(for: id)
            try manifestData.write(to: markerURL, options: .atomic)
            excludeFromBackup(markerURL)

            downloadProgress[id] = 1.0
            isDownloading.remove(id)
            cancelledDownloadIds.remove(id)
            installedModelIds.insert(id)
            selectModel(id)
        } catch is CancellationError {
            cleanupPartialFiles(in: targetDir)
            if !installedModelIds.contains(id) {
                try? FileManager.default.removeItem(at: targetDir)
            }
            isDownloading.remove(id)
            cancelledDownloadIds.remove(id)
            downloadProgress.removeValue(forKey: id)
        } catch let urlError as URLError where urlError.code == .cancelled {
            cleanupPartialFiles(in: targetDir)
            if !installedModelIds.contains(id) {
                try? FileManager.default.removeItem(at: targetDir)
            }
            isDownloading.remove(id)
            cancelledDownloadIds.remove(id)
            downloadProgress.removeValue(forKey: id)
        } catch {
            cleanupPartialFiles(in: targetDir)
            isDownloading.remove(id)
            cancelledDownloadIds.remove(id)
            downloadProgress.removeValue(forKey: id)
            lastError = error.localizedDescription
        }
    }

    public func removeModel(_ id: String) {
        guard id != Self.builtInModelId else { return }
        if isDownloading.contains(id) {
            cancelledDownloadIds.insert(id)
        }
        #if canImport(WhisperKit)
        if cachedWhisperInstance?.id == id {
            cachedWhisperInstance = nil
        }
        #endif
        let dir = modelDirectory(for: id)
        try? FileManager.default.removeItem(at: dir)
        installedModelIds.remove(id)
        downloadProgress.removeValue(forKey: id)
        if let spec = availableModels.first(where: { $0.id == id }), !isCompatible(spec) {
            availableModels.removeAll { $0.id == id }
        }
        if activeModelId == id {
            selectModel(Self.builtInModelId)
        }
    }

    public func diskUsageString(for id: String) -> String? {
        if id == Self.builtInModelId {
            return "0 MB"
        }
        guard installedModelIds.contains(id) else { return nil }
        let dir = modelDirectory(for: id)
        guard FileManager.default.fileExists(atPath: dir.path) else { return nil }

        let keys: [URLResourceKey] = [.isRegularFileKey, .fileAllocatedSizeKey, .fileSizeKey]
        guard let enumerator = FileManager.default.enumerator(
            at: dir,
            includingPropertiesForKeys: keys,
            options: [.skipsHiddenFiles]
        ) else {
            return nil
        }

        var totalBytes: Int64 = 0
        for case let fileURL as URL in enumerator {
            guard let values = try? fileURL.resourceValues(forKeys: Set(keys)),
                  values.isRegularFile == true else {
                continue
            }
            let bytes = Int64(values.fileSize ?? values.fileAllocatedSize ?? 0)
            totalBytes += bytes
        }
        guard totalBytes > 0 else { return nil }
        return ByteCountFormatter.string(fromByteCount: totalBytes, countStyle: .file)
    }

    // MARK: - On-Device Custom Model Transcription

    /// A model other than Apple's recognition is chosen, and is on this iPhone.
    public var hasModelToListenWith: Bool {
        activeModelId != Self.builtInModelId && installedModelIds.contains(activeModelId)
    }

    public func transcribeIfCustomModelReady(
        wavURL: URL,
        language: KaonaUILanguage
    ) async -> (text: String, modelLabel: String)? {
        let modelId = activeModelId
        guard modelId != Self.builtInModelId,
              installedModelIds.contains(modelId),
              let spec = availableModels.first(where: { $0.id == modelId }),
              FileManager.default.fileExists(atPath: wavURL.path) else {
            return nil
        }

        #if canImport(WhisperKit)
        if Self.whisperKitVariant(for: modelId) != nil {
            if let whisperText = await transcribeWithWhisperKit(modelId: modelId, wavURL: wavURL, language: language),
               !whisperText.isEmpty {
                return (whisperText, spec.name)
            }
        }
        if let fallbackText = await Self.runAcceleratedOnDeviceSpeechPass(wavURL: wavURL, language: language),
           !fallbackText.isEmpty {
            return (fallbackText, spec.name)
        }
        return nil
        #else
        guard let recognized = await Self.runAcceleratedOnDeviceSpeechPass(wavURL: wavURL, language: language),
              !recognized.isEmpty else {
            return nil
        }
        return (recognized, spec.name)
        #endif
    }

    // MARK: - Internal Helpers

    private func isDownloadCancelled(_ id: String) -> Bool {
        Task.isCancelled || cancelledDownloadIds.contains(id)
    }

    private static func resolveModelsRootDirectory() -> URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        return base.appendingPathComponent("KaonaLocalModels", isDirectory: true)
    }

    private func modelDirectory(for id: String) -> URL {
        Self.resolveModelsRootDirectory().appendingPathComponent(id, isDirectory: true)
    }

    private func readyMarkerURL(for id: String) -> URL {
        modelDirectory(for: id).appendingPathComponent("ready.json", isDirectory: false)
    }

    private func prepareDirectory(_ url: URL) throws {
        let root = Self.resolveModelsRootDirectory()
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        excludeFromBackup(root)
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        excludeFromBackup(url)
    }

    private func excludeFromBackup(_ url: URL) {
        var resourceValues = URLResourceValues()
        resourceValues.isExcludedFromBackup = true
        var mutableURL = url
        try? mutableURL.setResourceValues(resourceValues)
    }

    private func cleanupPartialFiles(in directory: URL) {
        guard let items = try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil) else {
            return
        }
        for item in items where item.lastPathComponent.contains(".part-") {
            try? FileManager.default.removeItem(at: item)
        }
    }

    private static func whisperKitVariant(for id: String) -> String? {
        switch id {
        case "whisperkit_tiny":
            return "openai_whisper-tiny"
        case "whisperkit_base":
            return "openai_whisper-base"
        case "whisperkit_turbo":
            return "openai_whisper-large-v3_turbo"
        default:
            return nil
        }
    }

    private func downloadArtifacts(for spec: LocalASRModelSpec, into targetDir: URL) async throws -> [String] {
        let urls = spec.artifactURLs
        guard !urls.isEmpty else { return [] }

        var savedNames: [String] = []
        let totalCount = Double(urls.count)

        for (index, artifactURL) in urls.enumerated() {
            try Task.checkCancellation()
            if isDownloadCancelled(spec.id) {
                throw CancellationError()
            }

            let fileName = artifactURL.lastPathComponent
            let destinationURL = targetDir.appendingPathComponent(fileName, isDirectory: false)
            let baseProgress = Double(index) / totalCount
            let sliceWeight = 1.0 / totalCount
            let modelId = spec.id

            try await Self.streamArtifactToDisk(
                sourceURL: artifactURL,
                destinationURL: destinationURL,
                shouldCancel: {
                    await MainActor.run {
                        KaonaLocalModelManager.shared.cancelledDownloadIds.contains(modelId)
                    }
                },
                onFileProgress: { fileFraction in
                    await MainActor.run {
                        let mgr = KaonaLocalModelManager.shared
                        guard mgr.isDownloading.contains(modelId) else { return }
                        let combined = min(0.99, max(0.01, baseProgress + (fileFraction * sliceWeight)))
                        if combined >= (mgr.downloadProgress[modelId] ?? 0.0) {
                            mgr.downloadProgress[modelId] = combined
                        }
                    }
                }
            )
            excludeFromBackup(destinationURL)
            savedNames.append(fileName)

            let completedStep = min(0.99, Double(index + 1) / totalCount)
            downloadProgress[spec.id] = max(downloadProgress[spec.id] ?? 0.0, completedStep)
        }

        return savedNames
    }

    nonisolated private static func streamArtifactToDisk(
        sourceURL: URL,
        destinationURL: URL,
        shouldCancel: @Sendable () async -> Bool,
        onFileProgress: @Sendable (Double) async -> Void
    ) async throws {
        var (asyncBytes, response) = try await KaonaNetworkGate.bytes(from: sourceURL)

        if let http = response as? HTTPURLResponse,
           http.statusCode == 404,
           sourceURL.lastPathComponent == "tokenizer.json",
           let fallbackTokenizerURL = URL(string: "https://huggingface.co/UsefulSensors/moonshine-base/resolve/main/tokenizer.json") {
            (asyncBytes, response) = try await KaonaNetworkGate.bytes(from: fallbackTokenizerURL)
        }

        if let http = response as? HTTPURLResponse, !(200...299).contains(http.statusCode) {
            throw NSError(
                domain: "KaonaLocalModelManager",
                code: http.statusCode,
                userInfo: [NSLocalizedDescriptionKey: "Download failed (HTTP \(http.statusCode)) for \(sourceURL.lastPathComponent)."]
            )
        }

        let expectedBytes = response.expectedContentLength
        let tempURL = destinationURL
            .deletingLastPathComponent()
            .appendingPathComponent(".\(destinationURL.lastPathComponent).part-\(UUID().uuidString)", isDirectory: false)

        FileManager.default.createFile(atPath: tempURL.path, contents: nil)
        let handle = try FileHandle(forWritingTo: tempURL)

        do {
            var buffer = Data(capacity: 65_536)
            var receivedBytes: Int64 = 0
            var lastReportTime = CFAbsoluteTimeGetCurrent()

            for try await byte in asyncBytes {
                buffer.append(byte)
                if buffer.count >= 65_536 {
                    try Task.checkCancellation()
                    try handle.write(contentsOf: buffer)
                    receivedBytes += Int64(buffer.count)
                    buffer.removeAll(keepingCapacity: true)

                    let now = CFAbsoluteTimeGetCurrent()
                    if now - lastReportTime >= 0.06 {
                        lastReportTime = now
                        if await shouldCancel() {
                            throw CancellationError()
                        }
                        let fraction: Double
                        if expectedBytes > 0 {
                            fraction = min(0.995, max(0.0, Double(receivedBytes) / Double(expectedBytes)))
                        } else {
                            fraction = min(0.95, 1.0 - exp(-Double(receivedBytes) / (64.0 * 1024.0 * 1024.0)))
                        }
                        await onFileProgress(fraction)
                    }
                }
            }

            if !buffer.isEmpty {
                try Task.checkCancellation()
                if await shouldCancel() {
                    throw CancellationError()
                }
                try handle.write(contentsOf: buffer)
                receivedBytes += Int64(buffer.count)
                buffer.removeAll(keepingCapacity: false)
            }

            try handle.synchronize()
            try handle.close()

            if FileManager.default.fileExists(atPath: destinationURL.path) {
                try FileManager.default.removeItem(at: destinationURL)
            }
            try FileManager.default.moveItem(at: tempURL, to: destinationURL)
            await onFileProgress(1.0)
        } catch {
            try? handle.close()
            try? FileManager.default.removeItem(at: tempURL)
            throw error
        }
    }

    #if canImport(WhisperKit)
    private func transcribeWithWhisperKit(
        modelId: String,
        wavURL: URL,
        language: KaonaUILanguage
    ) async -> String? {
        do {
            let pipe: WhisperKit
            if let existing = cachedWhisperInstance, existing.id == modelId {
                pipe = existing.pipe
            } else {
                // Strict no-network mode: loading WhisperKit may fetch a missing tokenizer from
                // Hugging Face. Not loaded now: Apple's on-device recognition takes over.
                guard !KaonaNetworkGate.isStrictMode else { return nil }
                var folderPath = modelDirectory(for: modelId).path
                if let markerData = try? Data(contentsOf: readyMarkerURL(for: modelId)),
                   let manifest = try? JSONDecoder().decode(ReadyManifest.self, from: markerData),
                   let savedPath = manifest.modelFolderPath,
                   FileManager.default.fileExists(atPath: savedPath) {
                    folderPath = savedPath
                }
                let config = WhisperKitConfig(modelFolder: folderPath, verbose: false, prewarm: false)
                let created = try await WhisperKit(config)
                cachedWhisperInstance = (modelId, created)
                pipe = created
            }

            let options = DecodingOptions(
                language: language.rawValue,
                temperature: 0.0,
                skipSpecialTokens: true
            )
            let segments = try await pipe.transcribe(audioPath: wavURL.path, decodeOptions: options)
            let combined = segments
                .map { $0.text.trimmingCharacters(in: .whitespacesAndNewlines) }
                .filter { !$0.isEmpty }
                .joined(separator: " ")
            let cleaned = KaonaSharedConfig.stripSubtitleHallucinations(combined)
            return cleaned.isEmpty ? nil : cleaned
        } catch {
            return nil
        }
    }
    #endif

    nonisolated private static func runAcceleratedOnDeviceSpeechPass(
        wavURL: URL,
        language: KaonaUILanguage
    ) async -> String? {
        let primaryRecognizer = SFSpeechRecognizer(locale: Locale(identifier: language.primarySpeechLocale))
            ?? SFSpeechRecognizer(locale: Locale(identifier: "fr-FR"))
            ?? SFSpeechRecognizer(locale: Locale(identifier: "en-US"))

        guard let recognizer = primaryRecognizer, recognizer.isAvailable else {
            return nil
        }

        let vocab = KaonaSharedConfig.speechContextualVocabulary

        let rawRecognized: String? = await withCheckedContinuation { continuation in
            let req = SFSpeechURLRecognitionRequest(url: wavURL)
            req.requiresOnDeviceRecognition = true
            req.shouldReportPartialResults = true
            req.addsPunctuation = true
            req.contextualStrings = vocab

            let stateBox = LockedSpeechPassState()

            let timeoutItem = DispatchWorkItem {
                let outcome = stateBox.finishOnce()
                guard outcome.shouldResume else { return }
                outcome.task?.cancel()
                let trimmed = outcome.text.trimmingCharacters(in: .whitespacesAndNewlines)
                continuation.resume(returning: trimmed.isEmpty ? nil : trimmed)
            }
            DispatchQueue.global(qos: .userInitiated).asyncAfter(deadline: .now() + 0.9, execute: timeoutItem)

            let task = recognizer.recognitionTask(with: req) { result, error in
                if let result = result {
                    let candidate = result.bestTranscription.formattedString
                        .trimmingCharacters(in: .whitespacesAndNewlines)
                    if !candidate.isEmpty {
                        stateBox.updateBest(candidate)
                    }
                    if result.isFinal {
                        timeoutItem.cancel()
                        let outcome = stateBox.finishOnce()
                        guard outcome.shouldResume else { return }
                        let trimmed = outcome.text.trimmingCharacters(in: .whitespacesAndNewlines)
                        continuation.resume(returning: trimmed.isEmpty ? nil : trimmed)
                    }
                } else if error != nil {
                    timeoutItem.cancel()
                    let outcome = stateBox.finishOnce()
                    guard outcome.shouldResume else { return }
                    let trimmed = outcome.text.trimmingCharacters(in: .whitespacesAndNewlines)
                    continuation.resume(returning: trimmed.isEmpty ? nil : trimmed)
                }
            }
            stateBox.attach(task: task)
        }

        guard let rawRecognized = rawRecognized else { return nil }
        let cleaned = KaonaSharedConfig.stripSubtitleHallucinations(rawRecognized)
        return cleaned.isEmpty ? nil : cleaned
    }
}

// MARK: - Device chip

/// Modèle d'iPhone, puce et mémoire vive, lus depuis l'identifiant matériel (`iPhone17,2`…).
/// Un identifiant inconnu garde un repli prudent : la mémoire réelle décide seule.
public struct KaonaDeviceChip: Sendable {
    public let identifier: String
    /// Nom commercial, s'il est connu.
    public let modelName: String?
    /// Nom de la puce (« A18 Pro »), s'il est connu.
    public let chipName: String?
    /// Génération de la puce (18 pour A18 et A18 Pro), 0 si inconnue.
    public let chipGeneration: Int
    /// Mémoire vive en Go.
    public let memoryGB: Double

    public static let current: KaonaDeviceChip = detect()

    /// Court libellé de la puce pour l'interface et l'historique.
    public var chipLabel: String { chipName ?? "Neural Engine" }

    public func canRun(minMemoryGB: Double, minChipGeneration: Int) -> Bool {
        guard memoryGB + 0.25 >= minMemoryGB else { return false }
        guard minChipGeneration > 0 else { return true }
        if chipGeneration > 0 { return chipGeneration >= minChipGeneration }
        // Puce inconnue : seule une mémoire généreuse laisse passer un modèle lourd.
        return memoryGB >= 8
    }

    private struct Entry {
        let name: String
        let chip: String?
        let generation: Int
        let memoryGB: Double
    }

    private static let table: [String: Entry] = [
        "iPhone12,1": Entry(name: "iPhone 11", chip: "A13 Bionic", generation: 13, memoryGB: 4),
        "iPhone12,3": Entry(name: "iPhone 11 Pro", chip: "A13 Bionic", generation: 13, memoryGB: 4),
        "iPhone12,5": Entry(name: "iPhone 11 Pro Max", chip: "A13 Bionic", generation: 13, memoryGB: 4),
        "iPhone12,8": Entry(name: "iPhone SE (2nd generation)", chip: "A13 Bionic", generation: 13, memoryGB: 3),
        "iPhone13,1": Entry(name: "iPhone 12 mini", chip: "A14 Bionic", generation: 14, memoryGB: 4),
        "iPhone13,2": Entry(name: "iPhone 12", chip: "A14 Bionic", generation: 14, memoryGB: 4),
        "iPhone13,3": Entry(name: "iPhone 12 Pro", chip: "A14 Bionic", generation: 14, memoryGB: 6),
        "iPhone13,4": Entry(name: "iPhone 12 Pro Max", chip: "A14 Bionic", generation: 14, memoryGB: 6),
        "iPhone14,4": Entry(name: "iPhone 13 mini", chip: "A15 Bionic", generation: 15, memoryGB: 4),
        "iPhone14,5": Entry(name: "iPhone 13", chip: "A15 Bionic", generation: 15, memoryGB: 4),
        "iPhone14,2": Entry(name: "iPhone 13 Pro", chip: "A15 Bionic", generation: 15, memoryGB: 6),
        "iPhone14,3": Entry(name: "iPhone 13 Pro Max", chip: "A15 Bionic", generation: 15, memoryGB: 6),
        "iPhone14,6": Entry(name: "iPhone SE (3rd generation)", chip: "A15 Bionic", generation: 15, memoryGB: 4),
        "iPhone14,7": Entry(name: "iPhone 14", chip: "A15 Bionic", generation: 15, memoryGB: 6),
        "iPhone14,8": Entry(name: "iPhone 14 Plus", chip: "A15 Bionic", generation: 15, memoryGB: 6),
        "iPhone15,2": Entry(name: "iPhone 14 Pro", chip: "A16 Bionic", generation: 16, memoryGB: 6),
        "iPhone15,3": Entry(name: "iPhone 14 Pro Max", chip: "A16 Bionic", generation: 16, memoryGB: 6),
        "iPhone15,4": Entry(name: "iPhone 15", chip: "A16 Bionic", generation: 16, memoryGB: 6),
        "iPhone15,5": Entry(name: "iPhone 15 Plus", chip: "A16 Bionic", generation: 16, memoryGB: 6),
        "iPhone16,1": Entry(name: "iPhone 15 Pro", chip: "A17 Pro", generation: 17, memoryGB: 8),
        "iPhone16,2": Entry(name: "iPhone 15 Pro Max", chip: "A17 Pro", generation: 17, memoryGB: 8),
        "iPhone17,1": Entry(name: "iPhone 16 Pro", chip: "A18 Pro", generation: 18, memoryGB: 8),
        "iPhone17,2": Entry(name: "iPhone 16 Pro Max", chip: "A18 Pro", generation: 18, memoryGB: 8),
        "iPhone17,3": Entry(name: "iPhone 16", chip: "A18", generation: 18, memoryGB: 8),
        "iPhone17,4": Entry(name: "iPhone 16 Plus", chip: "A18", generation: 18, memoryGB: 8),
        "iPhone17,5": Entry(name: "iPhone 16e", chip: "A18", generation: 18, memoryGB: 8),
        "iPhone18,1": Entry(name: "iPhone 17 Pro", chip: "A19 Pro", generation: 19, memoryGB: 12),
        "iPhone18,2": Entry(name: "iPhone 17 Pro Max", chip: "A19 Pro", generation: 19, memoryGB: 12),
        "iPhone18,3": Entry(name: "iPhone 17", chip: "A19", generation: 19, memoryGB: 8),
        "iPhone18,4": Entry(name: "iPhone Air", chip: "A19 Pro", generation: 19, memoryGB: 12),
        "iPhone18,5": Entry(name: "iPhone 17e", chip: "A19", generation: 19, memoryGB: 8),
        // Génération suivante : puce plus récente que l'A19, nom de puce non affiché.
        "iPhone19,2": Entry(name: "iPhone 18 Pro", chip: nil, generation: 20, memoryGB: 12),
        "iPhone19,3": Entry(name: "iPhone 18 Pro Max", chip: nil, generation: 20, memoryGB: 12),
        "iPhone19,4": Entry(name: "iPhone Duo", chip: nil, generation: 20, memoryGB: 12),
    ]

    static func hardwareIdentifier() -> String {
        if let simulated = ProcessInfo.processInfo.environment["SIMULATOR_MODEL_IDENTIFIER"], !simulated.isEmpty {
            return simulated
        }
        var info = utsname()
        uname(&info)
        return withUnsafeBytes(of: &info.machine) { raw in
            String(decoding: raw.prefix(while: { $0 != 0 }), as: UTF8.self)
        }
    }

    static func detect() -> KaonaDeviceChip {
        let id = hardwareIdentifier()
        let physicalGB = Double(ProcessInfo.processInfo.physicalMemory) / 1_073_741_824
        if let entry = table[id] {
            return KaonaDeviceChip(
                identifier: id,
                modelName: entry.name,
                chipName: entry.chip,
                chipGeneration: entry.generation,
                memoryGB: entry.memoryGB
            )
        }
        // iPhone inconnu (plus récent que la table, ou autre appareil) : mémoire mesurée, arrondie.
        return KaonaDeviceChip(
            identifier: id,
            modelName: nil,
            chipName: nil,
            chipGeneration: 0,
            memoryGB: physicalGB.rounded()
        )
    }
}
