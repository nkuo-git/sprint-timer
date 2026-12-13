package com.nkuo.sprinttimer.wear

import android.os.Bundle
import android.view.MotionEvent
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.viewModels
import androidx.compose.runtime.LaunchedEffect

class MainActivity : ComponentActivity() {
  private val vm: StartDeviceViewModel by viewModels()

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    setContent {
      // 起點機要隨時能按、隨時回應終點的同步，所以在前景時螢幕保持開啟；
      // 但沒在跑口令、也沒人操作太久就放手讓系統關螢幕，省手錶的電（時間在設定頁選，畫面 47）
      val keepOn = vm.keepScreenOn
      LaunchedEffect(keepOn) {
        if (keepOn) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
      }
      App(vm, onExit = { finish() })
    }
  }

  /** 每一次點螢幕都算「有人在用」 */
  override fun dispatchTouchEvent(ev: MotionEvent): Boolean {
    if (ev.actionMasked == MotionEvent.ACTION_DOWN) vm.userActivity()
    return super.dispatchTouchEvent(ev)
  }

  /** 轉錶冠也算 */
  override fun dispatchGenericMotionEvent(ev: MotionEvent): Boolean {
    vm.userActivity()
    return super.dispatchGenericMotionEvent(ev)
  }

  override fun onResume() {
    super.onResume()
    vm.onForeground(true)
  }

  override fun onPause() {
    super.onPause()
    vm.onForeground(false)
  }

  override fun onStop() {
    super.onStop()
    vm.restoreVolumeIfIdle()
  }
}
