package app.jaxman.voicechanger

import android.util.Base64
import java.math.BigInteger
import kotlin.math.roundToInt

/**
 * Turns a saved voice into a short code you can paste in chat.
 *
 * VC2.<base32 settings>.<name>  (current: includes the voice builder effects and bass/treble)
 * VC1.<7 base32 chars>.<name>   (older codes, still imported)
 */
object ShareCode {
    private const val ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ" // Crockford base32, no I L O U

    // VC2 fields in order: bits per field.
    private val V2_FIELDS = listOf(5, 6, 7, 7, 6, 1) + List(FX_NAMES.size) { 7 } + listOf(5, 5)

    fun encode(p: CustomPreset): String {
        val s = p.state
        val values = listOf(
            s.preset.coerceIn(0, 31),
            ((s.pitchTweak + 12f) * 2f).roundToInt().coerceIn(0, 48),
            (s.formantTweak + 40f).roundToInt().coerceIn(0, 80),
            (s.distortion * 100f).roundToInt().coerceIn(0, 100),
            (s.volume * 20f).roundToInt().coerceIn(0, 40),
            if (s.robot) 1 else 0,
        ) + cleanFx(s.fx).map { (it * 100f).roundToInt().coerceIn(0, 100) } + listOf(
            (s.bass + 12f).roundToInt().coerceIn(0, 24),
            (s.treble + 12f).roundToInt().coerceIn(0, 24),
        )
        var bits = BigInteger.ZERO
        values.zip(V2_FIELDS).forEach { (v, n) -> bits = bits.shiftLeft(n).or(BigInteger.valueOf(v.toLong())) }
        val total = V2_FIELDS.sum()
        val chars = (total + 4) / 5
        val sb = StringBuilder()
        for (i in chars - 1 downTo 0) sb.append(ALPHABET[bits.shiftRight(i * 5).and(BigInteger.valueOf(31)).toInt()])
        return "VC2.$sb.${encodeName(p.name)}"
    }

    /** Returns null if the text isn't a valid code. Accepts extra text around it. */
    fun decode(text: String): CustomPreset? = decodeV2(text) ?: decodeV1(text)

    private fun encodeName(name: String) =
        Base64.encodeToString(name.toByteArray(), Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)

    private fun decodeName(raw: String) = runCatching { String(Base64.decode(raw, Base64.URL_SAFE or Base64.NO_PADDING)) }
        .getOrDefault("").trim().take(16).ifEmpty { "Shared voice" }

    private fun readBase32(s: String): BigInteger? {
        var bits = BigInteger.ZERO
        for (c in s.uppercase()) {
            val v = ALPHABET.indexOf(c)
            if (v < 0) return null
            bits = bits.shiftLeft(5).or(BigInteger.valueOf(v.toLong()))
        }
        return bits
    }

    private fun decodeV2(text: String): CustomPreset? {
        val chars = (V2_FIELDS.sum() + 4) / 5
        val m = Regex("VC2\\.([0-9A-Za-z]{$chars})\\.([A-Za-z0-9_-]{0,40})").find(text) ?: return null
        var bits = readBase32(m.groupValues[1]) ?: return null
        val out = IntArray(V2_FIELDS.size)
        for (i in V2_FIELDS.indices.reversed()) {
            val n = V2_FIELDS[i]
            out[i] = bits.and(BigInteger.ONE.shiftLeft(n).subtract(BigInteger.ONE)).toInt()
            bits = bits.shiftRight(n)
        }
        val preset = out[0]
        if (preset >= PRESETS.size || out[1] > 48 || out[2] > 80 || out[3] > 100 || out[4] > 40) return null
        val fx = (0 until FX_NAMES.size).map { (out[6 + it].coerceAtMost(100)) / 100f }
        val bass = (out[6 + FX_NAMES.size].coerceAtMost(24) - 12).toFloat()
        val treble = (out[7 + FX_NAMES.size].coerceAtMost(24) - 12).toFloat()
        return CustomPreset(
            decodeName(m.groupValues[2]),
            VoiceState(preset, out[1] / 2f - 12f, out[3] / 100f, out[4] / 20f, out[5] == 1, (out[2] - 40).toFloat(), fx, bass, treble),
        )
    }

    private fun decodeV1(text: String): CustomPreset? {
        val m = Regex("VC1\\.([0-9A-Za-z]{7})\\.([A-Za-z0-9_-]{0,40})").find(text) ?: return null
        var bits = readBase32(m.groupValues[1])?.toLong() ?: return null
        val robot = (bits and 1L) == 1L; bits = bits shr 1
        val vol = (bits and 63L).toInt(); bits = bits shr 6
        val dist = (bits and 127L).toInt(); bits = bits shr 7
        val formant = (bits and 127L).toInt(); bits = bits shr 7
        val pitch = (bits and 63L).toInt(); bits = bits shr 6
        val preset = (bits and 31L).toInt()
        if (preset >= PRESETS.size || pitch > 48 || formant > 80 || dist > 100 || vol > 40) return null
        return CustomPreset(
            decodeName(m.groupValues[2]),
            VoiceState(preset, pitch / 2f - 12f, dist / 100f, vol / 20f, robot, (formant - 40).toFloat()),
        )
    }
}
