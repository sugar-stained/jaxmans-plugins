package app.jaxman.voicechanger

import android.content.Context
import kotlin.math.abs

/** What the native effect gets. Pitch in semitones, distortion 0..1, volume 0..2. */
data class VoiceSettings(
    val pitch: Float = 0f,
    val distortion: Float = 0f,
    val volume: Float = 1f,
    val robot: Boolean = false,
    val flavor: Int = 0,
    val formant: Float = 0f, // final resonance scale vs your real voice; 0 = follow the pitch
    val breath: Float = 0f,
    val fx: List<Float> = NO_FX, // voice builder layers, see FX_NAMES
    val bass: Float = 0f,        // dB
    val treble: Float = 0f,      // dB
) {
    val isOff get() = abs(pitch) < 0.01f && distortion < 0.005f && abs(volume - 1f) < 0.005f && !robot &&
        flavor == 0 && formant == 0f && breath < 0.005f && fx.all { it < 0.005f } && abs(bass) < 0.2f && abs(treble) < 0.2f
}

/** Voice builder effect layers. Order matches the native FX_* list and share codes: append only. */
val FX_NAMES = listOf("Echo", "Underwater", "Radio", "Megaphone", "Demon growl", "Alien wobble", "Glitch", "Bad mic")
val NO_FX: List<Float> = List(FX_NAMES.size) { 0f }

fun cleanFx(v: List<Float>?): List<Float> = List(FX_NAMES.size) { i -> (v?.getOrNull(i) ?: 0f).coerceIn(0f, 1f) }

/** A base voice. Its place in PRESETS is saved in settings and share codes, so only ever append. */
data class Preset(
    val label: String,
    val pitch: Float = 0f,
    val robot: Boolean = false,
    val flavor: Int = 0,
    val formant: Float = 0f, // 0 = resonances follow the pitch (classic shifter)
    val breath: Float = 0f,
    val distortion: Float = 0f, // built-in grit, added to the distortion slider
)

val PRESETS = listOf(
    Preset("Off"),                                           // 0
    Preset("Deep", pitch = -5f),                             // 1
    Preset("Robot", robot = true),                           // 2
    Preset("Baby", pitch = 9.5f),                            // 3
    Preset("High pitched", pitch = 12f, flavor = 1),         // 4
    Preset("Annoying", flavor = 2),                          // 5
    Preset("Cave", flavor = 5),                              // 6
    Preset("Underwater", flavor = 6),                        // 7
    Preset("Walkie talkie", flavor = 7),                     // 8
    Preset("Demon", pitch = -9f, flavor = 8, formant = 0.82f), // 9
    Preset("Alien", pitch = 3f, flavor = 9),                 // 10
    Preset("Glitch", flavor = 10),                           // 11
    Preset("Megaphone", flavor = 11),                        // 12
    // Natural female voice: pitch follows your own voice to ~255 Hz (PSOLA, keeps the throat shape), throat 17% smaller, female EQ.
    // Tuned by jax: +2.5 pitch, voice 8% bigger than before (1.17 x 0.92), 2% distortion.
    Preset("Mommy", pitch = 2.5f, flavor = 12, formant = 1.076f, distortion = 0.02f), // 13
    // Blown-out cheap mic ("funny mic"): way too loud, clipped, boomy, a bit of walkie-talkie.
    Preset("Bad mic", flavor = 13), // 14
)

/** The main dial: (index into PRESETS, angle). */
val MAIN_DIAL = listOf(0 to 225f, 13 to 180f, 14 to 150f, 1 to 120f, 2 to 90f, 3 to 45f, 4 to 0f, 5 to -45f)

/** The bigger "More" dial. */
val MORE_DIAL = listOf(
    0 to 225f, 6 to 186.4f, 7 to 147.9f, 8 to 109.3f, 9 to 70.7f, 10 to 32.1f, 11 to -6.4f, 12 to -45f,
)

/**
 * What the user picked: a base preset plus extras layered on top of it.
 * Switching presets keeps the extras.
 */
data class VoiceState(
    val preset: Int = 0,
    val pitchTweak: Float = 0f,
    val distortion: Float = 0f,
    val volume: Float = 1f,
    val robot: Boolean = false,
    val formantTweak: Float = 0f, // percent, -40..+40: negative = bigger-sounding person, positive = smaller
    val fx: List<Float> = NO_FX,  // voice builder layers, 0..1
    val bass: Float = 0f,         // dB, -12..+12
    val treble: Float = 0f,       // dB, -12..+12
) {
    val base get() = PRESETS[preset.coerceIn(0, PRESETS.size - 1)]

    fun toSettings(): VoiceSettings {
        val pitch = (base.pitch + pitchTweak).coerceIn(-12f, 12f)
        val formant = when {
            base.formant > 0f -> base.formant * (1f + formantTweak / 100f)
            abs(formantTweak) > 0.5f -> Math.pow(2.0, pitch / 12.0).toFloat() * (1f + formantTweak / 100f)
            else -> 0f
        }
        return VoiceSettings(
            pitch = pitch,
            distortion = (base.distortion + distortion).coerceIn(0f, 1f),
            volume = volume,
            robot = base.robot || robot,
            flavor = base.flavor,
            formant = formant,
            breath = base.breath,
            fx = cleanFx(fx),
            bass = bass.coerceIn(-12f, 12f),
            treble = treble.coerceIn(-12f, 12f),
        )
    }

    val hasExtras get() = abs(formantTweak) > 0.5f || abs(pitchTweak) > 0.01f || distortion > 0.005f || abs(volume - 1f) > 0.005f || (robot && !base.robot) ||
        fx.any { it > 0.005f } || abs(bass) > 0.2f || abs(treble) > 0.2f

    fun extrasText(): String {
        val parts = mutableListOf<String>()
        if (abs(pitchTweak) > 0.01f) parts += "pitch " + (if (pitchTweak > 0) "+" else "") + fmt(pitchTweak)
        if (abs(formantTweak) > 0.5f) parts += (if (formantTweak < 0) "bigger " else "smaller ") + "${abs(formantTweak).toInt()}%"
        if (distortion > 0.005f) parts += "distortion ${(distortion * 100).toInt()}%"
        if (abs(volume - 1f) > 0.005f) parts += "volume ${(volume * 100).toInt()}%"
        if (robot && !base.robot) parts += "robot"
        fx.forEachIndexed { i, a -> if (a > 0.005f) parts += "${FX_NAMES[i].lowercase()} ${(a * 100).toInt()}%" }
        if (abs(bass) > 0.2f) parts += "bass " + (if (bass > 0) "+" else "") + fmt(bass)
        if (abs(treble) > 0.2f) parts += "treble " + (if (treble > 0) "+" else "") + fmt(treble)
        return parts.joinToString(" · ")
    }

    fun save(ctx: Context) {
        ctx.getSharedPreferences(PREFS, 0).edit()
            .putInt("preset", preset).putFloat("pitchTweak", pitchTweak)
            .putFloat("distortion", distortion).putFloat("volume", volume)
            .putBoolean("robotExtra", robot).putFloat("formantTweak", formantTweak)
            .putString("fx", fx.joinToString(",")).putFloat("bass", bass).putFloat("treble", treble).apply()
    }

    companion object {
        const val PREFS = "jaxman.voicechanger.v2"

        fun load(ctx: Context): VoiceState {
            val p = ctx.getSharedPreferences(PREFS, 0)
            // Mommy now includes +2.5 pitch, 8% bigger and 2% distortion. If those exact tweaks were
            // set on top of the old Mommy, clear them once so they aren't applied twice.
            if (!p.getBoolean("mommyTuned", false)) {
                val e = p.edit().putBoolean("mommyTuned", true)
                if (p.getInt("preset", 0) == 13 && abs(p.getFloat("pitchTweak", 0f) - 2.5f) < 0.3f &&
                    abs(p.getFloat("formantTweak", 0f) + 8f) < 1.5f && abs(p.getFloat("distortion", 0f) - 0.02f) < 0.015f
                ) e.putFloat("pitchTweak", 0f).putFloat("formantTweak", 0f).putFloat("distortion", 0f)
                e.apply()
            }
            return VoiceState(
                p.getInt("preset", 0).coerceIn(0, PRESETS.size - 1), p.getFloat("pitchTweak", 0f),
                p.getFloat("distortion", 0f), p.getFloat("volume", 1f), p.getBoolean("robotExtra", false),
                p.getFloat("formantTweak", 0f),
                cleanFx(p.getString("fx", "")?.split(",")?.mapNotNull { it.toFloatOrNull() }),
                p.getFloat("bass", 0f), p.getFloat("treble", 0f),
            )
        }

        private fun fmt(v: Float) = if (v == v.toInt().toFloat()) v.toInt().toString() else "%.1f".format(v)
    }
}
