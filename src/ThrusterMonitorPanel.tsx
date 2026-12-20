import {
  Immutable,
  PanelExtensionContext,
  SettingsTreeAction,
  Topic,
} from "@foxglove/extension";
import { CSSProperties, ReactElement, useCallback, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";

type LayoutMode = "auto" | "usv-2" | "rov-8" | "list";
type ResolvedLayout = "usv-2" | "rov-8" | "list";

interface PanelConfig {
  topic: string;
  layout: LayoutMode;
  maxRpm?: number;
}

interface JointStateMessage {
  name?: readonly string[];
  velocity?: ArrayLike<number>;
}

interface ThrusterDatum {
  name: string;
  rpm: number;
  loadPct: number;
  normalized: number;
}

const DEFAULT_CONFIG: PanelConfig = {
  topic: "",
  layout: "auto",
};

const IDLE_RPM_THRESHOLD = 15;
const COLOR_FORWARD = "#5b9bd5";
const COLOR_REVERSE = "#d4944c";
const COLOR_IDLE = "#3f3f4a";
const COLOR_BG = "#121217";
const COLOR_SURFACE = "#1b1b22";
const COLOR_BORDER = "#2d2d36";
const COLOR_TEXT = "#e4e4e7";
const COLOR_MUTED = "#8e8e98";
const COLOR_TRACK = "#23232c";
const COLOR_SVG_FILL = "#27272f";
const COLOR_SVG_STROKE = "#4a4a56";
const COLOR_SVG_DETAIL = "#363642";
const FONT_SANS = "system-ui, -apple-system, sans-serif";
const FONT_MONO = "ui-monospace, monospace";

function isLayoutMode(value: unknown): value is LayoutMode {
  return value === "auto" || value === "usv-2" || value === "rov-8" || value === "list";
}

function parseInitialConfig(initialState: unknown): PanelConfig {
  if (typeof initialState !== "object" || initialState == undefined) {
    return { ...DEFAULT_CONFIG };
  }
  const raw = initialState as Record<string, unknown>;
  const topic = typeof raw.topic === "string" ? raw.topic : "";
  const layout = isLayoutMode(raw.layout) ? raw.layout : "auto";
  const maxRpm =
    typeof raw.maxRpm === "number" && Number.isFinite(raw.maxRpm) && raw.maxRpm > 0
      ? raw.maxRpm
      : undefined;
  return { topic, layout, maxRpm };
}

function isJointStateSchema(schemaName: string): boolean {
  return (
    schemaName === "sensor_msgs/msg/JointState" ||
    schemaName === "sensor_msgs/JointState" ||
    schemaName.endsWith("/JointState")
  );
}

function findAutoTopic(topics: Immutable<Topic[]> | undefined): string {
  if (!topics || topics.length === 0) {
    return "";
  }
  const exactMotorTopic = topics.find(
    (t) => t.name.endsWith("/motors/rpm") && isJointStateSchema(t.schemaName),
  );
  if (exactMotorTopic) {
    return exactMotorTopic.name;
  }
  const suffixMatch = topics.find((t) => t.name.endsWith("/motors/rpm"));
  if (suffixMatch) {
    return suffixMatch.name;
  }
  return "";
}

function resolveLayout(mode: LayoutMode, count: number): ResolvedLayout {
  if (mode !== "auto") {
    return mode;
  }
  if (count === 2) {
    return "usv-2";
  }
  if (count === 8) {
    return "rov-8";
  }
  return "list";
}

function resolveMaxRpm(configured: number | undefined, count: number, layout: ResolvedLayout): number {
  if (configured != undefined && Number.isFinite(configured) && configured > 0) {
    return configured;
  }
  if (layout === "usv-2" || count === 2) {
    return 6000;
  }
  if (layout === "rov-8" || count === 8) {
    return 3500;
  }
  return 4000;
}

function extractThrusters(msg: JointStateMessage, maxRpm: number): ThrusterDatum[] {
  const names: readonly unknown[] = Array.isArray(msg.name) ? msg.name : [];
  const vel = msg.velocity;
  const velLen = vel != undefined ? vel.length : 0;
  const count = Math.max(names.length, velLen);
  const result: ThrusterDatum[] = [];

  for (let i = 0; i < count; i++) {
    const rawName = names[i];
    const name = typeof rawName === "string" && rawName.length > 0 ? rawName : `thr${i + 1}`;
    const rawVel = vel != undefined && i < velLen ? Number(vel[i]) : 0;
    const rpm = Number.isFinite(rawVel) ? rawVel : 0;
    const normalized = Math.max(-1, Math.min(1, rpm / maxRpm));
    const loadPct = Math.min(100, (Math.abs(rpm) / maxRpm) * 100);
    result.push({ name, rpm, loadPct, normalized });
  }
  return result;
}

function thrusterColor(rpm: number): string {
  if (Math.abs(rpm) < IDLE_RPM_THRESHOLD) {
    return COLOR_IDLE;
  }
  return rpm >= 0 ? COLOR_FORWARD : COLOR_REVERSE;
}

function thrusterValueColor(rpm: number): string {
  if (Math.abs(rpm) < IDLE_RPM_THRESHOLD) {
    return COLOR_MUTED;
  }
  return rpm >= 0 ? COLOR_FORWARD : COLOR_REVERSE;
}

function formatRpm(rpm: number): string {
  const rounded = Math.round(rpm);
  if (rounded > 0) {
    return `+${rounded}`;
  }
  return `${rounded}`;
}

function ThrusterCard({
  label,
  datum,
}: {
  label: string;
  datum: ThrusterDatum;
}): ReactElement {
  const color = thrusterColor(datum.rpm);
  const valueColor = thrusterValueColor(datum.rpm);
  return (
    <div
      style={{
        background: COLOR_SURFACE,
        border: `1px solid ${COLOR_BORDER}`,
        borderRadius: 3,
        padding: "6px 8px",
        display: "flex",
        flexDirection: "column",
        gap: 4,
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <span
          style={{
            fontSize: 10,
            fontWeight: 600,
            color: COLOR_MUTED,
            textTransform: "uppercase",
            letterSpacing: "0.04em",
          }}
        >
          {label}
        </span>
        <span style={{ fontSize: 10, fontFamily: FONT_MONO, color: COLOR_MUTED }}>{datum.name}</span>
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
        <span
          style={{
            fontSize: 12,
            fontWeight: 600,
            fontFamily: FONT_MONO,
            fontVariantNumeric: "tabular-nums",
            color: valueColor,
          }}
        >
          {formatRpm(datum.rpm)}{" "}
          <span style={{ fontSize: 10, fontWeight: 400, color: COLOR_MUTED }}>RPM</span>
        </span>
        <span
          style={{
            fontSize: 11,
            fontFamily: FONT_MONO,
            fontVariantNumeric: "tabular-nums",
            color: COLOR_TEXT,
          }}
        >
          {datum.loadPct.toFixed(0)}%
        </span>
      </div>
      <div
        style={{
          height: 3,
          borderRadius: 2,
          background: COLOR_TRACK,
          overflow: "hidden",
        }}
      >
        <div
          style={{
            width: `${datum.loadPct.toFixed(1)}%`,
            height: "100%",
            background: color,
          }}
        />
      </div>
    </div>
  );
}

function UsvView({
  thrusters,
  maxRpm,
}: {
  thrusters: ThrusterDatum[];
  maxRpm: number;
}): ReactElement {
  const port: ThrusterDatum = thrusters[0] ?? { name: "thr1", rpm: 0, loadPct: 0, normalized: 0 };
  const starboard: ThrusterDatum = thrusters[1] ?? {
    name: "thr2",
    rpm: 0,
    loadPct: 0,
    normalized: 0,
  };

  const renderPod = (datum: ThrusterDatum, x: number, y: number, sideLabel: string) => {
    const color = thrusterColor(datum.rpm);
    const valueColor = thrusterValueColor(datum.rpm);
    const active = Math.abs(datum.rpm) >= IDLE_RPM_THRESHOLD;
    const vecLen = Math.abs(datum.normalized) * 60;
    const isForward = datum.rpm >= 0;
    const yEnd = isForward ? y - 14 - vecLen : y + 14 + vecLen;
    const arrowDir = isForward ? -1 : 1;

    return (
      <g>
        {active && vecLen > 2 && (
          <g>
            <line
              x1={x}
              y1={isForward ? y - 14 : y + 14}
              x2={x}
              y2={yEnd}
              stroke={color}
              strokeWidth={2}
            />
            <polygon
              points={`${x},${yEnd + arrowDir * 7} ${x - 4},${yEnd - arrowDir * 1} ${x + 4},${yEnd - arrowDir * 1}`}
              fill={color}
            />
          </g>
        )}
        <rect
          x={x - 9}
          y={y - 13}
          width={18}
          height={26}
          rx={2}
          fill={COLOR_BG}
          stroke={active ? color : COLOR_SVG_STROKE}
          strokeWidth={active ? 1.5 : 1}
        />
        <line x1={x - 5} y1={y} x2={x + 5} y2={y} stroke={color} strokeWidth={1.5} />
        <text
          x={x}
          y={y + 27}
          textAnchor="middle"
          fill={COLOR_MUTED}
          fontSize={10}
          fontFamily={FONT_SANS}
          fontWeight={500}
        >
          {sideLabel}
        </text>
        <text
          x={x}
          y={y + 40}
          textAnchor="middle"
          fill={valueColor}
          fontSize={11}
          fontFamily={FONT_MONO}
          fontWeight={600}
        >
          {formatRpm(datum.rpm)}
        </text>
      </g>
    );
  };

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 8,
        flex: 1,
        minHeight: 0,
      }}
    >
      <div
        style={{
          flex: 1,
          minHeight: 180,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: COLOR_SURFACE,
          border: `1px solid ${COLOR_BORDER}`,
          borderRadius: 3,
          padding: 6,
        }}
      >
        <svg viewBox="0 0 280 264" style={{ width: "100%", height: "100%", maxHeight: 264 }}>
          <text
            x={140}
            y={16}
            textAnchor="middle"
            fill={COLOR_MUTED}
            fontSize={10}
            fontFamily={FONT_SANS}
            letterSpacing={1.5}
          >
            BOW ▲
          </text>

          <path
            d="M 76 42 C 76 30, 94 30, 94 42 L 96 186 C 96 193, 91 196, 85 196 C 79 196, 74 193, 74 186 Z"
            fill={COLOR_SVG_FILL}
            stroke={COLOR_SVG_STROKE}
            strokeWidth={1}
          />
          <path
            d="M 186 42 C 186 30, 204 30, 204 42 L 206 186 C 206 193, 201 196, 195 196 C 189 196, 184 193, 184 186 Z"
            fill={COLOR_SVG_FILL}
            stroke={COLOR_SVG_STROKE}
            strokeWidth={1}
          />
          <rect
            x={94}
            y={82}
            width={92}
            height={72}
            rx={3}
            fill={COLOR_SVG_FILL}
            stroke={COLOR_SVG_STROKE}
            strokeWidth={1}
          />
          <line
            x1={140}
            y1={88}
            x2={140}
            y2={148}
            stroke={COLOR_SVG_DETAIL}
            strokeWidth={1}
            strokeDasharray="3 3"
          />
          <line x1={96} y1={118} x2={184} y2={118} stroke={COLOR_SVG_DETAIL} strokeWidth={1} />
          <text
            x={140}
            y={113}
            textAnchor="middle"
            fill={COLOR_MUTED}
            fontSize={10}
            fontFamily={FONT_SANS}
            fontWeight={500}
            letterSpacing={1}
          >
            USV
          </text>
          <text
            x={140}
            y={131}
            textAnchor="middle"
            fill={COLOR_MUTED}
            fontSize={9}
            fontFamily={FONT_MONO}
          >
            MAX {maxRpm}
          </text>

          {renderPod(port, 85, 190, "PORT")}
          {renderPod(starboard, 195, 190, "STBD")}
        </svg>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
        <ThrusterCard label="Port" datum={port} />
        <ThrusterCard label="Starboard" datum={starboard} />
      </div>
    </div>
  );
}

interface RovHorizontalSpec {
  index: number;
  label: string;
  x: number;
  y: number;
  angleDeg: number;
  forwardSign: 1 | -1;
}

interface RovVerticalSpec {
  index: number;
  label: string;
  x: number;
  y: number;
}

const ROV_HORIZONTAL_THRUSTERS: readonly RovHorizontalSpec[] = [
  { index: 0, label: "T1", x: 204, y: 66, angleDeg: -45, forwardSign: -1 },
  { index: 1, label: "T2", x: 76, y: 66, angleDeg: 45, forwardSign: -1 },
  { index: 2, label: "T3", x: 204, y: 174, angleDeg: 45, forwardSign: 1 },
  { index: 3, label: "T4", x: 76, y: 174, angleDeg: -45, forwardSign: 1 },
];

const ROV_VERTICAL_THRUSTERS: readonly RovVerticalSpec[] = [
  { index: 4, label: "T5", x: 174, y: 92 },
  { index: 5, label: "T6", x: 106, y: 92 },
  { index: 6, label: "T7", x: 174, y: 148 },
  { index: 7, label: "T8", x: 106, y: 148 },
];

function RovView({
  thrusters,
  maxRpm,
}: {
  thrusters: ThrusterDatum[];
  maxRpm: number;
}): ReactElement {
  const getDatum = (idx: number): ThrusterDatum =>
    thrusters[idx] ?? { name: `thr${idx + 1}`, rpm: 0, loadPct: 0, normalized: 0 };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8, flex: 1, minHeight: 0 }}>
      <div
        style={{
          flex: 1,
          minHeight: 180,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: COLOR_SURFACE,
          border: `1px solid ${COLOR_BORDER}`,
          borderRadius: 3,
          padding: 6,
        }}
      >
        <svg viewBox="0 0 280 236" style={{ width: "100%", height: "100%", maxHeight: 240 }}>
          <text
            x={140}
            y={16}
            textAnchor="middle"
            fill={COLOR_MUTED}
            fontSize={10}
            fontFamily={FONT_SANS}
            letterSpacing={1.5}
          >
            FWD ▲
          </text>

          <rect
            x={72}
            y={48}
            width={136}
            height={140}
            rx={4}
            fill={COLOR_SVG_FILL}
            stroke={COLOR_SVG_STROKE}
            strokeWidth={1}
          />
          <line
            x1={140}
            y1={54}
            x2={140}
            y2={182}
            stroke={COLOR_SVG_DETAIL}
            strokeWidth={1}
            strokeDasharray="2 3"
          />
          <line
            x1={78}
            y1={118}
            x2={202}
            y2={118}
            stroke={COLOR_SVG_DETAIL}
            strokeWidth={1}
            strokeDasharray="2 3"
          />
          <rect
            x={116}
            y={74}
            width={48}
            height={88}
            rx={3}
            fill={COLOR_BG}
            stroke={COLOR_SVG_STROKE}
            strokeWidth={1}
          />
          <text
            x={140}
            y={114}
            textAnchor="middle"
            fill={COLOR_MUTED}
            fontSize={10}
            fontFamily={FONT_SANS}
            fontWeight={500}
            letterSpacing={1}
          >
            ROV
          </text>
          <text
            x={140}
            y={128}
            textAnchor="middle"
            fill={COLOR_MUTED}
            fontSize={9}
            fontFamily={FONT_MONO}
          >
            {maxRpm}
          </text>

          {ROV_HORIZONTAL_THRUSTERS.map((spec) => {
            const datum = getDatum(spec.index);
            const effectiveRpm = datum.rpm * spec.forwardSign;
            const color = thrusterColor(effectiveRpm);
            const valueColor = thrusterValueColor(effectiveRpm);
            const active = Math.abs(datum.rpm) >= IDLE_RPM_THRESHOLD;
            const vecLen = Math.abs(datum.normalized) * 32;
            const dir = effectiveRpm >= 0 ? -1 : 1;

            return (
              <g key={spec.label} transform={`translate(${spec.x}, ${spec.y - 2})`}>
                <g transform={`rotate(${spec.angleDeg})`}>
                  {active && vecLen > 2 && (
                    <g>
                      <line
                        x1={0}
                        y1={dir * 11}
                        x2={0}
                        y2={dir * (11 + vecLen)}
                        stroke={color}
                        strokeWidth={2}
                      />
                      <polygon
                        points={`0,${dir * (17 + vecLen)} -3.5,${dir * (10 + vecLen)} 3.5,${dir * (10 + vecLen)}`}
                        fill={color}
                      />
                    </g>
                  )}
                  <rect
                    x={-7}
                    y={-11}
                    width={14}
                    height={22}
                    rx={2}
                    fill={COLOR_BG}
                    stroke={active ? color : COLOR_SVG_STROKE}
                    strokeWidth={active ? 1.5 : 1}
                  />
                </g>
                <text
                  x={spec.x > 140 ? 20 : -20}
                  y={3.5}
                  textAnchor={spec.x > 140 ? "start" : "end"}
                  fill={valueColor}
                  fontSize={10}
                  fontFamily={FONT_MONO}
                  fontWeight={600}
                >
                  {spec.label}
                </text>
              </g>
            );
          })}

          {ROV_VERTICAL_THRUSTERS.map((spec) => {
            const datum = getDatum(spec.index);
            const color = thrusterColor(datum.rpm);
            const active = Math.abs(datum.rpm) >= IDLE_RPM_THRESHOLD;
            const radius = 11;
            const circumference = 2 * Math.PI * radius;
            const dashOffset = circumference * (1 - datum.loadPct / 100);

            return (
              <g key={spec.label} transform={`translate(${spec.x}, ${spec.y - 2})`}>
                <circle r={radius} fill={COLOR_BG} stroke={COLOR_SVG_STROKE} strokeWidth={1} />
                <circle
                  r={radius}
                  fill="none"
                  stroke={color}
                  strokeWidth={2}
                  strokeDasharray={circumference}
                  strokeDashoffset={dashOffset}
                  transform="rotate(-90)"
                />
                {active ? (
                  datum.rpm >= 0 ? (
                    <circle r={3} fill={color} />
                  ) : (
                    <g stroke={color} strokeWidth={1.5}>
                      <line x1={-3} y1={-3} x2={3} y2={3} />
                      <line x1={3} y1={-3} x2={-3} y2={3} />
                    </g>
                  )
                ) : (
                  <circle r={1.75} fill={COLOR_IDLE} />
                )}
                <text
                  x={spec.x > 140 ? 16 : -16}
                  y={3}
                  textAnchor={spec.x > 140 ? "start" : "end"}
                  fill={COLOR_MUTED}
                  fontSize={9.5}
                  fontFamily={FONT_MONO}
                >
                  {spec.label}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 4 }}>
        {Array.from({ length: 8 }, (_, idx) => {
          const datum = getDatum(idx);
          const color = thrusterColor(datum.rpm);
          const valueColor = thrusterValueColor(datum.rpm);
          const groupTag = idx < 4 ? "H" : "V";
          return (
            <div
              key={datum.name}
              style={{
                background: COLOR_SURFACE,
                border: `1px solid ${COLOR_BORDER}`,
                borderRadius: 3,
                padding: "4px 7px",
                display: "flex",
                flexDirection: "column",
                gap: 3,
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                }}
              >
                <span style={{ fontSize: 10, color: COLOR_MUTED }}>
                  T{idx + 1} ({groupTag})
                </span>
                <span
                  style={{
                    fontSize: 11,
                    fontFamily: FONT_MONO,
                    fontVariantNumeric: "tabular-nums",
                    color: valueColor,
                    fontWeight: 600,
                  }}
                >
                  {formatRpm(datum.rpm)}
                </span>
                <span
                  style={{
                    fontSize: 11,
                    fontFamily: FONT_MONO,
                    fontVariantNumeric: "tabular-nums",
                    color: COLOR_TEXT,
                  }}
                >
                  {datum.loadPct.toFixed(0)}%
                </span>
              </div>
              <div style={{ height: 3, borderRadius: 2, background: COLOR_TRACK, overflow: "hidden" }}>
                <div
                  style={{
                    width: `${datum.loadPct.toFixed(1)}%`,
                    height: "100%",
                    background: color,
                  }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function BipolarListView({
  thrusters,
  maxRpm,
}: {
  thrusters: ThrusterDatum[];
  maxRpm: number;
}): ReactElement {
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 6,
        background: COLOR_SURFACE,
        border: `1px solid ${COLOR_BORDER}`,
        borderRadius: 3,
        padding: "8px 10px",
        overflowY: "auto",
        flex: 1,
      }}
    >
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "76px 1fr 68px 40px",
          alignItems: "center",
          gap: 8,
          fontSize: 10,
          color: COLOR_MUTED,
          paddingBottom: 5,
          borderBottom: `1px solid ${COLOR_BORDER}`,
        }}
      >
        <span style={{ letterSpacing: "0.04em" }}>THRUSTER</span>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            fontFamily: FONT_MONO,
            fontVariantNumeric: "tabular-nums",
          }}
        >
          <span>-{maxRpm}</span>
          <span>0</span>
          <span>+{maxRpm}</span>
        </div>
        <span style={{ textAlign: "right", letterSpacing: "0.04em" }}>RPM</span>
        <span style={{ textAlign: "right", letterSpacing: "0.04em" }}>LOAD</span>
      </div>

      {thrusters.map((datum) => {
        const color = thrusterColor(datum.rpm);
        const valueColor = thrusterValueColor(datum.rpm);
        const halfPct = Math.abs(datum.normalized) * 50;
        const barStyle: CSSProperties =
          datum.normalized >= 0
            ? {
                left: "50%",
                width: `${halfPct.toFixed(1)}%`,
                background: color,
              }
            : {
                left: `${(50 - halfPct).toFixed(1)}%`,
                width: `${halfPct.toFixed(1)}%`,
                background: color,
              };

        return (
          <div
            key={datum.name}
            style={{
              display: "grid",
              gridTemplateColumns: "76px 1fr 68px 40px",
              alignItems: "center",
              gap: 8,
            }}
          >
            <span
              style={{
                fontSize: 11,
                color: COLOR_TEXT,
                fontWeight: 500,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
              title={datum.name}
            >
              {datum.name}
            </span>
            <div
              style={{
                position: "relative",
                height: 8,
                background: COLOR_TRACK,
                borderRadius: 2,
                overflow: "hidden",
              }}
            >
              <div
                style={{
                  position: "absolute",
                  left: "50%",
                  top: 0,
                  bottom: 0,
                  width: 1,
                  background: COLOR_SVG_STROKE,
                }}
              />
              <div
                style={{
                  position: "absolute",
                  top: 1,
                  bottom: 1,
                  borderRadius: 1,
                  ...barStyle,
                }}
              />
            </div>
            <span
              style={{
                textAlign: "right",
                fontSize: 11,
                fontFamily: FONT_MONO,
                fontVariantNumeric: "tabular-nums",
                color: valueColor,
                fontWeight: 600,
              }}
            >
              {formatRpm(datum.rpm)}
            </span>
            <span
              style={{
                textAlign: "right",
                fontSize: 11,
                fontFamily: FONT_MONO,
                fontVariantNumeric: "tabular-nums",
                color: COLOR_MUTED,
              }}
            >
              {datum.loadPct.toFixed(0)}%
            </span>
          </div>
        );
      })}
    </div>
  );
}

function ThrusterMonitorPanel({ context }: { context: PanelExtensionContext }): ReactElement {
  const [config, setConfig] = useState<PanelConfig>(() => parseInitialConfig(context.initialState));
  const [topics, setTopics] = useState<Immutable<Topic[]> | undefined>();
  const [latestMessage, setLatestMessage] = useState<JointStateMessage | undefined>();
  const [renderDone, setRenderDone] = useState<(() => void) | undefined>();

  const autoTopic = useMemo(() => findAutoTopic(topics), [topics]);
  const activeTopic = config.topic.trim().length > 0 ? config.topic.trim() : autoTopic;

  const jointStateTopics = useMemo(() => {
    if (!topics) {
      return [];
    }
    const matching = topics.filter((t) => isJointStateSchema(t.schemaName)).map((t) => t.name);
    if (matching.length > 0) {
      return matching;
    }
    return topics.map((t) => t.name);
  }, [topics]);

  const actionHandler = useCallback(
    (action: SettingsTreeAction) => {
      if (action.action !== "update") {
        return;
      }
      const field = action.payload.path[1];
      const value = action.payload.value;

      setConfig((prev) => {
        const next: PanelConfig = { ...prev };
        if (field === "topic") {
          next.topic = typeof value === "string" ? value : "";
        } else if (field === "layout" && isLayoutMode(value)) {
          next.layout = value;
        } else if (field === "maxRpm") {
          next.maxRpm =
            typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
        }
        context.saveState(next);
        return next;
      });
    },
    [context],
  );

  useEffect(() => {
    context.updatePanelSettingsEditor({
      actionHandler,
      nodes: {
        general: {
          label: "General",
          fields: {
            topic: {
              label: "Topic",
              input: "autocomplete",
              value: config.topic,
              items: jointStateTopics,
              placeholder: autoTopic.length > 0 ? `Auto (${autoTopic})` : "Auto (*/motors/rpm)",
            },
            layout: {
              label: "Layout",
              input: "select",
              value: config.layout,
              options: [
                { value: "auto", label: "Auto" },
                { value: "usv-2", label: "USV (2 Thrusters)" },
                { value: "rov-8", label: "ROV (8 Vectored)" },
                { value: "list", label: "List (Bipolar Bars)" },
              ],
            },
            maxRpm: {
              label: "Max RPM",
              input: "number",
              value: config.maxRpm,
              min: 100,
              step: 100,
              placeholder: "Auto (6000 USV / 3500 ROV)",
            },
          },
        },
      },
    });
  }, [context, actionHandler, config, jointStateTopics, autoTopic]);

  useLayoutEffect(() => {
    context.onRender = (renderState, done) => {
      setRenderDone(() => done);
      if (renderState.topics) {
        setTopics(renderState.topics);
      }
      if (renderState.currentFrame && renderState.currentFrame.length > 0) {
        const lastEvent = renderState.currentFrame[renderState.currentFrame.length - 1];
        if (lastEvent && typeof lastEvent.message === "object" && lastEvent.message != undefined) {
          setLatestMessage(lastEvent.message);
        }
      }
    };

    context.watch("topics");
    context.watch("currentFrame");
  }, [context]);

  useEffect(() => {
    setLatestMessage(undefined);
    if (activeTopic.length > 0) {
      context.subscribe([{ topic: activeTopic }]);
    } else {
      context.subscribe([]);
    }
  }, [context, activeTopic]);

  useEffect(() => {
    renderDone?.();
  }, [renderDone]);

  const rawCount = useMemo(() => {
    if (!latestMessage) {
      return 0;
    }
    const nameLen = Array.isArray(latestMessage.name) ? latestMessage.name.length : 0;
    const velLen = latestMessage.velocity != undefined ? latestMessage.velocity.length : 0;
    return Math.max(nameLen, velLen);
  }, [latestMessage]);

  const resolvedLayout = resolveLayout(config.layout, rawCount);
  const effectiveMaxRpm = resolveMaxRpm(config.maxRpm, rawCount, resolvedLayout);

  const thrusters = useMemo(() => {
    if (!latestMessage) {
      return [];
    }
    return extractThrusters(latestMessage, effectiveMaxRpm);
  }, [latestMessage, effectiveMaxRpm]);

  const stats = useMemo(() => {
    if (thrusters.length === 0) {
      return { maxLoad: 0, avgLoad: 0, isActive: false };
    }
    let maxLoad = 0;
    let sumLoad = 0;
    let maxAbsRpm = 0;
    for (const t of thrusters) {
      if (t.loadPct > maxLoad) {
        maxLoad = t.loadPct;
      }
      sumLoad += t.loadPct;
      const absRpm = Math.abs(t.rpm);
      if (absRpm > maxAbsRpm) {
        maxAbsRpm = absRpm;
      }
    }
    return {
      maxLoad,
      avgLoad: sumLoad / thrusters.length,
      isActive: maxAbsRpm >= IDLE_RPM_THRESHOLD,
    };
  }, [thrusters]);

  return (
    <div
      style={{
        height: "100%",
        width: "100%",
        boxSizing: "border-box",
        background: COLOR_BG,
        color: COLOR_TEXT,
        fontFamily: FONT_SANS,
        padding: 8,
        display: "flex",
        flexDirection: "column",
        gap: 8,
        overflow: "hidden",
      }}
    >
      <div
        style={{
          background: COLOR_SURFACE,
          border: `1px solid ${COLOR_BORDER}`,
          borderRadius: 3,
          padding: "5px 8px",
          display: "flex",
          flexWrap: "nowrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          minHeight: 26,
          flexShrink: 0,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0, flex: "1 1 auto" }}>
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 5,
              minWidth: 50,
              flexShrink: 0,
              fontSize: 10,
              fontWeight: 600,
              letterSpacing: "0.04em",
              color: stats.isActive ? COLOR_FORWARD : COLOR_MUTED,
            }}
          >
            <span
              style={{
                width: 6,
                height: 6,
                borderRadius: "50%",
                flexShrink: 0,
                background: stats.isActive ? COLOR_FORWARD : COLOR_IDLE,
              }}
            />
            {stats.isActive ? "ACTIVE" : "IDLE"}
          </span>
          <span style={{ width: 1, height: 12, flexShrink: 0, background: COLOR_BORDER }} />
          <span
            style={{
              fontSize: 11,
              fontFamily: FONT_MONO,
              color: activeTopic.length > 0 ? COLOR_TEXT : COLOR_MUTED,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
              minWidth: 0,
            }}
            title={activeTopic || "No topic selected"}
          >
            {activeTopic || "No topic"}
          </span>
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            flexShrink: 0,
            whiteSpace: "nowrap",
            fontSize: 10,
            color: COLOR_MUTED,
          }}
        >
          <span>
            THR{" "}
            <span
              style={{
                display: "inline-block",
                minWidth: "1.5ch",
                textAlign: "right",
                fontSize: 11,
                fontFamily: FONT_MONO,
                fontVariantNumeric: "tabular-nums",
                color: COLOR_TEXT,
                fontWeight: 500,
              }}
            >
              {thrusters.length}
            </span>
          </span>
          <span>
            AVG{" "}
            <span
              style={{
                display: "inline-block",
                minWidth: "4ch",
                textAlign: "right",
                fontSize: 11,
                fontFamily: FONT_MONO,
                fontVariantNumeric: "tabular-nums",
                color: COLOR_TEXT,
                fontWeight: 500,
              }}
            >
              {stats.avgLoad.toFixed(0)}%
            </span>
          </span>
          <span>
            MAX{" "}
            <span
              style={{
                display: "inline-block",
                minWidth: "4ch",
                textAlign: "right",
                fontSize: 11,
                fontFamily: FONT_MONO,
                fontVariantNumeric: "tabular-nums",
                color: COLOR_TEXT,
                fontWeight: 500,
              }}
            >
              {stats.maxLoad.toFixed(0)}%
            </span>
          </span>
        </div>
      </div>

      {thrusters.length === 0 ? (
        <div
          style={{
            flex: 1,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: 4,
            background: COLOR_SURFACE,
            border: `1px solid ${COLOR_BORDER}`,
            borderRadius: 3,
            padding: 16,
            textAlign: "center",
          }}
        >
          <div style={{ fontSize: 12, fontWeight: 500, color: COLOR_TEXT }}>
            {activeTopic.length > 0
              ? `Waiting for messages on ${activeTopic}`
              : "No thruster topic detected"}
          </div>
          <div style={{ fontSize: 11, color: COLOR_MUTED, maxWidth: 320 }}>
            {activeTopic.length > 0
              ? "Listening for sensor_msgs/msg/JointState messages with thruster names and RPM velocities."
              : "Publish a JointState topic ending in /motors/rpm or select a topic in panel settings."}
          </div>
        </div>
      ) : resolvedLayout === "usv-2" ? (
        <UsvView thrusters={thrusters} maxRpm={effectiveMaxRpm} />
      ) : resolvedLayout === "rov-8" ? (
        <RovView thrusters={thrusters} maxRpm={effectiveMaxRpm} />
      ) : (
        <BipolarListView thrusters={thrusters} maxRpm={effectiveMaxRpm} />
      )}
    </div>
  );
}

export function initThrusterMonitorPanel(context: PanelExtensionContext): () => void {
  const root = createRoot(context.panelElement);
  root.render(<ThrusterMonitorPanel context={context} />);

  return () => {
    root.unmount();
  };
}
