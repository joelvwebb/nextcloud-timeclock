package org.timeclock.android

import android.content.Context
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64

/** App configuration: where the Nextcloud Time Clock lives and how this device behaves. */
class Prefs(context: Context) {
    private val sp = context.getSharedPreferences("timeclock", Context.MODE_PRIVATE)

    /** Full address of the public PIN station, e.g. https://cloud.example.org/apps/timeclock/station/<token> */
    var stationUrl: String
        get() = sp.getString("station", "") ?: ""
        set(v) = sp.edit().putString("station", v.trim()).apply()

    /** "station" (PIN kiosk) or "admin" (full Nextcloud app with login). */
    var mode: String
        get() = sp.getString("mode", "station") ?: "station"
        set(v) = sp.edit().putString("mode", v).apply()

    /** Pin the screen so staff cannot leave the app (kiosk / tablet on the wall). */
    var lockKiosk: Boolean
        get() = sp.getBoolean("lock", false)
        set(v) = sp.edit().putBoolean("lock", v).apply()

    var keepAwake: Boolean
        get() = sp.getBoolean("awake", true)
        set(v) = sp.edit().putBoolean("awake", v).apply()

    val configured get() = stationUrl.isNotEmpty()

    /** The Nextcloud app address (…/apps/timeclock/) derived from the station address. */
    fun adminUrl(): String {
        val u = stationUrl
        val i = u.indexOf("/station/")
        return if (i > 0) u.substring(0, i) + "/" else u
    }

    fun startUrl(): String = if (mode == "admin") adminUrl() else stationUrl

    /* optional PIN protecting the settings screen */
    fun hasSettingsPin() = sp.getString("pinhash", null) != null
    fun setSettingsPin(pin: String) {
        if (pin.isEmpty()) { sp.edit().remove("pinhash").remove("pinsalt").apply(); return }
        val salt = ByteArray(16).also { SecureRandom().nextBytes(it) }
        sp.edit().putString("pinsalt", Base64.getEncoder().encodeToString(salt)).putString("pinhash", hash(pin, salt)).apply()
    }
    fun checkSettingsPin(pin: String): Boolean {
        val salt = Base64.getDecoder().decode(sp.getString("pinsalt", "") ?: "")
        return hash(pin, salt) == sp.getString("pinhash", null)
    }
    private fun hash(pin: String, salt: ByteArray): String =
        Base64.getEncoder().encodeToString(MessageDigest.getInstance("SHA-256").digest(salt + pin.toByteArray()))

    companion object {
        /** Only https is allowed, except for a plain-http address on the local network. */
        fun validAddress(u: String): Boolean = u.startsWith("https://") && u.length > 12
    }
}
