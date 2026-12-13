"""把口令錄音整理成 App 內建的 wav：去頭尾空白、淡入淡出、音量拉到接近滿刻度（不改速度和音高）。

用法：python3 scripts/voice/make_clips.py 原始檔.mp3 modules/precision-clock/android/src/main/res/raw/cmd_zh_marks.wav
做完要把同一個檔案也複製到 modules/precision-clock/ios/audio/（test/voice.test.ts 會檢查兩邊一樣）。

目前的 cmd_zh_marks.wav（各就各位）、cmd_zh_set.wav（預備）來源：Google 的台灣國語（zh-TW）語音合成，
也就是 Google 翻譯「朗讀」的那個聲音。要換成別的聲音或真人錄音，換掉原始檔再跑一次就好。
需要 ffmpeg 和 numpy。
"""
import subprocess, sys, wave, numpy as np
SR = 24000
def load(path):
    raw = subprocess.run(['ffmpeg','-v','error','-i',path,'-f','s16le','-ar',str(SR),'-ac','1','-'],check=True,capture_output=True).stdout
    return np.frombuffer(raw, dtype=np.int16).astype(np.float64) / 32768
def process(src, dst):
    x = load(src)
    peak = np.abs(x).max()
    idx = np.where(np.abs(x) > 0.02 * peak)[0]
    a = max(0, idx[0] - int(0.03 * SR)); b = min(len(x), idx[-1] + int(0.10 * SR))
    y = x[a:b].copy()
    fi, fo = int(0.01 * SR), int(0.05 * SR)
    y[:fi] *= np.linspace(0, 1, fi); y[-fo:] *= np.linspace(1, 0, fo)
    y *= 0.94 / np.abs(y).max()
    rms = np.sqrt((y ** 2).mean())
    with wave.open(dst, 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
        w.writeframes((y * 32767).round().astype('<i2').tobytes())
    print(f"{dst}: {len(y)/SR:.3f}s peak={np.abs(y).max():.2f} rms={20*np.log10(rms):.1f} dBFS")
process(sys.argv[1], sys.argv[2])
