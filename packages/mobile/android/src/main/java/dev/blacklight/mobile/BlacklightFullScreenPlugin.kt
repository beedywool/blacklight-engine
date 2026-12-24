package dev.blacklight.mobile

import android.view.View
import android.view.ViewTreeObserver
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * Full screen without the status and navigation bars. A swipe from an edge shows them over the game
 * for a moment. Capacitor's own SystemBars asks once and lets a swipe bring them back for good.
 *
 * `plugins.BlacklightFullScreen.hidden` in capacitor.config.json sets the state at launch, before
 * the page loads. Owns the insets of the window: SystemBars must have `insetsHandling: "disable"`.
 */
@CapacitorPlugin(name = "BlacklightFullScreen")
class BlacklightFullScreenPlugin : Plugin() {
    private val bars = WindowInsetsCompat.Type.systemBars()
    private val ime = WindowInsetsCompat.Type.ime()
    private var hidden = false

    private val decor: View get() = activity.window.decorView

    /** Dialogs, the notification shade, the keyboard and other apps all give the bars back. */
    private val onFocus = ViewTreeObserver.OnWindowFocusChangeListener { focused ->
        if (focused) apply()
    }

    override fun load() {
        hidden = config.getBoolean("hidden", true)
        // SystemBars paints the room the bars take with the theme's background: white on a phone in
        // light mode, under its white icons.
        activity.theme.applyStyle(R.style.BlacklightFullScreen, true)
        // Android 15 lays every app out this way; older versions would keep black strips where the
        // bars and the camera cut-out are.
        WindowCompat.enableEdgeToEdge(activity.window)
        ViewCompat.setOnApplyWindowInsetsListener(decor) { view, insets -> layout(view, insets) }
        decor.viewTreeObserver.addOnWindowFocusChangeListener(onFocus)
        apply()
    }

    override fun handleOnResume() = apply()

    override fun handleOnDestroy() {
        decor.viewTreeObserver.removeOnWindowFocusChangeListener(onFocus)
    }

    @PluginMethod
    fun hide(call: PluginCall) = set(true, call)

    @PluginMethod
    fun show(call: PluginCall) = set(false, call)

    private fun set(value: Boolean, call: PluginCall) = bridge.executeOnMainThread {
        hidden = value
        apply()
        ViewCompat.requestApplyInsets(decor)
        call.resolve()
    }

    private fun apply() {
        val controller = WindowCompat.getInsetsController(activity.window, decor)
        // Before Android 11 any touch brings the bars back unless this is set.
        controller.systemBarsBehavior =
            WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        if (hidden) controller.hide(bars) else controller.show(bars)
    }

    /**
     * The game fills the window, under the cut-out too: the page reads its size in
     * `env(safe-area-inset-*)`. Only the keyboard, and the bars when the game shows them, take room.
     */
    private fun layout(view: View, insets: WindowInsetsCompat): WindowInsetsCompat {
        val typing = insets.isVisible(ime)
        // The keyboard comes with the navigation bar, which can stay once it closes.
        if (hidden && !typing && view.hasWindowFocus() && barsVisible(insets)) view.post { apply() }

        val taken = insets.getInsets(if (hidden) ime else ime or bars)
        view.setPadding(taken.left, taken.top, taken.right, taken.bottom)
        return WindowInsetsCompat.Builder(insets)
            .setInsets(bars, Insets.NONE)
            .setInsets(ime, Insets.NONE)
            .build()
    }

    private fun barsVisible(insets: WindowInsetsCompat) =
        insets.isVisible(WindowInsetsCompat.Type.statusBars()) ||
            insets.isVisible(WindowInsetsCompat.Type.navigationBars())
}
