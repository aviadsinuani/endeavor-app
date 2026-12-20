import type { WikiGraphNode } from "../../lib/wikiGraph";
import type { WikiMode, WikiTheme } from "../../types";

function drawStar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  points: number,
  outerR: number,
  innerR: number,
  rot = -Math.PI / 2
): void {
  ctx.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const rad = i % 2 === 0 ? outerR : innerR;
    const ang = rot + (i * Math.PI) / points;
    const px = x + Math.cos(ang) * rad;
    const py = y + Math.sin(ang) * rad;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function drawPolygon(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  sides: number,
  r: number,
  rot = -Math.PI / 2
): void {
  ctx.beginPath();
  for (let i = 0; i < sides; i++) {
    const ang = rot + (i * Math.PI * 2) / sides;
    const px = x + Math.cos(ang) * r;
    const py = y + Math.sin(ang) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

/**
 * Draws ~20 reusable lightweight vector glyphs inside a themed medallion frame
 * for user-defined custom archetypes in `wiki/vault.json`.
 */
function drawCustomGlyph(
  ctx: CanvasRenderingContext2D,
  glyph: string,
  x: number,
  y: number,
  r: number,
  ink: string
): boolean {
  const g = glyph.trim().toLowerCase();
  ctx.save();
  ctx.strokeStyle = ink;
  ctx.fillStyle = ink;
  ctx.lineWidth = Math.max(1.1, r * 0.14);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  switch (g) {
    case "compass":
      drawStar(ctx, x, y, 4, r * 0.72, r * 0.24);
      ctx.fill();
      break;
    case "rocket":
      ctx.beginPath();
      ctx.moveTo(x, y - r * 0.65);
      ctx.quadraticCurveTo(x + r * 0.45, y - r * 0.1, x + r * 0.28, y + r * 0.45);
      ctx.lineTo(x - r * 0.28, y + r * 0.45);
      ctx.quadraticCurveTo(x - r * 0.45, y - r * 0.1, x, y - r * 0.65);
      ctx.stroke();
      break;
    case "user":
      ctx.beginPath();
      ctx.arc(x, y - r * 0.22, r * 0.26, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(x, y + r * 0.56, r * 0.44, Math.PI * 1.15, Math.PI * 1.85);
      ctx.stroke();
      break;
    case "sparkles":
    case "star":
      drawStar(ctx, x, y, 5, r * 0.68, r * 0.3);
      ctx.fill();
      break;
    case "calendar":
      ctx.strokeRect(x - r * 0.48, y - r * 0.42, r * 0.96, r * 0.88);
      ctx.beginPath();
      ctx.moveTo(x - r * 0.48, y - r * 0.12);
      ctx.lineTo(x + r * 0.48, y - r * 0.12);
      ctx.stroke();
      break;
    case "book":
    case "book-open":
      ctx.beginPath();
      ctx.moveTo(x, y - r * 0.35);
      ctx.quadraticCurveTo(x - r * 0.35, y - r * 0.52, x - r * 0.62, y - r * 0.32);
      ctx.lineTo(x - r * 0.62, y + r * 0.42);
      ctx.quadraticCurveTo(x - r * 0.3, y + r * 0.25, x, y + r * 0.45);
      ctx.quadraticCurveTo(x + r * 0.3, y + r * 0.25, x + r * 0.62, y + r * 0.42);
      ctx.lineTo(x + r * 0.62, y - r * 0.32);
      ctx.quadraticCurveTo(x + r * 0.35, y - r * 0.52, x, y - r * 0.35);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x, y - r * 0.35);
      ctx.lineTo(x, y + r * 0.45);
      ctx.stroke();
      break;
    case "scale":
      ctx.beginPath();
      ctx.moveTo(x, y - r * 0.55);
      ctx.lineTo(x, y + r * 0.55);
      ctx.moveTo(x - r * 0.55, y - r * 0.25);
      ctx.lineTo(x + r * 0.55, y - r * 0.25);
      ctx.moveTo(x - r * 0.32, y + r * 0.55);
      ctx.lineTo(x + r * 0.32, y + r * 0.55);
      ctx.stroke();
      break;
    case "flame":
      ctx.beginPath();
      ctx.moveTo(x, y - r * 0.65);
      ctx.quadraticCurveTo(x + r * 0.55, y, x, y + r * 0.58);
      ctx.quadraticCurveTo(x - r * 0.55, y, x, y - r * 0.65);
      ctx.fill();
      break;
    case "leaf":
      ctx.beginPath();
      ctx.moveTo(x - r * 0.45, y + r * 0.45);
      ctx.quadraticCurveTo(x - r * 0.45, y - r * 0.5, x + r * 0.5, y - r * 0.5);
      ctx.quadraticCurveTo(x + r * 0.45, y + r * 0.45, x - r * 0.45, y + r * 0.45);
      ctx.stroke();
      break;
    case "code":
      ctx.beginPath();
      ctx.moveTo(x - r * 0.22, y - r * 0.36);
      ctx.lineTo(x - r * 0.55, y);
      ctx.lineTo(x - r * 0.22, y + r * 0.36);
      ctx.moveTo(x + r * 0.22, y - r * 0.36);
      ctx.lineTo(x + r * 0.55, y);
      ctx.lineTo(x + r * 0.22, y + r * 0.36);
      ctx.stroke();
      break;
    case "lightbulb":
      ctx.beginPath();
      ctx.arc(x, y - r * 0.14, r * 0.38, Math.PI * 0.8, Math.PI * 2.2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x - r * 0.2, y + r * 0.45);
      ctx.lineTo(x + r * 0.2, y + r * 0.45);
      ctx.stroke();
      break;
    case "heart":
      ctx.beginPath();
      ctx.moveTo(x, y + r * 0.48);
      ctx.bezierCurveTo(x - r * 0.68, y + r * 0.05, x - r * 0.55, y - r * 0.55, x, y - r * 0.16);
      ctx.bezierCurveTo(x + r * 0.55, y - r * 0.55, x + r * 0.68, y + r * 0.05, x, y + r * 0.48);
      ctx.fill();
      break;
    case "shield":
      ctx.beginPath();
      ctx.moveTo(x - r * 0.48, y - r * 0.48);
      ctx.lineTo(x + r * 0.48, y - r * 0.48);
      ctx.lineTo(x + r * 0.48, y + r * 0.04);
      ctx.quadraticCurveTo(x, y + r * 0.64, x - r * 0.48, y + r * 0.04);
      ctx.closePath();
      ctx.stroke();
      break;
    case "key":
      ctx.beginPath();
      ctx.arc(x - r * 0.22, y, r * 0.28, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x + r * 0.06, y);
      ctx.lineTo(x + r * 0.58, y);
      ctx.lineTo(x + r * 0.58, y + r * 0.22);
      ctx.stroke();
      break;
    case "globe":
      ctx.beginPath();
      ctx.arc(x, y, r * 0.52, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x - r * 0.52, y);
      ctx.lineTo(x + r * 0.52, y);
      ctx.stroke();
      break;
    case "target":
      ctx.beginPath();
      ctx.arc(x, y, r * 0.55, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x, y, r * 0.22, 0, Math.PI * 2);
      ctx.fill();
      break;
    case "graduation-cap":
      ctx.beginPath();
      ctx.moveTo(x, y - r * 0.45);
      ctx.lineTo(x + r * 0.62, y - r * 0.12);
      ctx.lineTo(x, y + r * 0.22);
      ctx.lineTo(x - r * 0.62, y - r * 0.12);
      ctx.closePath();
      ctx.stroke();
      break;
    case "music":
      ctx.beginPath();
      ctx.arc(x - r * 0.22, y + r * 0.32, r * 0.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(x - r * 0.04, y + r * 0.32);
      ctx.lineTo(x - r * 0.04, y - r * 0.48);
      ctx.lineTo(x + r * 0.44, y - r * 0.32);
      ctx.stroke();
      break;
    case "utensils":
      ctx.beginPath();
      ctx.moveTo(x - r * 0.24, y - r * 0.52);
      ctx.lineTo(x - r * 0.24, y + r * 0.52);
      ctx.moveTo(x + r * 0.24, y - r * 0.52);
      ctx.lineTo(x + r * 0.24, y + r * 0.52);
      ctx.stroke();
      break;
    default:
      ctx.restore();
      return false;
  }

  ctx.restore();
  return true;
}

/**
 * Renders a user-defined `vault.json` custom archetype inside the active theme's
 * signature medallion frame (circle / brass rhombus / steel hex / parchment seal / crystal).
 */
function drawCustomMedallion(
  ctx: CanvasRenderingContext2D,
  theme: WikiTheme,
  mode: WikiMode,
  node: WikiGraphNode,
  x: number,
  y: number,
  r: number
): void {
  const fillBg =
    theme === "default" && mode === "light"
      ? "#ffffff"
      : theme === "chanis"
        ? "#141a24"
        : theme === "scriptorium"
          ? "#1d140e"
          : theme === "mindisland"
            ? "#101b30"
            : "#121622";

  ctx.save();
  if (theme === "chanis") {
    drawPolygon(ctx, x, y, 6, r * 1.25, 0);
  } else if (theme === "tower") {
    drawPolygon(ctx, x, y, 4, r * 1.35);
  } else if (theme === "mindisland") {
    drawPolygon(ctx, x, y, 8, r * 1.18, Math.PI / 8);
  } else {
    ctx.beginPath();
    ctx.arc(x, y, r * 1.15, 0, Math.PI * 2);
  }
  ctx.fillStyle = fillBg;
  ctx.fill();
  ctx.strokeStyle = node.color;
  ctx.lineWidth = 1.8;
  ctx.stroke();

  if (node.emoji) {
    ctx.font = `${Math.round(r * 1.15)}px system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(node.emoji, x, y + 0.5);
  } else if (node.glyph && drawCustomGlyph(ctx, node.glyph, x, y, r, node.color)) {
    // glyph drawn
  } else {
    // Level 4 graceful monogram badge fallback
    ctx.fillStyle = node.color;
    ctx.font = `700 ${Math.round(r * 1.05)}px system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(node.monogram, x, y + 0.5);
  }
  ctx.restore();
}

/**
 * Draws custom per-theme LOTM symbols + `vault.json` medallions + Zoom LOD simplification.
 */
export function drawThemedWikiNode(
  ctx: CanvasRenderingContext2D,
  theme: WikiTheme,
  mode: WikiMode,
  node: WikiGraphNode,
  x: number,
  y: number,
  r: number,
  isFocused: boolean,
  isActivePage: boolean,
  globalScale: number,
  t: number
): void {
  const color = node.color;
  const isDefaultLight = theme === "default" && mode === "light";

  // Zoom Level-of-Detail (LOD): simplify geometry when zoomed far out on large vaults
  if (globalScale < 0.55) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, r * 0.85, 0, Math.PI * 2);
    ctx.fill();
    return;
  }

  // Halo glow on atmospheric themes
  if (
    theme !== "default" &&
    (isFocused || isActivePage || theme === "echoes" || theme === "mindisland")
  ) {
    const halo = ctx.createRadialGradient(x, y, 0, x, y, r * 2.9);
    halo.addColorStop(0, `${color}${isFocused ? "88" : "3d"}`);
    halo.addColorStop(1, `${color}00`);
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(x, y, r * 2.9, 0, Math.PI * 2);
    ctx.fill();
  }

  // User-defined custom vault.json archetype -> render inside theme's medallion frame
  if (node.isCustomArchetype) {
    drawCustomMedallion(ctx, theme, mode, node, x, y, r);
    return;
  }

  // 0. DEFAULT (CLEAN): Simple crisp circle
  if (theme === "default") {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    if (isFocused || isActivePage) {
      ctx.strokeStyle = isDefaultLight ? "#111827" : "#ffffff";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x, y, r + 3, 0, Math.PI * 2);
      ctx.stroke();
    }
    return;
  }

  const arch = node.isJournalDate ? "chronicle" : node.builtinArchetype;

  // 1. HALL OF ECHOES: 8-point Astral Stars, Crimson Stars, Spirit Flares, Crescents, Triangles
  if (theme === "echoes") {
    if (arch === "hub") {
      ctx.strokeStyle = "rgba(242, 213, 155, 0.55)";
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(x, y, r * 1.4, 0, Math.PI * 2);
      ctx.stroke();
      drawStar(ctx, x, y, 8, r * 1.5, r * 0.45, t * 0.12);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.fillStyle = "#fff6e0";
      ctx.beginPath();
      ctx.arc(x, y, r * 0.28, 0, Math.PI * 2);
      ctx.fill();
    } else if (arch === "project") {
      drawStar(ctx, x, y, 4, r * 1.7, r * 0.36);
      ctx.fillStyle = color;
      ctx.fill();
      drawStar(ctx, x, y, 4, r * 1.1, r * 0.26, -Math.PI / 4);
      ctx.fillStyle = "#ff99a1";
      ctx.fill();
      ctx.fillStyle = "#fff5f5";
      ctx.beginPath();
      ctx.arc(x, y, r * 0.24, 0, Math.PI * 2);
      ctx.fill();
    } else if (arch === "person") {
      drawStar(ctx, x, y, 4, r * 1.4, r * 0.38);
      ctx.fillStyle = color;
      ctx.fill();
      const ox = x + Math.cos(t * 1.2 + x * 0.05) * (r * 1.38);
      const oy = y + Math.sin(t * 1.2 + x * 0.05) * (r * 1.38);
      ctx.fillStyle = "#c9f5dd";
      ctx.beginPath();
      ctx.arc(ox, oy, Math.max(1.8, r * 0.24), 0, Math.PI * 2);
      ctx.fill();
    } else if (arch === "chronicle") {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(x, y, r * 1.0, 0.35, Math.PI * 1.78);
      ctx.arc(x + r * 0.4, y - r * 0.15, r * 0.82, Math.PI * 1.62, 0.52, true);
      ctx.closePath();
      ctx.fill();
      drawStar(ctx, x + r * 0.52, y - r * 0.32, 4, r * 0.38, r * 0.12);
      ctx.fillStyle = "#fff4d2";
      ctx.fill();
    } else {
      drawPolygon(ctx, x, y, 3, r * 1.3);
      ctx.fillStyle = `${color}cc`;
      ctx.fill();
      ctx.strokeStyle = "#f2e5c6";
      ctx.lineWidth = 1.1;
      ctx.stroke();
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(x, y + r * 0.1, r * 0.22, 0, Math.PI * 2);
      ctx.fill();
    }
    return;
  }

  // 2. WHITE TOWER ATHENAEUM: All-Seeing Eye, Brass Compass, Octagon, Hourglass, Open Codex
  if (theme === "tower") {
    if (arch === "project") {
      drawPolygon(ctx, x, y, 4, r * 1.42);
      ctx.fillStyle = "#181d2c";
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.7;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x - r * 0.82, y);
      ctx.quadraticCurveTo(x, y - r * 0.68, x + r * 0.82, y);
      ctx.quadraticCurveTo(x, y + r * 0.68, x - r * 0.82, y);
      ctx.fillStyle = "#f7e8c4";
      ctx.fill();
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(x, y, r * 0.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#0b0e16";
      ctx.beginPath();
      ctx.arc(x, y, r * 0.13, 0, Math.PI * 2);
      ctx.fill();
    } else if (arch === "hub") {
      drawStar(ctx, x, y, 8, r * 1.45, r * 0.55);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = "#fff1c7";
      ctx.lineWidth = 1.1;
      ctx.stroke();
      ctx.fillStyle = "#111521";
      ctx.beginPath();
      ctx.arc(x, y, r * 0.34, 0, Math.PI * 2);
      ctx.fill();
    } else if (arch === "person") {
      drawPolygon(ctx, x, y, 8, r * 1.15, Math.PI / 8);
      ctx.fillStyle = "#14221d";
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.7;
      ctx.stroke();
      drawPolygon(ctx, x, y, 4, r * 0.5);
      ctx.fillStyle = color;
      ctx.fill();
    } else if (arch === "chronicle") {
      ctx.beginPath();
      ctx.moveTo(x - r * 0.78, y - r * 0.92);
      ctx.lineTo(x + r * 0.78, y - r * 0.92);
      ctx.lineTo(x, y);
      ctx.lineTo(x + r * 0.78, y + r * 0.92);
      ctx.lineTo(x - r * 0.78, y + r * 0.92);
      ctx.lineTo(x, y);
      ctx.closePath();
      ctx.fillStyle = `${color}cc`;
      ctx.fill();
      ctx.strokeStyle = "#fff1c7";
      ctx.lineWidth = 1.1;
      ctx.stroke();
    } else {
      ctx.fillStyle = "#141a2b";
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(x, y - r * 0.62);
      ctx.quadraticCurveTo(x - r * 0.58, y - r * 0.9, x - r * 1.1, y - r * 0.52);
      ctx.lineTo(x - r * 1.1, y + r * 0.62);
      ctx.quadraticCurveTo(x - r * 0.52, y + r * 0.34, x, y + r * 0.68);
      ctx.quadraticCurveTo(x + r * 0.52, y + r * 0.34, x + r * 1.1, y + r * 0.62);
      ctx.lineTo(x + r * 1.1, y - r * 0.52);
      ctx.quadraticCurveTo(x + r * 0.58, y - r * 0.9, x, y - r * 0.62);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x, y - r * 0.62);
      ctx.lineTo(x, y + r * 0.68);
      ctx.stroke();
    }
    return;
  }

  // 3. BEHIND THE CHANIS GATE: Hex Vault Locks, Shield Badges, Archival Tickets, Wax-Sealed Scrolls
  if (theme === "chanis") {
    if (arch === "project" || arch === "hub") {
      drawPolygon(ctx, x, y, 6, r * 1.28, 0);
      ctx.fillStyle = "#19202d";
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(x, y - r * 0.16, r * 0.28, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(x - r * 0.15, y);
      ctx.lineTo(x + r * 0.15, y);
      ctx.lineTo(x + r * 0.22, y + r * 0.5);
      ctx.lineTo(x - r * 0.22, y + r * 0.5);
      ctx.closePath();
      ctx.fill();
    } else if (arch === "person") {
      ctx.beginPath();
      ctx.moveTo(x - r * 0.88, y - r * 0.88);
      ctx.lineTo(x + r * 0.88, y - r * 0.88);
      ctx.lineTo(x + r * 0.88, y + r * 0.1);
      ctx.quadraticCurveTo(x, y + r * 1.22, x - r * 0.88, y + r * 0.1);
      ctx.closePath();
      ctx.fillStyle = "#14241e";
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.7;
      ctx.stroke();
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(x, y - r * 0.14, r * 0.26, 0, Math.PI * 2);
      ctx.fill();
    } else if (arch === "chronicle") {
      const w = r * 1.85;
      const h = r * 1.2;
      ctx.fillStyle = "#241f16";
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(x - w / 2, y - h / 2, w, h, 3);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = color;
      ctx.fillRect(x - w * 0.3, y - 1, w * 0.6, 2);
    } else {
      const w = r * 1.8;
      const h = r * 1.02;
      ctx.fillStyle = "#172030";
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(x - w / 2, y - h / 2, w, h, 4);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#e63946";
      ctx.beginPath();
      ctx.arc(x, y, r * 0.32, 0, Math.PI * 2);
      ctx.fill();
    }
    return;
  }

  // 4. BACKLUND SCRIPTORIUM: Leather Tomes, Quill Nibs, Sealed Letters, Brass Compass & Keys
  if (theme === "scriptorium") {
    if (arch === "project") {
      const w = r * 1.45;
      const h = r * 1.8;
      ctx.fillStyle = "#5c171e";
      ctx.strokeStyle = "#e2be79";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(x - w / 2, y - h / 2, w, h, 3);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#e2be79";
      ctx.fillRect(x - w / 2 + 2.5, y - h / 2, 2.2, h);
      ctx.fillRect(x - w * 0.1, y - 1.5, w * 0.4, 2);
    } else if (arch === "person") {
      ctx.beginPath();
      ctx.moveTo(x, y - r * 1.3);
      ctx.lineTo(x + r * 0.82, y + r * 0.1);
      ctx.lineTo(x + r * 0.38, y + r * 1.1);
      ctx.lineTo(x - r * 0.38, y + r * 1.1);
      ctx.lineTo(x - r * 0.82, y + r * 0.1);
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = "#f2e5c6";
      ctx.lineWidth = 1.1;
      ctx.stroke();
      ctx.strokeStyle = "#140e0a";
      ctx.beginPath();
      ctx.moveTo(x, y - r * 1.2);
      ctx.lineTo(x, y + r * 0.1);
      ctx.stroke();
    } else if (arch === "chronicle") {
      const w = r * 1.9;
      const h = r * 1.3;
      ctx.fillStyle = "#efe0be";
      ctx.strokeStyle = "#9b7a42";
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.roundRect(x - w / 2, y - h / 2, w, h, 2.5);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x - w / 2, y - h / 2);
      ctx.lineTo(x, y + 1);
      ctx.lineTo(x + w / 2, y - h / 2);
      ctx.stroke();
      ctx.fillStyle = "#b91c2b";
      ctx.beginPath();
      ctx.arc(x, y + 1, r * 0.26, 0, Math.PI * 2);
      ctx.fill();
    } else if (arch === "hub") {
      drawStar(ctx, x, y, 6, r * 1.4, r * 0.54);
      ctx.fillStyle = "#d4b372";
      ctx.fill();
      ctx.strokeStyle = "#fff3d1";
      ctx.lineWidth = 1.1;
      ctx.stroke();
    } else {
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.9;
      ctx.fillStyle = "#171c26";
      ctx.beginPath();
      ctx.arc(x, y - r * 0.32, r * 0.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x, y + r * 0.28);
      ctx.lineTo(x, y + r * 1.2);
      ctx.lineTo(x + r * 0.42, y + r * 1.2);
      ctx.moveTo(x, y + r * 0.82);
      ctx.lineTo(x + r * 0.32, y + r * 0.82);
      ctx.stroke();
    }
    return;
  }

  // 5. MIND ISLAND SANCTUARY: Crystal Spires, Mirror Crescents, Memory Droplets, Mind Lotuses
  if (arch === "project" || arch === "hub") {
    ctx.beginPath();
    ctx.moveTo(x, y - r * 1.5);
    ctx.lineTo(x + r * 0.92, y - r * 0.14);
    ctx.lineTo(x, y + r * 1.4);
    ctx.lineTo(x - r * 0.92, y - r * 0.14);
    ctx.closePath();
    ctx.fillStyle = `${color}dd`;
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.75)";
    ctx.lineWidth = 1.1;
    ctx.stroke();
  } else if (arch === "person") {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, r * 0.92, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#dffaf0";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(x, y, r * 1.32, -0.8, 1.4);
    ctx.stroke();
  } else if (arch === "chronicle") {
    ctx.beginPath();
    ctx.moveTo(x, y - r * 1.3);
    ctx.quadraticCurveTo(x + r * 1.05, y + r * 0.24, x, y + r * 1.02);
    ctx.quadraticCurveTo(x - r * 1.05, y + r * 0.24, x, y - r * 1.3);
    ctx.fillStyle = color;
    ctx.fill();
    const ripR = r * (1.15 + ((t * 0.45 + Math.abs(x) * 0.01) % 1) * 0.8);
    ctx.strokeStyle = `${color}66`;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.arc(x, y + r * 0.2, ripR, 0, Math.PI * 2);
    ctx.stroke();
  } else {
    for (let p = 0; p < 4; p++) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate((p * Math.PI) / 2 + Math.PI / 4);
      ctx.fillStyle = `${color}cc`;
      ctx.beginPath();
      ctx.ellipse(0, -r * 0.62, r * 0.38, r * 0.68, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(x, y, r * 0.32, 0, Math.PI * 2);
    ctx.fill();
  }
}
