package fr.lucasmoreau.kaonaspeech

import android.text.InputType

/** Fields that Android marks as password fields, by their flag or by their input type. */
object KaonaSensitiveField {

    fun isPassword(flagged: Boolean, inputType: Int): Boolean {
        if (flagged) return true
        // The variation depends on the class: TYPE_NUMBER_VARIATION_PASSWORD has the same value as
        // TYPE_TEXT_VARIATION_URI.
        val variation = inputType and InputType.TYPE_MASK_VARIATION
        return when (inputType and InputType.TYPE_MASK_CLASS) {
            InputType.TYPE_CLASS_TEXT ->
                variation == InputType.TYPE_TEXT_VARIATION_PASSWORD ||
                    variation == InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD ||
                    variation == InputType.TYPE_TEXT_VARIATION_WEB_PASSWORD
            InputType.TYPE_CLASS_NUMBER -> variation == InputType.TYPE_NUMBER_VARIATION_PASSWORD
            else -> false
        }
    }
}
