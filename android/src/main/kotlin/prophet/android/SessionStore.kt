package prophet.android

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import androidx.core.content.edit
import java.security.GeneralSecurityException
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import kotlinx.serialization.json.Json
import prophet.core.bilibili.BiliSession
import prophet.ui.SessionStorage

/** 登录 Cookie：用系统密钥库里的密钥加密后存在应用私有目录 */
class SessionStore(context: Context) : SessionStorage {
    private val sp = context.getSharedPreferences("session", Context.MODE_PRIVATE)

    @Volatile
    private var cached: BiliSession? = load()

    override var session: BiliSession?
        get() = cached
        set(value) {
            cached = value
            sp.edit { if (value == null) clear() else putString(KEY, encrypt(Json.encodeToString(value))) }
        }

    private fun load(): BiliSession? {
        val stored = sp.getString(KEY, null) ?: return null
        return try {
            Json.decodeFromString<BiliSession>(decrypt(stored))
        } catch (_: GeneralSecurityException) {
            // 密钥没了（例如系统重置过密钥库）：只能重新登录
            null
        }
    }

    private fun key(): SecretKey {
        val store = KeyStore.getInstance(PROVIDER).apply { load(null) }
        (store.getKey(KEY, null) as SecretKey?)?.let { return it }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, PROVIDER).run {
            init(
                KeyGenParameterSpec.Builder(KEY, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .build(),
            )
            generateKey()
        }
    }

    private fun encrypt(text: String): String {
        val cipher = Cipher.getInstance(CIPHER).apply { init(Cipher.ENCRYPT_MODE, key()) }
        return Base64.encodeToString(cipher.iv + cipher.doFinal(text.encodeToByteArray()), Base64.NO_WRAP)
    }

    private fun decrypt(text: String): String {
        val raw = Base64.decode(text, Base64.NO_WRAP)
        val cipher = Cipher.getInstance(CIPHER).apply { init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, raw, 0, IV)) }
        return cipher.doFinal(raw, IV, raw.size - IV).decodeToString()
    }

    private companion object {
        const val PROVIDER = "AndroidKeyStore"
        const val CIPHER = "AES/GCM/NoPadding"
        const val KEY = "session"
        const val IV = 12
    }
}
