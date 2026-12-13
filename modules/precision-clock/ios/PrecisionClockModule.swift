import AVFoundation
import CoreMedia
import ExpoModulesCore

/// 精準時鐘 + 排程鳴槍（iOS）
/// 時基：host time（和 AVCaptureVideoDataOutput 影格 presentationTimeStamp 相同）。
public class PrecisionClockModule: Module {
  private let engine = AVAudioEngine()
  private let player = AVAudioPlayerNode()
  private var gunBuffer: AVAudioPCMBuffer?
  private var prepared = false
  /// 正在播的口令錄音（要留著參考，不然還沒播完就被釋放）
  private var commandPlayer: AVAudioPlayer?

  public func definition() -> ModuleDefinition {
    Name("PrecisionClock")

    Function("now") { () -> Double in
      return CMClockGetTime(CMClockGetHostTimeClock()).seconds
    }

    Function("cameraTimestampSource") { () -> String in
      return "host"
    }

    // iOS 的影格時間就是 host time，不需要修正
    Function("monotonicOffset") { () -> Double in
      return 0
    }

    AsyncFunction("prepareAudio") { () throws -> [String: Double] in
      let session = AVAudioSession.sharedInstance()
      // playAndRecord + defaultToSpeaker：和相機同時使用時不會被打斷，且從外放喇叭出聲
      try session.setCategory(.playAndRecord, mode: .measurement, options: [.defaultToSpeaker, .mixWithOthers])
      try session.setPreferredIOBufferDuration(0.005)
      try session.setActive(true)

      if !self.prepared {
        let format = self.engine.outputNode.outputFormat(forBus: 0)
        let sr = format.sampleRate > 0 ? format.sampleRate : 48000
        let monoFormat = AVAudioFormat(standardFormatWithSampleRate: sr, channels: 1)!
        self.engine.attach(self.player)
        self.engine.connect(self.player, to: self.engine.mainMixerNode, format: monoFormat)
        self.gunBuffer = PrecisionClockModule.makeGunBuffer(format: monoFormat)
        self.engine.prepare()
        try self.engine.start()
        self.player.play()
        self.prepared = true
      }
      return [
        "sampleRate": self.engine.outputNode.outputFormat(forBus: 0).sampleRate,
        "outputLatency": session.outputLatency,
      ]
    }

    // 口令錄音（audio/cmd_*.wav）。放不出來就丟錯，JS 端會改用系統語音合成。
    // 用獨立的 AVAudioPlayer，不動鳴槍用的 AVAudioEngine 和音訊工作階段設定。
    AsyncFunction("playCommand") { (clip: String) throws in
      guard let url = PrecisionClockModule.commandURL(clip) else {
        throw Exception(name: "NoClip", description: "找不到口令錄音：\(clip)")
      }
      let p = try AVAudioPlayer(contentsOf: url)
      p.prepareToPlay()
      guard p.play() else {
        throw Exception(name: "ClipFailed", description: "口令錄音播放失敗：\(clip)")
      }
      self.commandPlayer = p
    }

    AsyncFunction("playGunAt") { (at: Double) throws -> [String: Any] in
      guard self.prepared, let buffer = self.gunBuffer else {
        throw Exception(name: "NotPrepared", description: "先呼叫 prepareAudio()")
      }
      let session = AVAudioSession.sharedInstance()
      let hostTime = AVAudioTime.hostTime(forSeconds: at)
      let when = AVAudioTime(hostTime: hostTime)
      self.player.scheduleBuffer(buffer, at: when, options: [], completionHandler: nil)
      if !self.player.isPlaying { self.player.play() }
      // AVAudioTime 的 hostTime 是送進輸出裝置的時間，再加上硬體輸出延遲才是喇叭真正發聲
      let latency = session.outputLatency
      return [
        "emittedAt": at + latency,
        "outputLatency": latency,
        "method": "ios-scheduled",
      ]
    }
  }

  /// 口令錄音檔的位置。錄音檔由 podspec 的 resource_bundles 打包成 PrecisionClockAudio.bundle。
  static func commandURL(_ clip: String) -> URL? {
    guard ["zh_marks", "zh_set"].contains(clip) else { return nil }
    let file = "cmd_\(clip)"
    for bundle in [Bundle(for: PrecisionClockModule.self), Bundle.main] {
      if let sub = bundle.url(forResource: "PrecisionClockAudio", withExtension: "bundle"),
        let audio = Bundle(url: sub),
        let url = audio.url(forResource: file, withExtension: "wav") {
        return url
      }
      if let url = bundle.url(forResource: file, withExtension: "wav") { return url }
    }
    return nil
  }

  /// 合成槍聲：瞬間起音的白噪音 + 指數衰減，約 0.35 秒。起音在第 0 個樣本。
  static func makeGunBuffer(format: AVAudioFormat) -> AVAudioPCMBuffer {
    let sr = format.sampleRate
    let n = AVAudioFrameCount(sr * 0.35)
    let buf = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: n)!
    buf.frameLength = n
    let ch = buf.floatChannelData![0]
    var seed: UInt32 = 12345
    for i in 0..<Int(n) {
      seed = seed &* 1103515245 &+ 12345
      let noise = Float(Int32(bitPattern: seed)) / Float(Int32.max)
      let t = Double(i) / sr
      let env = Float(exp(-t / 0.06))
      ch[i] = max(-1, min(1, noise * env * 0.98))
    }
    return buf
  }
}
