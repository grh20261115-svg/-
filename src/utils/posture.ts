export const DEFAULT_BASELINE_BETA = 75;
export const MIN_THRESHOLD_ANGLE = 15;
export const MAX_THRESHOLD_ANGLE = 45;
export const DEFAULT_THRESHOLD_ANGLE = 25;
export const WARNING_SUSTAIN_MS = 3000;
export const WARNING_COOLDOWN_MS = 10000;

export type PostureLevel = 'good' | 'caution' | 'danger';

export interface PostureSettings {
  thresholdAngle: number;
  alertVisual: boolean;
  alertSound: boolean;
  alertVibration: boolean;
  calibratedBeta: number | null;
}

export interface DailyPostureStats {
  date: string;
  goodSeconds: number;
  badSeconds: number;
  warningCount: number;
}

export interface PersistedAppData {
  settings: PostureSettings;
  stats: DailyPostureStats;
}

const STORAGE_KEY = 'turtle_neck_guardian_v1';

export function getTodayDateKey(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getDefaultAppData(): PersistedAppData {
  return {
    settings: {
      thresholdAngle: DEFAULT_THRESHOLD_ANGLE,
      alertVisual: true,
      alertSound: true,
      alertVibration: true,
      calibratedBeta: null,
    },
    stats: {
      date: getTodayDateKey(),
      goodSeconds: 0,
      badSeconds: 0,
      warningCount: 0,
    },
  };
}

export function loadPersistedAppData(): PersistedAppData {
  const defaults = getDefaultAppData();
  if (typeof window === 'undefined') return defaults;

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults;

    const parsed = JSON.parse(raw) as Partial<PersistedAppData>;
    const today = getTodayDateKey();

    const thresholdAngle =
      typeof parsed.settings?.thresholdAngle === 'number'
        ? Math.min(MAX_THRESHOLD_ANGLE, Math.max(MIN_THRESHOLD_ANGLE, Math.round(parsed.settings.thresholdAngle)))
        : defaults.settings.thresholdAngle;

    const settings: PostureSettings = {
      thresholdAngle,
      alertVisual: typeof parsed.settings?.alertVisual === 'boolean' ? parsed.settings.alertVisual : true,
      alertSound: typeof parsed.settings?.alertSound === 'boolean' ? parsed.settings.alertSound : true,
      alertVibration: typeof parsed.settings?.alertVibration === 'boolean' ? parsed.settings.alertVibration : true,
      calibratedBeta: typeof parsed.settings?.calibratedBeta === 'number' ? parsed.settings.calibratedBeta : null,
    };

    const isSameDay = parsed.stats?.date === today;
    const stats: DailyPostureStats = isSameDay
      ? {
          date: today,
          goodSeconds: Math.max(0, Number(parsed.stats?.goodSeconds) || 0),
          badSeconds: Math.max(0, Number(parsed.stats?.badSeconds) || 0),
          warningCount: Math.max(0, Number(parsed.stats?.warningCount) || 0),
        }
      : {
          date: today,
          goodSeconds: 0,
          badSeconds: 0,
          warningCount: 0,
        };

    return { settings, stats };
  } catch {
    return defaults;
  }
}

export function savePersistedAppData(data: PersistedAppData): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Ignore storage quota errors
  }
}

export function formatKoreanDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  return `${String(hours).padStart(2, '0')}시간 ${String(minutes).padStart(2, '0')}분 ${String(seconds).padStart(2, '0')}초`;
}

export function estimateCervicalLoadKg(angleDeg: number): number {
  const clamped = Math.max(0, Math.min(60, angleDeg));
  const points: [number, number][] = [
    [0, 5],
    [15, 12],
    [30, 18],
    [45, 22],
    [60, 27],
  ];

  for (let i = 0; i < points.length - 1; i++) {
    const [a0, w0] = points[i];
    const [a1, w1] = points[i + 1];
    if (clamped >= a0 && clamped <= a1) {
      const t = (clamped - a0) / (a1 - a0);
      return Math.round(w0 + t * (w1 - w0));
    }
  }
  return 27;
}

export function getPostureStatus(angleDeg: number, thresholdDeg: number): {
  level: PostureLevel;
  label: string;
  hint: string;
} {
  if (angleDeg >= thresholdDeg) {
    return {
      level: 'danger',
      label: '거북목 위험!',
      hint: '스마트폰을 눈높이까지 들어 올려주세요',
    };
  }
  if (angleDeg >= Math.max(8, thresholdDeg - 6)) {
    return {
      level: 'caution',
      label: '주의: 고개가 숙여졌어요',
      hint: '기준 각도에 가까워지고 있습니다',
    };
  }
  return {
    level: 'good',
    label: '바른 자세 유지 중',
    hint: '목과 척추 정렬이 안정적입니다',
  };
}
