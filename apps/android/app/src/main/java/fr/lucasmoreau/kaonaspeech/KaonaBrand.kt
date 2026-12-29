package fr.lucasmoreau.kaonaspeech

import android.content.Context

/** Names of the app and of its suite (same values as apps/desktop/electron/brand.json). */
object KaonaBrand {
    const val NAME = "Kaolu"
    const val APP = "Kaolu Voice"
    const val SUITE = "Kaolu Suite"
    const val SIGN_IN = "Kaolu ID"
    const val ACCOUNT = "Kaolu Account"
    const val ACCOUNT_FR = "Compte Kaolu"

    /** Links the app answers to: the computer still writes the first one, that every version knows. */
    val LINK_SCHEMES = setOf("kaonaspeech", "kaoluvoice")

    fun accountName(context: Context): String =
        if (KaonaI18n.resolveLocale(context).startsWith("fr")) ACCOUNT_FR else ACCOUNT
}
