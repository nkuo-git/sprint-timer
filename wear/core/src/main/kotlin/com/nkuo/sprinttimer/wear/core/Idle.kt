package com.nkuo.sprinttimer.wear.core

/**
 * 閒置自動關閉螢幕的判斷。規則和手機 App 的 src/core/idle.ts 相同，差別只有手錶不倒數提醒：
 * 時間到就不再讓螢幕保持亮著，點螢幕或轉錶冠就亮回來。
 *
 * 起點機在前景時原本螢幕一直亮著，很耗手錶的電。現在：沒有在跑口令、沒有在等成績、
 * 也沒有人操作（手錶和連線中的終點手機都算），超過設定的時間就交給系統關螢幕。
 *
 * 時間一律用秒，由呼叫的人傳進來。
 */

/** 可以選的閒置時間（分鐘）；null = 不關閉。和手機 App 相同 */
val IDLE_CHOICES: List<Int?> = listOf(1, 3, 5, 10, null)
const val DEFAULT_IDLE_MIN = 3

/** 存在設定裡代表「不關閉」的值 */
const val IDLE_NEVER = 0

/**
 * 「正在計時」最多算多久。短跑一趟不會超過這個時間；超過多半是按了開始之後忘了，
 * 不能因為這樣讓螢幕亮到沒電。
 */
const val BUSY_MAX_S = 15 * 60.0

/** 設定裡存的數字 → 合法的選項。看不懂的值用預設 */
fun idleChoice(stored: Int): Int? = when {
  stored == IDLE_NEVER -> null
  stored in IDLE_CHOICES -> stored
  else -> DEFAULT_IDLE_MIN
}

/** 選項 → 存進設定的數字 */
fun idleStored(minutes: Int?): Int = minutes ?: IDLE_NEVER

/** 設定頁的加減鈕：往選單的下一個／上一個走，到頭就停住（1 分 … 10 分 → 不關閉） */
fun stepIdleChoice(current: Int?, delta: Int): Int? {
  val i = IDLE_CHOICES.indexOf(current).let { if (it < 0) IDLE_CHOICES.indexOf(DEFAULT_IDLE_MIN) else it }
  return IDLE_CHOICES[(i + delta).coerceIn(0, IDLE_CHOICES.size - 1)]
}

class IdleTimer(private var timeoutS: Double?, now: Double) {
  private var last = now
  private var busySince: Double? = null
  private var released = false

  /** 使用者改了設定：從現在重新算 */
  fun setTimeoutS(timeoutS: Double?, now: Double) {
    this.timeoutS = timeoutS
    activity(now)
  }

  /** 有動靜：有人點螢幕或轉錶冠、終點手機有人操作或傳來訊息、App 回到前景 */
  fun activity(now: Double) {
    last = now
    released = false
  }

  /** 口令開始／一趟結束。結束的那一刻也算動靜：成績剛出來，不要馬上關螢幕 */
  fun setBusy(on: Boolean, now: Double) {
    if (on) {
      if (busySince == null) busySince = now
    } else if (busySince != null) {
      busySince = null
      activity(now)
    }
  }

  fun isBusy(now: Double): Boolean = busySince?.let { now - it < BUSY_MAX_S } ?: false

  /** 螢幕現在要不要保持亮著。時間到了會記住「已放手」，之後一直回傳 false，直到有新的動靜 */
  fun keepOn(now: Double): Boolean {
    if (released) return false
    val timeout = timeoutS ?: return true
    if (isBusy(now)) return true
    // 閒置時間從最後一次動靜算起；計時撐太久被截斷的話，從截斷的那一刻算起
    val from = maxOf(last, busySince?.let { it + BUSY_MAX_S } ?: last)
    if (now - from >= timeout) {
      released = true
      return false
    }
    return true
  }
}

/**
 * 手錶和終點手機要一起亮、一起關：這一支有人操作或正在計時，就告訴另一支「這邊有動靜」（訊息 active）。
 * 這裡決定什麼時候該送，避免每點一下就送一個封包。
 * 只有自己這邊的動靜才送；收到對方的通知不會再轉送回去，否則兩支會互相叫醒、永遠不關。
 */
class ActivityBeacon(
  /** 連續操作時最快多久送一次 */
  private val minGapS: Double = 5.0,
  /** 計時中沒有人操作，也要每隔這麼久送一次 */
  private val busyEveryS: Double = 10.0,
) {
  private var lastSent = Double.NEGATIVE_INFINITY

  /** 自己這邊有人操作。回傳 true = 現在該送 */
  fun onActivity(now: Double): Boolean {
    if (now - lastSent < minGapS) return false
    lastSent = now
    return true
  }

  /** 每秒呼叫一次。回傳 true = 現在該送 */
  fun onTick(now: Double, busy: Boolean): Boolean {
    if (!busy || now - lastSent < busyEveryS) return false
    lastSent = now
    return true
  }
}
