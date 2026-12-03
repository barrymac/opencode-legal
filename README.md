# opencode-legal

**A pure-POSIX [OpenCode V2](https://opencode.ai) server plugin that turns OpenCode into a disciplined, BFO-grounded legal agent harness — with zero wrapper MCPs and zero external runtime dependencies.**

Built to pair natively with **[neurOS](https://onticfabric.com)** (`sys:hohfeldian-v1` / `sys:legal-work-v1` mounted over POSIX FUSE or kernel 9P) — and works standalone on plain Markdown legal workspaces too.

---

## Why This Exists

Coding agents are a fast way to stand up a capable legal assistant, but out of the box they fail in four predictable ways on real legal matters:

1. **Pull-only salience decay:** Instructions like *"check open deadlines first"* fade after 10+ turns or compaction.
2. **LLM date & citation errors:** Asking a model to count business days in its head or spot a transposed docket check-digit is fragile.
3. **Soft prose rules instead of hard gates:** *"Never edit court exports"*, *"never close a deadline on a verbal assurance"*, and *"never leak internal strategy into a counsel PDF"* fail when enforced only as prompt text.
4. **Thin, decaying notes:** Agents read and write legal memos without weaving reciprocal links back into the knowledge graph.

`opencode-legal` moves those invariants into OpenCode V2's deterministic **hooks & transforms** layer directly over your POSIX filesystem.

---

## What It Does

### 1. Pre-Turn Deterministic Live Clocks (`ctx.session.hook("context")`)
Scans `<knowledgeRoot>/deadlines/` (plus neurOS `by-label/` → `by-dep/<uuid>/{SATISFIED_BY,TOLLED_BY,ELAPSES_INTO}` and your workspace `*.deadline.md` files), computes exact Mon–Fri business-day countdowns in code, and injects a compact `<live-legal-clocks>` banner into **every single model turn**:

```xml
<live-legal-clocks date="2026-12-03" open="2" closed="4" tolled="0">
- [RED/FATAL] 2026-12-01-appeal-brief.deadline.md | due=2026-12-01 (OVERDUE by 2 business day(s)) | matter=case-01.matter.md | NO SATISFIED_BY receipt
- [AMBER] 2026-12-18-discovery-response.deadline.md | due=2026-12-18 (11 business day(s) left) | matter=case-01.matter.md | NO SATISFIED_BY receipt
</live-legal-clocks>
```

### 2. Hard Write & Bash Guards (`ctx.tool.hook("execute.before")`)
- **Immutable Primary Court Exports:** Blocks `write`, `edit`, and destructive/mutating `bash` commands targeting court exports (`*__<docHash>__*` or custom patterns).
- **Mechanical Closure-on-Receipt Law (`assigned ≠ done`):** Hard-refuses adding `[[satisfied-by:<target>]]` to any `*.deadline.md` unless `<target>` exists **and** carries a `[[proven-by:...]]` protocol/docket receipt marker. Verbal assurances and unsent drafts can never close a deadline.
- **BFO Occurrent Integrity Gate:** Refuses `*.event.md`, `*.deadline.md`, `*.condition.md`, `*.period.md`, and `*.lapse.md` files missing their line-1 identity marker (`[[event:`, `[[deadline:`, etc.) or native timestamp marker (`[[occurred:]]` / `[[valid-from:]]` / `[[valid-to:]]`).
- **Counsel Disclosure Firewall & Citation Checksum (`exports/*`):** Blocks internal-only paths, confidential directories, and agent jargon from leaking into counsel-facing exports. With `jurisdiction: "br-cnj"`, also validates official Brazilian CNJ Resolution 65 Mod-97 process-number check digits before export.

### 3. Continuous Microformat Saturation (`ctx.tool.hook("execute.after")`)
On **every** mutable legal `.md` file read or written, deterministically audits:
- Relational marker count
- Missing required Hohfeldian / BFO occurrent slots (`[[held-by:]]`, `[[against:]]`, `[[authorised-by:]]`, `[[correlates-to:]]`, `[[started-by:]]`, `[[proven-by:]]`, etc.)
- Bare-stem ghost risks (targets missing their exact file extension)

Appends an actionable `[LEGAL ENMESHMENT AUDIT]` note right onto the tool output so graph density compounds on every file touch.

### 4. Cold-Eyed Read-Only `legal-auditor` Subagent (`ctx.agent.transform`)
Registers a dedicated `legal-auditor` subagent for pre-flight verification of citations, verbatim statutory quotes, protocol receipts, business-day calculations, Closure-on-Receipt proofs, and counsel disclosure hygiene.

### 5. Instant Runtime Modes (`/legal-mode on | fast | off | status | reset`)
Built for OpenCode V2's daemon + client architecture (where one background service serves both coding and legal workspaces):
- **`/legal-mode on`** *(alias: `enmesh`)* — full legal harness + continuous tag-as-you-go microformat saturation on every file touch.
- **`/legal-mode fast`** *(aliases: `speed`, `quick`)* — **high-speed substrate retrieval mode** for urgent reference lookups (court, live calls, counsel replies): pauses tag-as-you-go enmeshment audits so the agent never stops to edit files mid-lookup, directs it straight to neurOS `by-query/` / `by-label/` / `by-dep/` / doors in minimum hops, while keeping `<live-legal-clocks>` and all hard write guards **ON**.
- **`/legal-mode off`** — suspends all legal hooks cleanly for coding work.
- **`/legal-mode status`** — prints live active mode, paths, and jurisdiction with zero LLM tokens.
- **`/legal-mode reset`** — clears the override and returns to `defaultMode` / `autoActivateOnLegalMount`.

---

## Install & Configure (OpenCode V2 Daemon + Client)

OpenCode V2 runs a shared background service and loads plugins **per Location** (working directory). Choose either:

- **Workspace-local (recommended):** put the plugin block in `<your-legal-workspace>/.opencode/opencode.jsonc` — active only in your legal workspace, never loaded in coding repos.
- **Global with auto-detect + `/legal-mode`:** put it in `~/.config/opencode/opencode.jsonc` with `"autoActivateOnLegalMount": true` — automatically **ON** in any directory containing a `LEGAL_KNOWLEDGE` mount or `*.deadline.md`/`*.event.md`/`*.claim.md`/`*.matter.md` files, and **OFF** in coding repos, with `/legal-mode on|off` available anywhere.

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "/path/to/opencode-legal",
      "options": {
        "mattersRoot": "/workspace/legal-matters",
        "knowledgeRoot": "/workspace/legal-knowledge",
        "jurisdiction": "generic",
        "warningBusinessDays": 5,
        "exportsDirName": "exports",
        "autoActivateOnLegalMount": true,
        "enableEnmeshmentAudit": true,
        "enableAuditorAgent": true
      }
    }
  ]
}
```

### Options

| Option | Type | Default | Description |
|---|---|---|---|
| `mattersRoot` | `string` | `ctx.location.directory` | Root of your writable legal matters workspace |
| `knowledgeRoot` | `string \| null` | Auto-discovers `LEGAL_KNOWLEDGE` / `KNOWLEDGE` symlink | Optional POSIX/9P/FUSE [neurOS](https://onticfabric.com) mount (`sys:hohfeldian-v1` or `sys:legal-work-v1`) |
| `jurisdiction` | `"generic" \| "br-cnj"` | `"generic"` | Enables jurisdiction-specific validators (e.g. Brazilian CNJ Mod-97 checksum on `exports/*`) |
| `warningBusinessDays` | `number` | `5` | Business-day threshold for escalating open deadlines from `AMBER` to `RED` |
| `exportsDirName` | `string` | `"exports"` | Directory gated by the counsel disclosure & citation firewall |
| `defaultEnabled` | `boolean` | `undefined` | Explicitly start `true` or `false` before `/legal-mode` toggles |
| `autoActivateOnLegalMount` | `boolean` | `false` | When `true`, auto-enable only in workspaces with a legal knowledge mount or Hohfeldian/occurrent files (ideal for global daemon installs) |
| `immutableExportPatterns` | `string[]` | `[]` | Extra regex patterns for read-only primary court export files |
| `disclosureBlockPatterns` | `string[]` | `[]` | Extra regex patterns blocked from counsel-facing exports |
| `enableEnmeshmentAudit` | `boolean` | `true` | Append continuous microformat saturation audits on every `.md` read/write |
| `enableAuditorAgent` | `boolean` | `true` | Register the read-only `legal-auditor` subagent |

---

## Powered by BFO Occurrents & neurOS (`sys:hohfeldian-v1`)

`opencode-legal` aligns with **Basic Formal Ontology (ISO/IEC 21838-2)** and **Hohfeldian legal physics** as implemented in **[neurOS](https://onticfabric.com)** (`OnticFabric/neuros-ontologies`):

- **Continuants** endure across edits: `matter`, `contract`, `clause`, `filing` (the PDF), `jural_position` (the 8 Hohfeldian atoms: Right/Duty, Privilege/No-right, Power/Liability, Immunity/Disability).
- **Occurrents** happen in time and are never overwritten:
  - `*.event.md` (`[[event:<slug>]]`) — `operative_event`: dated juridical acts (filing with protocol receipt, service, notice, ruling, breach, tender, waiver) that exercise Hohfeldian powers and mutate positions.
  - `*.deadline.md` (`[[deadline:<slug>]]`) — `deadline_boundary`: live statutory, judicial, or contractual clocks (`[[started-by:]]`, `[[tolled-by:]]`, `[[satisfied-by:]]`, `[[elapses-into:]]`).
  - `*.condition.md` (`[[condition:<slug>]]`) — `condition_trigger`: suspensive (condition precedent) and resolutive (condition subsequent) / time-conditional state gates.
  - `*.period.md` (`[[period:<slug>]]`) — `limitation_period`: BFO Temporal Regions (statutes of limitations, cure/grace periods, stays, court recesses).
  - `*.lapse.md` (`[[lapse:<slug>]]`) — `lapse_event`: preclusion, default, forfeiture, or prescription when a deadline elapses unsatisfied.

When paired with a mounted **neurOS** `sys:hohfeldian-v1` or `sys:legal-work-v1` substrate, every file you drop in your workspace is automatically projected into a walkable Neo4j + Qdrant GraphRAG knowledge graph — with zero custom MCP plumbing required.

Learn more about neurOS at **[onticfabric.com](https://onticfabric.com)** and **[github.com/OnticFabric](https://github.com/OnticFabric)**.

---

## Testing

Zero external dependencies — uses Node's built-in test runner (`node >= 20`):

```bash
npm test
```

---

## License

MIT
