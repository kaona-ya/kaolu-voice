// From the microphone to the silent sound, on the real KaonaSpeechApp/KaonaSoundHandover.swift, with a stand-in for
// the sound of iOS. Run by ../test-sound-handover.sh.
import Foundation

struct Refused: Error {}

/// A phone where iOS gives the sound to an app off the screen only while it has some.
@MainActor
final class Phone {
    var isOnScreen = false
    var microphone = true
    var silence = false
    /// The app holds the sound.
    var isActive = true
    /// iOS refuses another kind of sound to an app off the screen.
    var refusesKinds = false
    /// The change of kind stops what plays.
    var kindStopsSilence = false
    var canPlayBesideMicrophone = true
    var isForPlaying = false
    var wasSilent = false
    var activations = 0
    var refusals: [String] = []

    var hasSound: Bool { microphone || silence }
    /// iOS takes the sound back from an app off the screen as soon as it makes none.
    func settle() {
        if !hasSound { wasSilent = true; if !isOnScreen { isActive = false } }
    }

    func handOver() -> Bool {
        KaonaSoundHandover(
            isMicrophoneOn: { self.microphone },
            stopMicrophone: { self.microphone = false; self.settle() },
            startSilence: {
                if self.microphone && !self.canPlayBesideMicrophone { throw Refused() }
                guard self.silence || self.isActive else { throw Refused() }
                self.silence = true
            },
            isSilencePlaying: { self.silence },
            setForPlaying: {
                if self.refusesKinds && !self.isOnScreen { throw Refused() }
                self.isForPlaying = true
                if self.kindStopsSilence { self.silence = false }
            },
            activate: {
                self.activations += 1
                guard self.isOnScreen || self.hasSound else { throw Refused() }
                self.isActive = true
            },
            refused: { what, _ in self.refusals.append("\(what)") }
        ).run()
    }
}

var failures = 0, checks = 0
@MainActor func check(_ ok: Bool, _ what: String) {
    checks += 1
    if !ok { failures += 1; print("FAILED: \(what)") }
}

@MainActor func checkAll() {
    // The microphone has been ready long enough, off the screen: this is where the app fell asleep.
    var phone = Phone()
    check(phone.handOver(), "off the screen, the silence takes over from the microphone")
    check(!phone.microphone, "the microphone is off")
    check(!phone.wasSilent, "the app is never without a sound")
    check(phone.activations == 0, "the sound is not asked for again")
    check(phone.isForPlaying && phone.refusals.isEmpty, "the sound becomes one for playing, nothing refused")

    phone = Phone()
    phone.refusesKinds = true
    check(phone.handOver() && !phone.microphone && !phone.wasSilent, "refused another kind of sound, the silence still plays")
    check(phone.refusals == ["sound for playing only"], "that refusal is told")

    phone = Phone()
    phone.kindStopsSilence = true
    check(phone.handOver() && !phone.microphone, "stopped by the change of kind, the silence starts again")

    phone = Phone()
    phone.canPlayBesideMicrophone = false
    check(!phone.handOver(), "off the screen, without the silence first, the app is left without a sound and says so")
    check(!phone.microphone, "the microphone goes off all the same")
    check(phone.refusals.contains("silent sound beside the microphone") && phone.refusals.suffix(2) == ["sound", "silent sound"], "each refusal is told")
    phone.isOnScreen = true
    check(phone.handOver() && phone.isActive, "back on the screen, the silence comes back")

    // After the app has read a text aloud, or a call has ended: the microphone was not on.
    phone = Phone()
    phone.microphone = false
    phone.isActive = false
    phone.isOnScreen = true
    check(phone.handOver() && phone.activations == 1, "without a microphone, on the screen, the sound is asked for")

    phone = Phone()
    phone.microphone = false
    phone.silence = true
    check(phone.handOver() && phone.silence && phone.activations == 0, "a silence that already plays goes on, and nothing is asked for again")
}

MainActor.assumeIsolated { checkAll() }
print(failures == 0 ? "sound handover: \(checks) checks pass" : "\(failures) of \(checks) checks failed")
exit(failures == 0 ? 0 : 1)
