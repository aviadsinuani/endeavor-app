import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { forceCollide } from "d3-force";
import ForceGraph2D, {
  type ForceGraphMethods,
  type LinkObject,
  type NodeObject,
} from "react-force-graph-2d";
import {
  Compass,
  Maximize2,
  RotateCcw,
  Search,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type {
  WikiFolderGroup,
  WikiGraphLink,
  WikiGraphNode,
} from "../../lib/wikiGraph";
import type { WikiMode, WikiTheme } from "../../types";
import { drawThemedWikiNode } from "./wikiGraphSymbols";

export type WikiGraphScope = "global" | "local";

export interface WikiGraphViewProps {
  theme: WikiTheme;
  mode: WikiMode;
  nodes: WikiGraphNode[];
  links: WikiGraphLink[];
  folders: WikiFolderGroup[];
  activePageId: string | null;
  scope: WikiGraphScope;
  onChangeScope: (scope: WikiGraphScope) => void;
  onOpenNode: (node: WikiGraphNode) => void;
}

type FGNode = NodeObject<WikiGraphNode>;
type FGLink = LinkObject<WikiGraphNode, WikiGraphLink>;

function linkEndpointId(
  endpoint: string | number | NodeObject<WikiGraphNode> | undefined
): string {
  if (typeof endpoint === "string") return endpoint;
  if (typeof endpoint === "number") return String(endpoint);
  if (endpoint && typeof endpoint === "object" && endpoint.id !== undefined) {
    return String(endpoint.id);
  }
  return "";
}

/**
 * Interactive Force-Directed Graph View powered by `react-force-graph-2d`.
 * Bundled into its own lazy-loaded `wiki-graph-*` chunk (excluded from upfront PWA precache).
 */
export default function WikiGraphView({
  theme,
  mode,
  nodes,
  links,
  folders,
  activePageId,
  scope,
  onChangeScope,
  onOpenNode,
}: WikiGraphViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const fgRef = useRef<ForceGraphMethods<FGNode, FGLink> | undefined>(undefined);
  const [size, setSize] = useState({ width: 640, height: 480 });
  const [folderFilter, setFolderFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(
    activePageId
  );
  const lastClickRef = useRef<{ id: string; at: number } | null>(null);
  const startTimeRef = useRef<number>(Date.now());
  const hasAutoFittedRef = useRef(false);

  const isDefaultLight = theme === "default" && mode === "light";

  useEffect(() => {
    if (activePageId) setSelectedNodeId(activePageId);
  }, [activePageId]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      const w = Math.max(280, Math.floor(rect.width));
      const h = Math.max(360, Math.min(560, Math.floor(window.innerHeight * 0.58)));
      setSize((prev) =>
        prev.width === w && prev.height === h ? prev : { width: w, height: h }
      );
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const hasJournalNodes = useMemo(
    () => nodes.some((n) => n.isJournalDate),
    [nodes]
  );

  // Filter graph for Global vs Local (1-hop), folder filter, and live search
  const graphData = useMemo(() => {
    let allowedIds = new Set(nodes.map((n) => n.id));

    if (scope === "local" && activePageId && allowedIds.has(activePageId)) {
      const localSet = new Set<string>([activePageId]);
      for (const l of links) {
        if (l.source === activePageId) localSet.add(l.target);
        if (l.target === activePageId) localSet.add(l.source);
      }
      allowedIds = localSet;
    }

    if (folderFilter !== "all") {
      allowedIds = new Set(
        nodes
          .filter(
            (n) =>
              allowedIds.has(n.id) &&
              (n.folderKey === folderFilter || n.id === activePageId)
          )
          .map((n) => n.id)
      );
    }

    const q = searchQuery.trim().toLowerCase();
    if (q) {
      allowedIds = new Set(
        nodes
          .filter(
            (n) =>
              allowedIds.has(n.id) &&
              (n.label.toLowerCase().includes(q) ||
                n.archetypeLabel.toLowerCase().includes(q) ||
                n.folderLabel.toLowerCase().includes(q))
          )
          .map((n) => n.id)
      );
    }

    const visNodes: FGNode[] = nodes
      .filter((n) => allowedIds.has(n.id))
      .map((n) => ({ ...n }));
    const visLinks: FGLink[] = links
      .filter((l) => allowedIds.has(l.source) && allowedIds.has(l.target))
      .map((l) => ({ source: l.source, target: l.target }));

    return { nodes: visNodes, links: visLinks };
  }, [nodes, links, scope, activePageId, folderFilter, searchQuery]);

  const focusId = hoveredId || selectedNodeId;

  const neighborIds = useMemo(() => {
    const set = new Set<string>();
    if (!focusId) return set;
    set.add(focusId);
    for (const l of links) {
      if (l.source === focusId) set.add(l.target);
      if (l.target === focusId) set.add(l.source);
    }
    return set;
  }, [focusId, links]);

  const selectedNode = useMemo(
    () =>
      nodes.find((n) => n.id === selectedNodeId) ??
      nodes.find((n) => n.id === activePageId) ??
      null,
    [nodes, selectedNodeId, activePageId]
  );

  const fitGraphSafely = useCallback(
    (durationMs = 400) => {
      const fg = fgRef.current;
      if (!fg) return;

      const bbox = fg.getGraphBbox?.();
      if (
        bbox &&
        Number.isFinite(bbox.x?.[0]) &&
        Number.isFinite(bbox.x?.[1]) &&
        Number.isFinite(bbox.y?.[0]) &&
        Number.isFinite(bbox.y?.[1])
      ) {
        const cx = (bbox.x[0] + bbox.x[1]) / 2;
        const cy = (bbox.y[0] + bbox.y[1]) / 2;
        const spanX = Math.max(bbox.x[1] - bbox.x[0], 120);
        const spanY = Math.max(bbox.y[1] - bbox.y[0], 120);
        const availW = Math.max(size.width - 136, 120);
        const availH = Math.max(size.height - 136, 120);
        const targetZoom = Math.min(availW / spanX, availH / spanY);
        const clampedZoom = Math.min(1.2, Math.max(0.35, targetZoom));
        fg.centerAt(cx, cy, durationMs);
        fg.zoom(clampedZoom, durationMs);
        return;
      }

      fg.zoomToFit(durationMs, 68);
    },
    [size.width, size.height]
  );

  // Configure Obsidian-style d3-force spacing & collision prevention
  useEffect(() => {
    hasAutoFittedRef.current = false;
    const fg = fgRef.current;
    if (!fg || graphData.nodes.length === 0) return;

    const charge = fg.d3Force("charge") as
      | {
          strength?: (n: number) => unknown;
          distanceMax?: (n: number) => unknown;
        }
      | undefined;
    charge?.strength?.(-460);
    charge?.distanceMax?.(520);

    const linkForce = fg.d3Force("link") as
      | {
          distance?: (fn: (l: FGLink) => number) => unknown;
          strength?: (n: number) => unknown;
        }
      | undefined;
    linkForce?.distance?.(() => (scope === "local" ? 130 : 145));
    linkForce?.strength?.(0.32);

    fg.d3Force(
      "collide",
      forceCollide<FGNode>(
        (node) => 42 + Math.min(node.degree || 0, 8) * 3
      ).iterations(3)
    );

    fg.d3ReheatSimulation();
  }, [graphData, scope]);

  const handleEngineStop = useCallback(() => {
    if (hasAutoFittedRef.current) return;
    hasAutoFittedRef.current = true;
    fitGraphSafely(400);
  }, [fitGraphSafely]);

  const canvasBgColor = useMemo(() => {
    if (theme === "default") return isDefaultLight ? "#fafafa" : "#12151c";
    if (theme === "echoes") return "#06080f";
    if (theme === "tower") return "#0a0d15";
    if (theme === "chanis") return "#090c12";
    if (theme === "scriptorium") return "#120c08";
    return "#080d17";
  }, [theme, isDefaultLight]);

  const renderBackdrop = useCallback(
    (ctx: CanvasRenderingContext2D, globalScale: number) => {
      if (theme === "default") return;
      ctx.save();
      if (theme === "echoes") {
        ctx.strokeStyle = "rgba(200, 169, 110, 0.12)";
        ctx.lineWidth = 1.5 / globalScale;
        ctx.beginPath();
        ctx.arc(0, 80, 260, Math.PI, 0);
        ctx.stroke();
      } else if (theme === "tower") {
        ctx.strokeStyle = "rgba(212, 179, 114, 0.16)";
        ctx.lineWidth = 1 / globalScale;
        [85, 160, 235, 310].forEach((rad, idx) => {
          ctx.setLineDash(idx % 2 === 0 ? [] : [4 / globalScale, 6 / globalScale]);
          ctx.beginPath();
          ctx.arc(0, 0, rad, 0, Math.PI * 2);
          ctx.stroke();
        });
        ctx.setLineDash([]);
      } else if (theme === "chanis") {
        ctx.strokeStyle = "rgba(110, 168, 139, 0.08)";
        ctx.lineWidth = 0.8 / globalScale;
        const step = 44;
        for (let x = -440; x <= 440; x += step) {
          ctx.beginPath();
          ctx.moveTo(x, -440);
          ctx.lineTo(x, 440);
          ctx.stroke();
        }
        for (let y = -440; y <= 440; y += step) {
          ctx.beginPath();
          ctx.moveTo(-440, y);
          ctx.lineTo(440, y);
          ctx.stroke();
        }
      } else if (theme === "scriptorium") {
        ctx.strokeStyle = "rgba(200, 169, 110, 0.13)";
        ctx.lineWidth = 1 / globalScale;
        ctx.setLineDash([2 / globalScale, 6 / globalScale]);
        [115, 210].forEach((rad) => {
          ctx.beginPath();
          ctx.arc(0, 0, rad, 0, Math.PI * 2);
          ctx.stroke();
        });
        ctx.setLineDash([]);
      } else if (theme === "mindisland") {
        ctx.strokeStyle = "rgba(167, 204, 255, 0.12)";
        ctx.lineWidth = 1 / globalScale;
        [110, 215].forEach((rad) => {
          ctx.beginPath();
          ctx.arc(0, 0, rad, 0, Math.PI * 2);
          ctx.stroke();
        });
      }
      ctx.restore();
    },
    [theme]
  );

  const renderLink = useCallback(
    (link: FGLink, ctx: CanvasRenderingContext2D, globalScale: number) => {
      const src = link.source as FGNode;
      const dst = link.target as FGNode;
      if (
        typeof src?.x !== "number" ||
        typeof src?.y !== "number" ||
        typeof dst?.x !== "number" ||
        typeof dst?.y !== "number"
      ) {
        return;
      }
      const srcId = linkEndpointId(src);
      const dstId = linkEndpointId(dst);
      const highlighted = Boolean(
        focusId && (srcId === focusId || dstId === focusId)
      );

      ctx.save();
      ctx.beginPath();
      if (theme === "echoes") {
        const mx = (src.x + dst.x) / 2 - (dst.y - src.y) * 0.12;
        const my = (src.y + dst.y) / 2 + (dst.x - src.x) * 0.12;
        ctx.moveTo(src.x, src.y);
        ctx.quadraticCurveTo(mx, my, dst.x, dst.y);
        ctx.strokeStyle = highlighted
          ? "rgba(230, 57, 70, 0.85)"
          : "rgba(200, 212, 232, 0.2)";
        ctx.lineWidth = (highlighted ? 1.8 : 0.95) / Math.sqrt(globalScale);
        ctx.stroke();
      } else {
        ctx.moveTo(src.x, src.y);
        ctx.lineTo(dst.x, dst.y);
        const idleCol = isDefaultLight
          ? "rgba(100, 116, 139, 0.3)"
          : "rgba(180, 192, 214, 0.2)";
        const hlCol =
          theme === "default"
            ? isDefaultLight
              ? "rgba(37, 99, 235, 0.8)"
              : "rgba(96, 165, 250, 0.85)"
            : theme === "tower"
              ? "rgba(240, 207, 136, 0.85)"
              : theme === "chanis"
                ? "rgba(110, 168, 139, 0.88)"
                : theme === "scriptorium"
                  ? "rgba(200, 169, 110, 0.85)"
                  : "rgba(167, 204, 255, 0.85)";
        ctx.strokeStyle = highlighted ? hlCol : idleCol;
        ctx.lineWidth = (highlighted ? 1.7 : 0.95) / Math.sqrt(globalScale);
        ctx.stroke();
      }
      ctx.restore();
    },
    [focusId, theme, isDefaultLight]
  );

  const renderNode = useCallback(
    (node: FGNode, ctx: CanvasRenderingContext2D, globalScale: number) => {
      if (typeof node.x !== "number" || typeof node.y !== "number") return;
      const id = String(node.id ?? "");
      const isFocused = id === focusId;
      const isActivePage = id === activePageId;
      const isNeighbor = Boolean(focusId && neighborIds.has(id));
      const inHood = !focusId || isNeighbor;
      const r =
        5 +
        Math.min(node.degree || 0, 7) * 0.85 +
        (isFocused || isActivePage ? 1.8 : 0);
      const t = (Date.now() - startTimeRef.current) / 1000;

      ctx.save();
      ctx.globalAlpha = inHood ? 1 : 0.22;

      drawThemedWikiNode(
        ctx,
        theme,
        mode,
        node,
        node.x,
        node.y,
        r,
        isFocused,
        isActivePage,
        globalScale,
        t
      );

      // Smart Zoom LOD: at zoomed-out levels (< 0.65), show labels for focused/active, neighbors, and top hubs
      const showLabel =
        globalScale >= 0.65 ||
        isFocused ||
        isActivePage ||
        isNeighbor ||
        (node.degree || 0) >= 4;

      if (showLabel) {
        const fontSize = Math.max(
          9.5,
          Math.min(12.5, 11.5 / Math.sqrt(globalScale))
        );
        ctx.font = `${isFocused || isActivePage ? "600 " : "500 "}${fontSize}px system-ui, sans-serif`;
        const label =
          node.label.length > 26 ? `${node.label.slice(0, 24)}…` : node.label;
        const textWidth = ctx.measureText(label).width;
        const padX = 6 / Math.sqrt(globalScale);
        const padY = 3 / Math.sqrt(globalScale);
        const pillW = textWidth + padX * 2;
        const pillH = fontSize + padY * 2;
        const labelTop = node.y + r * 1.7 + 4;
        const pillR = 4 / Math.sqrt(globalScale);

        ctx.fillStyle = isDefaultLight
          ? "rgba(255, 255, 255, 0.88)"
          : "rgba(8, 11, 18, 0.78)";
        ctx.beginPath();
        ctx.roundRect(node.x - pillW / 2, labelTop, pillW, pillH, pillR);
        ctx.fill();

        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillStyle = isDefaultLight
          ? isFocused || isActivePage
            ? "#111827"
            : "#374151"
          : isFocused || isActivePage
            ? "#ffffff"
            : "#e2e8f0";
        ctx.fillText(label, node.x, labelTop + pillH / 2);
      }
      ctx.restore();
    },
    [focusId, activePageId, neighborIds, theme, mode, isDefaultLight]
  );

  const paintPointerArea = useCallback(
    (node: FGNode, color: string, ctx: CanvasRenderingContext2D) => {
      if (typeof node.x !== "number" || typeof node.y !== "number") return;
      const r = 7 + Math.min(node.degree || 0, 7) * 0.9;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(node.x, node.y, r + 4, 0, Math.PI * 2);
      ctx.fill();
    },
    []
  );

  const handleNodeClick = useCallback(
    (node: FGNode) => {
      const id = String(node.id ?? "");
      const now = Date.now();
      const prev = lastClickRef.current;
      lastClickRef.current = { id, at: now };

      setSelectedNodeId(id);
      // Double-click / double-tap opens the page immediately
      if (prev && prev.id === id && now - prev.at < 420) {
        onOpenNode(node);
      }
    },
    [onOpenNode]
  );

  const controlSurface = isDefaultLight
    ? "border-[#d8dde5] bg-white/95 text-[#20242a]"
    : "border-white/15 bg-[#090c14]/90 text-[#f4efe6]";
  const mutedText = isDefaultLight ? "text-[#64748b]" : "text-[#9aa4b8]";

  return (
    <div className="space-y-3">
      {/* Graph Controls: Global/Local + Search + Folder Filter Chips */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          className={`inline-flex items-center gap-1 rounded-xl border p-1 text-xs ${controlSurface}`}
        >
          <button
            type="button"
            onClick={() => onChangeScope("global")}
            className={`min-h-10 rounded-lg px-3 py-1.5 font-medium transition ${
              scope === "global"
                ? theme === "default"
                  ? "bg-[#2563eb] text-white"
                  : "bg-crimson-star text-ink-parchment"
                : mutedText
            }`}
          >
            Global ({nodes.length})
          </button>
          <button
            type="button"
            onClick={() => onChangeScope("local")}
            disabled={!activePageId}
            className={`inline-flex min-h-10 items-center gap-1 rounded-lg px-3 py-1.5 font-medium transition disabled:opacity-40 ${
              scope === "local"
                ? theme === "default"
                  ? "bg-[#2563eb] text-white"
                  : "bg-crimson-star text-ink-parchment"
                : mutedText
            }`}
          >
            <Compass className="h-3.5 w-3.5" />
            Local
          </button>
        </div>

        <div className="relative min-w-[180px] flex-1 sm:max-w-xs">
          <Search
            className={`pointer-events-none absolute start-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 ${mutedText}`}
          />
          <input
            type="search"
            dir="auto"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Find node..."
            className={`bidi-text min-h-11 w-full rounded-xl border py-1.5 pe-3 ps-8 text-base outline-none sm:text-xs ${controlSurface}`}
          />
        </div>
      </div>

      {/* Category / Folder Filter Pills */}
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => setFolderFilter("all")}
          className={`min-h-9 rounded-full border px-3 py-1 text-[11px] font-medium transition ${
            folderFilter === "all"
              ? theme === "default"
                ? "border-[#2563eb] bg-[#2563eb] text-white"
                : "border-crimson-flare bg-crimson-star/85 text-ink-parchment"
              : `${controlSurface} ${mutedText}`
          }`}
        >
          All
        </button>
        {folders.map((folder) => (
          <button
            key={folder.key}
            type="button"
            onClick={() =>
              setFolderFilter((prev) =>
                prev === folder.key ? "all" : folder.key
              )
            }
            className={`inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-medium transition ${
              folderFilter === folder.key
                ? theme === "default"
                  ? "border-[#2563eb] bg-[#2563eb] text-white"
                  : "border-astral-gold/70 bg-white/12 text-ink-parchment"
                : `${controlSurface} ${mutedText}`
            }`}
          >
            <span
              className="h-2 w-2 rounded-full"
              style={{ backgroundColor: folder.color }}
            />
            <span>{folder.label}</span>
          </button>
        ))}
        {hasJournalNodes && (
          <button
            type="button"
            onClick={() =>
              setFolderFilter((prev) => (prev === "journal" ? "all" : "journal"))
            }
            className={`inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-medium transition ${
              folderFilter === "journal"
                ? theme === "default"
                  ? "border-[#2563eb] bg-[#2563eb] text-white"
                  : "border-astral-gold/70 bg-white/12 text-ink-parchment"
                : `${controlSurface} ${mutedText}`
            }`}
          >
            <span className="h-2 w-2 rounded-full bg-[#d4a373]" />
            <span>Journal Days</span>
          </button>
        )}
      </div>

      {/* Interactive Canvas Stage */}
      <div
        ref={containerRef}
        className={`relative overflow-hidden rounded-2xl border ${
          isDefaultLight ? "border-[#d8dde5]" : "border-white/12"
        }`}
        style={{ height: size.height }}
      >
        {graphData.nodes.length === 0 ? (
          <div
            className={`flex h-full items-center justify-center p-6 text-center text-xs ${mutedText}`}
            style={{ backgroundColor: canvasBgColor }}
          >
            No matching nodes in this graph view.
          </div>
        ) : (
          <ForceGraph2D
            ref={fgRef}
            width={size.width}
            height={size.height}
            graphData={graphData}
            backgroundColor={canvasBgColor}
            nodeRelSize={6}
            warmupTicks={90}
            cooldownTicks={120}
            onEngineStop={handleEngineStop}
            minZoom={0.35}
            maxZoom={4}
            onRenderFramePre={renderBackdrop}
            linkCanvasObject={renderLink}
            linkCanvasObjectMode={() => "replace"}
            nodeCanvasObject={renderNode}
            nodeCanvasObjectMode={() => "replace"}
            nodePointerAreaPaint={paintPointerArea}
            onNodeClick={handleNodeClick}
            onNodeHover={(node) =>
              setHoveredId(node ? String(node.id ?? "") : null)
            }
          />
        )}

        {/* Zoom / Reset Controls */}
        <div className="pointer-events-auto absolute end-3 top-3 flex flex-col gap-1.5">
          <button
            type="button"
            aria-label="Zoom in"
            onClick={() => {
              const curr = fgRef.current?.zoom();
              if (typeof curr === "number") fgRef.current?.zoom(curr * 1.35, 220);
            }}
            className={`flex h-10 w-10 items-center justify-center rounded-xl border shadow-md backdrop-blur ${controlSurface}`}
          >
            <ZoomIn className="h-4 w-4" />
          </button>
          <button
            type="button"
            aria-label="Zoom out"
            onClick={() => {
              const curr = fgRef.current?.zoom();
              if (typeof curr === "number") fgRef.current?.zoom(curr * 0.74, 220);
            }}
            className={`flex h-10 w-10 items-center justify-center rounded-xl border shadow-md backdrop-blur ${controlSurface}`}
          >
            <ZoomOut className="h-4 w-4" />
          </button>
          <button
            type="button"
            aria-label="Fit graph to view"
            onClick={() => fitGraphSafely(320)}
            className={`flex h-10 w-10 items-center justify-center rounded-xl border shadow-md backdrop-blur ${controlSurface}`}
          >
            <Maximize2 className="h-4 w-4" />
          </button>
          <button
            type="button"
            aria-label="Reset camera"
            onClick={() => {
              const hasActiveFilters =
                folderFilter !== "all" || searchQuery.trim().length > 0;
              if (hasActiveFilters) {
                setFolderFilter("all");
                setSearchQuery("");
              } else {
                if (searchQuery) setSearchQuery("");
                fitGraphSafely(320);
              }
            }}
            className={`flex h-10 w-10 items-center justify-center rounded-xl border shadow-md backdrop-blur ${controlSurface}`}
          >
            <RotateCcw className="h-4 w-4" />
          </button>
        </div>

        {/* Bottom Selected Node Preview Bar */}
        {selectedNode && (
          <div className="pointer-events-auto absolute inset-x-3 bottom-3">
            <div
              className={`flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-xs shadow-lg backdrop-blur ${controlSurface}`}
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 truncate">
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: selectedNode.color }}
                  />
                  <span className={mutedText}>{selectedNode.archetypeLabel}:</span>
                  <strong dir="auto" className="bidi-text truncate">
                    {selectedNode.label}
                  </strong>
                </div>
                {selectedNode.snippet && (
                  <p
                    dir="auto"
                    className={`bidi-text mt-0.5 truncate text-[11px] ${mutedText}`}
                  >
                    {selectedNode.snippet}
                  </p>
                )}
              </div>

              <button
                type="button"
                onClick={() => onOpenNode(selectedNode)}
                className={`min-h-10 shrink-0 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                  theme === "default"
                    ? "bg-[#2563eb] text-white hover:bg-[#1d4ed8]"
                    : "bg-crimson-star text-ink-parchment hover:brightness-110"
                }`}
              >
                {selectedNode.isJournalDate ? "Open Day →" : "Read Page →"}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
