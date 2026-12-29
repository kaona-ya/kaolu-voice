package fr.lucasmoreau.kaonaspeech

import org.json.JSONObject

/**
 * What the paired computer is asked for one dictation.
 *
 * A dictation made in a password field is marked `private`: the computer transcribes it, sends the
 * words back and keeps neither text nor audio. A computer that knows the mark says so in its signed
 * ping; one that does not would ignore it, so a password never goes through it.
 *
 * Pure Kotlin and org.json: the JVM tests run it.
 */
object KaonaPcDictation {

    const val PING_PATH = "/api/mobile/ping"

    /** [actsOnComputer]: the computer types the text or saves it as a note, instead of sending it back. */
    class Request(val path: String, val payload: JSONObject, val actsOnComputer: Boolean)

    fun request(audioBase64: String, action: String, targetApp: String, lang: String, isPrivate: Boolean): Request {
        val acts = !isPrivate && (action == "inject_pc" || action == "save_note")
        val payload = JSONObject()
            .put("audio_base64", audioBase64)
            .put("audio_wav_base64", audioBase64)
            .put("language", lang)
        if (acts) {
            payload.put("filename", "android.wav").put("action", action)
        } else {
            payload.put("app_name", if (isPrivate) "Android" else targetApp).put("device_name", "Kaolu Voice · Android")
            if (isPrivate) payload.put("private", true)
        }
        return Request(if (acts) "/api/mobile/continuity" else "/api/mobile/transcribe", payload, acts)
    }

    /** [ping]: the computer's signed reply, null when there is none. */
    fun keepsNothingOfPrivateDictations(ping: JSONObject?): Boolean = ping?.opt("private_dictation") == true
}
