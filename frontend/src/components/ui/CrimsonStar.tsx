interface CrimsonStarProps {
  size?: number;
  pulse?: boolean;
  variant?: "crimson" | "gold" | "dim";
  className?: string;
}

const VARIANT_FILL: Record<NonNullable<CrimsonStarProps["variant"]>, string> = {
  crimson: "#e63946",
  gold: "#c8a96e",
  dim: "#64748b",
};

const VARIANT_GLOW: Record<NonNullable<CrimsonStarProps["variant"]>, string> = {
  crimson: "drop-shadow(0 0 6px rgba(230, 57, 70, 0.72))",
  gold: "drop-shadow(0 0 6px rgba(200, 169, 110, 0.72))",
  dim: "none",
};

export function CrimsonStar({
  size = 14,
  pulse = false,
  variant = "crimson",
  className = "",
}: CrimsonStarProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 512 512"
      aria-hidden="true"
      className={`shrink-0 ${pulse ? "star-breathe" : ""} ${className}`}
      style={{ filter: VARIANT_GLOW[variant] }}
    >
      <path
        d="M256 92 L286 226 L420 256 L286 286 L256 420 L226 286 L92 256 L226 226 Z"
        fill={VARIANT_FILL[variant]}
      />
      {variant !== "dim" && (
        <circle cx="256" cy="256" r="24" fill="#f9f3eb" opacity="0.88" />
      )}
    </svg>
  );
}
