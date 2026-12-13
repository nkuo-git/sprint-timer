package com.nkuo.sprinttimer.wear.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class IdleTest {
  @Test
  fun releasesAfterTimeoutAndStaysReleasedUntilActivity() {
    val t = IdleTimer(180.0, 0.0)
    assertTrue(t.keepOn(0.0))
    assertTrue(t.keepOn(179.0))
    assertFalse(t.keepOn(180.0))
    assertFalse(t.keepOn(181.0), "放手之後不會自己亮回來")
    assertFalse(t.keepOn(100000.0))
    t.activity(100001.0)
    assertTrue(t.keepOn(100001.0))
  }

  @Test
  fun activityRestartsTheClock() {
    val t = IdleTimer(60.0, 0.0)
    t.activity(50.0)
    assertTrue(t.keepOn(100.0))
    assertFalse(t.keepOn(110.0))
  }

  @Test
  fun neverTurnsOffWhenSetToNever() {
    val t = IdleTimer(null, 0.0)
    assertTrue(t.keepOn(1e9))
  }

  @Test
  fun changingTheSettingRestartsFromNow() {
    val t = IdleTimer(60.0, 0.0)
    assertFalse(t.keepOn(100.0))
    t.setTimeoutS(300.0, 100.0)
    assertTrue(t.keepOn(399.0))
    assertFalse(t.keepOn(400.0))
  }

  @Test
  fun staysOnWhileARaceIsRunningThenCountsFromItsEnd() {
    val t = IdleTimer(60.0, 0.0)
    t.setBusy(true, 50.0)
    assertTrue(t.isBusy(300.0))
    assertTrue(t.keepOn(300.0))
    t.setBusy(false, 300.0)
    assertFalse(t.isBusy(300.0))
    assertTrue(t.keepOn(359.0), "成績剛出來不要馬上關")
    assertFalse(t.keepOn(360.0))
  }

  @Test
  fun endingWhenNotBusyIsNotActivity() {
    val t = IdleTimer(60.0, 0.0)
    t.setBusy(false, 50.0)
    assertFalse(t.keepOn(61.0))
  }

  @Test
  fun aForgottenRaceOnlyHoldsTheScreenFor15Minutes() {
    val t = IdleTimer(180.0, 0.0)
    t.setBusy(true, 10.0)
    t.setBusy(true, 500.0) // 重複設定不會把開始時間往後延
    assertTrue(t.keepOn(10.0 + BUSY_MAX_S - 1))
    assertTrue(t.keepOn(10.0 + BUSY_MAX_S + 179))
    assertFalse(t.keepOn(10.0 + BUSY_MAX_S + 180))
    // 有人回來點螢幕：亮回來，而且不會被那筆很久以前的計時卡住
    t.activity(2000.0)
    assertTrue(t.keepOn(2100.0))
    assertFalse(t.keepOn(2181.0))
  }

  @Test
  fun beaconThrottlesAndHeartbeatsOnlyWhileBusy() {
    val b = ActivityBeacon()
    assertTrue(b.onActivity(0.0))
    assertFalse(b.onActivity(4.9))
    assertTrue(b.onActivity(5.0))
    val sent = (6..40).filter { b.onTick(it.toDouble(), busy = true) }
    assertEquals(listOf(15, 25, 35), sent)
    assertFalse(b.onTick(100.0, busy = false))
  }

  @Test
  fun storedSettingAndStepper() {
    assertEquals(3, idleChoice(3))
    assertEquals(10, idleChoice(10))
    assertNull(idleChoice(IDLE_NEVER))
    assertEquals(DEFAULT_IDLE_MIN, idleChoice(7))
    assertEquals(DEFAULT_IDLE_MIN, idleChoice(-1))
    assertEquals(IDLE_NEVER, idleStored(null))
    assertEquals(5, idleStored(5))
    assertEquals(5, stepIdleChoice(3, 1))
    assertEquals(1, stepIdleChoice(3, -1))
    assertEquals(1, stepIdleChoice(1, -1), "到最短就停住")
    assertNull(stepIdleChoice(10, 1))
    assertNull(stepIdleChoice(null, 1), "到不關閉就停住")
    assertEquals(10, stepIdleChoice(null, -1))
  }
}
