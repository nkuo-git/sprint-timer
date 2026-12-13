package expo.modules.precisionclock.shared

import android.content.Context
import android.media.AudioAttributes
import android.media.MediaPlayer

/**
 * 播放 App 內建的口令錄音（「各就各位」「預備」）。錄音檔在 res/raw/cmd_*.wav。
 * 手機 App（PrecisionClockModule）和手錶 App（wear/）共用這個檔案，所以這裡不能用到 Expo 或 React Native 的東西，
 * 錄音檔的資源編號也由呼叫端傳進來（兩個 App 的 R 不同）。
 *
 * 口令的時間不需精準，所以用一般的 MediaPlayer；槍聲走 GunPlayer 自己的 AudioTrack，兩者互不影響。
 */
class CommandPlayer(private val context: Context) {
  private var current: MediaPlayer? = null

  /** 播放 res/raw 裡的一段口令。放不出來回傳 false，呼叫端再改用語音合成或提示音。 */
  @Synchronized
  fun play(resId: Int): Boolean {
    stop()
    val mp = MediaPlayer()
    return try {
      mp.setAudioAttributes(
        AudioAttributes.Builder()
          .setUsage(AudioAttributes.USAGE_MEDIA)
          .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
          .build()
      )
      val afd = context.resources.openRawResourceFd(resId) ?: throw IllegalStateException("no clip")
      try {
        mp.setDataSource(afd.fileDescriptor, afd.startOffset, afd.length)
      } finally {
        afd.close()
      }
      mp.setOnCompletionListener { done(it) }
      mp.setOnErrorListener { p, _, _ ->
        done(p)
        true
      }
      mp.prepare()
      mp.start()
      current = mp
      true
    } catch (e: Exception) {
      release(mp)
      false
    }
  }

  /** 取消這一趟時把還沒講完的口令停掉 */
  @Synchronized
  fun stop() {
    current?.let { release(it) }
    current = null
  }

  @Synchronized
  private fun done(mp: MediaPlayer) {
    if (current === mp) current = null
    release(mp)
  }

  private fun release(mp: MediaPlayer) {
    try {
      mp.release()
    } catch (e: Exception) {
      // 已經釋放了
    }
  }
}
