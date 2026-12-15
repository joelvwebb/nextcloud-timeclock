package org.timeclock.android

import android.os.Bundle
import android.text.InputType
import android.view.ViewGroup
import android.widget.*
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity

/** Built in code (no XML layout) so the whole screen is easy to audit. */
class SettingsActivity : AppCompatActivity() {
    private lateinit var prefs: Prefs

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        prefs = Prefs(this)
        if (prefs.hasSettingsPin()) askPin() else build()
    }

    private fun askPin() {
        val input = EditText(this).apply { inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD }
        AlertDialog.Builder(this).setTitle("Settings PIN").setView(input).setCancelable(false)
            .setPositiveButton("OK") { _, _ -> if (prefs.checkSettingsPin(input.text.toString())) build() else finish() }
            .setNegativeButton("Cancel") { _, _ -> finish() }.show()
    }

    private fun build() {
        val pad = (16 * resources.displayMetrics.density).toInt()
        val col = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(pad, pad, pad, pad) }
        fun label(t: String) = TextView(this).apply { text = t; textSize = 14f; setPadding(0, pad / 2, 0, 0) }.also { col.addView(it) }

        col.addView(TextView(this).apply { text = "Time Clock settings"; textSize = 22f })
        label("Station address (copy it from Nextcloud → Time Clock → Setup → Public PIN station)")
        val station = EditText(this).apply { setText(prefs.stationUrl); hint = "https://cloud.example.org/apps/timeclock/station/…"; inputType = InputType.TYPE_TEXT_VARIATION_URI; setSingleLine(false) }
        col.addView(station)

        label("This device opens")
        val group = RadioGroup(this)
        val rs = RadioButton(this).apply { text = "PIN station (employees punch in and out)"; id = 1 }
        val ra = RadioButton(this).apply { text = "Admin / manager app (Nextcloud login)"; id = 2 }
        group.addView(rs); group.addView(ra); group.check(if (prefs.mode == "admin") 2 else 1)
        col.addView(group)

        val lock = CheckBox(this).apply { text = "Kiosk lock: pin the screen so the app cannot be left"; isChecked = prefs.lockKiosk }
        val awake = CheckBox(this).apply { text = "Keep the screen on"; isChecked = prefs.keepAwake }
        col.addView(lock); col.addView(awake)

        label("Protect these settings with a PIN (leave empty for none)")
        val pin = EditText(this).apply { inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD; hint = if (prefs.hasSettingsPin()) "(unchanged)" else "digits" }
        col.addView(pin)

        col.addView(Button(this).apply {
            text = "Save"
            setOnClickListener {
                val u = station.text.toString().trim()
                if (!Prefs.validAddress(u)) { Toast.makeText(context, "Enter the full https:// address.", Toast.LENGTH_LONG).show(); return@setOnClickListener }
                prefs.stationUrl = u
                prefs.mode = if (group.checkedRadioButtonId == 2) "admin" else "station"
                prefs.lockKiosk = lock.isChecked
                prefs.keepAwake = awake.isChecked
                if (pin.text.isNotEmpty()) prefs.setSettingsPin(pin.text.toString())
                setResult(RESULT_OK); finish()
            }
        })
        col.addView(Button(this).apply { text = "Remove settings PIN"; setOnClickListener { prefs.setSettingsPin(""); Toast.makeText(context, "PIN removed", Toast.LENGTH_SHORT).show() } })
        col.addView(Button(this).apply { text = "Cancel"; setOnClickListener { finish() } })
        setContentView(ScrollView(this).apply { addView(col, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)) })
    }
}
