import Foundation

/// What becomes of a dictation, from the field it was made for and the field in front. What was said in a
/// password field is written there or nowhere. What was said elsewhere is never written in a password field:
/// it waits for an ordinary one. Same table as `KaonaDictationRule.kt` on Android.
enum KaonaDictationRule {
    enum State: CaseIterable {
        case underWay
        /// It waits for « Send again », which is pressed in the field in front.
        case kept
        /// Stop was pressed: its words are coming.
        case stopped
    }

    enum Next { case goOn, write, keep, forget }

    /// What the main button does.
    enum Button { case stop, sendAgain, dictate }

    /// `madeInPassword`: said in a password field, or maybe. `sameField`: the field it was made for is still in
    /// front, for certain. `inPassword`: the field in front is a password field.
    static func next(_ state: State, madeInPassword: Bool, sameField: Bool, inPassword: Bool) -> Next {
        if madeInPassword && (state == .kept || !sameField || !inPassword) { return .forget }
        if !madeInPassword && inPassword { return .keep }
        if state == .kept { return .write }
        if !sameField { return .keep }
        return state == .stopped ? .write : .goOn
    }

    /// `underWay`: a dictation is under way, `isPrivate` or not. `waits`: another one waits for « Send again ».
    static func button(underWay: Bool, isPrivate: Bool, waits: Bool, inPassword: Bool) -> Button {
        if underWay && next(.underWay, madeInPassword: isPrivate, sameField: true, inPassword: inPassword) == .goOn {
            return .stop
        }
        if waits && next(.kept, madeInPassword: false, sameField: true, inPassword: inPassword) == .write {
            return .sendAgain
        }
        return .dictate
    }
}

/// A field as iOS describes it to the keyboard.
struct KaonaDictatedField: Equatable {
    enum Place {
        case app
        /// All the fields of a web page share one identifier, and iOS doesn't tell the keyboard when the person goes
        /// from one to another.
        case web
        /// Before iOS 27, which says it.
        case unknown
    }

    /// `documentIdentifier`. iOS gives none between two fields, and a new one each time a field of an app takes the
    /// focus or the person comes back from another app. The same field may keep it when the keyboard opens again.
    var id: String?
    /// What the field expects: `textContentType` and `keyboardType`.
    var type: String
    /// The text around the cursor. Empty for a password field.
    var before: String
    var after: String
    var isPassword: Bool
    var place: Place
    /// How many times the keyboard has opened.
    var opening: Int

    init(id: String?, type: String = "", before: String = "", after: String = "", isPassword: Bool = false, place: Place = .app, opening: Int = 0) {
        self.id = id
        self.type = type
        self.before = isPassword ? "" : before
        self.after = isPassword ? "" : after
        self.isPassword = isPassword
        self.place = place
        self.opening = opening
    }

    /// iOS tells no change since `field`. Where its identifier is not enough, the keyboard must have stayed open.
    func isStill(_ field: KaonaDictatedField) -> Bool {
        id != nil && id == field.id && type == field.type && isPassword == field.isPassword
            && (place == .app || opening == field.opening)
    }

    /// The same text around the cursor, `written` included. Only letters and digits count: an app may change the
    /// quotes, the spaces or the capitals. iOS cuts a long text, so what both sides show is compared, which must be
    /// at least a few words, or what `shows` finds of `written`.
    func hasTextAround(before: String, after: String, written: String = "") -> Bool {
        let own = Self.letters(written).count
        return Self.agree(Self.letters(after), Self.letters(self.after), enough: Self.enough)
            && (Self.agree(Self.letters(before + written).reversed(), Self.letters(self.before).reversed(), enough: own == 0 ? Self.enough : own)
                || shows(written)?.hidden.isEmpty == false)
    }

    /// What was written live, as the field shows it now.
    struct Shown: Equatable {
        /// What is just before the cursor.
        let text: String
        /// The beginning, that iOS doesn't show any more.
        let hidden: String
    }

    /// Where `written` stands just before the cursor, or nil. When the person comes back to a field, iOS may show its
    /// last sentence only, its last line, or about 300 characters cut inside a word.
    func shows(_ written: String) -> Shown? {
        let said = Self.letters(written), now = Self.letters(before)
        guard !said.isEmpty, !now.isEmpty else { return nil }
        if now.count >= said.count {
            var start = Self.index(ofLast: said.count, in: before)
            guard now.suffix(said.count) == said[...], said.count >= Self.enough || !Self.isInWord(start, of: before) else { return nil }
            // The space or the quotes that it begins with.
            for sign in written.prefix(while: { Self.letters(String($0)).isEmpty }).reversed() {
                guard start > before.startIndex, before[before.index(before: start)] == sign else { break }
                start = before.index(before: start)
            }
            return Shown(text: String(before[start...]), hidden: "")
        }
        let start = Self.index(ofLast: now.count, in: written)
        guard said.suffix(now.count) == now[...], now.count >= Self.enough || Self.beginsSentence(start, of: written) else { return nil }
        // The word that was cut stays as it is.
        let text = Self.isInWord(start, of: written) ? String(before.drop { !$0.isWhitespace }) : before
        return Shown(text: text, hidden: String(written[..<Self.index(ofLast: Self.letters(text).count, in: written)]))
    }

    var hasLetters: Bool { !Self.letters(before + after).isEmpty }

    /// The space that dictated words need after this text.
    static func separator(after before: String) -> String {
        guard let last = before.last, !last.isWhitespace, !"\n\r([{'’\"/-".contains(last) else { return "" }
        return " "
    }

    /// What « Send again » finds of the live words.
    enum Found: Equatable {
        /// `text` is just before the cursor: all of them, or their beginning. The words that come take its place.
        /// `isTheirs`: the live dictation wrote it, for certain. Otherwise the person may have typed it.
        case here(_ text: String, isTheirs: Bool)
        /// Some are there with other words, or away from the cursor: the person changed them.
        case changed
        case nowhere
    }

    /// Looks for the `live` words. The field may hold their beginning only: the person took the end away, or iOS
    /// ended the keyboard while the app was still listening. `began`: the field when the dictation began, if known.
    func finds(_ live: String, began: KaonaDictatedField?) -> Found {
        let said = Self.letters(live)
        guard !said.isEmpty, place != .web, !isPassword else { return .nowhere }
        if let shown = shows(live) { return Self.hasSigns(shown.text, notIn: live) ? .changed : .here(live, isTheirs: true) }
        let isSame = began.map(isStill) ?? false
        let now = Self.letters(before)
        for count in stride(from: min(said.count, now.count), to: 0, by: -1) where said.prefix(count) == now.suffix(count) {
            let start = Self.index(ofLast: count, in: before)
            guard !Self.isInWord(start, of: before) else { continue }
            let text = String(before[start...])
            if Self.hasSigns(text, notIn: live) { return .changed }
            if let began = began, isSame {
                let rest = Self.letters(began.before) + said.prefix(count)
                if Self.agree(rest.reversed(), now.reversed(), enough: Self.enough),
                   Self.agree(Self.letters(began.after), Self.letters(after), enough: Self.enough) {
                    return .here(text, isTheirs: true)
                }
            } else if count >= Self.enough {
                return .here(text, isTheirs: true)
            } else if Self.words(of: live).contains(where: { Self.letters(String(live[..<$0.end])).count == count }) {
                return .here(text, isTheirs: false)
            } else if Self.words(of: text).count > 1 {
                return .changed
            }
        }
        return holdsSome(of: live, began: began) ? .changed : .nowhere
    }

    /// An emoji, or another sign that is neither a letter, a space nor a stop: the person typed it.
    private static func hasSigns(_ text: String, notIn live: String) -> Bool {
        let signs = { (text: String) in text.filter { !$0.isLetter && !$0.isNumber && !$0.isWhitespace && !$0.isPunctuation }.count }
        return signs(text) > signs(live)
    }

    /// Whether some of the `live` words are in the field. Where the text that was there before is known, any word that
    /// it didn't have counts. Elsewhere the person may use the same words: only a few in a row do, or all of them, or
    /// the first three when the field begins with them.
    private func holdsSome(of live: String, began: KaonaDictatedField?) -> Bool {
        let said = Self.words(of: live).map(\.word)
        // The cursor may stand inside a word.
        let texts = [before + " " + after, before + after].map { Self.words(of: $0).map(\.word) }
        if let began = began, isStill(began) || (began.hasLetters && Self.letters(before).starts(with: Self.letters(began.before))) {
            let old = Self.words(of: began.before + " " + began.after).map(\.word)
            return Set(said).contains { word in texts.contains { $0.filter { $0 == word }.count > old.filter { $0 == word }.count } }
        }
        return texts.contains { Self.holdsRun(of: said, in: $0) || (said.count > 2 && $0.starts(with: said.prefix(3))) }
    }

    private static func holdsRun(of said: [[Character]], in now: [[Character]]) -> Bool {
        var row = Array(repeating: 0, count: now.count + 1)
        for (n, word) in said.enumerated() {
            for i in now.indices.reversed() {
                row[i + 1] = now[i] == word ? row[i] + 1 : 0
                let run = said[...n].suffix(row[i + 1])
                if run.joined().count >= enough || run.count >= 5 || (run.count == said.count && run.count > 2) { return true }
            }
        }
        return false
    }

    /// A few words.
    private static let enough = 24

    private static func agree(_ expected: [Character], _ now: [Character], enough: Int) -> Bool {
        if expected.count == now.count { return expected == now }
        let common = min(expected.count, now.count)
        return common >= enough && expected.prefix(common) == now.prefix(common)
    }

    fileprivate static func words(of text: String) -> [(word: [Character], start: String.Index, end: String.Index)] {
        var words: [(word: [Character], start: String.Index, end: String.Index)] = []
        text.enumerateSubstrings(in: text.startIndex..., options: .byWords) { word, range, _, _ in
            words.append((letters(word ?? ""), range.lowerBound, range.upperBound))
        }
        return words
    }

    fileprivate static func letters(_ text: String) -> [Character] {
        text.folding(options: [.caseInsensitive, .diacriticInsensitive, .widthInsensitive], locale: nil)
            .filter { $0.isLetter || $0.isNumber }
    }

    /// Where the last `count` letters of `text` begin.
    private static func index(ofLast count: Int, in text: String) -> String.Index {
        var left = count
        var index = text.endIndex
        while left > 0, index > text.startIndex {
            index = text.index(before: index)
            left -= letters(String(text[index])).count
        }
        return index
    }

    private static func isInWord(_ index: String.Index, of text: String) -> Bool {
        index > text.startIndex && !letters(String(text[text.index(before: index)])).isEmpty
    }

    private static func beginsSentence(_ index: String.Index, of text: String) -> Bool {
        var begins = false
        text.enumerateSubstrings(in: text.startIndex..., options: [.bySentences, .substringNotRequired]) { _, sentence, _, stop in
            guard sentence.contains(index) else { return }
            begins = letters(String(text[sentence.lowerBound..<index])).isEmpty
            stop = true
        }
        return begins
    }
}

extension KaonaDictatedField.Shown {
    /// What takes the place of `text` when `words` take the place of all that was written live. The beginning that is
    /// hidden stays as it is, so the words that it already says are left out. nil if it says something else: `words`
    /// would be there twice. A sentence that the field shows keeps its capital.
    func ending(of words: String) -> String? {
        let all = KaonaDictatedField.words(of: words)
        let already = KaonaDictatedField.words(of: hidden)
        let start = Self.changes(from: already.map(\.word), to: all.map(\.word))
        let end = Self.changes(from: KaonaDictatedField.words(of: text).map(\.word).reversed(), to: all.map(\.word).reversed())
        var count = 0
        for n in start.indices where start[n] + end[all.count - n] < start[count] + end[all.count - count] { count = n }
        guard start[count] * 2 <= already.count else { return nil }
        var rest = count == 0 ? words[...] : count == all.count ? "" : words[all[count].start...]
        guard !rest.isEmpty else { return "" }
        if count > 0, text.first(where: \.isLetter)?.isUppercase == true { rest = rest.prefix(1).uppercased() + rest.dropFirst() }
        return text.prefix { $0.isWhitespace } + rest.trimmingCharacters(in: .whitespacesAndNewlines)
            + String(text.reversed().prefix { $0.isWhitespace }.reversed())
    }

    /// How many words change from `old` to the first `n` words of `new`, for each `n`.
    private static func changes(from old: [[Character]], to new: [[Character]]) -> [Int] {
        var row = Array(0...new.count)
        for word in old {
            var corner = row[0]
            row[0] += 1
            for n in new.indices {
                let changed = min(corner + (new[n] == word ? 0 : 1), row[n] + 1, row[n + 1] + 1)
                corner = row[n + 1]
                row[n + 1] = changed
            }
        }
        return row
    }
}

/// The dictation of the keyboard, and the field it is for. `KaonaDictationRule` says what becomes of it when the
/// keyboard leaves the field, and when its words come. The app may record it, or the keyboard itself.
///
/// iOS makes a new keyboard controller each time it shows the keyboard: this stays with the process.
final class KaonaFieldDictation {
    /// An app can hide the keyboard and show it again at once: the dictation goes on.
    static let reopensMs = 700

    /// The number of the dictation, given to the app with it and sent back with its words.
    private(set) var number: String?
    /// The dictation was started in a password field.
    private(set) var isPrivate = false
    /// What the live dictation has written in the field so far.
    private(set) var written = ""
    /// Started by the keyboard: it ends when the keyboard closes. Otherwise by the Action button, a shortcut…
    private(set) var isOurs = false
    private(set) var listening = false
    private(set) var wordsAwaited = false
    /// « Send again » was pressed for it: since when it waited.
    private(set) var waitedSince: Date?
    private var heard = ""
    /// The field it is for, as it was then. nil: none is certain, nothing is written.
    private(set) var field: KaonaDictatedField?
    /// What is in the field may have been typed by the person: the words may complete it, not correct it.
    private var onlyCompletes = false
    /// The last one that was written, or taken away with the cross.
    private var ended: String?
    /// The last one that was left before it ended.
    private var left: String?

    /// Dictate was pressed in `field`.
    func begins(_ number: String, in field: KaonaDictatedField) {
        self.number = number
        self.field = field.id == nil ? nil : field
        isPrivate = field.isPassword
        written = ""
        heard = ""
        isOurs = true
        listening = true
        wordsAwaited = false
        waitedSince = nil
        onlyCompletes = false
    }

    /// « Send again » was pressed in `field`, for a dictation that waits. `live`: its live words. `began`: its own field,
    /// if known. Returns the text that its words come after, or nil when nothing can be written here: some of the live
    /// words are there with others that the person typed. Nothing is taken away, and the dictation still waits.
    func sendsAgain(_ number: String, in field: KaonaDictatedField, live: String, began: KaonaDictatedField?, waitedSince date: Date) -> String? {
        var target = field, written = "", isTheirs = true
        switch field.finds(live, began: began) {
        case .changed:
            return nil
        case .nowhere:
            break
        case .here(let text, let certain):
            written = text
            isTheirs = certain
            target.before = field.shows(text).map { $0.hidden.isEmpty ? String(field.before.dropLast($0.text.count)) : "" } ?? field.before
        }
        sendsAgain(number, in: target, written: written, waitedSince: date)
        onlyCompletes = !isTheirs
        return target.before
    }

    /// « Send again » was pressed in `field`. `written`: what its live words left just before the cursor.
    func sendsAgain(_ number: String, in field: KaonaDictatedField, written: String, waitedSince date: Date) {
        begins(number, in: field)
        stops()
        self.written = written
        waitedSince = date
    }

    /// The app makes a dictation that this keyboard did not start, or not in this field: it opened the app, which
    /// came back here (`left`: the field as it was, seen under another identifier now). `hereBefore`: the field in
    /// front was already there when the dictation began.
    func meets(_ number: String, in now: KaonaDictatedField, left: KaonaDictatedField?, hereBefore: Bool) {
        guard number != self.number, number != ended, number != self.left else { return }
        let certain: Bool
        if let left = left {
            certain = now.place == .app && !left.isPassword && left.hasLetters && now.hasTextAround(before: left.before, after: left.after)
        } else {
            certain = hereBefore
        }
        begins(number, in: now)
        isOurs = left != nil
        isPrivate = left?.isPassword ?? now.isPassword
        if !certain { field = nil }
    }

    /// The field in front is the one of the dictation, with nothing changed around the cursor since. In a web page,
    /// the person may still have gone to another field that looks the same.
    func isFor(_ now: KaonaDictatedField) -> Bool {
        guard let field = field, now.isStill(field) else { return false }
        return field.isPassword || now.hasTextAround(before: field.before, after: field.after, written: written)
    }

    /// The live `words` may take the place of those of the field in front. Not in a web page: correcting them takes
    /// letters away, maybe in another field. There, they are written once, at the end. So are they when they correct
    /// some that iOS hides.
    func writesLive(_ words: String = "", in now: KaonaDictatedField) -> Bool {
        now.place != .web && isFor(now) && words.hasPrefix(now.shows(written)?.hidden ?? "")
    }

    /// The live words so far, whether or not the field takes them.
    func hears(_ words: String) {
        heard = words
    }

    /// Whether the final `words` take the place of the live ones. `fromApp`: they may be something else than what was
    /// said, an answer or a summary, and they are in its history. Those of the keyboard's microphone are nowhere else.
    /// Nothing is heard live when a dictation is sent again: its words are taken.
    func takes(_ words: String, fromApp: Bool) -> Bool {
        !fromApp || !Self.isRewrite(of: heard, words)
    }

    /// Whether `words` can take the place of the live ones in the field in front. Not when iOS hides the beginning of
    /// these and it says something else, nor when the person may have typed what `words` would correct: they wait for
    /// another field, or for this one to show all of it.
    func fits(_ words: String, in now: KaonaDictatedField) -> Bool {
        guard let shown = now.shows(written) else { return true }
        guard let ending = shown.ending(of: words) else { return false }
        return !onlyCompletes || KaonaDictatedField.letters(ending).starts(with: KaonaDictatedField.letters(shown.text))
    }

    /// What leaves the field in front, just before the cursor, when `words` take the place of the live ones, and what
    /// is written there. Only what the field shows is taken away, and nothing when `words` don't fit there.
    func replaces(by words: String, in now: KaonaDictatedField) -> (old: String, new: String) {
        guard let shown = now.shows(written) else { return (written, words) }
        return (shown.text, shown.ending(of: words) ?? shown.text)
    }

    /// What leaves the field in front when the live words are taken back: all of them, or nothing.
    func takesBack(in now: KaonaDictatedField) -> String {
        guard let shown = now.shows(written) else { return written }
        return shown.hidden.isEmpty ? shown.text : ""
    }

    private static func isRewrite(of live: String, _ words: String) -> Bool {
        let tokens = { (text: String) in
            text.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil)
                .components(separatedBy: CharacterSet.alphanumerics.inverted)
                .filter { !$0.isEmpty }
        }
        let said = tokens(live), now = tokens(words)
        guard said.count >= 4 else { return false }
        if now.count <= 2 { return true }
        if said.count >= 6 && Double(now.count) < Double(said.count) * 0.45 { return true }
        if Double(now.count) > Double(said.count) * 1.85 { return true }
        let known = Set(now)
        return Double(said.filter { known.contains($0) }.count) / Double(said.count) < 0.52
    }

    /// The live dictation wrote in the field: `written` is all of it.
    func writes(_ written: String) {
        self.written = written
    }

    /// The person typed in the field with this keyboard, or what was dictated so far is now part of its text.
    func goesOn(in now: KaonaDictatedField) {
        field = now
        written = ""
        heard = ""
    }

    /// Stop was pressed.
    func stops() {
        listening = false
        wordsAwaited = true
    }

    /// A change of field may end this dictation. Without it, `sees` has nothing to say.
    var watchesField: Bool { listening || (wordsAwaited && isPrivate) }

    /// The field in front may have changed. A dictation that is not the keyboard's goes on, but for a password field.
    func sees(_ now: KaonaDictatedField) -> KaonaDictationRule.Next {
        guard now.id != nil, watchesField else { return .goOn }
        if let field = field, now.isStill(field) { return .goOn }
        let next: KaonaDictationRule.Next
        if isOurs || isPrivate {
            // Not certain from the start: it goes on, and its words will wait.
            if field == nil && !isPrivate && !now.isPassword { return .goOn }
            next = KaonaDictationRule.next(listening ? .underWay : .stopped, madeInPassword: isPrivate, sameField: false, inPassword: now.isPassword)
        } else {
            field = nil
            next = KaonaDictationRule.next(.underWay, madeInPassword: false, sameField: true, inPassword: now.isPassword)
        }
        if next != .goOn { forget() }
        return next
    }

    /// The keyboard closes. How long the microphone still waits for it to open again in the same field, or nil
    /// without a dictation of its own under way. A private one does not wait.
    func closes() -> Int? {
        guard listening, isOurs else { return nil }
        return isPrivate ? 0 : Self.reopensMs
    }

    /// The keyboard opens again: whether it is in time, in the field of the dictation under way.
    func opensAgain(in now: KaonaDictatedField) -> Bool {
        guard listening, isOurs, let field = field else { return false }
        return now.isStill(field)
    }

    /// The words of the dictation `number` are there. `kept`: they are the ones that « Send again » writes now.
    /// `isPrivate`: the app says that they were said in a password field. nil or another number: words of a dictation
    /// that the keyboard doesn't know. `goOn`: it already ended, nothing is left to do with them.
    func wordsCome(_ number: String?, _ state: KaonaDictationRule.State, isPrivate: Bool, in now: KaonaDictatedField) -> KaonaDictationRule.Next {
        if number != nil && number == ended { return .goOn }
        let known = number != nil && number == self.number
        return KaonaDictationRule.next(
            state,
            madeInPassword: isPrivate || (known && self.isPrivate),
            sameField: known && isFor(now),
            inPassword: now.isPassword
        )
    }

    /// It was written, or taken away with the cross, or the app ended it with its live words only: its words are not
    /// expected any more.
    func ends() {
        ended = number ?? ended
        forget()
    }

    /// Nothing is expected here. Its words, if some still come, are those of an unknown dictation.
    func forget() {
        left = number ?? left
        number = nil
        field = nil
        isPrivate = false
        written = ""
        heard = ""
        isOurs = false
        listening = false
        wordsAwaited = false
        waitedSince = nil
    }
}

/// iOS can end the app without a word, even while it listens: nobody then says that its dictation is over.
enum KaonaDictatingApp {
    /// The app did not answer the keyboard: whether nothing more is expected of it. `silence`: the seconds since its
    /// last sign of life, one every three seconds during a dictation. `isRefused`: nothing is at its address, it is not
    /// only busy. `sinceAction`: the seconds since a button was pressed, which it may still answer.
    static func isGone(silence: TimeInterval, isRefused: Bool, sinceAction: TimeInterval) -> Bool {
        sinceAction >= 2 && silence >= (isRefused ? 7 : 12)
    }
}

/// The dictation that waits for « Send again »: its field was left, or a password field was in front when its words
/// came, or no engine received it. Its sound, or its words. One at a time, never a private one. It stays until the
/// person sends it again or takes it away, for one day. The sound is in memory only.
final class KaonaKeptDictation<Sound> {
    struct Dictation {
        /// The order of the dictations.
        let number: Int
        /// nil when all its words are already known.
        let sound: Sound?
        /// The words, or what was heard live with the sound.
        let words: String
        /// What the live dictation left in its field, or what the app heard live.
        let written: String
        /// Its field, as it was when the dictation began. Not known when the process started since.
        var began: KaonaDictatedField?
        /// Since when it waits.
        let since: Date
    }

    /// Told each time a dictation begins or stops to wait.
    var onChange: () -> Void = {}
    /// Told of the words that wait, or nil when none do any more.
    var save: (KaonaKeptWordsFile.Words?) -> Void = { _ in }

    private(set) var kept: Dictation? {
        didSet {
            save(kept.flatMap { $0.words.isEmpty ? nil : .init(words: $0.words, written: $0.written, date: $0.since) })
            if (oldValue == nil) != (kept == nil) { onChange() }
        }
    }

    var waits: Bool { kept != nil }

    /// No ordinary dictation begins while another one waits.
    func refuses(isPrivate: Bool) -> Bool { !isPrivate && waits }

    /// The keyboard opens, maybe in a new process: the `saved` words wait again, and what waited for a day goes.
    func opens(_ number: Int, saved: () -> KaonaKeptWordsFile.Words?, at now: Date = Date()) {
        if let kept = kept, !KaonaKeptWordsFile.lasts(since: kept.since, at: now) { self.kept = nil }
        guard kept == nil, let last = saved() else { return }
        keepWords(number, last.words, written: last.written, since: last.date)
    }

    /// Returns false when a more recent one already waits: it stays. `since`: when it first began to wait.
    @discardableResult
    func keepSound(_ number: Int, _ sound: Sound, heard: String = "", written: String, began: KaonaDictatedField? = nil, since: Date? = nil) -> Bool {
        if let kept = kept, kept.number > number { return false }
        kept = Dictation(number: number, sound: sound, words: heard, written: written, began: began, since: since ?? Date())
        return true
    }

    /// These words are nowhere else.
    func keepWords(_ number: Int, _ words: String, written: String, began: KaonaDictatedField? = nil, since: Date? = nil) {
        guard !words.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
        if let kept = kept, kept.number > number { return }
        kept = Dictation(number: number, sound: nil, words: words, written: written, began: began, since: since ?? Date())
    }

    /// Already in the history, but its field did not take the words. Another one that waits may be nowhere else: it
    /// stays.
    func keepWritten(_ number: Int, _ words: String, written: String, began: KaonaDictatedField? = nil, since: Date? = nil) {
        if !waits { keepWords(number, words, written: written, began: began, since: since) }
    }

    func take() -> Dictation? {
        defer { kept = nil }
        return kept
    }

    func forget() { kept = nil }
}

/// The words that wait, in a file of the keyboard: iOS ends its process when it wants to. For one day, on this device
/// only, unreadable while it is locked.
struct KaonaKeptWordsFile {
    let url: URL

    struct Words: Codable, Equatable {
        let words: String
        /// What the live dictation left in its field, or what the app heard live.
        let written: String
        /// Since when they wait.
        let date: Date
    }

    static func lasts(since date: Date, at now: Date) -> Bool {
        (0..<86_400).contains(now.timeIntervalSince(date))
    }

    func save(_ kept: Words?) {
        guard let kept = kept, let data = try? JSONEncoder().encode(kept) else {
            try? FileManager.default.removeItem(at: url)
            return
        }
        try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? data.write(to: url, options: [.atomic, .completeFileProtection])
        var file = url
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? file.setResourceValues(values)
    }

    func read(at now: Date = Date()) -> Words? {
        guard let data = try? Data(contentsOf: url) else { return nil }
        guard let kept = try? JSONDecoder().decode(Words.self, from: data), Self.lasts(since: kept.date, at: now) else {
            save(nil)
            return nil
        }
        return kept
    }
}
