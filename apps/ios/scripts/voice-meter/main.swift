import Foundation

var problems = 0
func check(_ ok: Bool, _ text: String) { if !ok { problems += 1; print("✗ \(text)") } }

func tone(_ amplitude: Float, seconds: Double, rate: Double = 48_000) -> [Float] {
    (0..<Int(seconds * rate)).map { amplitude * Float(sin(Double($0) * 2 * .pi * 220 / rate)) }
}
func hear(_ m: KaonaVoiceMeter, _ s: [Float], block: Int, rate: Double = 48_000) {
    var i = 0
    while i < s.count {
        let part = Array(s[i..<min(s.count, i + block)])
        part.withUnsafeBufferPointer { m.hear($0.baseAddress!, count: $0.count, sampleRate: rate) }
        i += block
    }
}
func readAll(_ m: KaonaVoiceMeter, _ c: inout Int) -> [Float] {
    var out: [Float] = []
    while let v = m.next(&c) { out.append(v) }
    return out
}

let m = KaonaVoiceMeter()
var c = 0
hear(m, tone(0, seconds: 0.1), block: 1024)
check(readAll(m, &c).allSatisfy { $0 == 0 }, "silence has a level")

// The same sound gives the same slices whatever the size of the blocks.
var levels: [[Float]] = []
for block in [256, 1024, 4800] {
    let n = KaonaVoiceMeter()
    var k = 0
    hear(n, tone(0.3, seconds: 0.1), block: block)
    levels.append(readAll(n, &k))
}
check(levels[0].count == 6 && levels[0] == levels[1] && levels[1] == levels[2], "the size of the blocks changes the level")
check(levels[0].allSatisfy { $0 > 0.8 && $0 <= 1 }, "a clear voice does not fill the card")

// A low voice also moves the light, a breath does not.
let low = KaonaVoiceMeter()
var l = 0
hear(low, tone(0.03, seconds: 0.1), block: 2048)
check((readAll(low, &l).last ?? 0) > 0.3, "a low voice is not seen")
hear(low, tone(0.004, seconds: 0.1), block: 2048)
check(readAll(low, &l).allSatisfy { $0 == 0 }, "background noise is shown as a voice")

// Late reader: it jumps closer instead of showing an old voice.
let late = KaonaVoiceMeter()
var d = 0
hear(late, tone(0.3, seconds: 1), block: 2048)
check(readAll(late, &d).count == 6, "a late screen shows an old voice")
check(late.next(&d) == nil, "levels are read twice")
late.reset()
check(late.next(&d) == nil && d == 0, "the previous dictation stays after a reset")
hear(late, tone(0.3, seconds: 0.05), block: 2048)
check(readAll(late, &d).count == 3, "nothing is read after a reset")

// Other sample rates of Bluetooth microphones.
let bt = KaonaVoiceMeter()
var b = 0
hear(bt, tone(0.3, seconds: 0.1, rate: 16_000), block: 320, rate: 16_000)
check(readAll(bt, &b).count == 6, "a 16 kHz microphone does not give 60 slices per second")

print(problems == 0 ? "✓ voice meter" : "\(problems) problem(s)")
exit(problems == 0 ? 0 : 1)
