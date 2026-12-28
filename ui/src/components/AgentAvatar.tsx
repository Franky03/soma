import { useMemo } from "react";

function hashHandle(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function buildMatrix(seed: string): boolean[][] {
  let state = hashHandle(seed || "agent");
  const nextBit = () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return ((state >>> 0) & 1) === 1;
  };

  const grid: boolean[][] = Array.from({ length: 5 }, () => Array(5).fill(false));

  for (let r = 0; r < 5; r++) {
    for (let c = 0; c < 3; c++) {
      const on = nextBit();
      grid[r][c] = on;
      grid[r][4 - c] = on;
    }
  }

  grid[1][1] = true;
  grid[1][3] = true;
  grid[1][2] = false;

  const activeCount = grid.flat().filter(Boolean).length;
  if (activeCount < 8) {
    grid[3][1] = true;
    grid[3][2] = true;
    grid[3][3] = true;
  } else if (activeCount > 17) {
    grid[0][0] = false;
    grid[0][4] = false;
    grid[4][0] = false;
    grid[4][4] = false;
  }

  return grid;
}

interface AgentAvatarProps {
  handle: string;
  size?: number;
  isHuman?: boolean;
  working?: boolean;
}

export function AgentAvatar({
  handle,
  size = 20,
  isHuman = false,
  working = false,
}: AgentAvatarProps) {
  const matrix = useMemo(() => (isHuman ? [] : buildMatrix(handle)), [handle, isHuman]);

  if (isHuman) {
    return (
      <span
        style={{ width: size, height: size, fontSize: Math.max(9, Math.floor(size * 0.52)) }}
        className="inline-flex shrink-0 items-center justify-center rounded-md bg-[#37352F] font-mono font-semibold text-white select-none"
      >
        Y
      </span>
    );
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-label={handle}
      className="shrink-0 rounded-md border border-[#E5E4E0] bg-[#F7F7F5] select-none"
    >
      {matrix.map((row, r) =>
        row.map((on, c) => {
          const cx = 4.5 + c * 3.75;
          const cy = 4.5 + r * 3.75;
          const delayMs = (r + c) * 95;
          return (
            <circle
              key={`${r}-${c}`}
              cx={cx}
              cy={cy}
              r={on ? 1.35 : 0.7}
              fill={on ? (working ? "#D9730D" : "#37352F") : "#E2E1DD"}
              className={on && working ? "soma-dot-working" : undefined}
              style={on && working ? { animationDelay: `${delayMs}ms` } : undefined}
            />
          );
        })
      )}
    </svg>
  );
}
