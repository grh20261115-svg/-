import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Bell,
  ChevronDown,
  ChevronUp,
  Crosshair,
  Eye,
  Minus,
  Play,
  Plus,
  RotateCcw,
  Sliders,
  Smartphone,
  Square,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import { PostureDashboard } from './components/PostureDashboard';
import { playPostureAlertBeep, unlockAudio } from './utils/audio';
import {
  DEFAULT_BASELINE_BETA,
  DailyPostureStats,
  formatKoreanDuration,
  getTodayDateKey,
  loadPersistedAppData,
  MAX_THRESHOLD_ANGLE,
  MIN_THRESHOLD_ANGLE,
  PostureSettings,
  savePersistedAppData,
  WARNING_COOLDOWN_MS,
  WARNING_SUSTAIN_MS,
} from './utils/posture';

interface DeviceOrientationEventWithPermission extends DeviceOrientationEvent {
  requestPermission?: () => Promise<'granted' | 'denied'>;
}

type SensorSource = 'idle' | 'device' | 'simulator';

export default function App() {
  const initialData = useRef(loadPersistedAppData());

  const [settings, setSettings] = useState<PostureSettings>(initialData.current.settings);
  const [stats, setStats] = useState<DailyPostureStats>(initialData.current.stats);

  const [isMeasuring, setIsMeasuring] = useState(false);
  const [sensorSource, setSensorSource] = useState<SensorSource>('idle');
  const [sensorNotice, setSensorNotice] = useState<string | null>(null);

  // Raw beta value from DeviceOrientationEvent (0..180, typical upright ~75)
  const [rawBeta, setRawBeta] = useState<number>(DEFAULT_BASELINE_BETA);
  // Virtual forward-tilt slider for PC/desktop testing (0..60 deg)
  const [simulatorTilt, setSimulatorTilt] = useState<number>(10);
  const [isSimulatorOpen, setIsSimulatorOpen] = useState<boolean>(false);

  // Warning state machine
  const [sustainMs, setSustainMs] = useState<number>(0);
  const [isWarningActive, setIsWarningActive] = useState<boolean>(false);
  const [bannerDismissed, setBannerDismissed] = useState<boolean>(false);
  const [confirmReset, setConfirmReset] = useState<boolean>(false);

  // Refs for real-time loops without stale closures
  const smoothedBetaRef = useRef<number | null>(null);
  const hasReceivedSensorRef = useRef<boolean>(false);
  const sensorDetectTimeoutRef = useRef<number | null>(null);
  const exceedStartRef = useRef<number | null>(null);
  const lastAlertAtRef = useRef<number>(0);
  const hasAlertedEpisodeRef = useRef<boolean>(false);
  const previewAlertUntilRef = useRef<number>(0);

  // Compute effective current raw beta depending on active source
  const activeRawBeta =
    sensorSource === 'simulator' ? DEFAULT_BASELINE_BETA - simulatorTilt : rawBeta;

  const activeBaseline =
    settings.calibratedBeta !== null ? settings.calibratedBeta : DEFAULT_BASELINE_BETA;

  // Forward bend relative to baseline (positive = leaning head/phone forward/down)
  const rawSignedDiff = activeBaseline - activeRawBeta;
  const currentAngle = Math.max(0, Math.round(rawSignedDiff));

  const latestAngleRef = useRef<number>(currentAngle);
  latestAngleRef.current = currentAngle;

  const latestSettingsRef = useRef<PostureSettings>(settings);
  latestSettingsRef.current = settings;

  // Persist settings and stats to localStorage
  useEffect(() => {
    savePersistedAppData({ settings, stats });
  }, [settings, stats]);

  const triggerAlerts = useCallback(
    (forcePreview = false) => {
      const currentSettings = latestSettingsRef.current;

      if (forcePreview) {
        previewAlertUntilRef.current = Date.now() + 2500;
      }

      if (currentSettings.alertVisual || forcePreview) {
        setIsWarningActive(true);
        setBannerDismissed(false);
      }
      if (currentSettings.alertSound) {
        void playPostureAlertBeep();
      }
      if (
        currentSettings.alertVibration &&
        typeof navigator !== 'undefined' &&
        typeof navigator.vibrate === 'function'
      ) {
        try {
          navigator.vibrate([300, 100, 300]);
        } catch {
          // Ignore vibration failure on unsupported devices
        }
      }
    },
    []
  );

  // Auto-hide preview-only alert after 2.5s when not actively measuring bad posture
  useEffect(() => {
    if (!isWarningActive || isMeasuring) return;
    const timer = window.setTimeout(() => {
      if (Date.now() >= previewAlertUntilRef.current) {
        setIsWarningActive(false);
      }
    }, 2600);
    return () => window.clearTimeout(timer);
  }, [isWarningActive, isMeasuring]);

  // DeviceOrientation handler with low-pass smoothing
  const handleDeviceOrientation = useCallback((event: DeviceOrientationEvent) => {
    if (typeof event.beta !== 'number' || Number.isNaN(event.beta)) {
      return;
    }

    hasReceivedSensorRef.current = true;
    setSensorSource((prev) => (prev === 'simulator' ? prev : 'device'));

    // Clamp beta to sensible portrait viewing range (-10 to 135)
    const clampedBeta = Math.max(-10, Math.min(135, event.beta));
    if (smoothedBetaRef.current === null) {
      smoothedBetaRef.current = clampedBeta;
    } else {
      smoothedBetaRef.current = smoothedBetaRef.current * 0.78 + clampedBeta * 0.22;
    }
    setRawBeta(smoothedBetaRef.current);
  }, []);

  const stopMeasurement = useCallback(() => {
    window.removeEventListener('deviceorientation', handleDeviceOrientation);
    if (sensorDetectTimeoutRef.current !== null) {
      window.clearTimeout(sensorDetectTimeoutRef.current);
      sensorDetectTimeoutRef.current = null;
    }
    setIsMeasuring(false);
    setSensorSource('idle');
    setSustainMs(0);
    setIsWarningActive(false);
    setBannerDismissed(false);
    exceedStartRef.current = null;
    hasAlertedEpisodeRef.current = false;
    smoothedBetaRef.current = null;
  }, [handleDeviceOrientation]);

  const startMeasurement = useCallback(async () => {
    await unlockAudio();
    setSensorNotice(null);

    const OrientationEventCtor =
      typeof window !== 'undefined'
        ? (window.DeviceOrientationEvent as unknown as DeviceOrientationEventWithPermission | undefined)
        : undefined;

    if (OrientationEventCtor && typeof OrientationEventCtor.requestPermission === 'function') {
      try {
        const permission = await OrientationEventCtor.requestPermission();
        if (permission !== 'granted') {
          setSensorNotice(
            '모션 및 방향 센서 접근이 거부되었습니다. 설정에서 권한을 허용하거나 아래 시뮬레이터를 사용해 주세요.'
          );
          setIsSimulatorOpen(true);
          setSensorSource('simulator');
          setIsMeasuring(true);
          return;
        }
      } catch {
        setSensorNotice(
          '센서 권한을 요청할 수 없습니다. 아래 시뮬레이터 모드로 테스트할 수 있습니다.'
        );
        setIsSimulatorOpen(true);
        setSensorSource('simulator');
        setIsMeasuring(true);
        return;
      }
    }

    hasReceivedSensorRef.current = false;
    smoothedBetaRef.current = null;
    window.addEventListener('deviceorientation', handleDeviceOrientation);
    setIsMeasuring(true);
    setSensorSource('device');

    // Detect desktop / sensorless environment within 900ms and gracefully switch to simulator
    if (sensorDetectTimeoutRef.current !== null) {
      window.clearTimeout(sensorDetectTimeoutRef.current);
    }
    sensorDetectTimeoutRef.current = window.setTimeout(() => {
      if (!hasReceivedSensorRef.current) {
        setSensorSource('simulator');
        setIsSimulatorOpen(true);
        setSensorNotice(
          '기울기 센서가 감지되지 않는 환경(PC 등)입니다. 하단 시뮬레이터 슬라이더로 실시간 테스트를 진행하세요.'
        );
      }
    }, 900);
  }, [handleDeviceOrientation]);

  // Cleanup listener on unmount
  useEffect(() => {
    return () => {
      window.removeEventListener('deviceorientation', handleDeviceOrientation);
      if (sensorDetectTimeoutRef.current !== null) {
        window.clearTimeout(sensorDetectTimeoutRef.current);
      }
    };
  }, [handleDeviceOrientation]);

  // 200ms timer: 3-second sustained posture warning & cooldown logic
  useEffect(() => {
    if (!isMeasuring) return;

    const intervalId = window.setInterval(() => {
      const now = Date.now();
      const angle = latestAngleRef.current;
      const threshold = latestSettingsRef.current.thresholdAngle;

      if (angle >= threshold) {
        if (exceedStartRef.current === null) {
          exceedStartRef.current = now;
        }
        const elapsed = now - exceedStartRef.current;
        setSustainMs(elapsed);

        if (elapsed >= WARNING_SUSTAIN_MS) {
          const cooldownPassed = now - lastAlertAtRef.current >= WARNING_COOLDOWN_MS;
          if (!hasAlertedEpisodeRef.current || cooldownPassed) {
            hasAlertedEpisodeRef.current = true;
            lastAlertAtRef.current = now;
            triggerAlerts(false);
            setStats((prev) => {
              const today = getTodayDateKey();
              if (prev.date !== today) {
                return { date: today, goodSeconds: 0, badSeconds: 0, warningCount: 1 };
              }
              return { ...prev, warningCount: prev.warningCount + 1 };
            });
          }
        }
      } else {
        exceedStartRef.current = null;
        hasAlertedEpisodeRef.current = false;
        setSustainMs(0);
        if (now >= previewAlertUntilRef.current) {
          setIsWarningActive(false);
          setBannerDismissed(false);
        }
      }
    }, 200);

    return () => window.clearInterval(intervalId);
  }, [isMeasuring, triggerAlerts]);

  // 1-second timer: Daily good/bad posture time accumulator
  useEffect(() => {
    if (!isMeasuring) return;

    const intervalId = window.setInterval(() => {
      const angle = latestAngleRef.current;
      const threshold = latestSettingsRef.current.thresholdAngle;
      const isGood = angle < threshold;
      const today = getTodayDateKey();

      setStats((prev) => {
        if (prev.date !== today) {
          return {
            date: today,
            goodSeconds: isGood ? 1 : 0,
            badSeconds: isGood ? 0 : 1,
            warningCount: 0,
          };
        }
        return {
          ...prev,
          goodSeconds: prev.goodSeconds + (isGood ? 1 : 0),
          badSeconds: prev.badSeconds + (isGood ? 0 : 1),
        };
      });
    }, 1000);

    return () => window.clearInterval(intervalId);
  }, [isMeasuring]);

  // Calibration handlers
  const handleCalibrateZero = () => {
    setSettings((prev) => ({
      ...prev,
      calibratedBeta: activeRawBeta,
    }));
    exceedStartRef.current = null;
    hasAlertedEpisodeRef.current = false;
    setSustainMs(0);
    setIsWarningActive(false);
  };

  const handleRestoreCalibration = () => {
    setSettings((prev) => ({
      ...prev,
      calibratedBeta: null,
    }));
  };

  // Simulator controls
  const handleSimulatorChange = (val: number) => {
    setSimulatorTilt(val);
    if (!isMeasuring) {
      void unlockAudio();
      setIsMeasuring(true);
    }
    setSensorSource('simulator');
    if (sensorDetectTimeoutRef.current !== null) {
      window.clearTimeout(sensorDetectTimeoutRef.current);
      sensorDetectTimeoutRef.current = null;
    }
  };

  const handleThresholdStep = (delta: number) => {
    setSettings((prev) => ({
      ...prev,
      thresholdAngle: Math.min(
        MAX_THRESHOLD_ANGLE,
        Math.max(MIN_THRESHOLD_ANGLE, prev.thresholdAngle + delta)
      ),
    }));
  };

  const handleResetStats = () => {
    setStats({
      date: getTodayDateKey(),
      goodSeconds: 0,
      badSeconds: 0,
      warningCount: 0,
    });
    setConfirmReset(false);
  };

  const totalSeconds = stats.goodSeconds + stats.badSeconds;
  const postureScore =
    totalSeconds > 0 ? Math.round((stats.goodSeconds / totalSeconds) * 100) : null;

  const showVisualOverlay = isWarningActive && settings.alertVisual;

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900">
      {/* Visual Warning Screen Edge Overlay */}
      {showVisualOverlay && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-40 ring-[6px] ring-inset ring-red-500/80 transition-opacity duration-200"
        />
      )}

      {/* Visual Warning Floating Banner (capped well under 15% mobile height) */}
      {showVisualOverlay && !bannerDismissed && (
        <div
          role="alert"
          className="fixed top-3 left-1/2 -translate-x-1/2 z-50 w-[calc(100%-2rem)] max-w-md bg-red-600 text-white rounded-2xl shadow-lg px-4 py-3 flex items-center justify-between gap-3"
        >
          <div className="min-w-0">
            <p className="text-sm font-bold leading-snug truncate">
              거북목 위험! 고개를 들어주세요
            </p>
            <p className="text-xs text-red-100 truncate">
              현재 숙임 각도 {currentAngle}° (기준 {settings.thresholdAngle}°)
            </p>
          </div>
          <button
            type="button"
            onClick={() => setBannerDismissed(true)}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl bg-red-700/60 hover:bg-red-700 text-white shrink-0 transition-colors"
            aria-label="경고 배너 닫기"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Main Responsive Container: Single Column Mobile (max-w-md), Balanced 2-Column on Desktop */}
      <div className="max-w-md lg:max-w-4xl mx-auto px-4 pt-5 pb-12 sm:pt-8">
        {/* Clean Minimal App Header */}
        <header className="flex items-center justify-between gap-4 mb-5">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
              거북목 지킴이
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
              실시간 기울기 센서 기반 자세 케어
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              void unlockAudio();
              triggerAlerts(true);
            }}
            className="min-h-[40px] px-3.5 py-2 rounded-xl bg-white text-slate-700 hover:text-slate-900 hover:bg-slate-50 shadow-sm ring-1 ring-slate-900/[0.06] text-xs font-semibold whitespace-nowrap shrink-0 transition-colors"
          >
            알림 테스트
          </button>
        </header>

        {/* Inline Sensor Permission / Environment Notice */}
        {sensorNotice && (
          <div
            role="status"
            className="mb-4 bg-white rounded-2xl p-3.5 shadow-sm ring-1 ring-amber-200 flex items-start justify-between gap-3"
          >
            <p className="text-xs sm:text-sm text-slate-700 leading-relaxed">{sensorNotice}</p>
            <button
              type="button"
              onClick={() => setSensorNotice(null)}
              className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 shrink-0"
              aria-label="안내 닫기"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        <main className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5 items-start">
          {/* Left Column (Mobile Top): Live Dashboard + Primary Controls + Simulator */}
          <div className="lg:col-span-7 space-y-4">
            <PostureDashboard
              angleDeg={currentAngle}
              rawSignedDiff={rawSignedDiff}
              thresholdAngle={settings.thresholdAngle}
              isMeasuring={isMeasuring}
              isCalibrated={settings.calibratedBeta !== null}
              isSimulatorMode={sensorSource === 'simulator'}
              sustainMs={sustainMs}
              isWarningActive={isWarningActive}
            />

            {/* Primary One-Handed Ergonomic Controls */}
            <section
              aria-label="측정 및 영점 조절 제어"
              className="bg-white rounded-[20px] shadow-sm ring-1 ring-slate-900/[0.04] p-4 space-y-3"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {!isMeasuring ? (
                  <button
                    type="button"
                    onClick={() => void startMeasurement()}
                    className="min-h-[48px] w-full px-4 py-3 rounded-xl bg-slate-900 hover:bg-slate-800 active:scale-[0.99] text-white text-sm font-semibold flex items-center justify-center gap-2 transition-all whitespace-nowrap"
                  >
                    <Play className="w-4 h-4 fill-current shrink-0" aria-hidden="true" />
                    <span>측정 시작 / 센서 권한 허용</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={stopMeasurement}
                    className="min-h-[48px] w-full px-4 py-3 rounded-xl bg-red-50 hover:bg-red-100 active:scale-[0.99] text-red-700 text-sm font-semibold flex items-center justify-center gap-2 transition-all whitespace-nowrap"
                  >
                    <Square className="w-4 h-4 fill-current shrink-0" aria-hidden="true" />
                    <span>측정 중지</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleCalibrateZero}
                  disabled={!isMeasuring && !isSimulatorOpen}
                  className="min-h-[48px] w-full px-4 py-3 rounded-xl bg-emerald-50 hover:bg-emerald-100 disabled:bg-slate-100 disabled:text-slate-400 active:scale-[0.99] text-emerald-800 text-sm font-semibold flex items-center justify-center gap-2 transition-all whitespace-nowrap"
                >
                  <Crosshair className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>현재 각도 영점 조절 (0° 맞추기)</span>
                </button>
              </div>

              {settings.calibratedBeta !== null && (
                <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-xs">
                  <span className="text-slate-500">
                    사용자 맞춤 영점 적용 중 (기준{' '}
                    <span className="font-mono-tabular font-semibold text-slate-700">
                      {Math.round(settings.calibratedBeta)}°
                    </span>
                    )
                  </span>
                  <button
                    type="button"
                    onClick={handleRestoreCalibration}
                    className="min-h-[36px] px-2.5 py-1 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100 font-semibold inline-flex items-center gap-1 transition-colors whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>기본값 복원</span>
                  </button>
                </div>
              )}
            </section>

            {/* Collapsible PC Simulator Mode */}
            <section
              aria-label="PC 테스트용 가상 각도 시뮬레이터"
              className="bg-white rounded-[20px] shadow-sm ring-1 ring-slate-900/[0.04] overflow-hidden"
            >
              <button
                type="button"
                onClick={() => setIsSimulatorOpen((prev) => !prev)}
                aria-expanded={isSimulatorOpen}
                className="w-full min-h-[52px] px-5 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-slate-50/70 transition-colors"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Sliders className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />
                  <span className="text-sm font-semibold text-slate-800 truncate">
                    테스트용 가상 각도 조절 (PC 시뮬레이터)
                  </span>
                </div>
                {isSimulatorOpen ? (
                  <ChevronUp className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />
                )}
              </button>

              {isSimulatorOpen && (
                <div className="px-5 pb-5 pt-2 border-t border-slate-100 space-y-4">
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span>가상 고개 숙임 원시 각도</span>
                    <span className="font-mono-tabular font-semibold text-slate-900 text-sm">
                      {simulatorTilt}°
                    </span>
                  </div>

                  <input
                    type="range"
                    min={0}
                    max={60}
                    step={1}
                    value={simulatorTilt}
                    onChange={(e) => handleSimulatorChange(Number(e.target.value))}
                    aria-label="가상 고개 숙임 각도 슬라이더"
                    className="w-full posture-slider bg-slate-200 accent-slate-900"
                  />

                  <div className="grid grid-cols-3 gap-2">
                    {[
                      { label: '바른 자세 10°', val: 10 },
                      { label: '주의 22°', val: 22 },
                      { label: '위험 35°', val: 35 },
                    ].map((preset) => (
                      <button
                        key={preset.val}
                        type="button"
                        onClick={() => handleSimulatorChange(preset.val)}
                        className={`min-h-[40px] px-2 py-2 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap ${
                          simulatorTilt === preset.val && sensorSource === 'simulator'
                            ? 'bg-slate-900 text-white'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>

                  {sensorSource === 'device' && isMeasuring && (
                    <div className="flex items-center justify-between pt-1 text-xs">
                      <span className="text-slate-500">현재 모바일 실제 센서 측정 중</span>
                      <button
                        type="button"
                        onClick={() => handleSimulatorChange(simulatorTilt)}
                        className="text-emerald-700 font-semibold hover:underline"
                      >
                        시뮬레이터로 전환
                      </button>
                    </div>
                  )}
                </div>
              )}
            </section>
          </div>

          {/* Right Column (Mobile Bottom): Daily Stats + Threshold & Alert Settings */}
          <div className="lg:col-span-5 space-y-4">
            {/* Daily Posture Statistics Card */}
            <section
              aria-label="오늘의 자세 통계"
              className="bg-white rounded-[20px] shadow-sm ring-1 ring-slate-900/[0.04] p-5 space-y-4"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Activity className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
                  <h2 className="text-base font-bold text-slate-900">오늘의 자세 통계</h2>
                </div>
                <span className="text-xs text-slate-400 font-mono-tabular">{stats.date}</span>
              </div>

              {/* Primary Duration & Score Summary */}
              <div className="space-y-3">
                <div className="flex items-baseline justify-between gap-2 pb-3 border-b border-slate-100">
                  <span className="text-sm text-slate-600 font-medium">바른 자세 유지 시간</span>
                  <span className="text-base sm:text-lg font-bold text-slate-900 font-mono-tabular whitespace-nowrap">
                    {formatKoreanDuration(stats.goodSeconds)}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-4 pb-3 border-b border-slate-100">
                  <div>
                    <p className="text-xs text-slate-500">거북목 경고 횟수</p>
                    <p className="mt-1 text-2xl font-bold text-slate-900 font-mono-tabular">
                      {stats.warningCount}
                      <span className="text-sm font-medium text-slate-500 ml-0.5">회</span>
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">자세 점수</p>
                    <p className="mt-1 text-2xl font-bold text-emerald-600 font-mono-tabular">
                      {postureScore !== null ? `${postureScore}%` : '--%'}
                    </p>
                  </div>
                </div>

                {/* Posture Score Progress Bar */}
                <div>
                  <div className="flex items-center justify-between text-xs text-slate-500 mb-1.5">
                    <span>오늘 바른 자세 비율</span>
                    <span className="font-mono-tabular">
                      {totalSeconds > 0
                        ? `총 ${formatKoreanDuration(totalSeconds)} 측정`
                        : '측정 시작 시 기록됩니다'}
                    </span>
                  </div>
                  <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-emerald-500 rounded-full origin-left transition-transform duration-300"
                      style={{
                        transform: `scaleX(${postureScore !== null ? postureScore / 100 : 0})`,
                      }}
                    />
                  </div>
                </div>
              </div>

              {/* Inline 2-step Reset Daily Stats */}
              <div className="pt-1 flex justify-end">
                {!confirmReset ? (
                  <button
                    type="button"
                    onClick={() => setConfirmReset(true)}
                    className="min-h-[40px] px-3 py-2 rounded-xl text-xs font-semibold text-slate-500 hover:text-red-600 hover:bg-red-50 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>오늘 기록 초기화</span>
                  </button>
                ) : (
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-slate-600">오늘 기록을 지울까요?</span>
                    <button
                      type="button"
                      onClick={handleResetStats}
                      className="min-h-[36px] px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold transition-colors whitespace-nowrap"
                    >
                      초기화 확인
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmReset(false)}
                      className="min-h-[36px] px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold transition-colors whitespace-nowrap"
                    >
                      취소
                    </button>
                  </div>
                )}
              </div>
            </section>

            {/* Threshold & Multi-Alert Settings Card */}
            <section
              aria-label="경고 기준 및 알림 설정"
              className="bg-white rounded-[20px] shadow-sm ring-1 ring-slate-900/[0.04] p-5 space-y-5"
            >
              <div className="flex items-center gap-2">
                <Bell className="w-4 h-4 text-slate-700 shrink-0" aria-hidden="true" />
                <h2 className="text-base font-bold text-slate-900">경고 기준 및 알림 설정</h2>
              </div>

              {/* Threshold Angle Slider + +/- Controls */}
              <div className="space-y-3 pb-4 border-b border-slate-100">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-semibold text-slate-800">경고 기준 각도</p>
                    <p className="text-xs text-slate-500">설정 각도 3초 이상 초과 시 알림</p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleThresholdStep(-1)}
                      disabled={settings.thresholdAngle <= MIN_THRESHOLD_ANGLE}
                      aria-label="기준 각도 1도 낮추기"
                      className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-slate-100 hover:bg-slate-200 disabled:opacity-40 text-slate-800 transition-colors"
                    >
                      <Minus className="w-4 h-4" />
                    </button>
                    <span className="w-12 text-center text-base font-bold text-slate-900 font-mono-tabular">
                      {settings.thresholdAngle}°
                    </span>
                    <button
                      type="button"
                      onClick={() => handleThresholdStep(1)}
                      disabled={settings.thresholdAngle >= MAX_THRESHOLD_ANGLE}
                      aria-label="기준 각도 1도 높이기"
                      className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-slate-100 hover:bg-slate-200 disabled:opacity-40 text-slate-800 transition-colors"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <input
                  type="range"
                  min={MIN_THRESHOLD_ANGLE}
                  max={MAX_THRESHOLD_ANGLE}
                  step={1}
                  value={settings.thresholdAngle}
                  onChange={(e) =>
                    setSettings((prev) => ({
                      ...prev,
                      thresholdAngle: Number(e.target.value),
                    }))
                  }
                  aria-label="경고 기준 각도 조절"
                  className="w-full posture-slider bg-slate-200 accent-slate-900"
                />

                <div className="flex justify-between text-[11px] text-slate-400 font-mono-tabular">
                  <span>{MIN_THRESHOLD_ANGLE}° (엄격)</span>
                  <span>25° (권장)</span>
                  <span>{MAX_THRESHOLD_ANGLE}° (여유)</span>
                </div>
              </div>

              {/* Individual Alert Toggles */}
              <div className="space-y-1">
                <ToggleRow
                  icon={<Eye className="w-4 h-4 text-slate-600" aria-hidden="true" />}
                  title="화면 경고 오버레이"
                  subtitle="테두리 붉은 강조 및 경고 배너"
                  checked={settings.alertVisual}
                  onChange={(checked) =>
                    setSettings((prev) => ({ ...prev, alertVisual: checked }))
                  }
                />
                <ToggleRow
                  icon={<Volume2 className="w-4 h-4 text-slate-600" aria-hidden="true" />}
                  title="경고음 알림"
                  subtitle="부드러운 알림음 재생 (Web Audio)"
                  checked={settings.alertSound}
                  onChange={(checked) => {
                    if (checked) void unlockAudio();
                    setSettings((prev) => ({ ...prev, alertSound: checked }));
                  }}
                />
                <ToggleRow
                  icon={<Smartphone className="w-4 h-4 text-slate-600" aria-hidden="true" />}
                  title="진동 알림"
                  subtitle="지원 모바일 기기에서 진동 울림"
                  checked={settings.alertVibration}
                  onChange={(checked) =>
                    setSettings((prev) => ({ ...prev, alertVibration: checked }))
                  }
                />
              </div>
            </section>
          </div>
        </main>
      </div>
    </div>
  );
}

interface ToggleRowProps {
  icon: React.ReactNode;
  title: string;
  subtitle: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}

const ToggleRow: React.FC<ToggleRowProps> = ({ icon, title, subtitle, checked, onChange }) => {
  return (
    <div className="min-h-[56px] flex items-center justify-between gap-3 py-1.5">
      <div className="flex items-center gap-3 min-w-0">
        <div className="w-9 h-9 rounded-xl bg-slate-100 flex items-center justify-center shrink-0">
          {icon}
        </div>
        <div className="min-w-0">
          <p className="text-sm font-semibold text-slate-800 truncate">{title}</p>
          <p className="text-xs text-slate-500 truncate">{subtitle}</p>
        </div>
      </div>

      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={title}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full p-0.5 transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 ${
          checked ? 'bg-emerald-500' : 'bg-slate-200'
        }`}
      >
        <span
          className={`pointer-events-none inline-block h-6 w-6 rounded-full bg-white shadow-sm transition-transform duration-200 ${
            checked ? 'translate-x-5' : 'translate-x-0'
          }`}
        />
      </button>
    </div>
  );
};
