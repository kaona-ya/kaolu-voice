import SwiftUI
import UIKit

/// Apparence de la carte de dictée, au choix dans les réglages.
enum KaonaDictationLook: String, CaseIterable, Identifiable {
    /// Le curseur suit les mots, l'aube suit le curseur.
    case dawnAndCursor
    /// Une aube au-dessus du texte.
    case dawn
    /// Le curseur du texte s'ouvre en cinq éclats.
    case cursor

    static let storageKey = "kaona_dictation_look"

    var id: String { rawValue }
    var titleKey: String {
        switch self {
        case .dawnAndCursor: return "look.dawn_cursor"
        case .dawn: return "look.dawn"
        case .cursor: return "look.cursor"
        }
    }
    /// Les mots en grand, à la suite du curseur.
    var writesBig: Bool { self != .dawn }
    var shaderIndex: Float {
        switch self {
        case .dawnAndCursor: return 0
        case .dawn: return 1
        case .cursor: return 2
        }
    }
    /// Place prise par la carte sombre quand on parle : la nuit avant l'aube.
    var night: Double { self == .cursor ? 0.30 : 0.52 }
}

/// Place du curseur dans la carte. Écrite par le texte, lue à chaque image par la lumière.
final class KaonaCaretSpot {
    var point = CGPoint(x: 22, y: 33)
    /// 1 quand le texte s'écrit de gauche à droite, -1 dans l'autre sens.
    var side: CGFloat = 1
}

// MARK: - La lumière

/// Lumière de la carte de dictée. Elle suit la voix pendant l'écoute, balaie l'horizon pendant la
/// mise au propre, et ne calcule rien au repos.
struct KaonaVoiceLight: View {
    var look: KaonaDictationLook
    var listening: Bool
    var processing: Bool
    /// Hauteur du sommet de l'horizon dans la carte.
    var horizon: CGFloat
    var caret: KaonaCaretSpot
    var showsCaret = true
    /// Niveau fixe, pour les vignettes des réglages.
    var still: Double?

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var clock = Clock()
    @State private var settles = false

    private var active: Bool { listening || processing }
    private var fixedLevel: Double? {
        if let still { return still }
        guard reduceMotion else { return nil }
        return listening ? 0.4 : 0
    }

    var body: some View {
        // Avec « Réduire les animations », seul le curseur suit encore les mots.
        TimelineView(.animation(minimumInterval: reduceMotion ? 0.2 : 1.0 / 60.0, paused: still != nil || !(active || settles))) { context in
            GeometryReader { geo in
                let _ = clock.step(
                    now: context.date.timeIntervalSinceReferenceDate, listening: listening, processing: processing,
                    caret: caret, still: fixedLevel
                )
                Rectangle()
                    .fill(.black)
                    .colorEffect(ShaderLibrary.kaonaVoiceLight(
                        .float2(geo.size),
                        .float(look.shaderIndex),
                        .float(horizon),
                        .float(caret.side),
                        .float4(clock.caretX, clock.caretY, clock.sunX, showsCaret ? 1 : 0),
                        .float(clock.time),
                        .float(clock.phase),
                        .float(clock.fast),
                        .float(clock.slow),
                        .float(clock.process),
                        .float(clock.listen),
                        .floatArray(clock.past)
                    ))
            }
        }
        .task(id: active) {
            // Le temps que la lumière retombe, puis plus aucune image n'est calculée.
            if active { settles = true; return }
            try? await Task.sleep(for: .seconds(1.6))
            if !Task.isCancelled { settles = false }
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    /// Tout ce qui bouge, gardé hors de l'état SwiftUI : ces valeurs changent à chaque image.
    final class Clock {
        private(set) var time = 0.0, phase = 0.0, fast = 0.0, slow = 0.0, listen = 0.0, process = 0.0
        private(set) var caretX = 22.0, caretY = 33.0, sunX = 22.0
        /// Niveaux de la dernière seconde, du plus récent au plus ancien.
        private(set) var past = [Float](repeating: 0, count: 66)
        private var levels = [Float](repeating: 0, count: 68)
        private var target = 0.0, silent = 0, cursor = 0
        private var last = 0.0, late = 0.0

        private static let slice = 1.0 / KaonaVoiceMeter.slicesPerSecond

        private func follow(_ value: inout Double, _ goal: Double, _ dt: Double, _ tau: Double) {
            value += (goal - value) * (1 - exp(-dt / tau))
        }

        func step(now: Double, listening: Bool, processing: Bool, caret: KaonaCaretSpot, still: Double?) {
            let x = Double(caret.point.x), y = Double(caret.point.y)
            if let still {
                listen = listening || processing ? 1 : 0
                process = 0
                fast = still
                slow = still
                past = past.map { _ in Float(still) }
                (caretX, caretY, sunX) = (x, y, x)
                last = 0
                return
            }
            // Première image, ou reprise après une pause : on repart d'ici sans rattraper le temps perdu.
            let dt = last == 0 ? 0 : min(0.1, max(0, now - last))
            last = now
            time = (time + dt).truncatingRemainder(dividingBy: 3600)
            follow(&listen, listening || processing ? 1 : 0, dt, 0.16)
            follow(&process, processing ? 1 : 0, dt, 0.16)

            // Changement de ligne : le curseur saute, l'aube glisse.
            if abs(y - caretY) > 14 { (caretX, caretY) = (x, y) }
            follow(&caretX, x, dt, 0.055)
            follow(&caretY, y, dt, 0.055)
            follow(&sunX, x, dt, 0.28)

            late += dt
            while late >= Self.slice {
                late -= Self.slice
                if let level = nextLevel(listening: listening) {
                    target = Double(level)
                    silent = 0
                } else {
                    // Le micro livre par blocs : un court manque n'est pas un silence.
                    silent += 1
                    if silent > 15 || !listening { target = 0 }
                }
                follow(&fast, target, Self.slice, target > fast ? 0.04 : 0.15)
                follow(&slow, fast, Self.slice, fast > slow ? 0.09 : 0.32)
                levels.removeLast()
                levels.insert(Float(fast), at: 0)
            }
            phase += slow * dt
            let part = Float(late / Self.slice)
            for i in past.indices {
                // Entre deux tranches, l'histoire glisse au lieu d'avancer par crans.
                let newer = i == 0 ? levels[0] : levels[i - 1]
                past[i] = i == 0 ? levels[0] : levels[i] + (newer - levels[i]) * part
            }
        }

        private func nextLevel(listening: Bool) -> Float? {
            #if targetEnvironment(simulator)
            if let fake = KaonaDebugLaunch.fakeLevel {
                return listening ? Float(fake * (0.62 + 0.38 * sin(time * 9.3) * sin(time * 3.1 + 1))) : nil
            }
            #endif
            return listening ? KaonaVoiceMeter.shared.next(&cursor) : nil
        }
    }
}

// MARK: - Les mots

/// Les mots pendant la dictée : en grand, chaque nouveau mot apparaît en fondu, les lignes anciennes
/// glissent vers le haut. Donne au curseur sa place, juste après le dernier mot.
struct KaonaLiveWords: UIViewRepresentable {
    var text: String
    var fontSize: CGFloat
    /// Espace gardé au bout de la ligne pour le curseur.
    var room: CGFloat
    var gap: CGFloat
    /// Place de ce texte dans la carte.
    var origin: CGPoint
    var caret: KaonaCaretSpot

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func makeUIView(context: Context) -> Lines { Lines() }

    func updateUIView(_ view: Lines, context: Context) {
        view.caret = caret
        view.origin = origin
        view.gap = gap
        view.reduceMotion = reduceMotion
        view.show(text, fontSize: fontSize, room: room)
    }

    static func dismantleUIView(_ view: Lines, coordinator: ()) { view.stop() }

    final class Lines: UIView {
        var caret: KaonaCaretSpot?
        var origin = CGPoint.zero
        var gap: CGFloat = 6
        var reduceMotion = false

        private let storage = NSTextStorage()
        private let manager = NSLayoutManager()
        private let container = NSTextContainer(size: .zero)
        private let fadeTop = CAGradientLayer()
        private var link: CADisplayLink?
        private var text = ""
        private var fontSize: CGFloat = 0
        private var room: CGFloat = 0
        private var rightToLeft = false
        /// Pour chaque unité du texte, l'instant où elle est apparue.
        private var born: [CFTimeInterval] = []
        private var offset: CGFloat = 0
        private var lastFrame: CFTimeInterval = 0

        private static let fade = 0.30
        /// Au-delà, le début d'une très longue dictée n'est plus mis en page : il est déjà loin au-dessus.
        private static let longest = 4000

        override init(frame: CGRect) {
            super.init(frame: frame)
            backgroundColor = .clear
            isOpaque = false
            contentMode = .redraw
            clipsToBounds = true
            isAccessibilityElement = true
            accessibilityTraits = [.staticText, .updatesFrequently]
            container.lineFragmentPadding = 0
            manager.addTextContainer(container)
            storage.addLayoutManager(manager)
            fadeTop.colors = [UIColor.clear.cgColor, UIColor.black.cgColor]
        }

        @available(*, unavailable)
        required init?(coder: NSCoder) { fatalError() }

        func show(_ full: String, fontSize: CGFloat, room: CGFloat) {
            let new = Self.end(of: full)
            guard new != text || fontSize != self.fontSize || room != self.room else { return }
            let now = CACurrentMediaTime()
            // Les mots déjà affichés gardent leur âge : seul ce qui a changé réapparaît.
            let old = Array(text.utf16), fresh = Array(new.utf16)
            var head = 0
            while head < min(old.count, fresh.count), old[head] == fresh[head] { head += 1 }
            var tail = 0
            while tail < min(old.count, fresh.count) - head, old[old.count - 1 - tail] == fresh[fresh.count - 1 - tail] { tail += 1 }
            let changed = fresh.count - head - tail
            // Un mot corrigé ne clignote pas : il part d'un fondu déjà entamé.
            let start = old.count - head - tail > 0 ? now - Self.fade * 0.55 : now
            born = Array(born.prefix(head)) + Array(repeating: reduceMotion ? 0 : start, count: changed) + Array(born.suffix(tail))
            let starts = text.isEmpty

            text = new
            self.fontSize = fontSize
            self.room = room
            rightToLeft = Self.readsRightToLeft(new)
            let style = NSMutableParagraphStyle()
            style.baseWritingDirection = rightToLeft ? .rightToLeft : .leftToRight
            style.alignment = rightToLeft ? .right : .left
            style.minimumLineHeight = (fontSize * 1.3).rounded()
            style.maximumLineHeight = style.minimumLineHeight
            storage.setAttributedString(NSAttributedString(string: new, attributes: [
                .font: UIFont.systemFont(ofSize: fontSize, weight: .medium), .foregroundColor: UIColor.white,
                .kern: -0.018 * fontSize, .paragraphStyle: style,
            ]))
            accessibilityLabel = new
            isAccessibilityElement = !new.isEmpty
            arrange(jumps: starts || new.isEmpty || reduceMotion)
        }

        override func layoutSubviews() {
            super.layoutSubviews()
            if container.size.width != bounds.width - room { arrange(jumps: true) }
        }

        private var goal: CGFloat { max(0, manager.usedRect(for: container).height - bounds.height) }

        private func arrange(jumps: Bool) {
            guard bounds.width > room else { return }
            container.size = CGSize(width: bounds.width - room, height: .greatestFiniteMagnitude)
            manager.ensureLayout(for: container)
            if jumps { offset = goal }
            place()
            setNeedsDisplay()
            if link == nil {
                lastFrame = 0
                let new = CADisplayLink(target: self, selector: #selector(frame(_:)))
                new.add(to: .main, forMode: .common)
                link = new
            }
        }

        /// Ne tourne que le temps d'un fondu ou d'un glissement de ligne.
        @objc private func frame(_ link: CADisplayLink) {
            let dt = lastFrame == 0 ? 1.0 / 60.0 : min(0.1, link.timestamp - lastFrame)
            lastFrame = link.timestamp
            offset += (goal - offset) * CGFloat(1 - exp(-dt / 0.09))
            let settled = abs(goal - offset) < 0.3
            if settled { offset = goal }
            place()
            setNeedsDisplay()
            if settled, CACurrentMediaTime() - (born.max() ?? 0) > Self.fade { stop() }
        }

        func stop() {
            link?.invalidate()
            link = nil
        }

        /// Écrit la place du curseur, et estompe la première ligne quand le texte dépasse.
        private func place() {
            let line = (fontSize * 1.3).rounded()
            // Le texte de droite à gauche laisse la place du curseur à gauche.
            let inset = rightToLeft ? room : 0
            var x = rightToLeft ? bounds.width - 2 : 2
            var y = line / 2
            let visible = text.utf16.count - text.reversed().prefix(while: \.isWhitespace).reduce(0) { $0 + $1.utf16.count }
            if visible > 0 {
                let glyph = manager.glyphIndexForCharacter(at: visible - 1)
                let box = manager.boundingRect(forGlyphRange: NSRange(location: glyph, length: 1), in: container)
                x = inset + (rightToLeft ? box.minX - gap : box.maxX + gap)
                y = box.midY - offset
            }
            caret?.side = rightToLeft ? -1 : 1
            caret?.point = CGPoint(x: origin.x + x, y: origin.y + y)
            if offset > 1 {
                if layer.mask == nil { layer.mask = fadeTop }
                CATransaction.begin()
                CATransaction.setDisableActions(true)
                fadeTop.frame = bounds
                fadeTop.locations = [0, NSNumber(value: Double(min(1, line * 0.85 / max(1, bounds.height))))]
                CATransaction.commit()
            } else if layer.mask != nil {
                layer.mask = nil
            }
        }

        override func draw(_ rect: CGRect) {
            guard let context = UIGraphicsGetCurrentContext(), !text.isEmpty else { return }
            let now = CACurrentMediaTime()
            let at = CGPoint(x: rightToLeft ? room : 0, y: -offset)
            let seen = manager.glyphRange(
                forBoundingRect: CGRect(x: 0, y: offset, width: container.size.width, height: bounds.height), in: container
            )
            let shown = manager.characterRange(forGlyphRange: seen, actualGlyphRange: nil)
            var start = shown.location
            while start < NSMaxRange(shown) {
                var end = start + 1
                while end < NSMaxRange(shown), born[end] == born[start] { end += 1 }
                let age = (now - born[start]) / Self.fade
                context.saveGState()
                context.setAlpha(age >= 1 ? 1 : max(0, CGFloat(age * age * (3 - 2 * age))))
                manager.drawGlyphs(forGlyphRange: manager.glyphRange(forCharacterRange: NSRange(location: start, length: end - start), actualCharacterRange: nil), at: at)
                context.restoreGState()
                start = end
            }
        }

        /// La fin d'un très long texte, coupée par grands pas pour que les lignes ne bougent pas à chaque mot.
        private static func end(of text: String) -> String {
            guard text.count > longest else { return text }
            let half = longest / 2
            let from = text.index(text.startIndex, offsetBy: (text.count - half) / half * half)
            let rest = text[from...]
            return String(rest.drop(while: { !$0.isWhitespace }).drop(while: \.isWhitespace))
        }

        /// Sens de lecture de la première lettre qui en a un.
        private static func readsRightToLeft(_ text: String) -> Bool {
            for scalar in text.unicodeScalars where scalar.properties.isAlphabetic {
                let v = scalar.value
                return (0x0590...0x08FF).contains(v) || (0xFB1D...0xFDFF).contains(v) || (0xFE70...0xFEFF).contains(v)
            }
            return false
        }
    }
}

// MARK: - Le choix, dans les réglages

/// Vignette d'une apparence : la vraie lumière, immobile, avec des lignes à la place des mots.
struct KaonaDictationLookPreview: View {
    let look: KaonaDictationLook
    @State private var caret = KaonaCaretSpot()

    private static let full = CGSize(width: 361, height: 200)

    var body: some View {
        GeometryReader { geo in
            let scale = geo.size.width / Self.full.width
            ZStack(alignment: .topLeading) {
                Color.black.opacity(look.night)
                KaonaVoiceLight(look: look, listening: true, processing: false, horizon: look == .dawn ? 112 : 156, caret: spot, still: 0.62)
                if look.writesBig {
                    line(296).offset(x: 24, y: 28)
                    line(142).offset(x: 24, y: 64)
                } else {
                    line(190).offset(x: 85, y: 150)
                }
            }
            .frame(width: Self.full.width, height: Self.full.height)
            .scaleEffect(scale, anchor: .topLeading)
        }
        .aspectRatio(Self.full.width / Self.full.height, contentMode: .fit)
        .accessibilityHidden(true)
    }

    private var spot: KaonaCaretSpot {
        caret.point = CGPoint(x: look == .cursor ? 182 : 178, y: 72)
        return caret
    }

    private func line(_ width: CGFloat) -> some View {
        Capsule().fill(Color.white.opacity(0.62)).frame(width: width, height: 15)
    }
}
