import type { ChatTheme } from "../../types";

export interface MessengerStyleMeta {
  id: ChatTheme;
  name: string;
  shortLabel: string;
  subtitle: string;
  worldClass: string;
  whisper: string;
  fabText: string;
  sendLabel: string;
  sendFx: string;
  taskKicker: string;
  calKicker: string;
  ruleKicker: string;
  applyLabel: string;
  ruleLabel: string;
  isThemed: boolean;
  swatchColor: string;
  fabStyle: {
    background: string;
    borderColor: string;
    color: string;
    fontFamily: string;
  };
}

export const MESSENGER_ORDER: readonly ChatTheme[] = [
  "default",
  "medieval",
  "monk",
  "reinette",
  "crane",
  "azik",
  "doll",
  "hela",
  "lantern",
] as const;

export const MESSENGER_STYLES: Record<ChatTheme, MessengerStyleMeta> = {
  default: {
    id: "default",
    name: "Librarian",
    shortLabel: "Default (Clean)",
    subtitle: "Plain calm chat — zero stage or decorations",
    worldClass: "chat-world-default",
    whisper: "",
    fabText: "Librarian",
    sendLabel: "Send",
    sendFx: "",
    taskKicker: "Task",
    calKicker: "Calendar",
    ruleKicker: "Rulebook · wiki/INSTRUCTIONS.md",
    applyLabel: "Apply",
    ruleLabel: "Save Rule",
    isThemed: false,
    swatchColor: "#b6c4e0",
    fabStyle: {
      background: "#1e212b",
      borderColor: "rgba(255, 255, 255, 0.14)",
      color: "#eef0f4",
      fontFamily: "var(--font-sans)",
    },
  },
  medieval: {
    id: "medieval",
    name: "Archive Keeper",
    shortLabel: "Medieval Librarian",
    subtitle: "Candlelit oak shelves & illuminated codex",
    worldClass: "chat-world-medieval",
    whisper:
      "“Pull up a stool by the candle—let us check the shelves together.”",
    fabText: "Archive Keeper",
    sendLabel: "Inscribe",
    sendFx: "Quill dipped — the Archive Keeper checks the ledgers…",
    taskKicker: "Archive Ledger",
    calKicker: "Archive Ledger · Calendar",
    ruleKicker: "House Charter · wiki/INSTRUCTIONS.md",
    applyLabel: "Add",
    ruleLabel: "Save Rule",
    isThemed: true,
    swatchColor: "#d4a664",
    fabStyle: {
      background: "#261e17",
      borderColor: "rgba(224, 178, 108, 0.44)",
      color: "#f4e2c2",
      fontFamily: "var(--font-display)",
    },
  },
  monk: {
    id: "monk",
    name: "Cloister Scribe",
    shortLabel: "Old Monk Scribe",
    subtitle: "Quiet stone abbey & beeswax candlelight",
    worldClass: "chat-world-monk",
    whisper: "“Take a breath, friend. Tell me what weighs on your mind.”",
    fabText: "Cloister Scribe",
    sendLabel: "Send Note",
    sendFx: "Candlelight steadies — the Cloister Scribe reflects…",
    taskKicker: "Scriptorium Note",
    calKicker: "Scriptorium Note · Calendar",
    ruleKicker: "Abbey Rule · wiki/INSTRUCTIONS.md",
    applyLabel: "Add",
    ruleLabel: "Save Rule",
    isThemed: true,
    swatchColor: "#a8be9b",
    fabStyle: {
      background: "#1f221d",
      borderColor: "rgba(176, 192, 166, 0.36)",
      color: "#e8e7dc",
      fontFamily: "var(--font-display)",
    },
  },
  reinette: {
    id: "reinette",
    name: "Reinette Tinekerr",
    shortLabel: "Reinette Tinekerr",
    subtitle: "Velvet noir & crimson wax seal",
    worldClass: "chat-world-reinette",
    whisper: "“One gold coin… for a swift delivery through the mist.”",
    fabText: "Miss Messenger",
    sendLabel: "Pay 1 Coin & Send",
    sendFx: "£1 Gold Coin paid — Miss Messenger glides into the mist…",
    taskKicker: "Sealed Dispatch",
    calKicker: "Sealed Dispatch · Calendar",
    ruleKicker: "Permanent Decree · wiki/INSTRUCTIONS.md",
    applyLabel: "Add",
    ruleLabel: "Save Rule",
    isThemed: true,
    swatchColor: "#c94856",
    fabStyle: {
      background: "#22171d",
      borderColor: "rgba(216, 184, 124, 0.42)",
      color: "#f2e4cc",
      fontFamily: "var(--font-display)",
    },
  },
  crane: {
    id: "crane",
    name: "Will's Paper Crane",
    shortLabel: "Will's Paper Crane",
    subtitle: "Moonlit indigo & folded ivory paper",
    worldClass: "chat-world-crane",
    whisper: "“Fold your thought cleanly—luck favors a light wing.”",
    fabText: "Paper Crane",
    sendLabel: "Fold & Release",
    sendFx: "✦ Paper Crane folded and gliding to your Librarian…",
    taskKicker: "Folded Slip",
    calKicker: "Folded Slip · Calendar",
    ruleKicker: "Fate Directive · wiki/INSTRUCTIONS.md",
    applyLabel: "Add",
    ruleLabel: "Save Rule",
    isThemed: true,
    swatchColor: "#dfd0ae",
    fabStyle: {
      background: "#1f2638",
      borderColor: "rgba(235, 226, 206, 0.34)",
      color: "#f5ecd9",
      fontFamily: "var(--font-display)",
    },
  },
  azik: {
    id: "azik",
    name: "Azik's Messenger",
    shortLabel: "Azik's Skeleton",
    subtitle: "Aged umber, copper whistle & spirit sage",
    worldClass: "chat-world-azik",
    whisper:
      "The silent bone courier emerges from pale-sage mist, awaiting your scroll.",
    fabText: "Blow Whistle",
    sendLabel: "Sound Whistle",
    sendFx: "〜 Copper Whistle echoed across the Spirit World…",
    taskKicker: "Ledger Entry",
    calKicker: "Ledger Entry · Calendar",
    ruleKicker: "Chronicle Law · wiki/INSTRUCTIONS.md",
    applyLabel: "Add",
    ruleLabel: "Save Rule",
    isThemed: true,
    swatchColor: "#90cab2",
    fabStyle: {
      background: "#241f18",
      borderColor: "rgba(196, 154, 104, 0.45)",
      color: "#f0dec0",
      fontFamily: "var(--font-display)",
    },
  },
  doll: {
    id: "doll",
    name: "Doll Messenger",
    shortLabel: "Fors's Doll Messenger",
    subtitle: "Starry doorway & porcelain velvet twilight",
    worldClass: "chat-world-doll",
    whisper: "“A quiet step through a starry doorway—your letter arrives.”",
    fabText: "Doll Messenger",
    sendLabel: "Unlock & Send",
    sendFx: "✦ A starry keyhole opens — the Doll Messenger slips through…",
    taskKicker: "Doorway Note",
    calKicker: "Doorway Note · Calendar",
    ruleKicker: "Scribe Covenant · wiki/INSTRUCTIONS.md",
    applyLabel: "Add",
    ruleLabel: "Save Rule",
    isThemed: true,
    swatchColor: "#c5b0e6",
    fabStyle: {
      background: "#211d2c",
      borderColor: "rgba(196, 174, 232, 0.42)",
      color: "#eee4fa",
      fontFamily: "var(--font-display)",
    },
  },
  hela: {
    id: "hela",
    name: "Hela's Silver Skull",
    shortLabel: "Hela's Silver Skull",
    subtitle: "Evernight moonlit silver & quiet mist",
    worldClass: "chat-world-hela",
    whisper: "“Rest easy under Evernight's silver gaze. Leave your words here.”",
    fabText: "Silver Skull",
    sendLabel: "Entrust",
    sendFx: "☾ Silver moonlight glints — the message passes quietly…",
    taskKicker: "Evernight Record",
    calKicker: "Evernight Record · Calendar",
    ruleKicker: "Quiet Vow · wiki/INSTRUCTIONS.md",
    applyLabel: "Add",
    ruleLabel: "Save Rule",
    isThemed: true,
    swatchColor: "#cfd6e6",
    fabStyle: {
      background: "#1c1f27",
      borderColor: "rgba(198, 208, 228, 0.36)",
      color: "#e9edf5",
      fontFamily: "var(--font-display)",
    },
  },
  lantern: {
    id: "lantern",
    name: "Vanna's Lantern",
    shortLabel: "Vanna's Sea Lantern",
    subtitle: "Brass storm lantern & spectral sea mist",
    worldClass: "chat-world-lantern",
    whisper: "“A steady brass flame through deep sea fog—speak your course.”",
    fabText: "Sea Lantern",
    sendLabel: "Relay",
    sendFx: "✦ The storm lantern flares — relaying through the mist…",
    taskKicker: "Ship's Log",
    calKicker: "Ship's Log · Calendar",
    ruleKicker: "Captain's Order · wiki/INSTRUCTIONS.md",
    applyLabel: "Add",
    ruleLabel: "Save Rule",
    isThemed: true,
    swatchColor: "#d9ae6c",
    fabStyle: {
      background: "#182328",
      borderColor: "rgba(226, 178, 108, 0.42)",
      color: "#f2e0be",
      fontFamily: "var(--font-display)",
    },
  },
};

export function getMessengerStyle(theme: ChatTheme): MessengerStyleMeta {
  return MESSENGER_STYLES[theme] ?? MESSENGER_STYLES.default;
}

/**
 * Classifies a `[[target]]` citation clicked inside a Librarian Chat reply:
 * - `YYYY-MM-DD` jumps directly to Journal (`?tab=journal&date=YYYY-MM-DD`).
 * - Everything else opens the matching page in Library (`?tab=wiki&page=...`).
 */
export function classifyChatCitation(
  rawTarget: string
): { kind: "journal"; date: string } | { kind: "wiki"; page: string } {
  const cleaned = rawTarget.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(cleaned)) {
    return { kind: "journal", date: cleaned };
  }
  return { kind: "wiki", page: cleaned };
}
