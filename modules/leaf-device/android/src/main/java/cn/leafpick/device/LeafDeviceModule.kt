package cn.leafpick.device

import android.app.Activity
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.speech.tts.TextToSpeech
import android.util.Base64
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.net.SocketTimeoutException
import java.net.URI
import java.util.concurrent.Executors
import javax.net.ssl.HttpsURLConnection

private const val FILE_LIMIT = 24 * 1024 * 1024
private const val REPLY_LIMIT = 2 * 1024 * 1024
private const val AUDIO_LIMIT = 10 * 1024 * 1024
private const val OPEN = 18041
private const val SAVE = 18042
private class Notice(message: String) : Exception(message)
private data class Document(val code: Int, val data: ByteArray?, val promise: Promise)

// Android APIs not exposed by the cross-platform picker, speech and fetch interfaces.
class LeafDeviceModule : Module() {
  private val main = Handler(Looper.getMainLooper())
  private val io = Executors.newFixedThreadPool(3)
  private var pending: Document? = null

  override fun definition() = ModuleDefinition {
    Name("LeafDevice")

    AsyncFunction("openDocument") { promise: Promise ->
      choose(null, null, promise)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("saveDocument") { name: String, text: String, promise: Promise ->
      val bytes = text.toByteArray()
      if (bytes.size > FILE_LIMIT) {
        promise.reject("FILE_LIMIT", "文件不能超过 24 MiB。", null)
      } else {
        choose(name, bytes, promise)
      }
    }.runOnQueue(Queues.MAIN)

    OnActivityResult { activity, result ->
      val doc = pending ?: return@OnActivityResult
      if (doc.code != result.requestCode) return@OnActivityResult
      pending = null
      val uri = result.data?.data
      if (result.resultCode != Activity.RESULT_OK || uri == null) {
        if (doc.code == OPEN) doc.promise.resolve(null) else doc.promise.resolve(false)
        return@OnActivityResult
      }
      val resolver = activity.contentResolver
      io.execute {
        try {
          if (uri.scheme != "content") throw Notice("请使用系统文件选择器。")
          if (doc.data == null) {
            val input = resolver.openInputStream(uri) ?: throw Notice("无法读取文件。")
            doc.promise.resolve(input.use { readBounded(it, FILE_LIMIT) })
          } else {
            val stream = resolver.openOutputStream(uri, "wt") ?: throw Notice("无法创建备份。")
            stream.use { it.write(doc.data) }
            doc.promise.resolve(true)
          }
        } catch (error: Notice) {
          doc.promise.reject("DOCUMENT", error.message, null)
        } catch (_: Exception) {
          doc.promise.reject("DOCUMENT", "读写失败，请检查文件、存储空间和访问权限。", null)
        }
      }
    }

    AsyncFunction("request") { url: String, key: String, body: String?, promise: Promise ->
      io.execute {
        try {
          promise.resolve(request(url, key, body))
        } catch (error: Notice) {
          promise.reject("SERVICE", error.message, null)
        } catch (_: SocketTimeoutException) {
          promise.reject("TIMEOUT", "请求超时，可稍后再试。", null)
        } catch (_: Exception) {
          promise.reject("NETWORK", "无法连接服务，请检查网络和地址。仍可离线阅读。", null)
        }
      }
    }

    AsyncFunction("requestAudio") { url: String, key: String, body: String, promise: Promise ->
      io.execute {
        try {
          promise.resolve(requestAudio(url, key, body))
        } catch (error: Notice) {
          promise.reject("SERVICE", error.message, null)
        } catch (_: SocketTimeoutException) {
          promise.reject("TIMEOUT", "语音请求超时，可稍后再试。", null)
        } catch (_: Exception) {
          promise.reject("NETWORK", "无法连接语音服务，请检查网络和地址。", null)
        }
      }
    }

    // expo-speech exposes voice names, but not whether each requires a network.
    AsyncFunction("offlineVoiceIds") { promise: Promise ->
      val context = appContext.reactContext?.applicationContext
      if (context == null) {
        promise.resolve(emptyList<String>())
      } else {
        var engine: TextToSpeech? = null
        var finished = false
        fun finish(ids: List<String>) {
          if (finished) return
          finished = true
          runCatching { engine?.shutdown() }
          engine = null
          promise.resolve(ids)
        }
        try {
          engine = TextToSpeech(context) { status ->
            main.post {
              val names = runCatching {
                if (status != TextToSpeech.SUCCESS) emptyList() else engine?.voices.orEmpty()
                  .filter { it.locale.language == "en" && !it.isNetworkConnectionRequired &&
                    it.features?.contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED) != true }
                  .map { it.name }
              }.getOrDefault(emptyList())
              finish(names)
            }
          }
          main.postDelayed({ finish(emptyList()) }, 5000L)
        } catch (_: Exception) { finish(emptyList()) }
      }
    }.runOnQueue(Queues.MAIN)

    OnDestroy {
      io.shutdown()
      main.post {
        pending?.promise?.reject("DOCUMENT", "文件操作已中断。", null)
        pending = null
      }
    }
  }

  @Suppress("DEPRECATION")
  private fun choose(name: String?, bytes: ByteArray?, promise: Promise) {
    val activity = appContext.currentActivity
    if (pending != null || activity == null) {
      promise.reject("PICKER_BUSY", "无法打开文件选择器，请返回后重试。", null)
      return
    }
    val intent = Intent(if (bytes == null) Intent.ACTION_OPEN_DOCUMENT else Intent.ACTION_CREATE_DOCUMENT)
    intent.addCategory(Intent.CATEGORY_OPENABLE)
    intent.type = if (bytes == null) "*/*" else "application/json"
    if (name != null) intent.putExtra(Intent.EXTRA_TITLE, name)
    val doc = Document(if (bytes == null) OPEN else SAVE, bytes, promise)
    pending = doc
    try {
      activity.startActivityForResult(intent, doc.code)
    } catch (_: Exception) {
      pending = null
      promise.reject("PICKER_UNAVAILABLE", "无法打开系统文件选择器。", null)
    }
  }

  private fun readBytesBounded(input: InputStream, limit: Int): ByteArray {
    val out = ByteArrayOutputStream()
    val buffer = ByteArray(16384)
    while (true) {
      val n = input.read(buffer)
      if (n < 0) break
      if (out.size() + n > limit) {
        throw Notice(if (limit == FILE_LIMIT) "文件不能超过 24 MiB。" else "服务响应过大。")
      }
      out.write(buffer, 0, n)
    }
    return out.toByteArray()
  }

  private fun readBounded(input: InputStream, limit: Int): String {
    return readBytesBounded(input, limit).toString(Charsets.UTF_8).removePrefix("\uFEFF")
  }

  private fun requestAudio(url: String, key: String, body: String): String {
    val uri = URI(url)
    if (uri.scheme != "https" || uri.host.isNullOrEmpty() || uri.userInfo != null ||
      uri.query != null || uri.fragment != null ||
      !(uri.path.endsWith("/tools/tts") || uri.path.endsWith("/audio/speech"))) {
      throw Notice("请检查语音 HTTPS 服务地址。")
    }
    val connection = uri.toURL().openConnection() as HttpsURLConnection
    try {
      connection.connectTimeout = 10000
      connection.readTimeout = 30000
      connection.instanceFollowRedirects = false
      connection.useCaches = false
      connection.requestMethod = "POST"
      connection.setRequestProperty("Accept", "audio/*")
      connection.setRequestProperty("Authorization", "Bearer $key")
      connection.setRequestProperty("Content-Type", "application/json; charset=utf-8")
      val bytes = body.toByteArray()
      connection.doOutput = true
      connection.setFixedLengthStreamingMode(bytes.size)
      connection.outputStream.use { it.write(bytes) }
      when (val code = connection.responseCode) {
        in 200..299 -> Unit
        in 300..399 -> throw Notice("语音服务发生重定向，已停止请求。请填写最终地址。")
        401, 403 -> throw Notice("语音服务拒绝了授权，请检查密钥与权限。")
        429 -> throw Notice("语音请求过多或额度不足，请稍后再试。")
        else -> throw Notice("语音服务返回 HTTP $code，请检查地址与音色。")
      }
      val audio = connection.inputStream.use { readBytesBounded(it, AUDIO_LIMIT) }
      if (audio.isEmpty()) throw Notice("语音服务未返回音频数据。")
      return Base64.encodeToString(audio, Base64.NO_WRAP)
    } finally {
      connection.disconnect()
    }
  }

  private fun request(url: String, key: String, body: String?): String {
    val uri = URI(url)
    if (uri.scheme != "https" || uri.host.isNullOrEmpty() || uri.userInfo != null ||
      uri.query != null || uri.fragment != null || !uri.path.endsWith(if (body == null) "/models" else "/chat/completions")) {
      throw Notice("请检查 HTTPS 服务地址。")
    }
    val connection = uri.toURL().openConnection() as HttpsURLConnection
    try {
      connection.connectTimeout = 10000
      connection.readTimeout = 60000
      connection.instanceFollowRedirects = false
      connection.useCaches = false
      connection.setRequestProperty("Accept", "application/json")
      connection.setRequestProperty("Authorization", "Bearer $key")
      if (body != null) {
        val bytes = body.toByteArray()
        connection.requestMethod = "POST"
        connection.setRequestProperty("Content-Type", "application/json; charset=utf-8")
        connection.doOutput = true
        connection.setFixedLengthStreamingMode(bytes.size)
        connection.outputStream.use { it.write(bytes) }
      }
      when (val code = connection.responseCode) {
        in 200..299 -> Unit
        in 300..399 -> throw Notice("服务发生重定向，已停止请求。请填写最终地址。")
        401, 403 -> throw Notice("服务拒绝了授权，请检查密钥和模型权限。")
        429 -> throw Notice("请求过多或额度不足，请稍后再试。")
        else -> throw Notice("翻译服务返回 HTTP $code，请检查地址与模型。")
      }
      val result = connection.inputStream.use { readBounded(it, REPLY_LIMIT) }
      if (key.length >= 8 && result.contains(key)) throw Notice("响应异常，已忽略。")
      return result
    } finally {
      connection.disconnect()
    }
  }
}
