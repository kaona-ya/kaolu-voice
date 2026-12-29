package fr.lucasmoreau.kaonaspeech

import android.content.Context
import android.os.Build
import android.speech.SpeechRecognizer

/**
 * The speech recognition of the phone. The ordinary one may send the sound to servers, and may ignore that it is
 * asked to be offline. The other one, from Android 12 and where the phone has it, is the one Android calls on-device.
 */
object KaonaPhoneRecognition {

    fun listensOnDevice(context: Context): Boolean =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && SpeechRecognizer.isOnDeviceRecognitionAvailable(context)

    /** On the main thread. */
    fun create(context: Context, onDevice: Boolean): SpeechRecognizer = when {
        !onDevice -> SpeechRecognizer.createSpeechRecognizer(context)
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.S -> SpeechRecognizer.createOnDeviceSpeechRecognizer(context)
        else -> throw UnsupportedOperationException()
    }

    /** The phone does not have the language of the dictation: SpeechRecognizer.ERROR_LANGUAGE_*, from Android 12. */
    fun lacksLanguage(error: Int): Boolean = error == 12 || error == 13
}
