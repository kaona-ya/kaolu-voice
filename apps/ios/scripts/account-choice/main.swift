// Behaviour of the account choice, on the real Shared/KaonaIdClient.swift. Run by ../test-account-choice.sh.
import Foundation

typealias Account = KaonaNetworkGate
let client = KaonaIdClient.shared
var notes: [KaonaNoteEntry] = []
var history: [KaonaHistoryEntry] = []
var words: [KaonaDictEntry] = []
var sendError: Error?
var failures = 0

func check(_ ok: Bool, _ what: String) {
    if !ok { failures += 1 }
    print(ok ? "  ok    \(what)" : "  FAIL  \(what)")
}

func now() -> Int64 { Int64(Date().timeIntervalSince1970 * 1000) }
func pause() async { try? await Task.sleep(nanoseconds: 15_000_000) }
func sent(_ kinds: String...) -> [[String: Any]] { Account.received.filter { kinds.contains($0["kind"] as! String) } }
func row(_ kind: String, _ id: String) -> Account.Row? { Account.rows["\(kind):\(KaonaIdClient.keyId(id))"] }

/// What the app does after a change in a note.
func edit(_ id: String, _ content: String, updatedAt: String? = nil) {
    notes.removeAll { $0.id == id }
    notes.append(KaonaNoteEntry(id: id, title: "Note", content: content, updatedAt: updatedAt ?? iso(now()), timestampMs: now()))
    var data: [String: Any] = ["id": id, "title": "Note", "content": content]
    data["updated_at"] = updatedAt
    client.enqueueMutation(kind: "note", naturalKey: id, dataDict: data, deleted: false)
}

func iso(_ ms: Int64) -> String { ISO8601DateFormatter().string(from: Date(timeIntervalSince1970: Double(ms) / 1000)) }

/// What the app does after a change in the dictionary.
func word(_ word: String, _ replacement: String) {
    words.removeAll { $0.word == word }
    words.append(KaonaDictEntry(word: word, replacement: replacement))
    client.enqueueMutation(kind: "dictionary", naturalKey: word, dataDict: ["word": word, "replacement": replacement], deleted: false)
}

func deleteNote(_ id: String) {
    notes.removeAll { $0.id == id }
    client.enqueueMutation(kind: "note", naturalKey: id, dataDict: nil, deleted: true)
}

func sync(keyboard: Bool = false) async {
    let before = notes
    let out = try! await client.syncNow(
        currentDictionary: words, currentSnippets: [], currentHistory: history, currentNotes: notes, useKeyboardCursor: keyboard
    )
    words = out.dictionary
    sendError = out.sendError
    notes = KaonaIdClient.withLiveChanges(out.notes, from: before, live: notes)
    history = out.history
}

let meetings = KaonaConferenceManager.shared

@MainActor
func scenario(_ name: String, _ run: () async -> Void) async {
    print(name)
    KaonaSharedConfig.keychain = [:]
    KaonaSharedConfig.sharedDefaults.removePersistentDomain(forName: "kaona.account-choice.test")
    KaonaMemoryEngine.shared.ids = []
    Account.reset()
    notes = []
    history = []
    words = []
    meetings.conferences = []
    _ = try! await client.verifyMagicCode(email: "camille@example.com", code: "123456")
    await run()
}

await scenario("Before an answer") {
    Account.put("note", KaonaIdClient.keyId("far"), ["id": "far", "title": "Far", "content": "from elsewhere"], at: now())
    Account.put("conference", KaonaIdClient.keyId("far-m"), ["id": "far-m", "title": "Far", "full_transcript": "Hi"], at: now())
    client.enqueueMutation(kind: "dictionary", naturalKey: "kaona", dataDict: ["word": "Kaona"], deleted: false)
    edit("n1", "oat milk")
    meetings.edit("m1", title: "Weekly")
    check(client.currentStatus.asksMeetingsNotes, "the question is open")
    check(!client.currentStatus.syncsMeetingsNotes, "the sync of meetings and notes is off")
    await sync()
    await sync(keyboard: true)
    check(sent("dictionary").count == 1, "the dictionary goes to the account")
    check(sent("note", "conference").isEmpty, "no meeting, no note goes to the account")
    check(notes.map(\.id) == ["n1"] && meetings.conferences.map(\.id) == ["m1"], "those of the account are not taken")
    check(KaonaMemoryEngine.shared.ids.isEmpty, "nor kept in the memory of the phone")
    Account.isStrictMode = true
    check(!client.currentStatus.asksMeetingsNotes, "nothing is asked in strict no-network mode")
    Account.isStrictMode = false
}

await scenario("A queue left by an earlier version") {
    let old = [
        KaonaPendingCloudMutation(kind: "note", itemId: "a", jsonPayload: "{\"content\":\"x\"}", deleted: false),
        KaonaPendingCloudMutation(kind: "conference", itemId: "b", jsonPayload: nil, deleted: true),
        KaonaPendingCloudMutation(kind: "voiceprint", itemId: "c", jsonPayload: "{\"f0_hz\":120}", deleted: false),
        KaonaPendingCloudMutation(kind: "snippet", itemId: "d", jsonPayload: "{\"trigger_phrase\":\"x\"}", deleted: false),
    ]
    KaonaSharedConfig.keychain["kaona_id_pending_mutations"] = try! JSONEncoder().encode(old)
    await sync()
    check(Account.received.map { $0["kind"] as! String } == ["snippet"], "only what goes with the account is sent")
}

await scenario("Yes") {
    Account.put("note", KaonaIdClient.keyId("far"), ["id": "far", "title": "Far", "content": "from elsewhere"], at: now())
    Account.put("conference", KaonaIdClient.keyId("far-m"), ["id": "far-m", "title": "Far", "full_transcript": "Hi"], at: now())
    edit("n1", "oat milk")
    meetings.edit("m1", title: "Weekly")
    await sync()
    client.answerMeetingsNotes(true)
    check(client.currentStatus.syncsMeetingsNotes && !client.currentStatus.asksMeetingsNotes, "the answer is kept")
    await sync()
    check(row("note", "n1") != nil && row("conference", "m1") != nil, "what was kept here goes to the account")
    check(Set(notes.map(\.id)) == ["n1", "far"], "the notes of the account arrive")
    check(Set(meetings.conferences.map(\.id)) == ["m1", "far-m"], "the meetings of the account arrive")
    let before = Account.received.count
    await sync()
    check(Account.received.count == before, "nothing is sent twice")
    edit("n1", "oat milk, bread")
    await sync()
    check(row("note", "n1")?.data?["content"] as? String == "oat milk, bread", "a later change is sent")
    await pause()
    deleteNote("n1")
    await sync()
    check(row("note", "n1")?.deleted == true, "a deletion made while on is sent")
}

await scenario("No") {
    edit("n1", "oat milk")
    client.answerMeetingsNotes(false)
    check(!client.currentStatus.asksMeetingsNotes, "the question is not asked again")
    await sync()
    check(sent("note", "conference").isEmpty, "nothing is sent")
}

await scenario("Turned off, then on again") {
    edit("kept", "one")
    edit("gone", "two")
    edit("older", "three")
    meetings.edit("m1", title: "Weekly")
    client.answerMeetingsNotes(true)
    await sync()
    client.answerMeetingsNotes(false)
    let before = Account.received.count
    deleteNote("gone")
    meetings.delete("m1")
    edit("older", "changed here first")
    await pause()
    Account.put("note", KaonaIdClient.keyId("older"), ["id": "older", "title": "Note", "content": "changed elsewhere after"], at: now())
    Account.put("note", KaonaIdClient.keyId("kept"), ["id": "kept", "title": "Note", "content": "changed elsewhere first"], at: now())
    await pause()
    edit("kept", "changed here after")
    await sync()
    check(Account.received.count == before, "off: nothing is sent, not even a deletion")
    check(row("note", "gone")?.deleted == false && row("conference", "m1")?.deleted == false, "off: the account keeps everything")
    client.answerMeetingsNotes(true)
    await sync()
    let content = Dictionary(uniqueKeysWithValues: notes.map { ($0.id, $0.content) })
    check(content["kept"] == "changed here after", "the newer change made here stays")
    check(row("note", "kept")?.data?["content"] as? String == "changed here after", "and reaches the account")
    check(content["older"] == "changed elsewhere after", "an older change made here gives way")
    check(Account.received.allSatisfy { ($0["deleted"] as? Bool) != true }, "a deletion made while off never leaves")
    check(content["gone"] == "two", "what the account kept comes back")
}

/// Another device sends, now, its version of a note and of a meeting.
func elsewhere(_ text: String, updatedAt: String) {
    Account.put("note", KaonaIdClient.keyId("n1"), ["id": "n1", "title": "Note", "content": text, "updated_at": updatedAt], at: now())
    Account.put("conference", KaonaIdClient.keyId("m1"), ["id": "m1", "title": text, "full_transcript": "Hi", "updated_at": updatedAt], at: now())
}

@MainActor
func everywhere(_ text: String, _ what: String) {
    let titles = meetings.conferences.map(\.title)
    check(notes.map(\.content) == [text] && titles == [text], "\(what): on this phone")
    check(row("note", "n1")?.data?["content"] as? String == text && row("conference", "m1")?.data?["title"] as? String == text,
          "\(what): on the account")
}

for (here, there, latest) in [("10", "09", "here"), ("09", "10", "elsewhere")] {
    // With microseconds, as a computer writes them.
    let (hereAt, thereAt) = ("2026-01-05T\(here):00:00Z", "2026-01-05T\(there):00:00.123456+00:00")
    await scenario("Changed at \(here) here and at \(there) elsewhere, sent before the yes of this phone") {
        edit("n1", "here", updatedAt: hereAt)
        meetings.edit("m1", title: "here", updatedAt: hereAt)
        await sync()
        elsewhere("elsewhere", updatedAt: thereAt)
        await pause()
        client.answerMeetingsNotes(true)
        await sync()
        everywhere(latest, "the later change stays")
    }
    await scenario("Changed at \(here) here while offline, and at \(there) elsewhere") {
        client.answerMeetingsNotes(true)
        await sync()
        edit("n1", "here", updatedAt: hereAt)
        meetings.edit("m1", title: "here", updatedAt: hereAt)
        await pause()
        elsewhere("elsewhere", updatedAt: thereAt)
        await sync()
        everywhere(latest, "the later change stays")
    }
    await scenario("All sent again by hand, changed at \(here) here and at \(there) elsewhere") {
        client.answerMeetingsNotes(true)
        meetings.edit("m1", title: "here", updatedAt: hereAt)
        edit("n1", latest, updatedAt: hereAt)
        await sync()
        await pause()
        elsewhere(latest, updatedAt: thereAt)
        Account.put("conference", KaonaIdClient.keyId("m1"), ["id": "m1", "title": "elsewhere", "updated_at": thereAt], at: now() + 1)
        meetings.queueForCloud { _ in true }
        await sync()
        everywhere(latest, "the later change stays")
    }
}

await scenario("A date that cannot be read") {
    client.answerMeetingsNotes(true)
    edit("n1", "here")
    await pause()
    elsewhere("elsewhere", updatedAt: "last tuesday")
    await sync()
    check(notes.map(\.content) == ["elsewhere"], "the time of the sending counts")
}

await scenario("Two changes within the same second, with a sync in between") {
    client.answerMeetingsNotes(true)
    let second = iso(now())
    edit("n1", "first", updatedAt: second)
    meetings.edit("m1", title: "first", updatedAt: second)
    await sync()
    await pause()
    edit("n1", "second", updatedAt: second)
    meetings.edit("m1", title: "second", updatedAt: second)
    await sync()
    everywhere("second", "the later change stays")
}

await scenario("A change made while the previous one is being sent") {
    client.answerMeetingsNotes(true)
    edit("n1", "first", updatedAt: iso(now()))
    meetings.edit("m1", title: "first", updatedAt: iso(now()))
    Account.duringNextWrite = {
        usleep(15_000)
        edit("n1", "second", updatedAt: iso(now()))
        meetings.edit("m1", title: "second", updatedAt: iso(now()))
    }
    await sync()
    check(notes.map(\.content) == ["second"], "the phone shows it at once")
    await sync()
    everywhere("second", "the later change stays")
    let before = Account.received.count
    await sync()
    check(Account.received.count == before, "nothing is sent twice")
}

await scenario("A change made while the account is being read") {
    client.answerMeetingsNotes(true)
    edit("n1", "first", updatedAt: "2026-01-05T09:00:00Z")
    meetings.edit("m1", title: "first", updatedAt: "2026-01-05T09:00:00Z")
    await sync()
    await pause()
    elsewhere("elsewhere", updatedAt: "2026-01-05T10:00:00Z")
    Account.afterNextRead = {
        usleep(15_000)
        edit("n1", "last", updatedAt: iso(now()))
        meetings.edit("m1", title: "last", updatedAt: iso(now()))
    }
    await sync()
    everywhere("last", "the later change stays")
}

await scenario("A note deleted while the account is being read") {
    client.answerMeetingsNotes(true)
    edit("n1", "oat milk")
    await sync()
    await pause()
    Account.afterNextRead = { deleteNote("n1") }
    await sync()
    check(notes.isEmpty && row("note", "n1")?.deleted == true, "it does not come back")
}

await scenario("The paired computer") {
    check(!client.currentStatus.handsHistoryToComputer, "signed in, history off: dictations are not handed to it")
    client.setHistorySync(true)
    check(!client.currentStatus.handsHistoryToComputer, "signed in, history on: they go through the account")
    await client.logout()
    check(client.currentStatus.handsHistoryToComputer, "without an account: they are, as before")
}

await scenario("An answer given during a round") {
    edit("n1", "oat milk")
    meetings.edit("m1", title: "Weekly")
    client.answerMeetingsNotes(true)
    Account.afterNextRead = { client.answerMeetingsNotes(false) }
    await sync()
    check(sent("note", "conference").isEmpty, "a no stops what is not sent yet")
    client.answerMeetingsNotes(true)
    await sync()
    check(row("note", "n1") != nil && row("conference", "m1") != nil, "a later yes sends it")
}

await scenario("More notes on the account than the phone keeps") {
    edit("mine", "written here long ago")
    notes[0].timestampMs = 1
    for i in 0..<160 {
        Account.put("note", KaonaIdClient.keyId("far\(i)"), ["id": "far\(i)", "title": "Far", "content": "x", "timestamp_ms": 1_000 + i], at: now())
    }
    client.answerMeetingsNotes(true)
    await sync()
    check(notes.contains { $0.id == "mine" }, "a note of this phone stays on it")
    check(notes.count == 150, "within the limit of the phone")
}

for minutes in [-90, -5, 0, 5, 90] {
    await scenario("The clock of this phone is \(minutes) minutes off") {
        Account.ahead = Int64(-minutes) * 60_000
        /// Another device, whose clock is right: it dates its change after the version it replaces.
        func other(_ kind: String, _ id: String, _ data: [String: Any]?) {
            let at = max(Account.now(), (row(kind, id)?.at ?? 0) + 1)
            Account.put(kind, KaonaIdClient.keyId(id), data, at: at, deleted: data == nil)
        }
        func theirNote(_ text: String) -> [String: Any] {
            ["id": "n1", "title": "Note", "content": text, "updated_at": iso(Account.now()), "timestamp_ms": 5]
        }
        client.answerMeetingsNotes(true)
        for turn in 1...3 {
            edit("n1", "here \(turn)")
            word("kaona", "here \(turn)")
            await sync()
            check(row("note", "n1")?.data?["content"] as? String == "here \(turn)"
                && row("dictionary", "kaona")?.data?["replacement"] as? String == "here \(turn)", "turn \(turn): the change made here arrives")
            other("note", "n1", theirNote("elsewhere \(turn)"))
            other("dictionary", "kaona", ["word": "kaona", "replacement": "elsewhere \(turn)"])
            await sync()
            check(notes.map(\.content) == ["elsewhere \(turn)"] && words.map(\.replacement) == ["elsewhere \(turn)"],
                  "turn \(turn): the change made elsewhere arrives")
        }
        deleteNote("n1")
        await sync()
        check(row("note", "n1")?.deleted == true, "the deletion made here arrives")
    }
}

for minutes in [-90, -5, 0, 5, 90] {
    await scenario("Two changes in a row here, with a clock \(minutes) minutes off") {
        Account.ahead = Int64(-minutes) * 60_000
        client.answerMeetingsNotes(true)
        for kind in ["note", "dictionary"] {
            Account.put(kind, KaonaIdClient.keyId("far"), ["id": "far", "word": "far", "replacement": "far", "content": "x"], at: Account.now())
        }
        await sync()
        func here(_ text: String) {
            edit("n1", text)
            word("kaona", text)
        }
        func arrived(_ text: String) -> Bool {
            row("note", "n1")?.data?["content"] as? String == text
                && row("dictionary", "kaona")?.data?["replacement"] as? String == text
        }
        here("first")
        await sync()
        await pause()
        here("second")
        await sync()
        check(arrived("second"), "the second one arrives")
        await pause()
        here("third")
        Account.duringNextWrite = {
            usleep(15_000)
            here("fourth")
        }
        await sync()
        await sync()
        check(arrived("fourth") && notes.contains { $0.content == "fourth" }, "and one made while the previous one leaves")
        edit("short", "written, then deleted")
        await sync()
        await pause()
        deleteNote("short")
        await sync()
        await sync()
        check(row("note", "short")?.deleted == true && !notes.contains { $0.id == "short" }, "a note deleted at once does not come back")
    }
}

await scenario("More changes than one request takes") {
    client.answerMeetingsNotes(true)
    for i in 0..<620 { word("word\(i)", "x") }
    await sync()
    check((0..<620).allSatisfy { row("dictionary", "word\($0)") != nil }, "every change arrives")
    check(Account.requests == 2, "in two requests")
}

await scenario("Notes written on the phone for a long time") {
    notes = (0..<700).map { KaonaNoteEntry(id: "n\($0)", title: "Note", content: "x", timestampMs: Int64(700 - $0)) }
    client.answerMeetingsNotes(true)
    Account.refusal = 413
    await sync()
    check(sendError != nil && notes.count == 700, "none leaves the phone while the account refuses them")
    Account.refusal = nil
    await sync()
    check(sendError == nil && (0..<700).allSatisfy { row("note", "n\($0)") != nil }, "all of them reach the account")
    check(notes.count == 150 && notes.first?.id == "n0", "then the phone keeps the latest")
}

await scenario("Notes that stay on this phone") {
    notes = (0..<200).map { KaonaNoteEntry(id: "n\($0)", title: "Note", content: "x", timestampMs: Int64(200 - $0)) }
    client.answerMeetingsNotes(false)
    await sync()
    check(notes.count == 200, "none leaves the list")
}

await scenario("A yes given while a round runs, with more notes than the phone keeps") {
    notes = (0..<200).map { KaonaNoteEntry(id: "n\($0)", title: "Note", content: "x", timestampMs: Int64(200 - $0)) }
    Account.afterNextRead = { client.answerMeetingsNotes(true) }
    await sync()
    check(notes.count == 200, "none leaves the list at the end of this round")
    await sync(keyboard: true)
    check(notes.count == 200, "nor when the keyboard syncs first")
    await sync()
    check((0..<200).allSatisfy { row("note", "n\($0)") != nil }, "all of them reach the account")
    check(notes.count == 150 && notes.first?.id == "n0", "then the phone keeps the latest")
}

await scenario("The account refuses what is sent") {
    client.answerMeetingsNotes(true)
    await sync()
    edit("n1", "oat milk")
    Account.put("dictionary", KaonaIdClient.keyId("kaona"), ["word": "kaona", "replacement": "Kaona"], at: now())
    Account.refusal = 413
    await sync()
    check(sendError != nil, "the error is given")
    check(words.map(\.word) == ["kaona"], "what was read is kept")
    Account.refusal = nil
    await sync()
    check(row("note", "n1") != nil && words.count == 1, "the change leaves at the next round")
}

await scenario("A meeting longer than the account takes") {
    client.answerMeetingsNotes(true)
    client.enqueueMutation(kind: "conference", naturalKey: "long", dataDict: ["title": String(repeating: "x", count: 300_000)], deleted: false)
    edit("n1", "oat milk")
    await sync()
    check(row("note", "n1") != nil && row("conference", "long") == nil, "it does not hold back the rest")
}

await scenario("Dictations made without a connection") {
    client.setHistorySync(true)
    Account.refusal = 503
    for i in 0..<150 {
        history.insert(KaonaHistoryEntry(id: "h\(i)", text: "x", timestampMs: Int64(i)), at: 0)
        if i % 30 == 29 { await sync() }
    }
    Account.refusal = nil
    await sync()
    check(history.count == 100 && (0..<150).allSatisfy { row("history", "h\($0)") != nil }, "every one of them reaches the account")
}

await scenario("What an extension writes") {
    let full = (0..<200).map { KaonaNoteEntry(id: "n\($0)", title: "", content: "x", timestampMs: Int64(200 - $0)) }
    let view = Array(full.prefix(65))
    let shared = KaonaNoteEntry(id: "new", title: "", content: "y", timestampMs: 900)
    let written = KaonaSyncRules.withOlder([shared] + view.filter { $0.id != "n3" }, view: view, full: full)
    check(written.count == 200 && written.first?.id == "new" && written.last?.id == "n199", "the notes it does not see stay")
    check(!written.contains { $0.id == "n3" }, "the one it deletes goes")
}

for kept in [2, 65, 200] {
    await scenario("The keyboard syncs among \(kept) notes while others are written") {
        client.answerMeetingsNotes(true)
        let first = (0..<kept).map { KaonaNoteEntry(id: "n\($0)", title: "", content: "x", timestampMs: Int64(1_000 - $0)) }
        KaonaSharedConfig.fullNotes = first
        Account.put("note", KaonaIdClient.keyId("far"), ["id": "far", "title": "Far", "content": "from elsewhere", "timestamp_ms": 2_000], at: now())
        Account.afterNextRead = {
            // A share adds one; the app deletes one and changes another.
            KaonaSharedConfig.savedNotes = [KaonaNoteEntry(id: "shared", title: "", content: "y", timestampMs: 3_000)] + KaonaSharedConfig.savedNotes
            KaonaSharedConfig.fullNotes.removeAll { $0.id == "n0" }
            KaonaSharedConfig.fullNotes[KaonaSharedConfig.fullNotes.firstIndex { $0.id == "n1" }!].content = "changed"
        }
        _ = await client.syncFromKeyboardExtensionIfStale(minIntervalSeconds: 0)
        let all = KaonaSharedConfig.fullNotes
        check(all.contains { $0.id == "shared" }, "the shared note is there")
        check(all.contains { $0.id == "far" }, "with the one of the account")
        check(!all.contains { $0.id == "n0" }, "the deleted one does not come back")
        check(all.first { $0.id == "n1" }?.content == "changed", "the change stays")
        check(Set(all.map(\.id)).count == kept + 1 && all.count == kept + 1, "every other one is there, once")
    }
}

await scenario("One answer per account") {
    client.answerMeetingsNotes(true)
    await client.logout()
    _ = try! await client.verifyMagicCode(email: "camille@example.com", code: "123456")
    check(client.currentStatus.syncsMeetingsNotes, "the same account keeps its answer")
    _ = try! await client.verifyMagicCode(email: "alex@example.com", code: "123456")
    check(client.currentStatus.asksMeetingsNotes, "another account is asked")
    edit("n1", "oat milk")
    await sync()
    check(sent("note").isEmpty, "and receives nothing before a yes")
}

await scenario("Dictation history") {
    Account.put("history", KaonaIdClient.keyId("far"), ["id": "far", "polished_text": "from elsewhere", "timestamp_ms": 5], at: now())
    history = [KaonaHistoryEntry(id: "h1", text: "one", timestampMs: 1), KaonaHistoryEntry(id: "h2", text: "two", timestampMs: 2)]
    client.answerMeetingsNotes(true)
    await sync()
    client.enqueueMutation(kind: "history", naturalKey: "h0", dataDict: nil, deleted: true)
    await sync(keyboard: true)
    check(sent("history").isEmpty, "off: nothing is sent, whatever the answer about meetings and notes")
    check(history.map(\.id) == ["h2", "h1"], "off: nothing is taken")
    check(!client.currentStatus.syncsHistory, "off until it is turned on")
    client.setHistorySync(true)
    await sync()
    check(row("history", "h1") != nil && row("history", "h2") != nil, "on: the dictations of this phone go to the account")
    check(history.contains { $0.id == "far" }, "on: those of the account arrive")
    client.setHistorySync(false)
    let before = Account.received.count
    client.enqueueMutation(kind: "history", naturalKey: "h1", dataDict: nil, deleted: true)
    history = [KaonaHistoryEntry(id: "h3", text: "three", timestampMs: 9)]
    await sync()
    check(Account.received.count == before && row("history", "h1")?.deleted == false, "off again: nothing leaves, nothing is deleted there")
    client.setHistorySync(true)
    await sync()
    check(row("history", "h3") != nil && history.contains { $0.id == "h1" }, "on again: what was written meanwhile leaves, the rest comes back")
    _ = try! await client.verifyMagicCode(email: "alex@example.com", code: "123456")
    check(!client.currentStatus.syncsHistory, "another account starts with it off")
}

await scenario("Long history") {
    history = (0..<100).map { KaonaHistoryEntry(id: "mine\($0)", text: "x", timestampMs: Int64($0)) }
    for i in 0..<60 {
        Account.put("history", KaonaIdClient.keyId("far\(i)"), ["id": "far\(i)", "polished_text": "y", "timestamp_ms": 1_000 + i], at: now())
    }
    client.setHistorySync(true)
    await sync()
    check(row("history", "mine0") != nil, "a dictation older than those received reaches the account before it leaves the list")
}

await scenario("Voice measurements") {
    client.answerMeetingsNotes(true)
    client.enqueueMutation(kind: "voiceprint", naturalKey: "Camille", dataDict: ["f0_hz": 207.5], deleted: false)
    await sync()
    check(sent("voiceprint").isEmpty, "never sent, whatever the answer")
}

for typed in ["", "typed-here"] {
    await scenario(typed.isEmpty ? "AI keys, none on this phone" : "AI keys, one typed on this phone") {
        KaonaSharedConfig.groqApiKey = typed
        KaonaSharedConfig.geminiApiKey = typed
        client.answerMeetingsNotes(true)
        word("kaona", "Kaona")
        await sync()
        await sync(keyboard: true)
        _ = await client.syncFromKeyboardExtensionIfStale(minIntervalSeconds: 0)
        check(KaonaSharedConfig.groqApiKey == typed && KaonaSharedConfig.geminiApiKey == typed, "those of this phone stay as they are")
        check(!Account.paths.contains { $0.contains("keys") }, "the account is not asked for any")
        check(row("dictionary", "kaona") != nil, "the rest is synced")
        await client.logout()
        check(KaonaSharedConfig.groqApiKey == typed && KaonaSharedConfig.geminiApiKey == typed, "and after a sign-out")
    }
}

await scenario("Administrator tools") {
    let isAdmin = { KaonaSharedConfig.isKaonaAdminSession }
    let asks = { (me: [String: Any], status: Int) async in
        Account.me = me
        Account.meStatus = status
        await client.refreshAdminFlag()
    }
    await asks(["email": "camille@example.com"], 200)
    check(!isAdmin(), "an account that the server doesn't report as administrator doesn't have them")
    await asks(["email": "camille@example.com", "isAdmin": true], 200)
    check(isAdmin(), "one that it does has them")
    await asks([:], 0)
    check(isAdmin(), "without a network, they stay")
    await asks([:], 500)
    check(isAdmin(), "while the server is down, they stay")
    await asks([:], 200)
    check(isAdmin(), "an answer without an account takes nothing away")
    KaonaSharedConfig.isKeychainLocked = true
    await asks(["isAdmin": true], 200)
    KaonaSharedConfig.isKeychainLocked = false
    check(isAdmin(), "while the keychain can't be read, they stay")
    await asks(["email": "camille@example.com", "isAdmin": false], 200)
    check(!isAdmin(), "they go when the server takes them back")
    await asks(["isAdmin": true], 200)
    await asks([:], 401)
    check(!isAdmin() && client.token == nil, "they go when the server refuses the session")
    _ = try! await client.verifyMagicCode(email: "camille@example.com", code: "123456")
    await asks(["isAdmin": true], 200)
    Account.meStatus = 0
    _ = try! await client.verifyMagicCode(email: "alex@example.com", code: "123456")
    check(!isAdmin(), "another account doesn't take over those of the previous one")
    await asks(["isAdmin": true], 200)
    await client.logout()
    check(!isAdmin(), "they go with a sign-out")
}

await scenario("A session the account closed") {
    client.email = nil
    client.token = nil
    check(!client.isSessionEnded, "never signed in: nothing to say")
    _ = try! await client.verifyMagicCode(email: "camille@example.com", code: "123456")
    check(!client.isSessionEnded && !client.currentStatus.sessionEnded, "signed in: nothing to say")
    Account.meStatus = 0
    await client.refreshAdminFlag()
    check(!client.isSessionEnded, "without a network, nothing to say")
    Account.meStatus = 401
    await client.refreshAdminFlag()
    check(client.isSessionEnded && client.currentStatus.sessionEnded, "refused by the server: the app says it")
    check(client.showsSessionEndInKeyboard, "and the keyboard too")
    KaonaSharedConfig.isKeychainLocked = true
    check(!client.isSessionEnded, "while the keychain can't be read, nothing is claimed")
    KaonaSharedConfig.isKeychainLocked = false
    client.closeSessionEndMessage()
    check(!client.showsSessionEndInKeyboard && client.isSessionEnded, "closed in the keyboard, it stays in the app")
    Account.meStatus = 200
    _ = try! await client.verifyMagicCode(email: "camille@example.com", code: "123456")
    check(!client.isSessionEnded, "signed in again: gone")
    Account.meStatus = 401
    await client.refreshAdminFlag()
    check(client.showsSessionEndInKeyboard, "the next closing is said again in the keyboard")
    Account.meStatus = 200
    _ = try! await client.verifyMagicCode(email: "camille@example.com", code: "123456")
    await client.logout()
    check(!client.isSessionEnded, "a sign-out is not a closed session")
}

print("Administrator tools, from what the keychain says")
do {
    let allowed = KaonaAdminAccess.isAllowed
    for known in [true, false] {
        check(allowed(.value("t"), .value("1"), known), "signed in as administrator: shown (known: \(known))")
        check(!allowed(.nothing, .value("1"), known) && !allowed(.value(" "), .value("1"), known), "signed out: hidden (known: \(known))")
        check(!allowed(.value("t"), .nothing, known) && !allowed(.unreadable, .nothing, known), "not an administrator: hidden (known: \(known))")
        check(!allowed(.nothing, .unreadable, known), "signed out, the rest unreadable: hidden (known: \(known))")
        for (token, flag) in [(KaonaStored.unreadable, KaonaStored.unreadable), (.value("t"), .unreadable), (.unreadable, .value("1"))] {
            check(allowed(token, flag, known) == known, "token \(token), flag \(flag): as before (known: \(known))")
        }
    }
}

print(failures == 0 ? "\nAll checks passed." : "\n\(failures) check(s) failed.")
exit(failures == 0 ? 0 : 1)
