package fr.lucasmoreau.kaonaspeech

import android.annotation.SuppressLint
import android.annotation.TargetApi
import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Rect
import android.graphics.drawable.Icon
import android.os.Build
import android.os.Bundle
import android.util.Size
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.InlineSuggestion
import android.view.inputmethod.InlineSuggestionsRequest
import android.view.inputmethod.InlineSuggestionsResponse
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.inline.InlineContentView
import android.widget.inline.InlinePresentationSpec
import androidx.autofill.inline.UiVersions
import androidx.autofill.inline.common.ImageViewStyle
import androidx.autofill.inline.common.TextViewStyle
import androidx.autofill.inline.common.ViewStyle
import androidx.autofill.inline.v1.InlineSuggestionUi

/**
 * The row of the password manager above the keys (Android 11 or later). Android draws each suggestion itself,
 * in a surface of its own: the keyboard gives it a place and a look, and never knows what it says. When this row
 * cannot show them, Android shows its own list under the field instead.
 */
class KaonaInlineSuggestions(private val context: Context) {

    /** The row, to place in the keyboard. Hidden while there is nothing to suggest. */
    val row: HorizontalScrollView = HorizontalScrollView(context).apply {
        isHorizontalScrollBarEnabled = false
        visibility = View.GONE
        setOnScrollChangeListener { _, _, _, _, _ -> clip() }
        addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> clip() }
    }
    private val chips = LinearLayout(context).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> clip() }
    }

    /** Answers that come after another field was entered are for no one. */
    private var turn = 0

    init {
        row.addView(chips, ViewGroup.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.MATCH_PARENT))
    }

    /** What the password manager may draw here, for a light or a dark keyboard. */
    @TargetApi(Build.VERSION_CODES.R)
    fun request(isLight: Boolean): InlineSuggestionsRequest {
        val spec = InlinePresentationSpec.Builder(
            Size(dp(MIN_WIDTH), dp(MIN_HEIGHT)),
            Size(context.resources.displayMetrics.widthPixels, dp(HEIGHT))
        ).setStyle(style(isLight)).build()
        return InlineSuggestionsRequest.Builder(listOf(spec)).setMaxSuggestionCount(MAX_COUNT).build()
    }

    /** Shows the suggestions in the order of the answer; an empty answer empties the row. */
    @TargetApi(Build.VERSION_CODES.R)
    fun show(response: InlineSuggestionsResponse) {
        clear()
        val mine = turn
        val suggestions = response.inlineSuggestions
        val ready = InOrder<InlineContentView>(suggestions.size) { views ->
            if (mine != turn) return@InOrder
            for (view in views) {
                // Android sets the size of what it drew; the view alone cannot measure it.
                val size = view.layoutParams
                chips.addView(view, LinearLayout.LayoutParams(size.width, size.height).apply { marginEnd = dp(GAP) })
            }
            row.scrollTo(0, 0)
            row.visibility = if (views.isEmpty()) View.GONE else View.VISIBLE
        }
        val size = Size(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        suggestions.forEachIndexed { index, suggestion: InlineSuggestion ->
            try {
                suggestion.inflate(context, size, context.mainExecutor) { view -> ready.put(index, view) }
            } catch (_: RuntimeException) {
                ready.put(index, null)
            }
        }
    }

    fun clear() {
        turn++
        chips.removeAllViews()
        row.visibility = View.GONE
    }

    /** The surface of a suggestion is above the keyboard: without this it would come out of the row when it scrolls. */
    private fun clip() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return
        for (i in 0 until chips.childCount) {
            val view = chips.getChildAt(i)
            val shown = visiblePart(view.left - row.scrollX, view.width, row.width)
            // Android takes an empty clip for no clip: one that is out keeps a transparent corner of its rounded shape.
            view.clipBounds =
                if (shown.isEmpty()) Rect(0, 0, 1, 1) else Rect(shown.first, 0, shown.last + 1, view.height)
        }
    }

    @SuppressLint("RestrictedApi")
    @TargetApi(Build.VERSION_CODES.R)
    private fun style(isLight: Boolean): Bundle {
        val title = if (isLight) 0xFF0F172A.toInt() else 0xFFF8FAFC.toInt()
        val subtitle = if (isLight) 0xFF475569.toInt() else 0xFFCBD5E1.toInt()
        val background = Icon.createWithResource(
            context, if (isLight) R.drawable.inline_chip_light else R.drawable.inline_chip_dark
        )
        val chip = ViewStyle.Builder().setBackground(background).setPadding(dp(12), 0, dp(12), 0).build()
        val icon = ImageViewStyle.Builder().setMaxWidth(dp(20)).setMaxHeight(dp(20)).build()
        val ui = InlineSuggestionUi.newStyleBuilder()
            .setChipStyle(chip)
            .setSingleIconChipStyle(chip)
            .setStartIconStyle(icon)
            .setEndIconStyle(
                ImageViewStyle.Builder().setMaxWidth(dp(20)).setMaxHeight(dp(20))
                    .setTintList(ColorStateList.valueOf(subtitle)).build()
            )
            .setTitleStyle(TextViewStyle.Builder().setTextColor(title).setTextSize(KaonaUi.SMALL).setLayoutMargin(dp(6), 0, dp(4), 0).build())
            .setSubtitleStyle(TextViewStyle.Builder().setTextColor(subtitle).setTextSize(KaonaUi.SMALL).setLayoutMargin(0, 0, dp(4), 0).build())
            .build()
        return UiVersions.newStylesBuilder().addStyle(ui).build()
    }

    private fun dp(v: Int): Int = (v * context.resources.displayMetrics.density).toInt()

    /** Gathers answers that come one by one, in any order; `null` is a suggestion that Android could not draw. */
    class InOrder<T : Any>(size: Int, private val done: (List<T>) -> Unit) {
        private val found = arrayOfNulls<Any>(size)
        private val came = BooleanArray(size)

        init {
            if (size == 0) done(emptyList())
        }

        @Suppress("UNCHECKED_CAST")
        fun put(index: Int, value: T?) {
            if (came[index]) return
            came[index] = true
            found[index] = value
            if (came.all { it }) done(found.filterNotNull() as List<T>)
        }
    }

    companion object {
        const val HEIGHT = 48
        private const val MIN_HEIGHT = 32
        private const val MIN_WIDTH = 72
        private const val GAP = 8
        /** The most that Android advises. */
        const val MAX_COUNT = 5

        /** The part of a view [width] wide, placed at [left] in a row [rowWidth] wide, that shows. Empty when it is out. */
        fun visiblePart(left: Int, width: Int, rowWidth: Int): IntRange {
            val from = (-left).coerceIn(0, width)
            val to = (rowWidth - left).coerceIn(from, width)
            return from until to
        }
    }
}
