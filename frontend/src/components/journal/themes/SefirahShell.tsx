import { useEffect, useRef } from "react";
import {
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Download,
  Maximize2,
  Minimize2,
  RefreshCw,
} from "lucide-react";
import { CrimsonStar } from "../../ui/CrimsonStar";
import { JournalMarkdownPreview } from "../JournalMarkdownPreview";
import { JournalCardDeck } from "../shared/JournalCardDeck";
import { JournalEditorPane } from "../shared/JournalEditorPane";
import { JournalStreamList } from "../shared/JournalStreamList";
import {
  getReadingClasses,
  type JournalDayStripItem,
  type JournalShellProps,
} from "./types";

interface FogMote {
  x: number;
  y: number;
  r: number;
  vx: number;
  vy: number;
  a: number;
}

interface StarRipple {
  x: number;
  y: number;
  r: number;
  alpha: number;
}

function SefirahSkyCanvas({
  days,
  selectedDate,
  isDayTab,
  rippleSignal,
  onPickDay,
}: {
  days: JournalDayStripItem[];
  selectedDate: string;
  isDayTab: boolean;
  rippleSignal: number;
  onPickDay: (date: string) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ripplesRef = useRef<StarRipple[]>([]);
  const daysRef = useRef(days);
  const selectedRef = useRef(selectedDate);
  const isDayTabRef = useRef(isDayTab);
  const onPickDayRef = useRef(onPickDay);

  daysRef.current = days;
  selectedRef.current = selectedDate;
  isDayTabRef.current = isDayTab;
  onPickDayRef.current = onPickDay;

  useEffect(() => {
    if (rippleSignal === 0) return;
    const list = daysRef.current;
    const idx = list.findIndex((d) => d.date === selectedRef.current);
    const yFracs = [0.64, 0.44, 0.58, 0.38, 0.54, 0.42, 0.52];
    const xFrac =
      idx >= 0 ? (idx + 0.65) / (Math.max(1, list.length) + 0.3) : 0.5;
    const yFrac = idx >= 0 ? yFracs[idx % yFracs.length] : 0.5;
    ripplesRef.current.push({ x: xFrac, y: yFrac, r: 6, alpha: 0.95 });
  }, [rippleSignal]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const prefersReduced = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;

    const fogMotes: FogMote[] = Array.from({ length: 14 }, (_, i) => ({
      x: ((i * 73) % 100) / 100,
      y: ((i * 41) % 100) / 100,
      r: 46 + (i % 4) * 20,
      vx: (i % 2 === 0 ? 1 : -1) * (0.00035 + (i % 3) * 0.00018),
      vy: (i % 3 === 0 ? -1 : 1) * 0.00018,
      a: 0.045 + (i % 3) * 0.02,
    }));

    let hoverIdx = -1;
    let rafId: number | null = null;
    let t = 0;

    const getStars = (w: number, h: number) => {
      const yFracs = [0.64, 0.44, 0.58, 0.38, 0.54, 0.42, 0.52];
      const list = daysRef.current;
      return list.map((day, i) => ({
        day,
        x: ((i + 0.65) / (Math.max(1, list.length) + 0.3)) * w,
        y: h * yFracs[i % yFracs.length],
      }));
    };

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(280, Math.floor(rect.width * dpr));
      canvas.height = Math.max(140, Math.floor(rect.height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    const ro = new ResizeObserver(() => {
      resize();
      if (prefersReduced) drawFrame();
    });
    ro.observe(canvas);

    const onMove = (e: MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      hoverIdx = getStars(rect.width, rect.height).findIndex(
        (s) => Math.hypot(s.x - mx, s.y - my) < 24
      );
      if (prefersReduced) drawFrame();
    };

    const onClick = (e: MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const hit = getStars(rect.width, rect.height).find(
        (s) => Math.hypot(s.x - mx, s.y - my) < 28
      );
      if (hit) {
        if (!prefersReduced) {
          ripplesRef.current.push({
            x: hit.x / rect.width,
            y: hit.y / rect.height,
            r: 6,
            alpha: 0.95,
          });
        }
        onPickDayRef.current(hit.day.date);
        if (prefersReduced) drawFrame();
      }
    };

    canvas.addEventListener("mousemove", onMove);
    canvas.addEventListener("click", onClick);

    function drawFrame() {
      if (!canvas || !ctx) return;
      const rect = canvas.getBoundingClientRect();
      const w = rect.width;
      const h = rect.height;
      ctx.clearRect(0, 0, w, h);
      if (!prefersReduced) t += 0.016;

      ctx.save();
      ctx.strokeStyle = "rgba(210, 220, 240, 0.08)";
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(w * 0.5, h * 0.95, Math.min(w * 0.42, 260), Math.PI, 0);
      ctx.stroke();
      for (const px of [0.12, 0.24, 0.76, 0.88]) {
        ctx.fillStyle = "rgba(205, 215, 235, 0.035)";
        ctx.fillRect(w * px - 6, 0, 12, h);
      }
      ctx.restore();

      for (const m of fogMotes) {
        if (!prefersReduced) {
          m.x += m.vx;
          m.y += m.vy;
          if (m.x < -0.1) m.x = 1.1;
          if (m.x > 1.1) m.x = -0.1;
          if (m.y < -0.1) m.y = 1.1;
          if (m.y > 1.1) m.y = -0.1;
        }
        const gx = m.x * w;
        const gy = m.y * h;
        const grad = ctx.createRadialGradient(gx, gy, 0, gx, gy, m.r);
        grad.addColorStop(0, `rgba(210, 220, 236, ${m.a})`);
        grad.addColorStop(1, "rgba(210, 220, 236, 0)");
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(gx, gy, m.r, 0, Math.PI * 2);
        ctx.fill();
      }

      const stars = getStars(w, h);
      if (stars.length > 1) {
        ctx.save();
        ctx.strokeStyle = "rgba(200, 169, 110, 0.28)";
        ctx.setLineDash([4, 5]);
        ctx.lineWidth = 1;
        ctx.beginPath();
        stars.forEach((s, idx) => {
          if (idx === 0) ctx.moveTo(s.x, s.y);
          else ctx.lineTo(s.x, s.y);
        });
        ctx.stroke();
        ctx.restore();
      }

      const ripples = ripplesRef.current;
      for (let i = ripples.length - 1; i >= 0; i--) {
        const rp = ripples[i];
        rp.r += 1.9;
        rp.alpha *= 0.94;
        ctx.strokeStyle = `rgba(230, 57, 70, ${rp.alpha})`;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(rp.x * w, rp.y * h, rp.r, 0, Math.PI * 2);
        ctx.stroke();
        if (rp.alpha < 0.03) ripples.splice(i, 1);
      }

      stars.forEach((s, idx) => {
        const active = s.day.date === selectedRef.current && isDayTabRef.current;
        const hasData = s.day.hasEntry;
        const hover = idx === hoverIdx;
        const pulse =
          active && !prefersReduced ? 1 + Math.sin(t * 3.2) * 0.16 : 1;
        const baseR = active
          ? 7.5
          : hasData
            ? s.day.sectionCount >= 2
              ? 5.5
              : 4.3
            : 2.5;
        const r = baseR * (hover ? 1.24 : 1) * pulse;

        if (active || hasData) {
          const haloR = active ? 28 * pulse : 16;
          const g = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, haloR);
          g.addColorStop(
            0,
            active ? "rgba(230, 57, 70, 0.55)" : "rgba(200, 169, 110, 0.35)"
          );
          g.addColorStop(1, "rgba(0,0,0,0)");
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(s.x, s.y, haloR, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.fillStyle = active ? "#ff4d5a" : hasData ? "#e2c282" : "#5a6378";
        if (active || hasData) {
          ctx.beginPath();
          ctx.moveTo(s.x, s.y - r * 1.6);
          ctx.lineTo(s.x + r * 0.42, s.y - r * 0.42);
          ctx.lineTo(s.x + r * 1.6, s.y);
          ctx.lineTo(s.x + r * 0.42, s.y + r * 0.42);
          ctx.lineTo(s.x, s.y + r * 1.6);
          ctx.lineTo(s.x - r * 0.42, s.y + r * 0.42);
          ctx.lineTo(s.x - r * 1.6, s.y);
          ctx.lineTo(s.x - r * 0.42, s.y - r * 0.42);
          ctx.closePath();
          ctx.fill();
        } else {
          ctx.beginPath();
          ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
          ctx.fill();
        }

        if (s.day.bookmarked) {
          ctx.strokeStyle = "rgba(200, 169, 110, 0.72)";
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(s.x, s.y, 11, 0, Math.PI * 2);
          ctx.stroke();
        }

        ctx.font = active
          ? "600 11px system-ui, sans-serif"
          : "11px system-ui, sans-serif";
        ctx.fillStyle = active ? "#f4efe6" : hasData ? "#c8cfdd" : "#6c7487";
        ctx.textAlign = "center";
        ctx.fillText(s.day.shortLabel, s.x, h - 12);
      });

      if (!prefersReduced) {
        rafId = window.requestAnimationFrame(drawFrame);
      }
    }

    drawFrame();

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      ro.disconnect();
      canvas.removeEventListener("mousemove", onMove);
      canvas.removeEventListener("click", onClick);
    };
  }, [days, selectedDate, isDayTab]);

  return (
    <canvas
      ref={canvasRef}
      aria-label="Sefirah Castle prayer stars navigation"
      className="block h-[168px] w-full cursor-pointer sm:h-[192px]"
    />
  );
}

export default function SefirahShell(props: JournalShellProps) {
  const {
    prefs,
    focusMode,
    viewTab,
    selectedDate,
    todayDate,
    selectedDateFull,
    recentDays,
    filteredEntries,
    currentEntry,
    currentSections,
    wordCount,
    dirtyCount,
    syncStatus,
    syncing,
    writeMode,
    editorView,
    draftTitle,
    draftContent,
    appendText,
    justSaved,
    streamSearch,
    onlyBookmarked,
    syncBannerSlot,
    datePickerSlot,
    onOpenAppearance,
    onToggleFocus,
    onSelectViewTab,
    onSelectDate,
    onStepDate,
    onToggleDatePicker,
    onToggleBookmark,
    onSync,
    onDownload,
    onSetWriteMode,
    onSetEditorView,
    onTitleChange,
    onContentChange,
    onAppendTextChange,
    onAppendSubmit,
    onFlushSave,
    onRequestRewrite,
    onStreamSearchChange,
    onToggleOnlyBookmarked,
  } = props;

  const rippleCountRef = useRef(0);
  const readCls = getReadingClasses(prefs);
  const isConnected = Boolean(syncStatus?.authenticated);
  const hasContent = Boolean(currentEntry?.content.trim() || draftContent.trim());

  const handleCastPrayer = () => {
    if (!appendText.trim()) return;
    rippleCountRef.current += 1;
    onAppendSubmit();
  };

  return (
    <div
      data-journal-theme="sefirah"
      data-journal-mode="dark"
      className="journal-shell space-y-4"
    >
      {focusMode ? (
        <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-ink-silver">
          <span>Focus Mode · {selectedDateFull}</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onOpenAppearance}
              className="min-h-11 rounded-full border border-white/15 bg-fog-abyss/80 px-3.5 py-1.5 font-serif text-ink-parchment"
            >
              Aa / Style
            </button>
            <button
              type="button"
              onClick={onToggleFocus}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-white/15 bg-fog-abyss/80 px-3.5 py-1.5 text-ink-parchment"
            >
              <Minimize2 className="h-3.5 w-3.5" />
              Exit Focus
            </button>
          </div>
        </div>
      ) : (
        <div className="sefirah-sky-portal">
          <SefirahSkyCanvas
            days={recentDays}
            selectedDate={selectedDate}
            isDayTab={viewTab === "day"}
            rippleSignal={rippleCountRef.current}
            onPickDay={(date) => {
              onSelectDate(date);
              onSelectViewTab("day");
            }}
          />

          <div className="pointer-events-none absolute inset-x-3 top-3 flex flex-wrap items-center justify-between gap-2 sm:inset-x-4">
            <div className="pointer-events-auto flex items-center gap-2">
              <CrimsonStar size={14} pulse />
              <span className="font-mystic text-sm font-semibold text-ink-parchment drop-shadow">
                Sefirah Castle
              </span>
              <span className="hidden text-xs text-ink-silver sm:inline">
                · Click any prayer star
              </span>
            </div>

            <div className="pointer-events-auto flex flex-wrap items-center gap-1.5 text-xs">
              <button
                type="button"
                onClick={onOpenAppearance}
                className="min-h-11 rounded-lg border border-white/15 bg-fog-abyss/75 px-3 py-1.5 font-serif text-ink-parchment backdrop-blur"
              >
                Aa / Style
              </button>
              <button
                type="button"
                onClick={onToggleFocus}
                className="inline-flex min-h-11 items-center gap-1 rounded-lg border border-white/15 bg-fog-abyss/75 px-2.5 py-1.5 text-ink-silver backdrop-blur"
                title="Focus Mode"
              >
                <Maximize2 className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Focus</span>
              </button>
              {isConnected && (
                <button
                  type="button"
                  onClick={onSync}
                  disabled={syncing}
                  className={`inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3 py-1.5 font-medium backdrop-blur ${
                    dirtyCount === 0
                      ? "border-spirit-sage/55 bg-[#0c1a16]/80 text-spirit-sage"
                      : "border-crimson-flare/70 bg-crimson-star/45 text-ink-parchment"
                  }`}
                >
                  <RefreshCw className={`h-3 w-3 ${syncing ? "animate-spin" : ""}`} />
                  <span>
                    {syncing
                      ? "Anchoring..."
                      : dirtyCount > 0
                        ? `Sync (${dirtyCount})`
                        : "Anchored"}
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={onDownload}
                disabled={!hasContent}
                aria-label="Download Markdown"
                className="flex h-11 w-11 items-center justify-center rounded-lg border border-white/15 bg-fog-abyss/75 text-astral-gold backdrop-blur disabled:opacity-40"
              >
                <Download className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="space-y-2.5 border-t border-white/10 bg-[#080a12]/85 px-3 py-2.5 backdrop-blur-md">
            {syncBannerSlot}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onStepDate(-1)}
                  aria-label="Previous day"
                  className="crimson-pill flex h-11 w-10 items-center justify-center rounded-xl"
                >
                  <ChevronLeft className="h-4 w-4 text-crimson-flare" />
                </button>
                <button
                  type="button"
                  onClick={onToggleDatePicker}
                  className="crimson-pill inline-flex min-h-11 items-center gap-1.5 rounded-xl px-3 text-xs text-ink-parchment"
                >
                  <CalendarIcon className="h-3.5 w-3.5 text-astral-gold" />
                  <span className="tabular-nums">{selectedDateFull}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onStepDate(1)}
                  aria-label="Next day"
                  className="crimson-pill flex h-11 w-10 items-center justify-center rounded-xl"
                >
                  <ChevronRight className="h-4 w-4 text-crimson-flare" />
                </button>
                {selectedDate !== todayDate && (
                  <button
                    type="button"
                    onClick={() => {
                      onSelectDate(todayDate);
                      onSelectViewTab("day");
                    }}
                    className="crimson-pill min-h-11 rounded-xl px-3 text-xs text-astral-gold"
                  >
                    Today
                  </button>
                )}
              </div>

              <div className="grid flex-1 grid-cols-3 gap-1.5 text-xs sm:max-w-xs">
                <button
                  type="button"
                  onClick={() => onSelectViewTab("day")}
                  className={`min-h-11 rounded-xl font-medium transition ${
                    viewTab === "day"
                      ? "border border-crimson-flare/60 bg-crimson-star/40 text-ink-parchment"
                      : "text-ink-silver hover:text-ink-parchment"
                  }`}
                >
                  Day Altar
                </button>
                <button
                  type="button"
                  onClick={() => onSelectViewTab("stream")}
                  className={`min-h-11 rounded-xl font-medium transition ${
                    viewTab === "stream"
                      ? "border border-crimson-flare/60 bg-crimson-star/40 text-ink-parchment"
                      : "text-ink-silver hover:text-ink-parchment"
                  }`}
                >
                  Scroll All
                </button>
                <button
                  type="button"
                  onClick={() => onSelectViewTab("deck")}
                  className={`min-h-11 rounded-xl font-medium transition ${
                    viewTab === "deck"
                      ? "border border-astral-gold/60 bg-astral-gold/20 text-ink-parchment"
                      : "text-ink-silver hover:text-ink-parchment"
                  }`}
                >
                  ✦ Tarot Seats
                </button>
              </div>
            </div>

            {datePickerSlot}
          </div>
        </div>
      )}

      <section className="sefirah-altar overflow-hidden rounded-3xl p-5 sm:p-8">
        {viewTab === "day" && (
          <button
            type="button"
            onClick={onToggleBookmark}
            aria-label={currentEntry?.bookmarked ? "Unpin ribbon" : "Pin ribbon"}
            className="journal-silk-ribbon"
            style={{
              height: currentEntry?.bookmarked ? "46px" : "24px",
              background: currentEntry?.bookmarked
                ? "linear-gradient(180deg, #c92a35, #7d111a)"
                : "linear-gradient(180deg, rgba(185,28,43,0.45), rgba(110,16,24,0.35))",
            }}
          />
        )}

        {viewTab === "stream" ? (
          <JournalStreamList
            entries={filteredEntries}
            streamSearch={streamSearch}
            onlyBookmarked={onlyBookmarked}
            readClassName={readCls}
            heading="Historical Void Stream"
            subheading="Scroll through all materialized memories"
            emptyText="No memories summoned yet."
            openLabel="Summon ›"
            headingClassName="font-mystic text-lg font-bold text-ink-parchment"
            dateClassName="text-xs text-astral-gold"
            titleClassName="font-mystic text-lg font-bold text-ink-parchment"
            mutedClassName="text-ink-silver"
            openButtonClassName="text-crimson-flare"
            dividerClassName="border-white/10"
            sectionListClassName="space-y-3 border-s-2 border-crimson-flare/45 ps-3.5"
            inputClassName="rounded-xl border border-white/12 bg-fog-abyss/80 text-ink-parchment"
            pinnedButtonActiveClassName="rounded-xl border border-crimson-flare bg-crimson-star/30 text-ink-parchment"
            pinnedButtonIdleClassName="rounded-xl border border-white/12 text-ink-silver"
            onStreamSearchChange={onStreamSearchChange}
            onToggleOnlyBookmarked={onToggleOnlyBookmarked}
            onOpenDate={(date) => {
              onSelectDate(date);
              onSelectViewTab("day");
            }}
          />
        ) : viewTab === "deck" ? (
          <JournalCardDeck
            entries={filteredEntries}
            onlyBookmarked={onlyBookmarked}
            heading="✦ Seats Along the Bronze Table"
            headingClassName="font-mystic text-xs uppercase tracking-widest text-astral-gold"
            emptyText="No seats occupied yet."
            cardClassName="journal-tarot-dark flex min-h-[180px] flex-col justify-between rounded-2xl p-5 text-start"
            headerRowClassName="flex justify-between border-b border-astral-gold/25 pb-2 text-xs"
            dateClassName="font-semibold text-astral-gold"
            metaClassName="text-ink-silver"
            titleClassName="font-mystic text-base font-bold text-ink-parchment"
            snippetClassName="mt-1 line-clamp-3 text-xs leading-6 text-ink-silver"
            footerClassName="flex items-center justify-between border-t border-astral-gold/25 pt-2 text-xs text-astral-gold"
            footerLeft={<CrimsonStar size={10} />}
            footerRight="Summon Day ›"
            noteUnit="echoes"
            emptySnippet="Silent star"
            pinnedLabel="★ Bookmarked"
            pinnedButtonActiveClassName="rounded-xl border border-crimson-flare bg-crimson-star/30 text-ink-parchment"
            pinnedButtonIdleClassName="rounded-xl border border-white/12 text-ink-silver"
            onToggleOnlyBookmarked={onToggleOnlyBookmarked}
            onOpenDate={(date) => {
              onSelectDate(date);
              onSelectViewTab("day");
            }}
          />
        ) : (
          <div className="mx-auto max-w-[65ch] space-y-6">
            <div>
              <div className="mb-1 text-xs tracking-wide text-astral-gold">
                {selectedDateFull}
              </div>
              <input
                type="text"
                dir="auto"
                value={draftTitle}
                onChange={(e) => onTitleChange(e.target.value)}
                placeholder="Name this prayer star..."
                className="bidi-text font-mystic w-full bg-transparent text-xl font-bold text-ink-parchment placeholder-ink-ash outline-none sm:text-2xl"
              />
              <div className="mt-3 flex items-center gap-3">
                <span className="h-px flex-1 bg-gradient-to-r from-astral-gold/40 to-transparent" />
                <CrimsonStar size={11} pulse />
                <span className="h-px flex-1 bg-gradient-to-l from-astral-gold/40 to-transparent" />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="inline-flex gap-1 rounded-xl border border-white/10 bg-[#080a10]/65 p-1">
                <button
                  type="button"
                  onClick={() => onSetWriteMode("append")}
                  className={`min-h-10 rounded-lg px-3 py-1 ${
                    writeMode === "append"
                      ? "bg-crimson-star/45 font-medium text-ink-parchment"
                      : "text-ink-silver"
                  }`}
                >
                  Append
                </button>
                <button
                  type="button"
                  onClick={() => onSetWriteMode("edit")}
                  className={`min-h-10 rounded-lg px-3 py-1 ${
                    writeMode === "edit"
                      ? "bg-crimson-star/45 font-medium text-ink-parchment"
                      : "text-ink-silver"
                  }`}
                >
                  Edit
                </button>
                <button
                  type="button"
                  onClick={onRequestRewrite}
                  disabled={!hasContent}
                  className="min-h-10 rounded-lg px-3 py-1 text-crimson-flare disabled:opacity-40"
                >
                  Rewrite
                </button>
              </div>

              <div className="flex items-center gap-2">
                {justSaved && (
                  <span className="text-[11px] text-spirit-sage">Saved</span>
                )}
                <div className="inline-flex gap-1 rounded-xl border border-white/10 bg-[#080a10]/65 p-1">
                  <button
                    type="button"
                    onClick={() => onSetEditorView("write")}
                    className={`min-h-10 rounded-lg px-3 py-1 ${
                      editorView === "write"
                        ? "bg-white/12 font-medium text-ink-parchment"
                        : "text-ink-silver"
                    }`}
                  >
                    Write
                  </button>
                  <button
                    type="button"
                    onClick={() => onSetEditorView("preview")}
                    className={`min-h-10 rounded-lg px-3 py-1 ${
                      editorView === "preview"
                        ? "bg-white/12 font-medium text-ink-parchment"
                        : "text-ink-silver"
                    }`}
                  >
                    Preview
                  </button>
                </div>
              </div>
            </div>

            {writeMode === "append" && (
              <div className="relative space-y-4 ps-5">
                <div className="pointer-events-none absolute start-[7px] top-3 bottom-3 w-px bg-gradient-to-b from-crimson-flare/70 via-astral-gold/35 to-transparent" />
                {currentSections.length > 0 ? (
                  currentSections.map((sec, idx) => (
                    <article
                      key={`${sec.time ?? "body"}-${idx}`}
                      className="journal-ink-settle sefirah-echo relative rounded-2xl p-4 sm:p-5"
                    >
                      <span className="absolute -start-[22px] top-5 flex h-4 w-4 items-center justify-center rounded-full bg-fog-abyss ring-1 ring-crimson-flare/65">
                        <CrimsonStar size={9} pulse />
                      </span>
                      {sec.time && (
                        <div className="font-mystic mb-1.5 text-xs tabular-nums text-astral-gold">
                          {sec.time}
                        </div>
                      )}
                      <JournalMarkdownPreview content={sec.body} className={readCls} />
                    </article>
                  ))
                ) : (
                  <div className="py-5 text-sm text-ink-ash">
                    This star holds silence. Cast your first prayer below.
                  </div>
                )}
              </div>
            )}

            <JournalEditorPane
              writeMode={writeMode}
              editorView={editorView}
              draftContent={draftContent}
              appendText={appendText}
              wordCount={wordCount}
              lightToolbar={false}
              readClassName={readCls}
              dividerClassName="border-white/10"
              mutedClassName="text-ink-ash"
              editTextareaClassName="bidi-text min-h-[260px] w-full resize-y rounded-2xl border border-white/12 bg-[#080a10]/85 p-4 font-mono text-base text-ink-parchment outline-none sm:text-sm"
              appendTextareaClassName={`bidi-text w-full resize-y rounded-2xl border border-white/12 bg-[#070910]/80 px-4 py-3 text-base text-ink-parchment placeholder-ink-ash outline-none focus:border-crimson-flare/60 sm:text-sm ${readCls}`}
              previewBoxClassName="min-h-[120px] rounded-2xl border border-white/10 bg-[#070910]/65 p-4"
              submitButtonClassName="crimson-btn inline-flex min-h-11 items-center gap-2 rounded-xl px-5 py-2 text-xs font-semibold"
              saveButtonClassName="crimson-btn min-h-11 rounded-xl px-5 py-2 text-xs font-semibold"
              editPlaceholder="Edit this star's Markdown record..."
              appendPlaceholder="Cast a thought into the Gray Fog (Markdown + English/עברית)..."
              saveLabel="Save Changes"
              submitLabel="Cast Prayer"
              submitIcon={<CrimsonStar size={10} />}
              footerMetaText={
                writeMode === "append"
                  ? `${wordCount} words · ripples starlight into the sky`
                  : undefined
              }
              onContentChange={onContentChange}
              onAppendTextChange={onAppendTextChange}
              onAppendSubmit={handleCastPrayer}
              onFlushSave={onFlushSave}
            />
          </div>
        )}
      </section>
    </div>
  );
}
