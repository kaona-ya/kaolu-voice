package fr.lucasmoreau.kaonaspeech

import android.content.Context
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.accessibility.AccessibilityNodeInfo
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.RadioButton
import android.widget.TextView

/** The sizes every screen shares, and the small views built from drawn icons. */
object KaonaUi {

    /** Text sizes, in sp: details, body and buttons, card titles, screen titles. */
    const val SMALL = 12f
    const val BODY = 14f
    const val TITLE = 16f
    const val HEADER = 18f

    /** Height of buttons, fields and icon buttons, then of tabs and chips, in dp. */
    const val CONTROL = 44
    const val CHIP = 40

    const val ON_ACCENT = 0xFF0B0C10.toInt()
    const val DANGER = 0xFFFB7185.toInt()
    const val SOFT = 0xFF94A3B8.toInt()

    fun dp(context: Context, v: Int): Int = (v * context.resources.displayMetrics.density).toInt()

    fun dot(context: Context, color: Int, sizeDp: Int = 8): Drawable = GradientDrawable().apply {
        shape = GradientDrawable.OVAL
        setColor(color)
        setBounds(0, 0, dp(context, sizeDp), dp(context, sizeDp))
    }

    /** A coloured dot before the text. */
    fun leadingDot(view: TextView, color: Int) {
        view.setCompoundDrawablesRelative(dot(view.context, color), null, null, null)
        view.compoundDrawablePadding = dp(view.context, 8)
    }

    /** An icon in its own touch area, without a background. */
    fun iconButton(
        context: Context,
        iconRes: Int,
        tint: Int,
        description: String,
        iconDp: Int = 16,
        onClick: (View) -> Unit
    ): FrameLayout {
        val button = FrameLayout(context).apply {
            contentDescription = description
            isClickable = true
            isFocusable = true
            setOnClickListener(onClick)
        }
        val icon = ImageView(context).apply {
            setImageResource(iconRes)
            setColorFilter(tint)
        }
        button.addView(icon, FrameLayout.LayoutParams(dp(context, iconDp), dp(context, iconDp), Gravity.CENTER))
        return button
    }

    /** Colours the icon of a button made by [iconButton]. */
    fun tint(button: FrameLayout, color: Int) {
        (button.getChildAt(0) as? ImageView)?.setColorFilter(color)
    }

    /** One line of a list where a single choice is active, with a drawn radio mark. */
    fun choiceRow(context: Context, label: String, active: Boolean, accent: Int, onClick: () -> Unit): View {
        val row = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            minimumHeight = dp(context, CONTROL)
            setPadding(dp(context, 14), dp(context, 8), dp(context, 14), dp(context, 8))
            background = GradientDrawable().apply {
                cornerRadius = dp(context, 14).toFloat()
                setColor(if (active) 0xFF1E2436.toInt() else 0xFF0E1017.toInt())
                setStroke(1, if (active) accent else 0xFF23293A.toInt())
            }
            contentDescription = label
            isClickable = true
            isFocusable = true
            setOnClickListener { onClick() }
            accessibilityDelegate = object : View.AccessibilityDelegate() {
                override fun onInitializeAccessibilityNodeInfo(host: View, info: AccessibilityNodeInfo) {
                    super.onInitializeAccessibilityNodeInfo(host, info)
                    info.className = RadioButton::class.java.name
                    info.isCheckable = true
                    info.isChecked = active
                }
            }
        }
        val mark = FrameLayout(context).apply {
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setStroke(dp(context, 2), if (active) accent else 0xFF64748B.toInt())
            }
        }
        if (active) {
            mark.addView(
                View(context).apply { background = dot(context, accent) },
                FrameLayout.LayoutParams(dp(context, 8), dp(context, 8), Gravity.CENTER)
            )
        }
        row.addView(
            mark,
            LinearLayout.LayoutParams(dp(context, 18), dp(context, 18)).apply { marginEnd = dp(context, 10) }
        )
        row.addView(
            TextView(context).apply {
                text = label
                setTextColor(if (active) 0xFFF8FAFC.toInt() else 0xFFCBD5E1.toInt())
                setTextSize(TypedValue.COMPLEX_UNIT_SP, BODY)
                paint.isFakeBoldText = active
                importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
            },
            LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        )
        return row
    }

    /** A button that shows an icon, a text, or both, always centred. */
    class IconLabelButton(context: Context) : LinearLayout(context) {
        private val icon = ImageView(context)
        private val label = TextView(context).apply {
            setTextSize(TypedValue.COMPLEX_UNIT_SP, BODY)
            paint.isFakeBoldText = true
        }

        init {
            orientation = HORIZONTAL
            gravity = Gravity.CENTER
            isClickable = true
            isFocusable = true
            addView(icon, LayoutParams(dp(context, 18), dp(context, 18)))
            addView(label)
        }

        /** With no visible [text], [description] says what the button does. */
        fun show(iconRes: Int?, text: String?, description: String? = null) {
            icon.visibility = if (iconRes == null) View.GONE else View.VISIBLE
            iconRes?.let { icon.setImageResource(it) }
            label.visibility = if (text == null) View.GONE else View.VISIBLE
            label.text = text.orEmpty()
            (icon.layoutParams as LayoutParams).marginEnd = if (iconRes != null && text != null) dp(context, 8) else 0
            contentDescription = description ?: text
            requestLayout()
        }

        fun setColor(color: Int) {
            icon.setColorFilter(color)
            label.setTextColor(color)
        }
    }
}
