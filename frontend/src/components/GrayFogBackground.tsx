import { useMediaQuery } from "../hooks/useMediaQuery";

interface StarMote {
  left: string;
  top: string;
  size: number;
  duration: number;
  delay: number;
  crimson?: boolean;
}

const STAR_MOTES: readonly StarMote[] = [
  { left: "8%", top: "18%", size: 2, duration: 11, delay: 0 },
  { left: "16%", top: "64%", size: 2, duration: 14, delay: -3, crimson: true },
  { left: "24%", top: "32%", size: 1.5, duration: 12, delay: -6 },
  { left: "31%", top: "78%", size: 2.5, duration: 15, delay: -2 },
  { left: "42%", top: "14%", size: 2, duration: 13, delay: -4, crimson: true },
  { left: "51%", top: "48%", size: 1.5, duration: 10, delay: -7 },
  { left: "63%", top: "24%", size: 2, duration: 14, delay: -1 },
  { left: "72%", top: "70%", size: 2.5, duration: 16, delay: -5, crimson: true },
  { left: "84%", top: "19%", size: 2, duration: 12, delay: -8 },
  { left: "91%", top: "54%", size: 1.5, duration: 13, delay: -3 },
  { left: "12%", top: "86%", size: 2, duration: 15, delay: -9 },
  { left: "78%", top: "88%", size: 2, duration: 11, delay: -2 },
  // Desktop-only extra motes
  { left: "29%", top: "46%", size: 1.5, duration: 14, delay: -5 },
  { left: "47%", top: "82%", size: 2, duration: 12, delay: -1, crimson: true },
  { left: "58%", top: "62%", size: 2, duration: 15, delay: -6 },
  { left: "68%", top: "38%", size: 1.5, duration: 13, delay: -4 },
  { left: "88%", top: "36%", size: 2.5, duration: 16, delay: -7 },
  { left: "36%", top: "22%", size: 1.5, duration: 11, delay: -2 },
];

export function GrayFogBackground() {
  const isMobile = useMediaQuery("(max-width: 767px)");
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");

  const visibleMotes = reducedMotion
    ? []
    : isMobile
      ? STAR_MOTES.slice(0, 12)
      : STAR_MOTES;

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden"
    >
      {/* Multi-plane Sefirah Castle Gray Fog */}
      <div className="fog-base absolute inset-0" />
      <div className="fog-bank-a absolute -inset-[20%]" />
      <div className="fog-bank-b absolute -inset-[20%]" />
      <div className="fog-vignette absolute inset-0" />
      <div className="fog-grain absolute inset-0" />

      {/* Lightweight GPU-composited pure-CSS starlight & crimson motes */}
      {visibleMotes.map((mote, index) => (
        <span
          key={index}
          className={`fog-mote absolute ${
            mote.crimson
              ? "bg-crimson-flare shadow-[0_0_8px_rgba(230,57,70,0.75)]"
              : "bg-ink-silver"
          }`}
          style={{
            left: mote.left,
            top: mote.top,
            width: `${mote.size}px`,
            height: `${mote.size}px`,
            animationDuration: `${mote.duration}s`,
            animationDelay: `${mote.delay}s`,
          }}
        />
      ))}
    </div>
  );
}
