import React from 'react';
import { AlertOctagon, AlertTriangle, Compass, ShieldCheck } from 'lucide-react';
import {
  estimateCervicalLoadKg,
  getPostureStatus,
  WARNING_SUSTAIN_MS,
} from '../utils/posture';

interface PostureDashboardProps {
  angleDeg: number;
  rawSignedDiff: number;
  thresholdAngle: number;
  isMeasuring: boolean;
  isCalibrated: boolean;
  isSimulatorMode: boolean;
  sustainMs: number;
  isWarningActive: boolean;
}

const MAX_GAUGE_ANGLE = 60;
const ARC_START_DEG = -195;
const ARC_SWEEP_DEG = 210;

function polarToCartesian(cx: number, cy: number, radius: number, angleInDegrees: number) {
  const angleInRadians = (angleInDegrees * Math.PI) / 180;
  return {
    x: cx + radius * Math.cos(angleInRadians),
    y: cy + radius * Math.sin(angleInRadians),
  };
}

function describeArc(cx: number, cy: number, radius: number, startAngle: number, endAngle: number): string {
  const start = polarToCartesian(cx, cy, radius, endAngle);
  const end = polarToCartesian(cx, cy, radius, startAngle);
  const largeArcFlag = endAngle - startAngle <= 180 ? '0' : '1';
  return ['M', start.x, start.y, 'A', radius, radius, 0, largeArcFlag, 0, end.x, end.y].join(' ');
}

export const PostureDashboard: React.FC<PostureDashboardProps> = ({
  angleDeg,
  rawSignedDiff,
  thresholdAngle,
  isMeasuring,
  isCalibrated,
  isSimulatorMode,
  sustainMs,
  isWarningActive,
}) => {
  const displayAngle = Math.max(0, Math.round(angleDeg));
  const clampedGauge = Math.min(MAX_GAUGE_ANGLE, displayAngle);
  const status = getPostureStatus(displayAngle, thresholdAngle);
  const cervicalLoadKg = estimateCervicalLoadKg(displayAngle);

  const cx = 140;
  const cy = 132;
  const radius = 104;

  const trackPath = describeArc(cx, cy, radius, ARC_START_DEG, ARC_START_DEG + ARC_SWEEP_DEG);
  const activeEndDeg = ARC_START_DEG + (clampedGauge / MAX_GAUGE_ANGLE) * ARC_SWEEP_DEG;
  const activePath =
    clampedGauge > 0.5 ? describeArc(cx, cy, radius, ARC_START_DEG, activeEndDeg) : '';

  const thresholdArcDeg = ARC_START_DEG + (thresholdAngle / MAX_GAUGE_ANGLE) * ARC_SWEEP_DEG;
  const thresholdInner = polarToCartesian(cx, cy, radius - 12, thresholdArcDeg);
  const thresholdOuter = polarToCartesian(cx, cy, radius + 12, thresholdArcDeg);
  const thresholdLabelPos = polarToCartesian(cx, cy, radius + 24, thresholdArcDeg);

  const accentColor = !isMeasuring
    ? '#64748B'
    : status.level === 'good'
      ? '#10B981'
      : status.level === 'caution'
        ? '#F59E0B'
        : '#EF4444';

  const statusBadgeStyles = !isMeasuring
    ? 'bg-slate-100 text-slate-700'
    : status.level === 'good'
      ? 'bg-emerald-50 text-emerald-700'
      : status.level === 'caution'
        ? 'bg-amber-50 text-amber-800'
        : 'bg-red-50 text-red-700';

  const sustainRatio = Math.min(1, sustainMs / WARNING_SUSTAIN_MS);

  // Side-profile neck tilt angle (clamped for smooth silhouette rotation)
  const headTiltDeg = Math.min(55, Math.max(-10, rawSignedDiff));

  return (
    <section
      aria-label="실시간 자세 각도 대시보드"
      className={`bg-white rounded-[20px] shadow-sm p-5 sm:p-6 transition-shadow duration-200 ${
        isWarningActive ? 'ring-2 ring-red-500/80' : 'ring-1 ring-slate-900/[0.04]'
      }`}
    >
      {/* Top Status & Calibration Row */}
      <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
        <div
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap ${statusBadgeStyles}`}
          role="status"
          aria-live="polite"
        >
          {!isMeasuring ? (
            <Compass className="w-4 h-4 shrink-0" aria-hidden="true" />
          ) : status.level === 'good' ? (
            <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
          ) : status.level === 'caution' ? (
            <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
          ) : (
            <AlertOctagon className="w-4 h-4 shrink-0" aria-hidden="true" />
          )}
          <span>{isMeasuring ? status.label : '측정 대기 중'}</span>
        </div>

        <div className="flex items-center gap-2 text-xs font-medium">
          {isCalibrated && (
            <span className="inline-flex items-center px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 font-semibold whitespace-nowrap">
              영점 보정됨
            </span>
          )}
          <span className="text-slate-500 whitespace-nowrap">
            {isSimulatorMode ? '시뮬레이터' : isMeasuring ? '센서 활성' : '센서 대기'}
          </span>
        </div>
      </div>

      {/* Interactive Arc Gauge + Dynamic Side-Profile Posture Illustration */}
      <div className="relative flex flex-col items-center">
        <svg
          viewBox="0 0 280 185"
          className="w-full max-w-[300px] overflow-visible select-none"
          role="img"
          aria-label={`현재 고개 숙임 각도 ${displayAngle}도, 기준 각도 ${thresholdAngle}도`}
        >
          {/* Background Arc Track */}
          <path
            d={trackPath}
            fill="none"
            stroke="#E2E8F0"
            strokeWidth={14}
            strokeLinecap="round"
          />

          {/* Active Angle Arc */}
          {activePath && (
            <path
              d={activePath}
              fill="none"
              stroke={accentColor}
              strokeWidth={14}
              strokeLinecap="round"
              style={{ transition: 'stroke 180ms ease' }}
            />
          )}

          {/* Threshold Marker Tick */}
          <line
            x1={thresholdInner.x}
            y1={thresholdInner.y}
            x2={thresholdOuter.x}
            y2={thresholdOuter.y}
            stroke="#0F172A"
            strokeWidth={2.5}
            strokeLinecap="round"
          />
          <text
            x={thresholdLabelPos.x}
            y={thresholdLabelPos.y + 3}
            textAnchor="middle"
            className="fill-slate-500 text-[10px] font-semibold"
          >
            {thresholdAngle}°
          </text>

          {/* Scale endpoints */}
          <text x="26" y="168" textAnchor="middle" className="fill-slate-400 text-[10px] font-medium">
            0°
          </text>
          <text x="254" y="168" textAnchor="middle" className="fill-slate-400 text-[10px] font-medium">
            60°+
          </text>

          {/* Minimalist Side-Profile Spine, Head & Phone Illustration */}
          <g transform="translate(0, 6)">
            {/* Torso / Shoulder Base */}
            <path
              d="M 102 150 C 102 128, 114 118, 126 118 C 138 118, 146 128, 148 150"
              fill="#F1F5F9"
              stroke="#CBD5E1"
              strokeWidth="2"
              strokeLinecap="round"
            />
            {/* Neutral Vertical Reference Dotted Line */}
            <line
              x1="126"
              y1="118"
              x2="126"
              y2="62"
              stroke="#CBD5E1"
              strokeWidth="1.5"
              strokeDasharray="3 3"
            />

            {/* Rotating Neck + Head + Gaze + Phone Group pivoted at base of neck (126, 118) */}
            <g
              style={{
                transform: `rotate(${headTiltDeg}deg)`,
                transformOrigin: '126px 118px',
                transition: 'transform 160ms cubic-bezier(0.16, 1, 0.3, 1)',
              }}
            >
              {/* Cervical Spine Indicator */}
              <line
                x1="126"
                y1="118"
                x2="126"
                y2="92"
                stroke={accentColor}
                strokeWidth="5"
                strokeLinecap="round"
              />
              {/* Head Silhouette */}
              <circle
                cx="128"
                cy="79"
                r="14"
                fill="#FFFFFF"
                stroke={accentColor}
                strokeWidth="2.5"
              />
              {/* Subtle nose/eye direction indicator (facing right) */}
              <path
                d="M 139 77 L 144 80 L 139 83"
                fill="none"
                stroke={accentColor}
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              {/* Gaze Line to Smartphone */}
              <line
                x1="145"
                y1="80"
                x2="168"
                y2="86"
                stroke="#94A3B8"
                strokeWidth="1.2"
                strokeDasharray="2 3"
              />
              {/* Held Smartphone Silhouette */}
              <rect
                x="169"
                y="72"
                width="6"
                height="26"
                rx="2.5"
                transform="rotate(14 172 85)"
                fill="#0F172A"
              />
            </g>
          </g>
        </svg>

        {/* Primary Angle Number Readout */}
        <div className="mt-1 text-center">
          <div className="flex items-baseline justify-center gap-1">
            <span
              className="text-5xl sm:text-6xl font-bold tracking-tight font-mono-tabular"
              style={{ color: accentColor }}
            >
              {displayAngle}°
            </span>
          </div>
          <p className="mt-1.5 text-sm text-slate-600 font-medium">
            {isMeasuring ? status.hint : '측정 시작 버튼을 눌러 자세 모니터링을 시작하세요'}
          </p>
          <div className="mt-2 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-xs text-slate-500">
            <span className="font-mono-tabular">목 하중 약 {cervicalLoadKg}kg</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono-tabular">경고 기준 {thresholdAngle}°</span>
            {rawSignedDiff < 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-emerald-700 font-medium font-mono-tabular">
                  기준보다 {Math.abs(Math.round(rawSignedDiff))}° 세움
                </span>
              </>
            )}
          </div>
        </div>

        {/* 3-Second Sustained Exceed Progress Bar */}
        {isMeasuring && displayAngle >= thresholdAngle && (
          <div className="w-full mt-4 pt-3 border-t border-slate-100">
            <div className="flex items-center justify-between text-xs font-medium mb-1.5">
              <span className="text-red-600">
                {isWarningActive ? '자세 교정이 필요합니다 (경고 작동 중)' : '거북목 자세 지속 감지 중'}
              </span>
              <span className="text-slate-600 font-mono-tabular">
                {Math.min(3.0, sustainMs / 1000).toFixed(1)}초 / 3.0초
              </span>
            </div>
            <div className="h-2 w-full bg-red-100 rounded-full overflow-hidden">
              <div
                className="h-full bg-red-500 rounded-full origin-left transition-transform duration-100"
                style={{ transform: `scaleX(${sustainRatio})` }}
              />
            </div>
          </div>
        )}
      </div>
    </section>
  );
};
