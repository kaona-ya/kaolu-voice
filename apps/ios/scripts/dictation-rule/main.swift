import Foundation

// The same cases as KaonaDictationRuleTest, KaonaFieldDictationTest and KaonaKeptDictationTest on Android, then what
// only iOS has: identifiers that change, web pages, and the text around the cursor.

var failures = 0
var checks = 0

func check(_ ok: Bool, _ what: String, line: Int = #line) {
    checks += 1
    if !ok {
        failures += 1
        print("line \(line): \(what)")
    }
}

func equal<T: Equatable>(_ expected: T, _ actual: T, _ what: String = "", line: Int = #line) {
    check(expected == actual, "\(what) expected \(expected), got \(actual)", line: line)
}

typealias Rule = KaonaDictationRule
typealias Field = KaonaDictatedField
let both = [false, true]

// MARK: The table

struct Case: Hashable { let state: Rule.State, made: Bool, same: Bool, now: Bool }
func c(_ state: Rule.State, _ made: Bool, _ same: Bool, _ now: Bool) -> Case { Case(state: state, made: made, same: same, now: now) }

let expected: [Case: Rule.Next] = [
    // Said in an ordinary field.
    c(.underWay, false, true, false): .goOn,
    c(.underWay, false, true, true): .keep,
    c(.underWay, false, false, false): .keep,
    c(.underWay, false, false, true): .keep,
    c(.kept, false, true, false): .write,
    c(.kept, false, true, true): .keep,
    c(.kept, false, false, false): .write,
    c(.kept, false, false, true): .keep,
    c(.stopped, false, true, false): .write,
    c(.stopped, false, true, true): .keep,
    c(.stopped, false, false, false): .keep,
    c(.stopped, false, false, true): .keep,
    // Said in a password field.
    c(.underWay, true, true, true): .goOn,
    c(.underWay, true, true, false): .forget,
    c(.underWay, true, false, true): .forget,
    c(.underWay, true, false, false): .forget,
    c(.kept, true, true, true): .forget,
    c(.kept, true, true, false): .forget,
    c(.kept, true, false, true): .forget,
    c(.kept, true, false, false): .forget,
    c(.stopped, true, true, true): .write,
    c(.stopped, true, true, false): .forget,
    c(.stopped, true, false, true): .forget,
    c(.stopped, true, false, false): .forget
]
let cases = Rule.State.allCases.flatMap { s in both.flatMap { m in both.flatMap { f in both.map { c(s, m, f, $0) } } } }
equal(Set(cases), Set(expected.keys), "every combination")
for one in cases {
    let next = Rule.next(one.state, madeInPassword: one.made, sameField: one.same, inPassword: one.now)
    equal(expected[one], next, "\(one)")
    if one.made != one.now { check(next != .write && next != .goOn, "between a password field and another one: \(one)") }
    check(next != (one.made ? .keep : .forget), "a password is never kept, the rest never forgotten: \(one)")
    if !one.same && one.state != .kept { check(next != .write && next != .goOn, "never written elsewhere: \(one)") }
}

func button(_ underWay: Bool, _ isPrivate: Bool, _ waits: Bool, _ inPassword: Bool) -> Rule.Button {
    Rule.button(underWay: underWay, isPrivate: isPrivate, waits: waits, inPassword: inPassword)
}
for waits in both {
    equal(.dictate, button(false, false, waits, true))
    equal(.dictate, button(false, true, waits, true), "a private one ended before")
    equal(.stop, button(true, true, waits, true), "its own dictation")
    equal(.dictate, button(true, false, waits, true), "the one of another field")
    let idle: Rule.Button = waits ? .sendAgain : .dictate
    for isPrivate in both { equal(idle, button(false, isPrivate, waits, false)) }
    equal(.stop, button(true, false, waits, false))
    equal(idle, button(true, true, waits, false), "never stopped to be written here")
}

// MARK: The field of the dictation

let note = Field(id: "note", before: "Bonjour Camille, ", after: "")
let other = Field(id: "other", before: "", after: "")
let code = Field(id: "code", isPassword: true)
let otherCode = Field(id: "otherCode", isPassword: true)
let between = Field(id: nil)

func started(in field: Field, _ number: String = "1") -> KaonaFieldDictation {
    let dictation = KaonaFieldDictation()
    dictation.begins(number, in: field)
    return dictation
}

do { // Leaving the field keeps the dictation under way, and forgets a private one.
    for (from, next) in [(note, Rule.Next.keep), (code, .forget)] {
        for to in [other, otherCode] {
            let dictation = started(in: from)
            equal(.goOn, dictation.sees(from), "still here")
            equal(.goOn, dictation.sees(between), "between two fields")
            equal(next, dictation.sees(to))
            equal(.goOn, dictation.sees(to), "once")
            check(!dictation.listening, "it stopped")
        }
    }
}
do { // Words are written in their field only.
    var dictation = started(in: note)
    dictation.stops()
    equal(.goOn, dictation.sees(note))
    equal(.write, dictation.wordsCome("1", .stopped, isPrivate: false, in: note))
    dictation.stops()
    equal(.goOn, dictation.sees(other), "they are waited for")
    equal(.keep, dictation.wordsCome("1", .stopped, isPrivate: false, in: other))
    equal(.keep, dictation.wordsCome("1", .stopped, isPrivate: false, in: code))
    equal(.keep, dictation.wordsCome("1", .stopped, isPrivate: false, in: between))

    dictation = started(in: code)
    dictation.stops()
    equal(.write, dictation.wordsCome("1", .stopped, isPrivate: true, in: code))
    equal(.forget, dictation.wordsCome("1", .stopped, isPrivate: true, in: otherCode))
    equal(.forget, dictation.sees(otherCode), "its words are still expected")
    equal(.forget, dictation.wordsCome("1", .stopped, isPrivate: true, in: code), "too late")
}
do { // Words of a dictation the keyboard doesn't know, or that ended.
    let dictation = started(in: note)
    for number in [nil, "0"] {
        equal(.keep, dictation.wordsCome(number, .stopped, isPrivate: false, in: note))
        equal(.forget, dictation.wordsCome(number, .stopped, isPrivate: true, in: code))
        equal(.forget, dictation.wordsCome(number, .stopped, isPrivate: true, in: note))
    }
    check(dictation.listening, "the next one is still under way")
    dictation.ends()
    equal(.goOn, dictation.wordsCome("1", .stopped, isPrivate: false, in: note), "taken away with the cross, or already written")
    equal(.keep, dictation.wordsCome("2", .stopped, isPrivate: false, in: note))
    dictation.begins("3", in: note)
    equal(.keep, dictation.sees(other))
    equal(.keep, dictation.wordsCome("3", .stopped, isPrivate: false, in: other), "kept, not taken away")
}
do { // Nothing to keep without a dictation.
    let dictation = KaonaFieldDictation()
    equal(.goOn, dictation.sees(other))
    equal(nil, dictation.closes())
}
do { // A closed keyboard keeps what was said, and forgets a password.
    var dictation = started(in: note)
    equal(KaonaFieldDictation.reopensMs, dictation.closes(), "it may open again at once")
    check(dictation.opensAgain(in: note), "in the same field")
    check(!dictation.opensAgain(in: other), "in another one")
    check(!dictation.opensAgain(in: between), "nowhere yet")
    dictation = started(in: code)
    equal(0, dictation.closes(), "a password does not wait")
    for field in [note, code] {
        dictation = started(in: field)
        dictation.stops()
        equal(nil, dictation.closes(), "closing after Stop changes nothing")
    }
}

// MARK: The text around the cursor

do {
    let dictation = started(in: note)
    dictation.writes("tu viens")
    check(dictation.isFor(Field(id: "note", before: "Bonjour Camille, tu viens")), "what it wrote is there")
    check(dictation.isFor(Field(id: "note", before: "Bonjour\u{00A0}camille , Tu viens ")), "quotes, spaces and capitals")
    check(!dictation.isFor(Field(id: "note", before: "Bonjour Camille, tu ")), "a part was removed")
    check(!dictation.isFor(Field(id: "note")), "the message was sent, the field is empty")
    check(!dictation.isFor(Field(id: "note", before: "Bonjour Noa, tu viens")), "the field now shows another conversation")
    check(!dictation.isFor(Field(id: "note", before: "Bonjour Camille, tu viens", after: "demain")), "the cursor moved")
    dictation.stops()
    equal(.keep, dictation.wordsCome("1", .stopped, isPrivate: false, in: Field(id: "note")))

    dictation.goesOn(in: Field(id: "note", before: "Salut"))
    check(dictation.isFor(Field(id: "note", before: "Salut")), "typed with this keyboard")

    let long = String(repeating: "abcdefghij ", count: 20)
    let cut = started(in: Field(id: "note", before: long, after: long))
    cut.writes("suite")
    check(cut.isFor(Field(id: "note", before: String((long + "suite").suffix(60)), after: String(long.prefix(60)))), "iOS cuts a long text")
    check(cut.isFor(Field(id: "note", before: "suite", after: long)), "what it wrote is still just before the cursor")
    check(!cut.isFor(Field(id: "note", before: "ite", after: long)), "a part of it was removed")
    check(!started(in: Field(id: "note", before: long)).isFor(Field(id: "note", before: "ghij ")), "too little to tell")
    check(started(in: other).isFor(other), "an empty field")
    check(!started(in: between).isFor(between), "no identifier")
    equal("", Field(id: "code", before: "secret", after: "secret", isPassword: true).before + Field(id: "code", after: "secret", isPassword: true).after, "a password is not read")
}

// MARK: The live words, found again

/// What the field holds once `words` are sent again: `all` is its text, `seen` the end that iOS shows.
func sent(_ words: String, in all: String, seen: String, written: String, line: Int = #line) -> String {
    let field = Field(id: "back", before: seen)
    let dictation = KaonaFieldDictation()
    let isThere = field.shows(written) != nil
    dictation.sendsAgain("1", in: Field(id: "back", before: isThere ? "" : seen), written: isThere ? written : "", waitedSince: Date())
    guard isThere else { return all + words }
    check(dictation.isFor(field), "its field, for the words that come later", line: line)
    let change = dictation.replaces(by: words, in: field)
    check(dictation.fits(words, in: field) || change.old == change.new, "words that wait change nothing", line: line)
    check(all.hasSuffix(change.old) && seen.hasSuffix(change.old), "takes away what the field shows, no more: [\(change.old)]", line: line)
    return String(all.dropLast(change.old.count)) + change.new
}

do { // Back in its field, a dictation that waited is there once, whatever iOS shows of it.
    let three = "On part demain. Vers midi. Ça te va ?"
    for seen in [three, "Vers midi. Ça te va ?", "Ça te va ?"] {
        equal(three, sent(three, in: three, seen: seen, written: three), "nothing to change")
    }
    equal("On part demain. Vers midi, ça te va ? Dis-moi.", sent("On part demain. Vers midi, ça te va ? Dis-moi.", in: three, seen: three, written: three), "all of it is shown")
    equal(three + " Dis-moi.", sent(three + " Dis-moi.", in: three, seen: "Ça te va ?", written: three), "the end that was not written live")
    equal("On part demain. Vers midi. Ça te va, Noa ?", sent("On part donc demain, vers midi, ça te va, Noa ?", in: three, seen: "Ça te va ?", written: three), "the beginning is not touched")
    equal("Salut. " + three, sent(three, in: "Salut. " + three, seen: "Ça te va ?", written: three), "what was there before stays")
    equal("Salut, on part demain.", sent(" on part demain.", in: "Salut, on part demain", seen: "Salut, on part demain", written: " on part demain"), "with its space")
    let lines = "Du pain\nDu lait\nDes œufs"
    equal(lines + " frais", sent(lines + " frais", in: lines, seen: "Des œufs", written: lines), "the last line")
    let long = String(repeating: "des mots sans aucun point ", count: 40) + "fin"
    equal(long + " voilà", sent(long + " voilà", in: long, seen: String(long.suffix(300)), written: long), "300 characters, cut inside a word")
    let other = "Wir gehen heute mal. Dann noch weiter. Und da."
    let right = "On y va aujourd'hui, puis on continue plus loin avec les autres."
    equal(other, sent(right, in: other, seen: "Und da.", written: other), "heard in another language: neither twice, nor taken away")
    equal(right, sent(right, in: other, seen: other, written: other), "all of it is shown: it is replaced")
    equal("Salut. " + right, sent(right, in: "Salut. ", seen: "Salut. ", written: other), "in another field")
    for (final, seen, fits) in [(right, "Und da.", false), (right, other, true), (other + " Ja.", "Und da.", true), (right, "", true)] {
        let dictation = KaonaFieldDictation()
        dictation.sendsAgain("1", in: Field(id: "back"), written: other, waitedSince: Date())
        equal(fits, dictation.fits(final, in: Field(id: "back", before: seen)), "[\(seen)] \(final)")
    }
    equal("今日は。元気です。また明日ね。", sent("今日は。元気です。また明日ね。", in: "今日は。元気です。また明日。", seen: "また明日。", written: "今日は。元気です。また明日。"))
}
do { // What only looks like it is left alone.
    let written = "On part demain. Tu viens, dis oui"
    for before in ["", "oui", "Bonjour", "On part demain. Tu viens, dis", written + " merci"] {
        equal(nil, Field(id: "a", before: before).shows(written), "[\(before)]")
    }
    equal(nil, Field(id: "a", before: "canon").shows("Non"), "the end of a word")
    equal(nil, Field(id: "a", before: "Bonjour").shows(""), "nothing was written")
    equal(" non", Field(id: "a", before: "Moi, non").shows(" Non")?.text ?? "")
}
do { // Live words that iOS hides are never taken away.
    let dictation = started(in: note)
    dictation.writes("On part demain. Vers midi. Ça te va ?")
    var cut = Field(id: "note", before: "Ça te va ?")
    check(dictation.isFor(cut) && dictation.writesLive("On part demain. Vers midi. Ça te va, Noa", in: cut), "the end goes on")
    check(!dictation.writesLive("On partait demain. Vers midi. Ça te va", in: cut), "no live correction of what is hidden, the final words only")
    equal("", dictation.takesBack(in: cut), "cancelled: they stay")
    cut.before = "Bonjour Camille, On part demain. Vers midi. Ça te va ?"
    check(dictation.writesLive(in: cut), "all is there")
    equal("On part demain. Vers midi. Ça te va ?", dictation.takesBack(in: cut), "cancelled: they go")
}

do { // The words come one after the other, and the app corrects them on the way.
    let said = "On part demain. Vers midi. Ça te va ? Sinon on part le soir. Dis-moi vite ce que tu préfères"
    let final = said + ", je réserve les billets."
    for (first, end) in [("On part demain", final), ("On par demain", "On par demain. Vers midi. Ça te va ? Sinon on part le soir. Dis-moi vite ce que tu préfères, je réserve les billets.")] {
        for hides in both {
            let dictation = started(in: note)
            var all = note.before, written = ""
            // Where the last sentence begins, for an iOS that shows nothing before it.
            func field() -> Field {
                var last = all.startIndex
                if hides { all.enumerateSubstrings(in: all.startIndex..., options: .bySentences) { _, range, _, _ in last = range.lowerBound } }
                return Field(id: "note", before: String(all[last...]))
            }
            let steps = [first, first + ". Vers midi", first + ". Vers midi. Ça te va", String(said.prefix(60)), said]
            for words in steps {
                dictation.hears(words)
                guard dictation.writesLive(words, in: field()) else { continue }
                let gone = written.count - written.commonPrefix(with: words).count
                check(gone <= field().before.count, "only what the field shows is taken away")
                all = String(all.dropLast(written.count)) + words
                written = words
                dictation.writes(words)
            }
            check(first != "On part demain" || written == said, "all the live words, hides: \(hides)")
            check(dictation.isFor(field()) && dictation.takes(final, fromApp: true), "the final words, hides: \(hides)")
            let change = dictation.replaces(by: final, in: field())
            check(all.hasSuffix(change.old), "")
            equal(note.before + (hides ? end : final), String(all.dropLast(change.old.count)) + change.new, "hides: \(hides)")
        }
    }
}

// MARK: « Send again », in a field that changed

/// What the field holds before the cursor once `final` is sent again, or nil when nothing is written and it still
/// waits. `live`: what the live dictation wrote, or what the app heard. `began`: its field when it began, if known.
func again(_ final: String, in now: Field, live: String, began: Field?, line: Int = #line) -> String? {
    let dictation = KaonaFieldDictation()
    guard let before = dictation.sendsAgain("1", in: now, live: live, began: began, waitedSince: Date()) else {
        check(dictation.number == nil, "nothing begins", line: line)
        return nil
    }
    let final = Field.separator(after: before) + final
    equal(.write, dictation.wordsCome("1", .kept, isPrivate: false, in: now), line: line)
    check(dictation.isFor(now), "its field, for the words that come later", line: line)
    guard !dictation.written.isEmpty else {
        equal(now.before, before, "all of it comes after the text", line: line)
        return now.before + final
    }
    guard dictation.fits(final, in: now) else { return nil }
    let change = dictation.replaces(by: final, in: now)
    check(now.before.hasSuffix(change.old), "takes away what the field shows, no more: [\(change.old)]", line: line)
    return String(now.before.dropLast(change.old.count)) + change.new
}

let live = "on part demain", final = "On part demain vers midi."
do { // The person changed the text while it was written live, and stayed in the field.
    let began = Field(id: "note", before: "Salut Camille, ")
    func now(_ text: String, after: String = "") -> Field { Field(id: "note", before: began.before + text, after: after) }
    let done = began.before + final
    equal(done, again(final, in: now("on part demain"), live: live, began: began), "nothing changed")
    for text in ["on part dem", "on part", "on", "o"] {
        equal(done, again(final, in: now(text), live: live, began: began), "the end was taken away: [\(text)]")
    }
    equal(done, again(final, in: now(""), live: live, began: began), "all of it was")
    equal(done, again(final, in: now("On part demain. "), live: live, began: began)?.trimmingCharacters(in: .whitespaces), "a stop, a space, a capital")
    equal("Prix : 5 € net", again("5 € net", in: Field(id: "note", before: "Prix : 5 €"), live: "5 €", began: Field(id: "note", before: "Prix : ")), "a sign that was dictated")
    for text in ["on part demain matin", "on part demain 🎉", "on part 🎉", "on part mardi", "on part demain on part dem", "nous on part", "on demain"] {
        equal(nil, again(final, in: now(text), live: live, began: began), "typed: [\(text)]")
    }
    equal(nil, again(final, in: now("on ", after: "demain"), live: live, began: began), "the cursor moved")
    equal(nil, again(final, in: now("", after: "on part demain"), live: live, began: began), "the cursor is before it")
    equal(nil, again("Demain matin.", in: now("dem", after: "ain"), live: "demain", began: began), "the cursor is inside the only word")
    equal(began.before + "je te rappelle " + final, again(final, in: now("je te rappelle "), live: live, began: began), "only words of the person")

    equal(began.before + "on part " + final, again(final, in: now("on part "), live: "", began: began), "nothing was written live: the same words are of the person")

    let empty = Field(id: "note")
    equal(final, again(final, in: Field(id: "note", before: "on part dem"), live: live, began: empty), "the field was empty")
    equal(nil, again(final, in: Field(id: "note", before: "on part demain matin"), live: live, began: empty))
    let had = Field(id: "note", before: "On se voit demain ? ")
    equal(had.before + final, again(final, in: Field(id: "note", before: had.before), live: live, began: had), "the text before has the same words")
    equal(had.before + final, again(final, in: Field(id: "note", before: had.before + "on part"), live: live, began: had))
    equal(nil, again(final, in: Field(id: "note", before: had.before + "part demain, ou"), live: live, began: had))
    let long = String(repeating: "des mots sans aucun point ", count: 20)
    equal(String(long.suffix(288)) + "Fin de la phrase.", again("Fin de la phrase.", in: Field(id: "note", before: String(long.suffix(288)) + "fin de la ph"), live: "fin de la phrase", began: Field(id: "note", before: String(long.suffix(300)))), "iOS cuts a long text")
}
do { // The keyboard started again: it only knows what the app heard live, and the field may hold its beginning only.
    let heard = "on part demain vers"
    for before in ["", "Salut Camille, "] {
        for text in ["on part demain vers", "on part demain", "On part", "on"] {
            equal(before + final, again(final, in: Field(id: "new", before: before + text), live: heard, began: nil), "[\(before)\(text)]")
        }
        equal(nil, again(final, in: Field(id: "new", before: before + "on part dem"), live: heard, began: nil), "a word is cut, and nothing says whose it is")
        equal(before + final, again(final, in: Field(id: "new", before: before), live: heard, began: nil), "nothing was written live")
    }
    equal(nil, again(final, in: Field(id: "new", before: "On part demain q"), live: heard, began: nil), "typed after a few words, in a field that was empty")
    equal("On part " + final, again(final, in: Field(id: "new", before: "On part "), live: "on se voit", began: nil), "two words may be of the person")
    equal(nil, again("Un départ demain vers midi.", in: Field(id: "new", before: "Alors on"), live: heard, began: nil), "« on » may be typed: it is not corrected")
    let said = "je voulais te dire que le train de midi est annulé et que je prends le suivant"
    let whole = "Je voulais te dire que le train de midi est annulé, et que je prends le suivant."
    equal("Salut, " + whole, again(whole, in: Field(id: "new", before: "Salut, je voulais te dire que le train de mi"), live: said, began: nil), "a few words: they are its own")
    for text in ["je voulais te dire que le train de demain", "le train de midi est annulé, donc"] {
        equal(nil, again(whole, in: Field(id: "new", before: text), live: said, began: nil), "typed: [\(text)]")
    }
    equal(nil, again(whole, in: Field(id: "new", before: "Salut, ", after: "je voulais te dire que le train"), live: said, began: nil), "the cursor moved")
}
do { // Another field: what the person typed there stays, and all the words come.
    let began = Field(id: "note", before: "Salut Camille, ")
    for text in ["", "Merci ", "On se voit demain, ", "Il faut que tu viennes de ", "Le train part demain à "] {
        equal(text + final, again(final, in: Field(id: "other", before: text), live: live, began: began), "[\(text)]")
        equal(text + final, again(final, in: Field(id: "other", before: text), live: live, began: Field(id: "note")), "[\(text)]")
    }
    equal("Il est temps de demain matin.", again("demain matin.", in: Field(id: "other", before: "Il est temps de "), live: "demain", began: began), "« de » is not the beginning of « demain »")
    equal("Un jambon " + final, again(final, in: Field(id: "other", before: "Un jambon"), live: live, began: began), "the end of « jambon » is not « on »")
    equal(nil, again(final, in: Field(id: "back", before: began.before + "on part mardi"), live: live, began: began), "back in its own field, where the text before is the same")
    let place = Field(id: "page", before: "on part demain", place: .web)
    equal(.nowhere, place.finds(live, began: place), "a web page takes no live words")
    equal(.nowhere, Field(id: "code", before: live, isPassword: true).finds(live, began: began))
}
do { // Whatever the person does, no word that they typed goes away, and none that was dictated is there twice.
    var seed: UInt64 = 95
    func any(_ n: Int) -> Int {
        seed = seed &* 6364136223846793005 &+ 1442695040888963407
        return Int(seed >> 33) % n
    }
    let said = "alors demain matin nous prenons ensemble le premier bateau vers les petites iles du nord".components(separatedBy: " ")
    var written = 0, waited = 0
    for n in 0..<20_000 {
        let start = ["", "Bonjour. ", "Bonjour Camille, comment vas tu depuis notre retour ? "][any(3)]
        let count = 1 + any(said.count - 1), heard = min(said.count, count + any(3))
        let live = said[..<count].joined(separator: " "), final = said.joined(separator: " ")
        var before = start + live, after = "", typed: [String] = []
        for step in 0..<any(4) {
            switch any(4) {
            case 0: before = String(before.dropLast(any(12)))
            case 1:
                typed.append("zz\(step)")
                before += (any(2) == 0 ? " " : "") + "zz\(step) "
            case 2:
                let cut = any(before.count + 1)
                after = String(before.suffix(cut)) + after
                before = String(before.dropLast(cut))
            default: before += " "
            }
        }
        let left = typed.filter(before.contains), right = typed.filter(after.contains)
        let isKnown = any(2) == 0
        let now = Field(id: isKnown ? "note" : "new", before: before, after: after)
        guard let done = again(final, in: now, live: isKnown ? live : said[..<heard].joined(separator: " "), began: isKnown ? Field(id: "note", before: start) : nil) else {
            waited += 1
            continue
        }
        written += 1
        let all = (done + " " + after).components(separatedBy: CharacterSet.alphanumerics.inverted)
        check(left.allSatisfy(done.contains) && right.allSatisfy(after.contains), "\(n): typed words went away: [\(before)|\(after)] -> [\(done)]")
        // Where the field is not certain, a short text that the person changed may only look like it.
        guard isKnown else { continue }
        let twice = said.filter { word in all.filter { $0 == word }.count != 1 }
        check(twice.isEmpty, "\(n): \(twice) not there once: [\(before)|\(after)] -> [\(done)]")
    }
    check(written > 5_000 && waited > 1_000, "both happen: \(written), \(waited)")
}

// MARK: The final words

do { // Those of the keyboard's microphone are nowhere else.
    let live = "je voulais te dire que le train de midi"
    let final = "Je voulais te dire que le train de midi est annulé, donc je prends celui de deux heures et j'arrive vers cinq heures."
    let answer = "Bien sûr, voici une réponse."
    for (words, what) in [(final, "the live words stopped before the end"), ("Ich wollte dir etwas ganz anderes sagen, nämlich das.", "another language"), ("Oui.", "much shorter")] {
        let dictation = started(in: note)
        dictation.hears(live)
        dictation.writes(live)
        check(dictation.takes(words, fromApp: false), what)
        let field = Field(id: "note", before: note.before + live)
        check(dictation.replaces(by: words, in: field) == (live, words), what)
    }
    let dictation = started(in: note)
    dictation.hears(live)
    check(dictation.takes("Je voulais te dire que le train de midi est annulé.", fromApp: true), "the app corrects it")
    check(!dictation.takes(answer, fromApp: true), "the app answers it: its history has it")
    dictation.sendsAgain("2", in: note, written: live, waitedSince: Date())
    check(dictation.takes(final, fromApp: true), "sent again: the live words were only its beginning")
    dictation.begins("3", in: note)
    dictation.hears(live)
    check(!dictation.takes(final, fromApp: true), "the next one")
}
do { // Two dictations in a row, each written once.
    let dictation = started(in: note)
    dictation.writes("on se voit demain")
    dictation.stops()
    let after = Field(id: "note", before: note.before + "On se voit demain.")
    equal(.write, dictation.wordsCome("1", .stopped, isPrivate: false, in: Field(id: "note", before: note.before + "on se voit demain")))
    dictation.ends()
    dictation.begins("2", in: after)
    dictation.stops()
    equal(.goOn, dictation.wordsCome("1", .stopped, isPrivate: false, in: after), "the first one comes again")
    equal(.write, dictation.wordsCome("2", .stopped, isPrivate: false, in: after), "the second one, just after")
    dictation.ends()
    dictation.sendsAgain("3", in: after, written: "", waitedSince: Date())
    equal(.write, dictation.wordsCome("3", .kept, isPrivate: false, in: after), "« Send again », just after")
}

// MARK: Web pages

/// A field of a web page: one identifier for the whole page.
func web(_ before: String = "", type: String = "", after: String = "", isPassword: Bool = false, id: String = "page", opening: Int = 1) -> Field {
    Field(id: id, type: type, before: before, after: after, isPassword: isPassword, place: .web, opening: opening)
}
func words(of dictation: KaonaFieldDictation, in now: Field) -> Rule.Next {
    dictation.stops()
    return dictation.wordsCome("1", .stopped, isPrivate: false, in: now)
}

do { // The keyboard stayed open and iOS tells no change: the words are written, once, at the end.
    let dictation = started(in: web("Bonjour "))
    equal(.goOn, dictation.sees(web("Bonjour ")))
    check(!dictation.writesLive(in: web("Bonjour ")), "a correction could take letters away in another field")
    equal(.write, words(of: dictation, in: web("Bonjour ")))
    check(started(in: note).writesLive(in: note), "a field of an app shows the live words")
    check(!started(in: note).writesLive(in: other), "but no other one")
}
do { // Limit 1: the keyboard closed, or the app changed.
    for (place, reopens) in [(Field.Place.app, true), (.web, false), (.unknown, false)] {
        var field = Field(id: "same", before: "Bonjour ", place: place, opening: 1)
        let dictation = started(in: field)
        equal(KaonaFieldDictation.reopensMs, dictation.closes())
        field.opening = 2
        equal(reopens, dictation.opensAgain(in: field), "\(place)")
        equal(reopens ? .goOn : .keep, dictation.sees(field), "\(place)")

        let stopped = started(in: Field(id: "same", before: "Bonjour ", place: place, opening: 1))
        equal(reopens ? .write : .keep, words(of: stopped, in: field), "the words come after it opened again, \(place)")
    }
    for (place, writes) in [(Field.Place.app, true), (.web, false), (.unknown, false)] {
        let dictation = KaonaFieldDictation()
        let field = Field(id: "new", before: "Bonjour ", place: place, opening: 2)
        dictation.meets("1", in: field, left: Field(id: "gone", before: "Bonjour ", place: place, opening: 1), hereBefore: false)
        equal(writes ? .write : .keep, words(of: dictation, in: field), "back from the app that dictates, \(place)")
    }
}
do { // Limit 2: iOS tells a change.
    let from = web("Bonjour ", type: "name 0")
    let changes = [
        ("identifier", web("Bonjour ", type: "name 0", id: "otherPage")),
        ("type", web("Bonjour ", type: "email 7")),
        ("text", web("Salut ", type: "name 0")),
        ("text after", web("Bonjour ", type: "name 0", after: "Noa"))
    ]
    for (what, now) in changes { equal(.keep, words(of: started(in: from), in: now), "another \(what)") }
    for (what, now) in changes.prefix(2) { equal(.keep, started(in: from).sees(now), "another \(what), while dictating") }
    let typed = Field(id: "note", type: "name 0")
    equal(.keep, started(in: typed).sees(Field(id: "note", type: "email 7")), "in an app too")
}
do { // Limit 3: nothing goes in a field that says it is for a password, even shown.
    let password = web(type: "password 0", isPassword: true)
    equal(.keep, started(in: web()).sees(password))
    equal(.keep, started(in: web()).sees(web(isPassword: true)), "hidden, with nothing else new")
    equal(.forget, started(in: web(isPassword: true)).sees(web()), "shown, with nothing else new")
    equal(.keep, words(of: started(in: web()), in: password))
    equal(.keep, started(in: web()).wordsCome("1", .kept, isPrivate: false, in: password), "« Send again » neither")
    equal(.forget, started(in: password).sees(web()), "and what was said there goes nowhere else")
    let said = started(in: password)
    said.stops()
    equal(.forget, said.wordsCome("1", .stopped, isPrivate: true, in: web()))
    equal(.write, said.wordsCome("1", .stopped, isPrivate: true, in: password), "but in its field")
}

// MARK: Dictations made by the app

do { // The keyboard opened the app, which came back: the identifier is new, only the text can tell.
    let back = Field(id: "new", before: note.before, after: note.after)
    func met(_ now: Field, left: Field?) -> KaonaFieldDictation {
        let dictation = KaonaFieldDictation()
        dictation.meets("7", in: now, left: left, hereBefore: false)
        return dictation
    }
    check(met(back, left: note).isFor(back), "the same text")
    let empty = met(other, left: Field(id: "gone"))
    check(!empty.isFor(other), "two empty fields look the same")
    equal(.goOn, empty.sees(note), "not certain from the start: it goes on")
    equal(KaonaFieldDictation.reopensMs, empty.closes(), "it is still the keyboard's")
    check(!empty.opensAgain(in: other), "")
    empty.stops()
    equal(.keep, empty.wordsCome("7", .stopped, isPrivate: false, in: other))
    check(!met(other, left: note).isFor(other), "another text")
    equal(.forget, met(code, left: Field(id: "gone", isPassword: true)).sees(code), "a password")
    equal(.forget, met(note, left: Field(id: "gone", isPassword: true)).sees(note), "a password, then an ordinary field")
}
do { // The Action button, a shortcut: it goes on when the keyboard closes or changes field.
    let dictation = KaonaFieldDictation()
    dictation.meets("8", in: note, left: nil, hereBefore: true)
    check(dictation.isFor(note), "the keyboard was already in this field")
    equal(nil, dictation.closes())
    equal(.goOn, dictation.sees(other))
    check(!dictation.isFor(other) && !dictation.isFor(note), "no field is certain any more")
    equal(.keep, dictation.sees(code), "it stops when a password field opens")
    dictation.meets("9", in: note, left: nil, hereBefore: false)
    check(!dictation.isFor(note), "it began before the keyboard came here")
    dictation.begins("10", in: note)
    dictation.writes("bonjour")
    dictation.meets("10", in: other, left: nil, hereBefore: true)
    equal("bonjour", dictation.written, "already known")
    equal(.keep, dictation.sees(other))
    dictation.meets("10", in: other, left: nil, hereBefore: true)
    check(!dictation.listening, "just left: the app says it a last time")
    dictation.begins("11", in: note)
    dictation.ends()
    dictation.meets("11", in: note, left: nil, hereBefore: true)
    check(!dictation.listening, "just ended")
}

// MARK: The app ends without a word

do {
    func isGone(_ silence: TimeInterval, refused: Bool, after action: TimeInterval = 60) -> Bool {
        KaonaDictatingApp.isGone(silence: silence, isRefused: refused, sinceAction: action)
    }
    check(isGone(3600, refused: true), "closed for an hour: « Stop » doesn't stay")
    check(!isGone(3.2, refused: true) && !isGone(6.4, refused: true), "it still signs, or missed one sign: only its address is lost")
    check(isGone(7, refused: true), "it closed during the dictation")
    check(!isGone(11, refused: false), "busy with the words")
    check(isGone(12, refused: false), "asleep")
    for refused in both {
        check(!isGone(3600, refused: refused, after: 1.3), "Dictate was just pressed: the keyboard takes over once its request fails")
        check(isGone(3600, refused: refused, after: 2), "Stop was pressed: it doesn't wait without end")
    }
}
do {
    let heard = Field(id: "note", before: "bonjour", after: "")
    func ended() -> KaonaFieldDictation {
        let dictation = started(in: Field(id: "note"))
        dictation.writes("bonjour")
        return dictation
    }
    equal(.write, ended().wordsCome("1", .stopped, isPrivate: false, in: heard), "what was heard stays in its field")
    equal(.keep, ended().wordsCome("1", .stopped, isPrivate: false, in: other), "or waits")
    let dictation = ended()
    dictation.forget()
    check(!dictation.listening && !dictation.wordsAwaited, "the next one can begin")
    equal(.keep, dictation.wordsCome("1", .stopped, isPrivate: false, in: heard), "the app was only asleep: its words are not lost")
}

// MARK: The dictation that waits

do {
    let kept = KaonaKeptDictation<[Int16]>()
    let sound: [Int16] = [1, 2, 3]
    var told: [Bool] = []
    kept.onChange = { [unowned kept] in told.append(kept.waits) }
    check(kept.keepSound(1, sound, written: " bon"), "it waits")
    equal(sound, kept.take()?.sound ?? [])
    check(kept.take() == nil, "sent once")
    kept.onChange = {}
    kept.keepWords(1, "bonjour", written: "bon", began: note)
    equal(note, kept.take()?.began, "its field, to find it again")
    kept.onChange = { [unowned kept] in told.append(kept.waits) }
    equal([true, false], told)

    kept.keepWords(2, "  ", written: "")
    check(!kept.waits, "nothing was said")
    let waiting: [() -> Void] = [
        { kept.keepSound(3, sound, written: "") },
        { kept.keepWords(3, "bonjour", written: "") },
        { kept.keepWritten(3, "bonjour", written: "") }
    ]
    for wait in waiting {
        check(!kept.refuses(isPrivate: false), "")
        wait()
        check(kept.refuses(isPrivate: false), "no ordinary dictation starts while another one waits")
        check(!kept.refuses(isPrivate: true), "a password field dictates")
        kept.forget()
    }

    kept.keepSound(5, sound, written: "")
    kept.keepWritten(6, "bonjour", written: "")
    equal(sound, kept.take()?.sound ?? [], "words already in the history don't take the place of another one")
    kept.keepSound(8, sound, written: "")
    check(!kept.keepSound(7, sound, written: ""), "the most recent one waits")
    kept.keepWords(7, "bonjour", written: "")
    equal(8, kept.take()?.number ?? 0)
}

do { // Its words outlive the process, for one day.
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: folder) }
    let file = KaonaKeptWordsFile(url: folder.appendingPathComponent("kept.json"))
    check(file.read() == nil, "nothing yet")
    let kept = KaonaKeptDictation<[Int16]>()
    kept.save = { file.save($0) }
    kept.keepSound(1, [1, 2, 3], heard: "bonjour", written: "bon")
    check(file.read()?.words == "bonjour" && file.read()?.written == "bon", "what was heard with the sound")
    kept.keepWords(2, "tu viens", written: "")
    check(file.read()?.words == "tu viens" && file.read()?.written == "", "the most recent one")
    for end in [{ _ = kept.take() }, { kept.forget() }] {
        kept.keepWords(3, "demain", written: "")
        check(file.read() != nil, "")
        end()
        check(!FileManager.default.fileExists(atPath: file.url.path), "sent or taken away: the file goes too")
    }
    file.save(.init(words: "hier", written: "", date: Date(timeIntervalSinceNow: -90_000)))
    check(file.read() == nil && !FileManager.default.fileExists(atPath: file.url.path), "too old")

    // The day counts from the dictation, however many times the keyboard starts, or « Send again » fails.
    let said = Date(timeIntervalSinceNow: -23 * 3600), nextDay = Date(timeIntervalSinceNow: 2 * 3600)
    kept.keepWords(4, "à demain", written: "à", since: said)
    for sentAgain in both {
        let next = KaonaKeptDictation<[Int16]>()
        next.save = { file.save($0) }
        next.opens(0, saved: { file.read() })
        check(next.waits, "the keyboard starts again")
        if sentAgain, let again = next.take() {
            check(file.read() == nil, "it was taken")
            next.keepSound(1, [1], heard: again.words, written: again.written, since: again.since)
        }
        equal(23, Int(Date().timeIntervalSince(file.read()?.date ?? Date()) / 3600), "hours, sent again: \(sentAgain)")
    }
    check(file.read(at: nextDay) == nil && !FileManager.default.fileExists(atPath: file.url.path), "the next day")

    // The keyboard may also live for more than a day.
    kept.keepSound(5, [1], heard: "à demain", written: "", since: said)
    kept.opens(5, saved: { file.read() })
    check(kept.waits, "")
    kept.opens(5, saved: { file.read(at: nextDay) }, at: nextDay)
    check(!kept.waits && !FileManager.default.fileExists(atPath: file.url.path), "its sound goes too")
}

print(failures == 0 ? "dictation-rule: \(checks) checks passed" : "dictation-rule: \(failures) of \(checks) checks failed")
exit(failures == 0 ? 0 : 1)
