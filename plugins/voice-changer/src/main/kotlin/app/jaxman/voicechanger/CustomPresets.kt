package app.jaxman.voicechanger

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.abs

/** A user-saved voice: a name plus a full VoiceState (base preset, extras and builder layers). */
data class CustomPreset(val name: String, val state: VoiceState)

object CustomPresets {
    const val MAX = 12
    private const val KEY = "customPresets"

    fun load(ctx: Context): MutableList<CustomPreset> {
        val raw = ctx.getSharedPreferences(VoiceState.PREFS, 0).getString(KEY, null) ?: return mutableListOf()
        return runCatching {
            val arr = JSONArray(raw)
            (0 until arr.length()).map { i ->
                val o = arr.getJSONObject(i)
                CustomPreset(
                    o.getString("name"),
                    VoiceState(
                        o.optInt("preset", 0).coerceIn(0, PRESETS.size - 1),
                        o.optDouble("pitchTweak", 0.0).toFloat(),
                        o.optDouble("distortion", 0.0).toFloat(),
                        o.optDouble("volume", 1.0).toFloat(),
                        o.optBoolean("robot", false),
                        o.optDouble("formantTweak", 0.0).toFloat(),
                        cleanFx(o.optJSONArray("fx")?.let { a -> (0 until a.length()).map { a.optDouble(it, 0.0).toFloat() } }),
                        o.optDouble("bass", 0.0).toFloat(),
                        o.optDouble("treble", 0.0).toFloat(),
                    ),
                )
            }.toMutableList()
        }.getOrElse { mutableListOf() }
    }

    fun save(ctx: Context, list: List<CustomPreset>) {
        val arr = JSONArray()
        list.forEach { p ->
            arr.put(
                JSONObject()
                    .put("name", p.name)
                    .put("preset", p.state.preset)
                    .put("pitchTweak", p.state.pitchTweak.toDouble())
                    .put("distortion", p.state.distortion.toDouble())
                    .put("volume", p.state.volume.toDouble())
                    .put("robot", p.state.robot)
                    .put("formantTweak", p.state.formantTweak.toDouble())
                    .put("fx", JSONArray(p.state.fx.map { it.toDouble() }))
                    .put("bass", p.state.bass.toDouble())
                    .put("treble", p.state.treble.toDouble()),
            )
        }
        ctx.getSharedPreferences(VoiceState.PREFS, 0).edit().putString(KEY, arr.toString()).apply()
    }

    fun same(a: VoiceState, b: VoiceState) =
        a.preset == b.preset && abs(a.pitchTweak - b.pitchTweak) < 0.01f && abs(a.distortion - b.distortion) < 0.005f &&
            abs(a.volume - b.volume) < 0.005f && a.robot == b.robot && abs(a.formantTweak - b.formantTweak) < 0.5f &&
            a.fx.indices.all { abs(a.fx[it] - b.fx.getOrElse(it) { 0f }) < 0.01f } && abs(a.bass - b.bass) < 0.3f && abs(a.treble - b.treble) < 0.3f
}
