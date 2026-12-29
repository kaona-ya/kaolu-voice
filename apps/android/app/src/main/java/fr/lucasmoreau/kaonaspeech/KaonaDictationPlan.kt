package fr.lucasmoreau.kaonaspeech

/**
 * What can write a dictation down, decided before the person speaks, and what stays of one that no
 * engine received.
 *
 * Pure Kotlin: the JVM tests run it.
 */
object KaonaDictationPlan {

    enum class Engine {
        /** An AI service can, whether the computer answers or not. */
        ANY,

        /** Only the paired computer can: it must answer. */
        ONLY_COMPUTER,

        /** The phone itself, with its on-device recognition. */
        ONLY_PHONE,
        NONE
    }

    /** Outside of 100% Local mode, which falls back on the recognition of the phone. */
    fun engine(routingMode: String, hasComputer: Boolean, cloudReady: Boolean): Engine = when {
        cloudReady -> Engine.ANY
        routingMode == "auto_hybrid" && hasComputer -> Engine.ONLY_COMPUTER
        else -> Engine.NONE
    }

    /**
     * A password goes to no AI service, in any mode and whatever was agreed to. [computerFailed]: the paired
     * computer could not write one down a moment ago. [phoneListens]: see [KaonaPhoneRecognition].
     */
    fun engineOfPassword(hasComputer: Boolean, computerFailed: Boolean, phoneListens: Boolean): Engine = when {
        hasComputer && !(computerFailed && phoneListens) -> Engine.ONLY_COMPUTER
        phoneListens -> Engine.ONLY_PHONE
        else -> Engine.NONE
    }

    /** A dictation is kept to be sent again, except one made in a password field. */
    fun keeps(ok: Boolean, heardNothing: Boolean, isPrivate: Boolean): Boolean = !ok && !heardNothing && !isPrivate

    /**
     * When the recognition of the phone ends by itself, its words wait for Stop, except those of a
     * password field.
     */
    fun waitsForStop(isPrivate: Boolean): Boolean = !isPrivate

    /** What was dictated into a password field goes only to who knows that it is private. */
    fun handsOver(startedPrivate: Boolean, stoppedPrivate: Boolean): Boolean = !startedPrivate || stoppedPrivate
}
