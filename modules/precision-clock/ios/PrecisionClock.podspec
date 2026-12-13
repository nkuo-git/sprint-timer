Pod::Spec.new do |s|
  s.name           = 'PrecisionClock'
  s.version        = '0.1.0'
  s.summary        = 'Host-time clock and scheduled starting gun'
  s.author         = ''
  s.homepage       = 'https://example.invalid'
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: '' }
  s.static_framework = true
  s.swift_version  = '5.9'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  s.dependency 'ExpoModulesCore'
  s.source_files = '**/*.{h,m,swift}'
  # 口令錄音（各就位／預備）。和 android/src/main/res/raw 裡的是同一份。
  s.resource_bundles = { 'PrecisionClockAudio' => ['audio/*.wav'] }
end
