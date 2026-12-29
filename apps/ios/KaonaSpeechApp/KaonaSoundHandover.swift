import Foundation

/// From the microphone to the silent sound that keeps the app awake off the screen.
///
/// iOS may refuse to give the sound to an app off the screen that has none, even to a sound that mixes with the
/// others. So the silent sound starts while the microphone still holds it: the app is never without one.
@MainActor
struct KaonaSoundHandover {
    /// iOS did not start the silent sound, without saying why.
    struct NotStarted: Error {}

    let isMicrophoneOn: @MainActor () -> Bool
    let stopMicrophone: @MainActor () -> Void
    /// Nothing when it already plays; an error when it does not start.
    let startSilence: @MainActor () throws -> Void
    let isSilencePlaying: @MainActor () -> Bool
    /// The kind of sound that suits an app that only plays.
    let setForPlaying: @MainActor () throws -> Void
    /// Asks iOS for the sound.
    let activate: @MainActor () throws -> Void
    let refused: @MainActor (StaticString, Error) -> Void

    /// Whether the silent sound keeps the app awake at the end.
    func run() -> Bool {
        if isMicrophoneOn() { attempt("silent sound beside the microphone", startSilence) }
        let hasSound = isSilencePlaying()
        stopMicrophone()
        // The sound of the microphone suits the silence too: being refused another one changes nothing for it.
        attempt("sound for playing only", setForPlaying)
        // Never asked for again while the app holds it: a refusal could take it away.
        if !hasSound { attempt("sound", activate) }
        // The change of kind may have stopped it.
        if !isSilencePlaying() { attempt("silent sound", startSilence) }
        return isSilencePlaying()
    }

    private func attempt(_ what: StaticString, _ act: @MainActor () throws -> Void) {
        do { try act() } catch { refused(what, error) }
    }
}
