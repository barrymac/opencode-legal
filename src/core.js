import fs from "node:fs";
import path from "node:path";

/**
 * opencode-legal core engine (zero runtime dependencies, pure POSIX).
 *
 * Designed around BFO (ISO/IEC 21838-2) continuant/occurrent discipline and
 * Hohfeldian legal physics (`sys:hohfeldian-v1` in neurOS), while working
 * cleanly on any plain Markdown legal workspace.
 */

export const OCCURRENT_RULES = {
  ".event.md": {
    subtype: "operative_event",
    opener: "[[event:",
    requiredSlots: ["in-matter", "acted-by", "proven-by", "preceded-by"],
    requiresTimestamp: true,
  },
  ".deadline.md": {
    subtype: "deadline_boundary",
    opener: "[[deadline:",
    requiredSlots: ["deadline-for", "started-by", "deadline-governed-by", "deadline-obligates"],
    requiresTimestamp: true,
  },
  ".condition.md": {
    subtype: "condition_trigger",
    opener: "[[condition:",
    requiredSlots: ["condition-in-clause", "condition-governed-by"],
    requiresTimestamp: false,
  },
  ".period.md": {
    subtype: "limitation_period",
    opener: "[[period:",
    requiredSlots: ["period-for-matter", "period-governed-by"],
    requiresTimestamp: true,
  },
  ".lapse.md": {
    subtype: "lapse_event",
    opener: "[[lapse:",
    requiredSlots: ["lapse-in-matter"],
    requiresTimestamp: true,
  },
};

export const CONTINUANT_RULES = {
  ".claim.md": {
    subtype: "jural_position",
    requiredSlots: ["held-by", "against", "regarding", "authorised-by", "correlates-to"],
  },
  ".matter.md": {
    subtype: "matter",
    requiredSlots: ["presides-over"],
  },
  ".contract.md": {
    subtype: "contract",
    requiredSlots: ["party-to", "contains-clause"],
  },
};

const SELF_OR_SCALAR_MARKERS = new Set([
  "event",
  "deadline",
  "condition",
  "period",
  "lapse",
  "occurred",
  "valid-from",
  "valid-to",
  "card",
  "matter",
  "claim",
  "party",
  "judge",
  "judgment",
  "opinion",
  "exhibit",
  "contract",
  "witness",
]);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HAS_EXTENSION_RE = /\.[a-z0-9]{1,8}$/i;
const STATUTE_SLUG_RE = /^(Lei|Decreto|LCP|CF|CPC|CPP|CC|CP|ECA|LGPD|LMP|USC|CFR|FRCP|FRE|GDPR|UKPGA)-/i;
const CNJ_RE = /\b(\d{7})-(\d{2})\.(\d{4})\.(\d)\.(\d{2})\.(\d{4})\b/g;

export const DEFAULT_DISCLOSURE_LEAK_PATTERNS = [
  { name: "local-workspace-path", re: /\/workspace\/|\/home\/[a-z0-9_-]+\/|\/mnt\/(?:legal|neuros)/i },
  { name: "internal-confidential-dir", re: /\b(?:intel-confidential|internal-strategy)\b/i },
  { name: "internal-card-marker", re: /\[\[card:[0-9a-f-]+\]\]/i },
  { name: "internal-agent-jargon", re: /\b(opencode|ocv2|neuros|hohfeldian|serve9p|ghostreconciler)\b/i },
];

/**
 * Auto-discover a neurOS *_KNOWLEDGE mount symlink inside mattersRoot if
 * knowledgeRoot is not explicitly configured.
 */
export function discoverKnowledgeRoot(mattersRoot, configuredKnowledgeRoot) {
  if (configuredKnowledgeRoot) return configuredKnowledgeRoot;
  if (!mattersRoot) return null;
  const candidates = ["LEGAL_KNOWLEDGE", "LEGAL_WORK_KNOWLEDGE", "KNOWLEDGE"];
  for (const name of candidates) {
    const p = path.join(mattersRoot, name);
    try {
      if (fs.existsSync(p) && fs.statSync(p).isDirectory()) return p;
    } catch {
      // ignore dangling symlinks
    }
  }
  return null;
}

/**
 * Heuristic check for autoActivateOnLegalMount: true when an explicit or
 * discovered legal knowledge mount exists, or when mattersRoot contains any
 * Hohfeldian/occurrent legal file (*.deadline.md, *.event.md, *.claim.md,
 * *.matter.md) within depth 2.
 */
export function isLegalWorkspace(mattersRoot, knowledgeRoot) {
  if (knowledgeRoot) {
    try {
      if (fs.existsSync(knowledgeRoot) && fs.statSync(knowledgeRoot).isDirectory()) return true;
    } catch {
      // ignore
    }
  }
  if (!mattersRoot) return false;
  const legalFileRe = /\.(deadline|event|condition|period|lapse|claim|matter)\.md$/i;
  const queue = [{ dir: mattersRoot, depth: 0 }];
  while (queue.length > 0) {
    const { dir, depth } = queue.shift();
    if (depth > 2) continue;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (ent.name === ".git" || ent.name === "node_modules") continue;
      if (ent.isFile() && legalFileRe.test(ent.name)) return true;
      if (ent.isDirectory() && depth < 2) {
        queue.push({ dir: path.join(dir, ent.name), depth: depth + 1 });
      }
    }
  }
  return false;
}

/**
 * Resolve initial mode ("on" | "fast" | "off") for a Location:
 *   1. Explicit persisted /legal-mode toggle (ctx.storage) always wins
 *   2. Explicit defaultMode ("on" | "fast" | "off") or legacy defaultEnabled boolean
 *   3. autoActivateOnLegalMount === true -> "on" iff isLegalWorkspace(), else "off"
 *   4. Otherwise "on" (backwards-compatible default)
 */
export function normalizeMode(raw) {
  if (raw === true) return "on";
  if (raw === false) return "off";
  const s = String(raw || "").trim().toLowerCase();
  if (s === "on" || s === "enmesh" || s === "full" || s === "enable" || s === "true") return "on";
  if (s === "fast" || s === "speed" || s === "quick" || s === "retrieve") return "fast";
  if (s === "off" || s === "disable" || s === "false") return "off";
  return null;
}

export function resolveInitialMode({
  persistedMode,
  persistedEnabled,
  defaultMode,
  defaultEnabled,
  autoActivateOnLegalMount = false,
  mattersRoot,
  knowledgeRoot,
} = {}) {
  const fromPersisted = normalizeMode(persistedMode ?? persistedEnabled);
  if (fromPersisted) return fromPersisted;
  const fromDefault = normalizeMode(defaultMode ?? defaultEnabled);
  if (fromDefault) return fromDefault;
  if (autoActivateOnLegalMount === true) return isLegalWorkspace(mattersRoot, knowledgeRoot) ? "on" : "off";
  return "on";
}

export function resolveInitialEnabled(opts = {}) {
  return resolveInitialMode(opts) !== "off";
}

/**
 * Detect immutable primary court export filenames (e.g. <docket>__<docHash>__*).
 */
export function isImmutableCourtExport(filePath, extraPatterns = []) {
  if (!filePath) return false;
  const base = path.basename(String(filePath));
  if (/__[0-9a-fA-F]{6,}__/.test(base)) return true;
  if (/^\d{7}-\d{2}\.\d{4}\.\d\.\d{2}\.\d{4}__/.test(base)) return true;
  for (const raw of extraPatterns || []) {
    try {
      const re = raw instanceof RegExp ? raw : new RegExp(String(raw));
      if (re.test(base) || re.test(String(filePath))) return true;
    } catch {
      // ignore invalid user regex
    }
  }
  return false;
}

/**
 * Official Brazilian CNJ Resolution 65 Mod-97 checksum validator.
 * Format: NNNNNNN-DD.AAAA.J.TR.OOOO
 * Rule: DD === 98 - ((NNNNNNN + AAAA + J + TR + OOOO + "00") mod 97)
 */
export function validateCnjNumber(cnj) {
  const m = /^(\d{7})-(\d{2})\.(\d{4})\.(\d)\.(\d{2})\.(\d{4})$/.exec(String(cnj).trim());
  if (!m) return { valid: false, reason: "invalid format" };
  const [, nnnnnnn, dd, aaaa, j, tr, oooo] = m;
  const numStr = `${nnnnnnn}${aaaa}${j}${tr}${oooo}00`;
  let rem = 0;
  for (let i = 0; i < numStr.length; i++) {
    rem = (rem * 10 + (numStr.charCodeAt(i) - 48)) % 97;
  }
  const expected = String(98 - rem).padStart(2, "0");
  return { valid: dd === expected, expected, actual: dd, cnj: m[0] };
}

export function findInvalidCnjNumbers(text) {
  const invalid = [];
  const seen = new Set();
  for (const m of String(text || "").matchAll(CNJ_RE)) {
    const raw = m[0];
    if (seen.has(raw)) continue;
    seen.add(raw);
    const res = validateCnjNumber(raw);
    if (!res.valid) invalid.push(res);
  }
  return invalid;
}

export function detectDisclosureLeaks(text, extraPatterns = []) {
  const leaks = [];
  const s = String(text || "");
  for (const p of DEFAULT_DISCLOSURE_LEAK_PATTERNS) {
    const m = p.re.exec(s);
    if (m) leaks.push({ rule: p.name, match: m[0] });
  }
  for (const raw of extraPatterns || []) {
    try {
      const re = raw instanceof RegExp ? raw : new RegExp(String(raw), "i");
      const m = re.exec(s);
      if (m) leaks.push({ rule: "custom-disclosure-pattern", match: m[0] });
    } catch {
      // ignore invalid user regex
    }
  }
  return leaks;
}

/**
 * Signed weekday (Mon-Fri) delta from todayIso (YYYY-MM-DD) to dueIso (YYYY-MM-DD).
 */
export function businessDaysBetween(todayIso, dueIso) {
  const start = new Date(`${todayIso}T00:00:00Z`);
  const end = new Date(`${dueIso}T00:00:00Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return null;
  if (start.getTime() === end.getTime()) return 0;
  const dir = end > start ? 1 : -1;
  const cur = new Date(start.getTime());
  let count = 0;
  for (let steps = 0; steps < 5000 && cur.getTime() !== end.getTime(); steps++) {
    cur.setUTCDate(cur.getUTCDate() + dir);
    const dow = cur.getUTCDay();
    if (dow !== 0 && dow !== 6) count += dir;
  }
  return count;
}

export function getOccurrentRule(filePath) {
  if (!filePath) return null;
  const lower = String(filePath).toLowerCase();
  for (const [ext, rule] of Object.entries(OCCURRENT_RULES)) {
    if (lower.endsWith(ext)) return { ext, ...rule };
  }
  return null;
}

export function extractMarkers(text) {
  const markers = [];
  const re = /\[\[([a-z0-9_-]+):([^\]]+)\]\]/gi;
  for (const m of String(text || "").matchAll(re)) {
    markers.push({ token: m[1].toLowerCase(), target: m[2].trim() });
  }
  return markers;
}

export function findFileByBasename(roots, basename, maxDepth = 5) {
  if (!basename) return null;
  for (const root of roots) {
    if (!root) continue;
    try {
      if (!fs.existsSync(root)) continue;
    } catch {
      continue;
    }
    const direct = path.join(root, basename);
    try {
      if (fs.existsSync(direct) && fs.statSync(direct).isFile()) return direct;
    } catch {
      // ignore
    }
    const queue = [{ dir: root, depth: 0 }];
    while (queue.length > 0) {
      const { dir, depth } = queue.shift();
      if (depth >= maxDepth) continue;
      let entries;
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const ent of entries) {
        if (ent.name === ".git" || ent.name === "node_modules") continue;
        const full = path.join(dir, ent.name);
        if (ent.isFile() && ent.name === basename) return full;
        if (ent.isDirectory()) queue.push({ dir: full, depth: depth + 1 });
      }
    }
  }
  return null;
}

/**
 * Hard write guard executed in tool.execute.before.
 * Returns { allowed: true } or { allowed: false, reason: string }.
 */
export function validateWriteGuard({
  filePath,
  content,
  mattersRoot,
  knowledgeRoot,
  jurisdiction = "generic",
  exportsDirName = "exports",
  immutableExportPatterns = [],
  disclosureBlockPatterns = [],
} = {}) {
  if (!filePath) return { allowed: true };
  const targetPath = String(filePath);
  const body = String(content ?? "");

  // 1. Immutable primary court exports
  if (isImmutableCourtExport(targetPath, immutableExportPatterns)) {
    return {
      allowed: false,
      reason:
        `IMMUTABLE COURT EXPORT BLOCKED: "${path.basename(targetPath)}" matches an immutable primary court export. ` +
        `Never modify source-of-truth filings — mint a new dated analysis or *.event.md referencing it via [[proven-by:${path.basename(targetPath)}]].`,
    };
  }

  // 2. Counsel-facing export gate (exports/*)
  const normalized = targetPath.replace(/\\/g, "/");
  const exportRe = new RegExp(`(^|/)${exportsDirName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/`);
  if (exportRe.test(normalized)) {
    if (jurisdiction === "br-cnj") {
      const badCnjs = findInvalidCnjNumbers(body);
      if (badCnjs.length > 0) {
        const detail = badCnjs
          .map((b) => `${b.cnj} (expected check digit -${b.expected}, got -${b.actual})`)
          .join("; ");
        return {
          allowed: false,
          reason: `CNJ CHECKSUM GATE BLOCKED export "${path.basename(targetPath)}": invalid CNJ process number(s): ${detail}. Verify against primary court records before exporting.`,
        };
      }
    }
    const leaks = detectDisclosureLeaks(body, disclosureBlockPatterns);
    if (leaks.length > 0) {
      const detail = leaks.map((l) => `${l.rule} ("${l.match}")`).join(", ");
      return {
        allowed: false,
        reason: `COUNSEL DISCLOSURE GATE BLOCKED export "${path.basename(targetPath)}": internal-only reference(s) detected: ${detail}. Strip all internal paths, markers, and system jargon before exporting.`,
      };
    }
  }

  // 3. Occurrent format & native timestamp gate
  const occRule = getOccurrentRule(targetPath);
  if (occRule) {
    const firstNonEmpty = body
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l.length > 0);
    if (!firstNonEmpty || !firstNonEmpty.startsWith(occRule.opener)) {
      return {
        allowed: false,
        reason:
          `OCCURRENT FORMAT GATE BLOCKED "${path.basename(targetPath)}": ${occRule.subtype} files MUST open on line 1 with "${occRule.opener}<slug>]]" ` +
          `so knowledge-graph extractors route them cleanly.`,
      };
    }
    if (occRule.requiresTimestamp) {
      const hasTs = /\[\[(occurred|valid-from|valid-to):[0-9]{4}-[0-9]{2}-[0-9]{2}/i.test(body);
      if (!hasTs) {
        return {
          allowed: false,
          reason:
            `OCCURRENT TIMESTAMP GATE BLOCKED "${path.basename(targetPath)}": ${occRule.subtype} MUST carry at least one native timestamp marker ` +
            `([[occurred:YYYY-MM-DD]], [[valid-from:YYYY-MM-DD]], or [[valid-to:YYYY-MM-DD]]).`,
        };
      }
    }
  }

  // 4. Mechanical Closure-on-Receipt Law on *.deadline.md
  if (targetPath.toLowerCase().endsWith(".deadline.md")) {
    const markers = extractMarkers(body);
    const satisfiedTargets = markers.filter((m) => m.token === "satisfied-by").map((m) => m.target);
    const searchRoots = [
      mattersRoot,
      knowledgeRoot ? path.join(knowledgeRoot, "events") : null,
      knowledgeRoot,
    ].filter(Boolean);

    for (const target of satisfiedTargets) {
      const found = findFileByBasename(searchRoots, target);
      if (!found) {
        return {
          allowed: false,
          reason:
            `CLOSURE-ON-RECEIPT VIOLATION on "${path.basename(targetPath)}": [[satisfied-by:${target}]] points to a file that does NOT exist. ` +
            `Mint the receipted *.event.md (with [[proven-by:<protocol-receipt>]]) first using its exact filename.`,
        };
      }
      let evText = "";
      try {
        evText = fs.readFileSync(found, "utf8");
      } catch {
        evText = "";
      }
      if (!/\[\[proven-by:[^\]]+\]\]/i.test(evText)) {
        return {
          allowed: false,
          reason:
            `CLOSURE-ON-RECEIPT VIOLATION on "${path.basename(targetPath)}": target event "${target}" exists (${found}) but has NO [[proven-by:...]] protocol/docket receipt marker. ` +
            `Verbal assurances and drafts never close a deadline — attach a verifiable protocol/docket receipt first.`,
        };
      }
    }
  }

  return { allowed: true };
}

/**
 * Guard mutating bash commands targeting immutable primary court exports.
 */
export function validateBashCommand(command, extraPatterns = []) {
  const cmd = String(command || "");
  if (!cmd) return { allowed: true };
  let hasImmutableToken = /__[0-9a-fA-F]{6,}__|\b\d{7}-\d{2}\.\d{4}\.\d\.\d{2}\.\d{4}__/.test(cmd);
  if (!hasImmutableToken) {
    for (const raw of extraPatterns || []) {
      try {
        const re = raw instanceof RegExp ? raw : new RegExp(String(raw));
        if (re.test(cmd)) {
          hasImmutableToken = true;
          break;
        }
      } catch {
        // ignore
      }
    }
  }
  if (!hasImmutableToken) return { allowed: true };
  const isMutating =
    /(?:^|[;&|]\s*)(?:rm|mv|truncate|chmod)\b|(?<![0-9])>{1,2}\s*\S*__|\btee\b|\bsed\s+-i\b|\bperl\s+-i\b/.test(cmd);
  if (isMutating) {
    return {
      allowed: false,
      reason:
        `IMMUTABLE COURT EXPORT BLOCKED (bash): command appears to modify or delete an immutable primary court export. ` +
        `Primary court exports are read-only sources of truth.`,
    };
  }
  return { allowed: true };
}

/**
 * Continuous microformat saturation audit on every touched legal Markdown file.
 */
export function auditEnmeshment(filePath, content, { exportsDirName = "exports", immutableExportPatterns = [] } = {}) {
  if (!filePath || typeof content !== "string") return null;
  const p = String(filePath).replace(/\\/g, "/");
  const base = path.basename(p);
  if (!base.toLowerCase().endsWith(".md")) return null;
  if (isImmutableCourtExport(p, immutableExportPatterns)) return null;
  const exportRe = new RegExp(`(^|/)${exportsDirName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/`);
  if (exportRe.test(p)) return null;
  if (/^(README|AGENTS|CHANGELOG|LICENSE|SKILL)\.md$/i.test(base)) return null;
  if (p.includes("/.ingest-status/") || p.includes("/.link-health/") || p.includes("/by-query/")) return null;

  const markers = extractMarkers(content);
  const tokens = new Set(markers.map((m) => m.token));
  const bareStems = [];

  for (const m of markers) {
    if (SELF_OR_SCALAR_MARKERS.has(m.token)) continue;
    if (UUID_RE.test(m.target)) continue;
    if (HAS_EXTENSION_RE.test(m.target)) continue;
    if (STATUTE_SLUG_RE.test(m.target)) continue;
    bareStems.push(`[[${m.token}:${m.target}]]`);
  }

  const missingSlots = [];
  const occRule = getOccurrentRule(p);
  if (occRule) {
    for (const slot of occRule.requiredSlots) {
      if (!tokens.has(slot)) missingSlots.push(`[[${slot}:...]]`);
    }
  } else {
    const lower = p.toLowerCase();
    for (const [ext, rule] of Object.entries(CONTINUANT_RULES)) {
      if (lower.endsWith(ext)) {
        for (const slot of rule.requiredSlots) {
          if (!tokens.has(slot)) missingSlots.push(`[[${slot}:...]]`);
        }
      }
    }
  }

  const relationMarkers = markers.filter((m) => !SELF_OR_SCALAR_MARKERS.has(m.token));
  const needsEnmeshment = relationMarkers.length < 2 || missingSlots.length > 0 || bareStems.length > 0;

  if (!needsEnmeshment) {
    return `[LEGAL ENMESHMENT OK: ${base} — ${relationMarkers.length} relational marker(s), 0 bare-stem risks]`;
  }

  const issues = [];
  if (relationMarkers.length < 2) issues.push(`only ${relationMarkers.length} relational marker(s)`);
  if (missingSlots.length > 0) issues.push(`missing slots: ${missingSlots.join(", ")}`);
  if (bareStems.length > 0) {
    issues.push(`bare-stem ghost risk (use exact filename with extension): ${bareStems.slice(0, 4).join(", ")}`);
  }

  return (
    `[LEGAL ENMESHMENT GAP on ${base}: ${issues.join(" | ")}. ` +
    `While this file is open, saturate its Hohfeldian/occurrent microformats (exact basenames!) and reciprocal backlinks so the knowledge graph compounds on every touch.]`
  );
}

/**
 * Deterministic LIVE CLOCKS banner built straight from POSIX deadline files
 * (and optional neurOS by-label -> by-dep/<uuid>/{SATISFIED_BY,TOLLED_BY,ELAPSES_INTO}).
 */
export function buildLiveClocksBanner({
  knowledgeRoot,
  mattersRoot,
  todayIso = new Date().toISOString().slice(0, 10),
  warningBusinessDays = 5,
  maxItems = 8,
  exportsDirName = "exports",
  mode = "on",
} = {}) {
  const deadlineFiles = [];
  const seenNames = new Set();

  if (knowledgeRoot) {
    const kDeadlinesDir = path.join(knowledgeRoot, "deadlines");
    try {
      if (fs.existsSync(kDeadlinesDir)) {
        for (const name of fs.readdirSync(kDeadlinesDir)) {
          if (name.startsWith(".")) continue;
          const full = path.join(kDeadlinesDir, name);
          try {
            if (fs.statSync(full).isFile()) {
              deadlineFiles.push({ name, full, source: "knowledge" });
              seenNames.add(name);
            }
          } catch {
            // ignore transient mount entry
          }
        }
      }
    } catch {
      // fall back to mattersRoot
    }
  }

  const scanMatters = (dir, depth = 0) => {
    if (!dir || depth > 4) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (ent.name === ".git" || ent.name === "node_modules" || ent.name === exportsDirName) continue;
      const full = path.join(dir, ent.name);
      if (ent.isFile() && ent.name.toLowerCase().endsWith(".deadline.md") && !seenNames.has(ent.name)) {
        deadlineFiles.push({ name: ent.name, full, source: "workspace" });
        seenNames.add(ent.name);
      } else if (ent.isDirectory()) {
        scanMatters(full, depth + 1);
      }
    }
  };
  if (mattersRoot) scanMatters(mattersRoot);

  const hasGraphEdge = (fileName, edgeName) => {
    if (!knowledgeRoot) return false;
    try {
      const labelPath = path.join(knowledgeRoot, "by-label", fileName);
      if (!fs.existsSync(labelPath)) return false;
      const uuid = fs.readFileSync(labelPath, "utf8").trim().split(/\s+/)[0];
      if (!uuid || !UUID_RE.test(uuid)) return false;
      const edgeDir = path.join(knowledgeRoot, "by-dep", uuid, edgeName);
      if (!fs.existsSync(edgeDir)) return false;
      return fs.readdirSync(edgeDir).some((n) => !n.startsWith("."));
    } catch {
      return false;
    }
  };

  const open = [];
  let closedCount = 0;
  let tolledCount = 0;

  for (const item of deadlineFiles) {
    let text = "";
    try {
      text = fs.readFileSync(item.full, "utf8");
    } catch {
      continue;
    }
    const markers = extractMarkers(text);
    const hasSatisfied =
      markers.some((m) => m.token === "satisfied-by") || hasGraphEdge(item.name, "SATISFIED_BY");
    const hasTolled =
      markers.some((m) => m.token === "tolled-by") || hasGraphEdge(item.name, "TOLLED_BY");
    const hasLapse =
      markers.some((m) => m.token === "elapses-into") || hasGraphEdge(item.name, "ELAPSES_INTO");

    if (hasSatisfied) {
      closedCount++;
      continue;
    }
    if (hasTolled) {
      tolledCount++;
      continue;
    }

    const dueMarker =
      markers.find((m) => m.token === "valid-to") ||
      markers.find((m) => m.token === "occurred");
    const dueMatch = dueMarker?.target.match(/^(\d{4}-\d{2}-\d{2})/);
    const dueIso = dueMatch ? dueMatch[1] : null;
    const bdays = dueIso ? businessDaysBetween(todayIso, dueIso) : null;
    const matter = markers.find((m) => m.token === "deadline-for")?.target || "unspecified-matter";
    const fatal = /\bfatal\s*:\s*true\b/i.test(text);

    let band = "AMBER";
    if (hasLapse || (bdays !== null && bdays <= warningBusinessDays)) band = "RED";

    open.push({ name: item.name, dueIso: dueIso || "UNDATED", bdays, band, fatal, hasLapse, matter });
  }

  open.sort((a, b) => (a.bdays ?? 99999) - (b.bdays ?? 99999));

  const lines = [
    `<live-legal-clocks date="${todayIso}" mode="${mode}" open="${open.length}" closed="${closedCount}" tolled="${tolledCount}">`,
  ];

  if (open.length === 0) {
    lines.push(
      mode === "fast"
        ? `No open *.deadline.md clocks minted yet (closed=${closedCount}, tolled=${tolledCount}).`
        : `No open *.deadline.md clocks minted yet (closed=${closedCount}, tolled=${tolledCount}). ` +
            `Whenever you identify a statutory/judicial/contractual deadline, court publication, or counsel obligation, mint *.deadline.md + *.event.md immediately.`,
    );
  } else {
    for (const d of open.slice(0, maxItems)) {
      const countdown =
        d.bdays === null
          ? "no due date"
          : d.bdays < 0
            ? `OVERDUE by ${Math.abs(d.bdays)} business day(s)`
            : d.bdays === 0
              ? "DUE TODAY"
              : `${d.bdays} business day(s) left`;
      const flags = [d.band, d.fatal ? "FATAL" : null, d.hasLapse ? "LAPSED" : null].filter(Boolean).join("/");
      lines.push(`- [${flags}] ${d.name} | due=${d.dueIso} (${countdown}) | matter=${d.matter} | NO SATISFIED_BY receipt`);
    }
    if (open.length > maxItems) {
      lines.push(`- ... +${open.length - maxItems} more open deadline(s)`);
    }
  }

  if (mode === "fast") {
    const kHint = knowledgeRoot || "<KNOWLEDGE_MOUNT>";
    lines.push(
      `HIGH-SPEED SUBSTRATE RETRIEVAL MODE: Answer with exact primary-source citations (filename, docket/protocol ID, page/article, verbatim quote, exact date) in minimum hops. ` +
        `Hit the substrate FIRST instead of grepping raw trees: ` +
        `\`cat "${kHint}/by-query/<question>"\`, \`cat "${kHint}/by-label/<file>"\`, \`ls "${kHint}/{deadlines,events,conditions,claims,briefs,filings}/"\`, \`ls "${kHint}/by-dep/<uuid>/{SATISFIED_BY,STARTED_BY,AUTHORISED_BY,EVIDENCED_BY,PROVEN_BY}/"\`. ` +
        `Tag-as-you-go enmeshment is PAUSED — do NOT stop to edit/tag files during this lookup (all write guards remain active; switch back with /legal-mode on).`,
      `</live-legal-clocks>`,
    );
  } else {
    lines.push(
      `CONTINUOUS ENMESHMENT LAW: Every mutable legal file you read or write is audited for microformat saturation. ` +
        `Enrich sparse files in place (exact filenames + reciprocal backlinks), NEVER edit immutable primary court exports, and NEVER close a deadline without a receipted *.event.md carrying [[proven-by:...]].`,
      `</live-legal-clocks>`,
    );
  }

  return lines.join("\n");
}
