package expo.modules.laninfo

import android.os.Build
import android.provider.Settings
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.net.Inet4Address
import java.net.NetworkInterface

/**
 * 區網資訊（Android）：列出網路介面的 IPv4 位址，和這支手機的名字。
 * 終點手機用它決定要對哪些位址搜尋起點裝置。直接列網路介面，是因為手機自己開熱點時
 * WifiManager 回報的 IP 是 0.0.0.0，熱點那個介面（ap0、swlan0、wlan1…）只有這樣才看得到。
 */
class LanInfoModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("LanInfo")

    Function("interfaces") {
      val out = ArrayList<Map<String, Any?>>()
      try {
        val all = NetworkInterface.getNetworkInterfaces()
        while (all != null && all.hasMoreElements()) {
          val ni = all.nextElement()
          try {
            if (!ni.isUp || ni.isLoopback) continue
            for (ia in ni.interfaceAddresses) {
              val a = ia.address as? Inet4Address ?: continue
              out.add(
                mapOf(
                  "name" to ni.name,
                  "address" to a.hostAddress,
                  "prefixLength" to ia.networkPrefixLength.toInt(),
                  "broadcast" to ia.broadcast?.hostAddress,
                ),
              )
            }
          } catch (e: Exception) {
            // 這個介面讀不到就跳過
          }
        }
      } catch (e: Exception) {
        // 列不出來：回空的，JS 端會退回用 Wi-Fi IP
      }
      out
    }

    Function("deviceName") {
      // 使用者在「關於手機」取的名字（例如「Nick 的 Pixel」）；拿不到就用機型
      val custom = try {
        appContext.reactContext?.contentResolver?.let { Settings.Global.getString(it, Settings.Global.DEVICE_NAME) }
      } catch (e: Exception) {
        null
      }
      custom?.trim()?.takeIf { it.isNotEmpty() } ?: Build.MODEL ?: "Android"
    }
  }
}
