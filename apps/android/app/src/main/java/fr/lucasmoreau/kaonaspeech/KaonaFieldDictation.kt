package fr.lucasmoreau.kaonaspeech

import fr.lucasmoreau.kaonaspeech.KaonaDictationRule.Next
import fr.lucasmoreau.kaonaspeech.KaonaDictationRule.State

/**
 * The dictation of the keyboard, and the field it is for. [KaonaDictationRule] says what becomes of it when
 * the keyboard leaves the field, and when its words come.
 *
 * Pure Kotlin: the JVM tests run it.
 */
class KaonaFieldDictation {

    /** A field as Android describes it to the keyboard. [id]: positive when the app gave it one. */
    data class Field(val app: String, val id: Int, val type: Int) {

        /**
         * One view may show several fields: a web page, or an app that draws its own. Android then restarts
         * the same view when another field is touched, or none ([type] 0). A web page has its own kinds of
         * text, and a flag that phone and number fields have nowhere else.
         */
        val sharesItsView: Boolean
            get() = id <= 0 || type == 0 || isInAPage

        private val isInAPage: Boolean
            get() = if (type and TYPE_CLASS == TEXT) type and TYPE_VARIATION in WEB_TEXTS else type and WEB_FLAG != 0

        /** The same field, whose app may have changed the options: capitals, suggestions… Never known in a page. */
        fun mayBe(other: Field): Boolean =
            type != 0 && !isInAPage && copy(type = type and KIND) == other.copy(type = other.type and KIND)
    }

    companion object {
        /** An app can hide the keyboard and show it again at once: the dictation goes on. */
        const val REOPENS_MS = 700L

        /** When the screen turns, the app is built again and its field comes back later. */
        const val REBUILT_MS = 4000L

        /** An app that puts the text in form, or changes the options of its field, restarts it after a key. */
        const val ANSWERS_MS = 500L

        // The values of android.text.InputType.
        private const val TYPE_CLASS = 0xf
        private const val TYPE_VARIATION = 0xff0
        private const val KIND = TYPE_CLASS or TYPE_VARIATION
        private const val TEXT = 0x1
        private val WEB_TEXTS = setOf(0xa0, 0xd0, 0xe0)
        private const val WEB_FLAG = 0x4000

        /**
         * Whether what is in front takes text. [ownConnection]: Android gives the keyboard a connection to it.
         * What is not a field has none: the keyboard then only reaches the window. A terminal has one, and gives
         * no [type]: it counts while the keyboard is [shown].
         */
        fun takesText(ownConnection: Boolean, shown: Boolean, type: Int): Boolean =
            ownConnection && (shown || type != 0)
    }

    /** The dictation started in a password field. */
    var isPrivate: Boolean = false
        private set
    private var field = 0
    private var at: Field? = null
    private var inPasswordField = false
    private var rebuiltUntil = 0L
    private var answersUntil = 0L
    private var listening = false
    private var wordsAwaited = false
    private var privateWordsAwaited = false

    /**
     * The keyboard starts in a field. Returns whether it is another one. [restarting]: Android says it is the
     * same view. It is another field all the same when the view shows several, when what Android says of it
     * changes, when it becomes a password field or stops being one, and while a private dictation is under way.
     * Just after the keyboard wrote there, it is the app that answers. After the screen turned, the same field
     * comes back once: as if it was new, or as a restart of the view it shares.
     */
    fun entersField(restarting: Boolean, isPassword: Boolean, to: Field, now: Long): Boolean {
        val busy = (listening && isPrivate) || privateWordsAwaited
        val comesBack = mayComeBack(now) && to == at && restarting == to.sharesItsView
        val answers = now < answersUntil && at?.let { to.mayBe(it) } == true
        val restarts = restarting && (answers || (to == at && !to.sharesItsView))
        val same = (comesBack || restarts) && !busy && isPassword == inPasswordField
        if (!restarting || to.sharesItsView) rebuiltUntil = 0L
        inPasswordField = isPassword
        at = to
        return !same
    }

    /** The keyboard changes the text of its field: a key, or the words of a dictation. */
    fun writes(now: Long) {
        answersUntil = now + ANSWERS_MS
    }

    /** The screen turns, or its colours change: Android takes the field away, then gives it back. */
    fun screenChanges(now: Long) {
        rebuiltUntil = now + REBUILT_MS
    }

    /** Whether the field that Android takes away is expected back, for the dictation under way. */
    fun mayComeBack(now: Long): Boolean = listening && !isPrivate && now < rebuiltUntil

    /**
     * The keyboard closes. How long the microphone still waits for it to open again in the same field, or
     * null without a dictation under way. A private one does not wait.
     */
    fun closes(now: Long): Long? = when {
        !listening -> null
        isPrivate -> 0L
        else -> maxOf(REOPENS_MS, rebuiltUntil - now)
    }

    /** The keyboard stayed closed: what becomes of the dictation under way. */
    fun staysClosed(): Next {
        if (!listening) return Next.GO_ON
        return KaonaDictationRule.next(State.UNDER_WAY, isPrivate, false, false).also { forget() }
    }

    fun begins(isPrivate: Boolean) {
        this.isPrivate = isPrivate
        rebuiltUntil = 0L
    }

    /** What the engine answered to the start, then false as soon as it stops by itself. */
    fun listens(on: Boolean) {
        listening = on
    }

    /** Stop or « Send again » was pressed. Returns the field, for [wordsCome]. */
    fun awaitsWords(isPrivate: Boolean): Int {
        listening = false
        wordsAwaited = true
        privateWordsAwaited = isPrivate
        return field
    }

    /** Whether all that is left to do is to wait for words, which go to the field in front. */
    fun expectsWords(inPassword: Boolean): Boolean =
        !listening && wordsAwaited && KaonaDictationRule.next(State.STOPPED, privateWordsAwaited, true, inPassword) == Next.WRITE

    /** The words of the dictation awaited since [from] are there. [hasField]: there is a field to write in. */
    fun wordsCome(state: State, from: Int, isPrivate: Boolean, inPassword: Boolean, hasField: Boolean): Next {
        val said = KaonaDictationRule.next(state, isPrivate, from == field, inPassword)
        if (said != Next.FORGET && isPrivate == privateWordsAwaited) {
            wordsAwaited = false
            privateWordsAwaited = false
        }
        return when {
            said != Next.WRITE || hasField -> said
            isPrivate -> Next.FORGET
            else -> Next.KEEP
        }
    }

    fun forget() {
        field++
        listening = false
        wordsAwaited = false
        privateWordsAwaited = false
    }

    /**
     * The keyboard moves to another field, or to none. [toPassword]: that field is a password field.
     * [another]: a dictation that is not the keyboard's is under way.
     */
    fun leavesField(toPassword: Boolean, another: Boolean): Next {
        field++
        val next = when {
            listening -> KaonaDictationRule.next(State.UNDER_WAY, isPrivate, false, toPassword)
            privateWordsAwaited -> KaonaDictationRule.next(State.STOPPED, true, false, toPassword)
            another -> KaonaDictationRule.next(State.UNDER_WAY, false, true, toPassword)
            else -> Next.GO_ON
        }
        if (next != Next.GO_ON) forget()
        return next
    }
}
