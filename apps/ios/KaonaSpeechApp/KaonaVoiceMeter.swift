import Foundation

/// Niveau de la voix, en tranches d'un soixantième de seconde. Le micro livre le son par blocs plus
/// ou moins longs : l'écran, lui, relit ces tranches à vitesse constante, sans à-coup.
/// Seul le niveau est gardé, jamais le son.
final class KaonaVoiceMeter: @unchecked Sendable {
    static let shared = KaonaVoiceMeter()
    static let slicesPerSecond = 60.0

    private let lock = NSLock()
    private var slices = [Float](repeating: 0, count: 128)
    private var written = 0
    /// Le plus fort entendu récemment : une voix basse ou lointaine remplit aussi la carte.
    private var loudest: Float = 0.06
    private var sum: Float = 0
    private var peak: Float = 0
    private var held = 0

    /// Appelé depuis le fil du micro.
    func hear(_ samples: UnsafePointer<Float>, count: Int, sampleRate: Double) {
        let size = max(1, Int(sampleRate / Self.slicesPerSecond))
        lock.lock()
        defer { lock.unlock() }
        for i in 0..<count {
            let s = samples[i]
            sum += s * s
            peak = max(peak, abs(s))
            held += 1
            if held >= size { closeSlice() }
        }
    }

    private func closeSlice() {
        let raw = 0.65 * (sum / Float(held)).squareRoot() + 0.35 * peak
        loudest = max(0.05, raw, loudest * 0.9992)
        let level = raw < 0.006 ? 0 : pow(min(1, raw / loudest), 0.8)
        slices[written % slices.count] = level.isFinite ? level : 0
        written += 1
        sum = 0
        peak = 0
        held = 0
    }

    /// À chaque début de dictée : rien de la précédente ne reste à l'écran.
    func reset() {
        lock.lock()
        defer { lock.unlock() }
        for i in slices.indices { slices[i] = 0 }
        written = 0
        loudest = 0.06
        sum = 0
        peak = 0
        held = 0
    }

    /// Lecture à vitesse constante. `cursor` avance d'une tranche par appel, reste à moins d'un
    /// cinquième de seconde du micro, et attend quand il l'a rattrapé.
    func next(_ cursor: inout Int) -> Float? {
        lock.lock()
        defer { lock.unlock() }
        if cursor > written { cursor = written }
        if written - cursor > 12 { cursor = written - 6 }
        guard cursor < written else { return nil }
        let level = slices[cursor % slices.count]
        cursor += 1
        return level
    }
}
