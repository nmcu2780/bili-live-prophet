package prophet.ios

import kotlinx.cinterop.ExperimentalForeignApi
import kotlinx.cinterop.alloc
import kotlinx.cinterop.memScoped
import kotlinx.cinterop.ptr
import kotlinx.cinterop.value
import kotlinx.serialization.json.Json
import platform.CoreFoundation.CFDictionaryAddValue
import platform.CoreFoundation.CFDictionaryCreateMutable
import platform.CoreFoundation.CFMutableDictionaryRef
import platform.CoreFoundation.CFRelease
import platform.CoreFoundation.CFTypeRefVar
import platform.CoreFoundation.kCFBooleanTrue
import platform.CoreFoundation.kCFTypeDictionaryKeyCallBacks
import platform.CoreFoundation.kCFTypeDictionaryValueCallBacks
import platform.Foundation.CFBridgingRelease
import platform.Foundation.CFBridgingRetain
import platform.Foundation.NSData
import platform.Foundation.NSLog
import platform.Foundation.NSString
import platform.Foundation.NSUTF8StringEncoding
import platform.Foundation.create
import platform.Foundation.dataUsingEncoding
import platform.Security.SecItemAdd
import platform.Security.SecItemCopyMatching
import platform.Security.SecItemDelete
import platform.Security.errSecSuccess
import platform.Security.kSecAttrAccessible
import platform.Security.kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
import platform.Security.kSecAttrAccount
import platform.Security.kSecAttrService
import platform.Security.kSecClass
import platform.Security.kSecClassGenericPassword
import platform.Security.kSecReturnData
import platform.Security.kSecValueData
import prophet.core.bilibili.BiliSession
import prophet.ui.SessionStorage

/** 登录 Cookie 存在系统钥匙串里，不随备份转移到别的设备 */
@OptIn(ExperimentalForeignApi::class, kotlinx.cinterop.BetaInteropApi::class)
class KeychainSession : SessionStorage {
    private var cached: BiliSession? = load()

    override var session: BiliSession?
        get() = cached
        set(value) {
            cached = value
            query { SecItemDelete(it) }
            if (value != null) save(Json.encodeToString(value))
        }

    /** 定位到我们那一条的查询条件，block 里可以再加 */
    private fun <T> query(block: (CFMutableDictionaryRef?) -> T): T {
        val dict = CFDictionaryCreateMutable(null, 0, kCFTypeDictionaryKeyCallBacks.ptr, kCFTypeDictionaryValueCallBacks.ptr)
        val name = CFBridgingRetain("bili-session")
        CFDictionaryAddValue(dict, kSecClass, kSecClassGenericPassword)
        CFDictionaryAddValue(dict, kSecAttrService, name)
        CFDictionaryAddValue(dict, kSecAttrAccount, name)
        try {
            return block(dict)
        } finally {
            CFRelease(name)
            CFRelease(dict)
        }
    }

    private fun load(): BiliSession? = query { q ->
        memScoped {
            CFDictionaryAddValue(q, kSecReturnData, kCFBooleanTrue)
            val out = alloc<CFTypeRefVar>()
            if (SecItemCopyMatching(q, out.ptr) != errSecSuccess) return@memScoped null
            val text = (CFBridgingRelease(out.value) as? NSData)?.let { NSString.create(it, NSUTF8StringEncoding)?.toString() }
            text?.let { Json.decodeFromString<BiliSession>(it) }
        }
    }

    private fun save(text: String) = query { q ->
        @Suppress("CAST_NEVER_SUCCEEDS")
        val data = CFBridgingRetain((text as NSString).dataUsingEncoding(NSUTF8StringEncoding))
        CFDictionaryAddValue(q, kSecValueData, data)
        CFDictionaryAddValue(q, kSecAttrAccessible, kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly)
        val status = SecItemAdd(q, null)
        CFRelease(data)
        // 存不进去（例如签名缺钥匙串权限）时这次还能用，下次启动要重新登录
        if (status != errSecSuccess) NSLog("prophet: keychain save failed, status=$status")
    }
}
