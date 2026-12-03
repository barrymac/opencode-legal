import fs from "node:fs";
import { Plugin } from "@opencode/plugin";
import {
  auditEnmeshment,
  buildLiveClocksBanner,
  discoverKnowledgeRoot,
  resolveInitialEnabled,
  validateBashCommand,
  validateWriteGuard,
} from "./core.js";

function appendAuditNote(result, note) {
  if (!note || !result) return result;
  if (typeof result === "string") return `${result}\n\n${note}`;
  if (typeof result.content === "string") {
    return { ...result, content: `${result.content}\n\n${note}` };
  }
  if (Array.isArray(result.content)) {
    return { ...result, content: [...result.content, { type: "text", text: `\n\n${note}` }] };
  }
  if (typeof result.output === "string") {
    return { ...result, output: `${result.output}\n\n${note}` };
  }
  return result;
}

function resolveTargetPath(input) {
  if (!input || typeof input !== "object") return null;
  return input.path || input.filePath || input.file_path || null;
}

export default Plugin.define({
  id: "opencode-legal",
  async setup(ctx) {
    const opts = ctx.options || {};
    const mattersRoot = typeof opts.mattersRoot === "string" ? opts.mattersRoot : ctx.location?.directory;
    const knowledgeRoot = discoverKnowledgeRoot(
      mattersRoot,
      typeof opts.knowledgeRoot === "string" ? opts.knowledgeRoot : null,
    );
    const jurisdiction = typeof opts.jurisdiction === "string" ? opts.jurisdiction : "generic";
    const exportsDirName = typeof opts.exportsDirName === "string" ? opts.exportsDirName : "exports";
    const warningBusinessDays =
      typeof opts.warningBusinessDays === "number" ? opts.warningBusinessDays : 5;
    const immutableExportPatterns = Array.isArray(opts.immutableExportPatterns)
      ? opts.immutableExportPatterns
      : [];
    const disclosureBlockPatterns = Array.isArray(opts.disclosureBlockPatterns)
      ? opts.disclosureBlockPatterns
      : [];
    const enableEnmeshmentAudit = opts.enableEnmeshmentAudit !== false;
    const enableAuditorAgent = opts.enableAuditorAgent !== false;

    const storageKey = `enabled:${ctx.location?.directory || "default"}`;
    let persistedEnabled;
    try {
      const stored = await ctx.storage.get(storageKey);
      if (typeof stored === "boolean") persistedEnabled = stored;
    } catch {
      // storage optional
    }

    let enabled = resolveInitialEnabled({
      persistedEnabled,
      defaultEnabled: typeof opts.defaultEnabled === "boolean" ? opts.defaultEnabled : undefined,
      autoActivateOnLegalMount: opts.autoActivateOnLegalMount === true,
      mattersRoot,
      knowledgeRoot,
    });

    const formatStatus = () =>
      [
        `opencode-legal: **${enabled ? "ON" : "OFF"}**`,
        `- location: \`${ctx.location?.directory || "unknown"}\``,
        `- mattersRoot: \`${mattersRoot || "none"}\``,
        `- knowledgeRoot: \`${knowledgeRoot || "none (standalone markdown mode)"}\``,
        `- jurisdiction: \`${jurisdiction}\` | warningBusinessDays: \`${warningBusinessDays}\``,
        `- enmeshmentAudit: \`${enableEnmeshmentAudit}\` | legal-auditor: \`${enableAuditorAgent}\``,
      ].join("\n");

    // 0. /legal-mode [on|off|status] slash command (persisted per Location)
    await ctx.command.transform((editor) => {
      editor.add({
        name: "legal-mode",
        description: "Toggle opencode-legal harness on or off for this workspace: /legal-mode [on|off|status]",
        execute: async ({ sessionID, prompt }) => {
          const arg = String(prompt?.text || "").trim().toLowerCase().split(/\s+/)[0] || "status";
          if (arg === "on" || arg === "enable" || arg === "true") {
            enabled = true;
            try {
              await ctx.storage.set(storageKey, true);
            } catch {
              // ignore storage error
            }
          } else if (arg === "off" || arg === "disable" || arg === "false") {
            enabled = false;
            try {
              await ctx.storage.set(storageKey, false);
            } catch {
              // ignore storage error
            }
          } else if (arg === "reset") {
            try {
              await ctx.storage.remove(storageKey);
            } catch {
              // ignore storage error
            }
            enabled = resolveInitialEnabled({
              persistedEnabled: undefined,
              defaultEnabled: typeof opts.defaultEnabled === "boolean" ? opts.defaultEnabled : undefined,
              autoActivateOnLegalMount: opts.autoActivateOnLegalMount === true,
              mattersRoot,
              knowledgeRoot,
            });
          }
          await ctx.session.synthetic({
            sessionID,
            text: formatStatus(),
          });
        },
      });
    });

    // 1. Pre-turn deterministic LIVE CLOCKS + Continuous Enmeshment injection
    await ctx.session.hook("context", (event) => {
      if (!enabled) return;
      try {
        const banner = buildLiveClocksBanner({
          knowledgeRoot,
          mattersRoot,
          warningBusinessDays,
          exportsDirName,
        });
        event.system.push({ type: "text", text: banner });
      } catch (err) {
        console.error("[opencode-legal] live-clocks banner error:", err);
      }
    });

    // 2. Hard write & bash guards
    await ctx.tool.hook("execute.before", (event) => {
      if (!enabled) return;
      const tool = String(event.tool || "").toLowerCase();
      const input = event.input || {};

      if (tool === "write" || tool === "edit") {
        const filePath = resolveTargetPath(input);
        let candidateContent = typeof input.content === "string" ? input.content : "";
        if (tool === "edit" && filePath && typeof input.newString === "string") {
          try {
            const current = fs.existsSync(filePath) ? fs.readFileSync(filePath, "utf8") : "";
            candidateContent =
              typeof input.oldString === "string" && input.oldString.length > 0
                ? current.replace(input.oldString, input.newString)
                : `${current}\n${input.newString}`;
          } catch {
            candidateContent = input.newString;
          }
        }
        const check = validateWriteGuard({
          filePath,
          content: candidateContent,
          mattersRoot,
          knowledgeRoot,
          jurisdiction,
          exportsDirName,
          immutableExportPatterns,
          disclosureBlockPatterns,
        });
        if (!check.allowed) {
          throw new Error(check.reason);
        }
      }

      if (tool === "bash" || tool === "shell") {
        const check = validateBashCommand(input.command, immutableExportPatterns);
        if (!check.allowed) {
          throw new Error(check.reason);
        }
      }
    });

    // 3. Continuous Microformat Saturation audit on every file read or write
    if (enableEnmeshmentAudit) {
      await ctx.tool.hook("execute.after", (event) => {
        if (!enabled) return;
        if (event.status !== "completed") return;
        const tool = String(event.tool || "").toLowerCase();
        if (tool !== "read" && tool !== "write" && tool !== "edit") return;

        const filePath = resolveTargetPath(event.input);
        if (!filePath || !String(filePath).toLowerCase().endsWith(".md")) return;

        try {
          let content = null;
          if (tool === "write" && typeof event.input?.content === "string") {
            content = event.input.content;
          } else if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
            content = fs.readFileSync(filePath, "utf8");
          }
          if (content === null) return;
          const note = auditEnmeshment(filePath, content, {
            exportsDirName,
            immutableExportPatterns,
          });
          if (note) {
            event.result = appendAuditNote(event.result, note);
          }
        } catch {
          // Never fail a completed tool call due to audit I/O
        }
      });
    }

    // 4. Cold-eyed read-only legal-auditor subagent
    if (enableAuditorAgent) {
      await ctx.agent.transform((editor) => {
        editor.update("legal-auditor", (agent) => {
          agent.description =
            "Cold-eyed read-only legal auditor: verifies docket/case citations, protocol receipts, date/business-day math, Closure-on-Receipt proofs, verbatim statutory quotes, and counsel disclosure hygiene before any filing or external communication.";
          agent.mode = "subagent";
          agent.system = [
            "You are the cold-eyed READ-ONLY Legal Auditor.",
            "You NEVER edit files or soften risk. Your sole job is adversarial verification before any filing draft, brief, deadline closure, or counsel communication leaves the workspace:",
            "1. Verify every case/docket number (and checksum where applicable) against primary court records.",
            "2. Verify every statute, regulation, or precedent citation verbatim against primary text — flag paraphrases, wrong sections, or overruled authority.",
            "3. Enforce the Closure-on-Receipt Law: challenge any deadline marked satisfied or safe unless a verifiable protocol/docket/notarial receipt ID exists in the record.",
            "4. Recompute all date and business-day calculations explicitly (trigger event, day-counting rule, tolling/stays, expiry cutoff).",
            "5. Audit external/counsel-facing drafts for disclosure leaks (local paths, internal strategy notes, system jargon).",
            "Return a crisp PASS / FAIL audit scorecard citing exact file:line evidence for every defect.",
          ].join("\n");
        });
      });
    }
  },
});
