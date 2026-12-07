import { isWhot, numberOf, shapeOf, SPECIAL_NAMES } from "@/lib/cards";

export const SHAPE_COLORS = ["", "#d23a2f", "#1f6bb8", "#25272b", "#d98a00", "#7a3fa6", "#7a3fa6"];

/** Draws one shape centered at (cx, cy) with a nominal radius r. */
export function ShapeGlyph({
  shape,
  cx,
  cy,
  r,
  color,
}: {
  shape: number;
  cx: number;
  cy: number;
  r: number;
  color: string;
}) {
  switch (shape) {
    case 1:
      return <circle cx={cx} cy={cy} r={r} fill={color} />;
    case 2: {
      const h = r * 1.8;
      const pts = `${cx},${cy - h / 2} ${cx + r * 1.05},${cy + h / 2} ${cx - r * 1.05},${cy + h / 2}`;
      return <polygon points={pts} fill={color} />;
    }
    case 3: {
      const t = r * 0.55;
      return (
        <g fill={color}>
          <rect x={cx - t / 2} y={cy - r} width={t} height={r * 2} rx={t * 0.15} />
          <rect x={cx - r} y={cy - t / 2} width={r * 2} height={t} rx={t * 0.15} />
        </g>
      );
    }
    case 4:
      return <rect x={cx - r * 0.9} y={cy - r * 0.9} width={r * 1.8} height={r * 1.8} rx={r * 0.12} fill={color} />;
    case 5: {
      const pts: string[] = [];
      for (let i = 0; i < 10; i++) {
        const a = -Math.PI / 2 + (i * Math.PI) / 5;
        const rad = i % 2 === 0 ? r * 1.15 : r * 0.48;
        pts.push(`${(cx + Math.cos(a) * rad).toFixed(2)},${(cy + Math.sin(a) * rad).toFixed(2)}`);
      }
      return <polygon points={pts.join(" ")} fill={color} />;
    }
    default:
      return null;
  }
}

function Corner({ card, color }: { card: number; color: string }) {
  const n = numberOf(card);
  return (
    <g>
      <text x="13" y="26" textAnchor="middle" fontSize="19" fontWeight="800" fill={color} fontFamily="var(--font-card)">
        {n}
      </text>
      <ShapeGlyph shape={shapeOf(card)} cx={13} cy={38} r={5.2} color={color} />
    </g>
  );
}

export type CardProps = {
  /** card id, or 0 for a face-down card */
  card: number;
  width?: number;
  glow?: "legal" | "dim" | null;
  selected?: boolean;
  onClick?: () => void;
  label?: string;
};

export default function CardView({ card, width = 92, glow = null, selected = false, onClick, label }: CardProps) {
  const h = (width * 150) / 100;
  const cls = ["card", glow ? `card-${glow}` : "", selected ? "card-selected" : "", onClick ? "card-click" : ""].join(
    " ",
  );
  const common = {
    width,
    height: h,
    viewBox: "0 0 100 150",
    className: cls,
    role: onClick ? "button" : "img",
  } as const;
  const props = onClick
    ? { onClick, tabIndex: 0, onKeyDown: (e: React.KeyboardEvent) => (e.key === "Enter" || e.key === " ") && onClick() }
    : {};

  if (card === 0) {
    return (
      <svg {...common} {...props} aria-label={label ?? "Face-down card"}>
        <rect x="2" y="2" width="96" height="146" rx="10" fill="#7d1d2c" stroke="#f4e9cf" strokeWidth="3" />
        <rect
          x="9"
          y="9"
          width="82"
          height="132"
          rx="6"
          fill="none"
          stroke="#f4e9cf"
          strokeOpacity="0.55"
          strokeWidth="1.5"
        />
        <g opacity="0.22" stroke="#f4e9cf" strokeWidth="1">
          {Array.from({ length: 9 }).map((_, i) => (
            <path key={i} d={`M ${-20 + i * 18} 150 L ${40 + i * 18} 0`} />
          ))}
        </g>
        <text
          x="50"
          y="82"
          textAnchor="middle"
          fontSize="23"
          fontWeight="900"
          fill="#f4e9cf"
          fontFamily="var(--font-card)"
          letterSpacing="1"
        >
          WHOT
        </text>
      </svg>
    );
  }

  if (isWhot(card)) {
    return (
      <svg {...common} {...props} aria-label={label ?? "Whot 20, wild"}>
        <rect x="2" y="2" width="96" height="146" rx="10" fill="#f9f1db" stroke="#3b1450" strokeWidth="3" />
        <rect x="8" y="8" width="84" height="134" rx="7" fill="url(#whotg)" />
        <defs>
          <linearGradient id="whotg" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#8a2fa8" />
            <stop offset="1" stopColor="#c23a2f" />
          </linearGradient>
        </defs>
        <ShapeGlyph shape={5} cx={50} cy={48} r={14} color="#f9f1db" />
        <text
          x="50"
          y="98"
          textAnchor="middle"
          fontSize="38"
          fontWeight="900"
          fill="#f9f1db"
          fontFamily="var(--font-card)"
        >
          20
        </text>
        <text
          x="50"
          y="122"
          textAnchor="middle"
          fontSize="15"
          fontWeight="800"
          fill="#f9f1db"
          letterSpacing="2"
          fontFamily="var(--font-card)"
        >
          WHOT
        </text>
      </svg>
    );
  }

  const shape = shapeOf(card);
  const n = numberOf(card);
  const color = SHAPE_COLORS[shape];
  const special = SPECIAL_NAMES[n];
  return (
    <svg
      {...common}
      {...props}
      aria-label={label ?? `${["", "circle", "triangle", "cross", "square", "star"][shape]} ${n}`}
    >
      <rect x="2" y="2" width="96" height="146" rx="10" fill="#f9f1db" stroke={color} strokeWidth="3" />
      <rect
        x="7"
        y="7"
        width="86"
        height="136"
        rx="6"
        fill="none"
        stroke={color}
        strokeOpacity="0.35"
        strokeWidth="1"
      />
      <Corner card={card} color={color} />
      <g transform="rotate(180 50 75)">
        <Corner card={card} color={color} />
      </g>
      <ShapeGlyph shape={shape} cx={50} cy={72} r={22} color={color} />
      {special ? (
        <text
          x="50"
          y="118"
          textAnchor="middle"
          fontSize="9.5"
          fontWeight="800"
          fill={color}
          letterSpacing="0.6"
          fontFamily="var(--font-card)"
        >
          {special.toUpperCase()}
        </text>
      ) : null}
    </svg>
  );
}

export function ShapeBadge({ shape, size = 34 }: { shape: number; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden>
      <circle cx="20" cy="20" r="19" fill="#f9f1db" stroke={SHAPE_COLORS[shape]} strokeWidth="2" />
      <ShapeGlyph shape={shape} cx={20} cy={20} r={9} color={SHAPE_COLORS[shape]} />
    </svg>
  );
}
