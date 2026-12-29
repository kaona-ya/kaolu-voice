import SwiftUI

// Shared look of the phone interface: translucent surfaces, sharp radii, a single accent colour.
// Surfaces are plain translucent fills with a hairline (no live blur), which keeps scrolling smooth.

/// Couleurs de Kaolu Voice : thème sombre, teinte gris-blanc neutre, sans bleu ni violet.
/// Une autre appli de la suite garde les mêmes composants et change seulement ces valeurs
/// (ou passe sa couleur par `.kaonaAccent(_:)`).
enum KaonaTheme {
    /// Texte et icônes mis en avant, onglet choisi.
    static let accent = Color(red: 0.90, green: 0.90, blue: 0.91)
    /// Interrupteurs, curseurs et jauges : un gris moyen, pour que l'état « activé » se lise sous le bouton blanc.
    static let control = Color(white: 0.60)
    /// Fond de l'écran, du plus haut au plus bas.
    static let backgroundTop = Color(white: 0.075)
    static let background = Color(white: 0.045)
    static let glass = Color.white.opacity(0.06)
    static let glassStrong = Color.white.opacity(0.11)
    static let edge = Color.white.opacity(0.10)
    static let textDim = Color(white: 0.66)
    static let controlRadius: CGFloat = 11
    static let cardRadius: CGFloat = 16
    static let minTouch: CGFloat = 44
    static let smallButton: CGFloat = 36
}

// MARK: - Logo

/// The application icon as a rounded square, the way the desktop apps draw their brand mark.
struct KaonaAppLogo: View {
    var size: CGFloat = 30

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: size * 0.2237, style: .continuous)
        Image("AppLogo")
            .resizable()
            .interpolation(.high)
            .scaledToFill()
            .frame(width: size, height: size)
            .clipShape(shape)
            .overlay(shape.stroke(Color.white.opacity(0.14), lineWidth: 0.5))
            .accessibilityHidden(true)
    }
}

struct KaonaHeaderTitle: View {
    var body: some View {
        HStack(spacing: 9) {
            KaonaAppLogo(size: 28)
            Text("Kaolu Voice")
                .font(.system(.body, weight: .semibold))
                .foregroundColor(.white)
                .lineLimit(1)
                .fixedSize()
        }
    }
}

// MARK: - Buttons

enum KaonaButtonKind {
    case primary
    case secondary
    case quiet
}

struct KaonaButtonStyle: ButtonStyle {
    var kind: KaonaButtonKind = .secondary

    func makeBody(configuration: Configuration) -> some View {
        let shape = RoundedRectangle(cornerRadius: KaonaTheme.controlRadius, style: .continuous)
        configuration.label
            .font(.system(.subheadline, weight: .medium))
            .foregroundColor(kind == .primary ? KaonaTheme.accent : Color.white.opacity(kind == .quiet ? 0.75 : 0.92))
            .padding(.horizontal, 16)
            .frame(minHeight: KaonaTheme.minTouch)
            .background(shape.fill(fill(pressed: configuration.isPressed)))
            .overlay(shape.stroke(stroke, lineWidth: 1))
            .contentShape(shape)
    }

    private func fill(pressed: Bool) -> Color {
        switch kind {
        case .primary: return KaonaTheme.accent.opacity(pressed ? 0.26 : 0.16)
        case .secondary: return pressed ? KaonaTheme.glassStrong : KaonaTheme.glass
        case .quiet: return pressed ? KaonaTheme.glass : Color.clear
        }
    }

    private var stroke: Color {
        switch kind {
        case .primary: return KaonaTheme.accent.opacity(0.38)
        case .secondary: return KaonaTheme.edge
        case .quiet: return Color.clear
        }
    }
}

/// Square icon button, 44 pt touch area.
struct KaonaIconButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        let shape = RoundedRectangle(cornerRadius: KaonaTheme.controlRadius, style: .continuous)
        configuration.label
            .font(.system(.body, weight: .medium))
            .foregroundColor(Color.white.opacity(0.88))
            .frame(width: KaonaTheme.minTouch, height: KaonaTheme.minTouch)
            .background(shape.fill(configuration.isPressed ? KaonaTheme.glassStrong : KaonaTheme.glass))
            .overlay(shape.stroke(KaonaTheme.edge, lineWidth: 1))
            .contentShape(shape)
    }
}

/// Label for a menu or any control that must look like an icon button.
struct KaonaIconLabel: View {
    let symbol: String

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: KaonaTheme.controlRadius, style: .continuous)
        Image(systemName: symbol)
            .font(.system(.body, weight: .medium))
            .foregroundColor(Color.white.opacity(0.88))
            .frame(width: KaonaTheme.minTouch, height: KaonaTheme.minTouch)
            .background(shape.fill(KaonaTheme.glass))
            .overlay(shape.stroke(KaonaTheme.edge, lineWidth: 1))
            .contentShape(shape)
    }
}

/// Glyph for a control placed in the navigation bar: the system draws the bar item's own background,
/// so only the glyph and the 44 pt touch area are given here.
struct KaonaToolbarIconLabel: View {
    let symbol: String

    var body: some View {
        Image(systemName: symbol)
            .font(.system(.body, weight: .medium))
            .foregroundColor(Color.white.opacity(0.88))
            .frame(width: KaonaTheme.minTouch, height: KaonaTheme.minTouch)
            .contentShape(Rectangle())
    }
}

extension ButtonStyle where Self == KaonaButtonStyle {
    static var kaonaPrimary: KaonaButtonStyle { KaonaButtonStyle(kind: .primary) }
    static var kaonaSecondary: KaonaButtonStyle { KaonaButtonStyle(kind: .secondary) }
    static var kaonaQuiet: KaonaButtonStyle { KaonaButtonStyle(kind: .quiet) }
}

extension ButtonStyle where Self == KaonaIconButtonStyle {
    static var kaonaIcon: KaonaIconButtonStyle { KaonaIconButtonStyle() }
}

// MARK: - Surfaces

extension View {
    /// Small button inside a card: one height for the whole app, and a touch area of 44 points.
    func kaonaSmallButton(square: Bool = false) -> some View {
        self
            .frame(minWidth: square ? KaonaTheme.smallButton : nil, minHeight: KaonaTheme.smallButton)
            .contentShape(Rectangle().inset(by: -(KaonaTheme.minTouch - KaonaTheme.smallButton) / 2))
    }

    /// Translucent card with a hairline edge.
    func kaonaCard(radius: CGFloat = KaonaTheme.cardRadius) -> some View {
        self
            .background(RoundedRectangle(cornerRadius: radius, style: .continuous).fill(KaonaTheme.glass))
            .overlay(RoundedRectangle(cornerRadius: radius, style: .continuous).stroke(KaonaTheme.edge, lineWidth: 1))
    }
}

/// Entry tile for a secondary tool: accent glyph, title, one line of detail, optional count.
struct KaonaToolTile: View {
    let symbol: String
    let title: String
    let detail: String
    var count: Int? = nil
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Image(systemName: symbol)
                        .font(.system(.body, weight: .medium))
                        .foregroundColor(KaonaTheme.accent)
                    Spacer()
                    if let count = count, count > 0 {
                        Text("\(count)")
                            .font(.system(.caption, weight: .medium))
                            .foregroundColor(KaonaTheme.textDim)
                    }
                }
                Text(title)
                    .font(.system(.subheadline, weight: .semibold))
                    .foregroundColor(.white)
                    .lineLimit(1)
                Text(detail)
                    .font(.caption)
                    .foregroundColor(KaonaTheme.textDim)
                    .lineLimit(1)
            }
            .padding(14)
            .frame(maxWidth: .infinity, minHeight: 92, alignment: .leading)
            .kaonaCard()
            .contentShape(RoundedRectangle(cornerRadius: KaonaTheme.cardRadius, style: .continuous))
        }
        .buttonStyle(.plain)
    }
}

// MARK: - Meetings sync status

/// Shows whether past meetings follow the Kaolu Account, and lets the user push them now.
struct KaonaMeetingSyncRow: View {
    let status: KaonaIdAccountStatus
    let lang: KaonaUILanguage
    let meetingCount: Int
    let onOpenSettings: () -> Void
    let onImport: () -> Void
    /// Absent quand la réunion affichée n'a rien à partager.
    var onShare: (() -> Void)? = nil

    @State private var isSyncing = false

    private var fr: Bool { lang == .fr }

    private var summary: String {
        if !status.connected {
            return KaonaL10n.tr("meetings.sync_signed_out")
        }
        if !status.syncsMeetingsNotes {
            return KaonaL10n.tr("meetings.sync_off")
        }
        if let err = status.lastError, !err.isEmpty {
            return KaonaL10n.tr("meetings.sync_failed")
        }
        if let last = status.lastSyncAt {
            let rel = RelativeDateTimeFormatter()
            rel.unitsStyle = .short
            let when = rel.localizedString(for: last, relativeTo: Date())
            return KaonaL10n.tr("meetings.synced", with: [when])
        }
        return KaonaL10n.tr("meetings.not_synced")
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                Image(systemName: status.syncsMeetingsNotes ? "arrow.triangle.2.circlepath" : (status.connected ? "iphone" : "person.crop.circle"))
                    .font(.system(.subheadline, weight: .medium))
                    .foregroundColor(KaonaTheme.accent)
                Text(summary)
                    .font(.footnote)
                    .foregroundColor(Color.white.opacity(0.82))
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .fixedSize(horizontal: false, vertical: true)
            }
            HStack(spacing: 10) {
                if status.syncsMeetingsNotes {
                    KaonaGlassCapsuleButton(
                        symbol: "arrow.triangle.2.circlepath",
                        title: isSyncing ? (KaonaL10n.tr("meetings.syncing")) : (KaonaL10n.tr("settings.sync_now")),
                        fontSize: 14,
                        action: syncNow
                    )
                    .fixedSize()
                    .disabled(isSyncing)
                } else {
                    KaonaGlassCapsuleButton(
                        symbol: "gearshape",
                        title: KaonaL10n.tr("tab.settings"),
                        fontSize: 14,
                        action: onOpenSettings
                    )
                    .fixedSize()
                }
                KaonaGlassIconButton(
                    symbol: "square.and.arrow.down",
                    label: KaonaL10n.tr("common.import"),
                    action: onImport
                )
                if let onShare {
                    KaonaGlassIconButton(
                        symbol: "square.and.arrow.up",
                        label: KaonaL10n.tr("common.share"),
                        action: onShare
                    )
                }
                Spacer(minLength: 0)
            }
        }
        .padding(14)
        .kaonaCard()
    }

    @MainActor
    private func syncNow() {
        guard !isSyncing else { return }
        isSyncing = true
        Task { @MainActor in
            KaonaConferenceManager.shared.queueAllForCloud()
            await FlowAudioDaemon.shared.syncWithKaonaId()
            isSyncing = false
        }
    }
}

// MARK: - Accent

private struct KaonaAccentKey: EnvironmentKey {
    static let defaultValue: Color = KaonaTheme.accent
}

extension EnvironmentValues {
    /// Couleur d'accent lue par les composants Kaona (bouton capsule, puce d'état). `KaonaTheme.accent` par défaut.
    var kaonaAccent: Color {
        get { self[KaonaAccentKey.self] }
        set { self[KaonaAccentKey.self] = newValue }
    }
}

extension View {
    /// Change la couleur d'accent des composants Kaona de cette vue et de ses enfants.
    func kaonaAccent(_ color: Color) -> some View {
        environment(\.kaonaAccent, color)
    }
}

// MARK: - Apple glass

extension View {
    /// Liquid glass d'iOS 26 (le même que les boutons de la barre de navigation), avec un repli
    /// en matériau flouté sur les versions plus anciennes.
    @ViewBuilder
    func kaonaGlass<S: Shape>(in shape: S, tint: Color? = nil, interactive: Bool = false) -> some View {
        if #available(iOS 26.0, *) {
            self.glassEffect(Self.kaonaGlassStyle(tint: tint, interactive: interactive), in: shape)
        } else {
            self
                .background(shape.fill(.ultraThinMaterial))
                .background(shape.fill(tint?.opacity(0.14) ?? Color.clear))
                .overlay(shape.stroke(KaonaTheme.edge, lineWidth: 1))
        }
    }

    @available(iOS 26.0, *)
    private static func kaonaGlassStyle(tint: Color?, interactive: Bool) -> Glass {
        var glass = Glass.regular
        if let tint { glass = glass.tint(tint.opacity(0.22)) }
        if interactive { glass = glass.interactive() }
        return glass
    }
}

/// Bouton rond en verre, 44 pt, pour une action à icône seule.
struct KaonaGlassIconButton: View {
    let symbol: String
    let label: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.system(.body, weight: .medium))
                .foregroundColor(Color.white.opacity(0.92))
                .frame(width: KaonaTheme.minTouch, height: KaonaTheme.minTouch)
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .kaonaGlass(in: Circle(), interactive: true)
        .accessibilityLabel(label)
    }
}

/// Bouton capsule en verre : icône et libellé.
struct KaonaGlassCapsuleButton: View {
    let symbol: String
    let title: String
    var tint: Color? = nil
    var minHeight: CGFloat = KaonaTheme.minTouch
    var fontSize: CGFloat = 15
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 8) {
                Image(systemName: symbol)
                    .font(.system(size: fontSize - 1, weight: .semibold))
                Text(title)
                    .font(.system(size: fontSize, weight: .semibold))
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
            }
            .foregroundColor(tint ?? Color.white.opacity(0.92))
            .padding(.horizontal, 18)
            .frame(minHeight: minHeight)
            .frame(maxWidth: .infinity)
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .kaonaGlass(in: Capsule(), interactive: true)
    }
}

// MARK: - Pill

extension View {
    /// Petit bouton pilule en verre : même typographie partout (13 pt, une ligne qui se resserre
    /// au besoin plutôt que de déborder). `prominent` le teinte légèrement de l'accent.
    func kaonaPill(prominent: Bool = false) -> some View {
        self
            .font(.system(.footnote, weight: .semibold))
            .lineLimit(1)
            .minimumScaleFactor(0.8)
            .foregroundColor(prominent ? .white : Color.white.opacity(0.86))
            .padding(.horizontal, 14)
            .frame(minHeight: 36)
            .kaonaGlass(in: Capsule(), tint: prominent ? KaonaTheme.accent : nil, interactive: true)
    }
}
