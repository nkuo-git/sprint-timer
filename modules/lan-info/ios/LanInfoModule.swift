import Darwin
import ExpoModulesCore
import UIKit

/// 區網資訊（iOS）：列出網路介面的 IPv4 位址（Wi-Fi 是 en0，個人熱點是 bridge100），和這支手機的名字。
public class LanInfoModule: Module {
  public func definition() -> ModuleDefinition {
    Name("LanInfo")

    Function("interfaces") { () -> [[String: Any]] in
      var out: [[String: Any]] = []
      var head: UnsafeMutablePointer<ifaddrs>?
      guard getifaddrs(&head) == 0 else { return out }
      defer { freeifaddrs(head) }
      var cursor = head
      while let cur = cursor {
        let ifa = cur.pointee
        cursor = ifa.ifa_next
        let flags = Int32(ifa.ifa_flags)
        guard (flags & IFF_UP) != 0, (flags & IFF_LOOPBACK) == 0,
              let sa = ifa.ifa_addr, sa.pointee.sa_family == sa_family_t(AF_INET) else { continue }
        let addr = sa.withMemoryRebound(to: sockaddr_in.self, capacity: 1) { $0.pointee.sin_addr }
        var item: [String: Any] = [
          "name": String(cString: ifa.ifa_name),
          "address": LanInfoModule.dotted(addr),
        ]
        if let nm = ifa.ifa_netmask {
          let mask = nm.withMemoryRebound(to: sockaddr_in.self, capacity: 1) { $0.pointee.sin_addr }
          item["prefixLength"] = mask.s_addr.nonzeroBitCount
        }
        out.append(item)
      }
      return out
    }

    Function("deviceName") { () -> String in
      // iOS 16 起沒有特別權限只會拿到「iPhone」這種通用名字
      return UIDevice.current.name
    }
  }

  private static func dotted(_ address: in_addr) -> String {
    var a = address
    var buf = [CChar](repeating: 0, count: Int(INET_ADDRSTRLEN))
    inet_ntop(AF_INET, &a, &buf, socklen_t(INET_ADDRSTRLEN))
    return String(cString: buf)
  }
}
