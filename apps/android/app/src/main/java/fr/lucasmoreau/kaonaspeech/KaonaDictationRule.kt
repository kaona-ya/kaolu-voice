package fr.lucasmoreau.kaonaspeech

/**
 * What becomes of a dictation, from the field it was made for and the field in front. What was said in a
 * password field is written there or nowhere. What was said elsewhere is written in its own field, or waits
 * for « Send again »; never in a password field. The keyboard and the bubble both ask here.
 *
 * Pure Kotlin: the JVM tests run it.
 */
object KaonaDictationRule {

    enum class State {
        UNDER_WAY,

        /** It waits for « Send again », or its words come after it. */
        KEPT,

        /** Stop was pressed: its words are coming. */
        STOPPED
    }

    enum class Next { GO_ON, WRITE, KEEP, FORGET }

    /** What the main button does. */
    enum class Button { STOP, SEND_AGAIN, DICTATE }

    /**
     * [madeInPassword]: said in a password field, or maybe. [sameField]: the field it was made for is still
     * in front; always true for the bubble, which dictates for whatever field is in front.
     * [inPassword]: the field in front is a password field.
     */
    fun next(state: State, madeInPassword: Boolean, sameField: Boolean, inPassword: Boolean): Next = when {
        madeInPassword && (state == State.KEPT || !sameField || !inPassword) -> Next.FORGET
        !madeInPassword && inPassword -> Next.KEEP
        state == State.KEPT -> Next.WRITE
        !sameField -> Next.KEEP
        state == State.STOPPED -> Next.WRITE
        else -> Next.GO_ON
    }

    /** [underWay]: a dictation is under way, [isPrivate] or not. [waits]: another one waits for « Send again ». */
    fun button(underWay: Boolean, isPrivate: Boolean, waits: Boolean, inPassword: Boolean): Button = when {
        underWay && next(State.UNDER_WAY, isPrivate, true, inPassword) == Next.GO_ON -> Button.STOP
        waits && next(State.KEPT, false, true, inPassword) == Next.WRITE -> Button.SEND_AGAIN
        else -> Button.DICTATE
    }

    /**
     * Whether the bubble may listen. [seesFields]: the accessibility service runs, so a password field in front
     * is recognized. [onlineAi]: the sound may go to an AI service. Without the first, never with the second.
     */
    fun bubbleListens(seesFields: Boolean, onlineAi: Boolean): Boolean = seesFields || !onlineAi
}
