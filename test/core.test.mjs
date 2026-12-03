import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  auditEnmeshment,
  buildLiveClocksBanner,
  businessDaysBetween,
  detectDisclosureLeaks,
  discoverKnowledgeRoot,
  findInvalidCnjNumbers,
  isImmutableCourtExport,
  isLegalWorkspace,
  normalizeMode,
  resolveInitialEnabled,
  resolveInitialMode,
  validateBashCommand,
  validateCnjNumber,
  validateWriteGuard,
} from "../src/core.js";

test("CNJ Mod-97 checksum validates genuine process numbers and rejects forged check digits", () => {
  const calcValid = (base7, year, j, tr, orig) => {
    const numStr = `${base7}${year}${j}${tr}${orig}00`;
    let rem = 0;
    for (let i = 0; i < numStr.length; i++) rem = (rem * 10 + (numStr.charCodeAt(i) - 48)) % 97;
    const dd = String(98 - rem).padStart(2, "0");
    return `${base7}-${dd}.${year}.${j}.${tr}.${orig}`;
  };
  const validCnj = calcValid("0001234", "2026", "8", "26", "0100");
  assert.equal(validateCnjNumber(validCnj).valid, true);

  const forgedCnj = validCnj.replace(/-(\d{2})\./, (_, dd) => `-${dd === "99" ? "01" : "99"}.`);
  assert.equal(validateCnjNumber(forgedCnj).valid, false);
  const bad = findInvalidCnjNumbers(`Primary ${validCnj}; typo ${forgedCnj}`);
  assert.equal(bad.length, 1);
  assert.equal(bad[0].cnj, forgedCnj);
});

test("immutable primary court export guard blocks writes and destructive bash commands", () => {
  const exp = "/tmp/case/0001234-56.2026.8.26.0100__a1b2c3d4__order.pdf.md";
  assert.equal(isImmutableCourtExport(exp), true);
  assert.equal(validateWriteGuard({ filePath: exp, content: "edited" }).allowed, false);
  assert.equal(validateBashCommand(`rm -f ${exp}`).allowed, false);
  assert.equal(validateBashCommand(`sed -i 's/a/b/' ${exp}`).allowed, false);
  assert.equal(validateBashCommand(`cat ${exp} | head -n 20`).allowed, true);
});

test("Closure-on-Receipt Law blocks unreceipted closure and allows receipted operative_event", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "opencode-legal-test-"));
  try {
    const unreceipted = path.join(tmp, "2026-12-10-counsel-promise.event.md");
    fs.writeFileSync(unreceipted, "[[event:promise]]\n[[occurred:2026-12-10]]\nCounsel assured filing.\n");

    const receipted = path.join(tmp, "2026-12-12-docket-protocol.event.md");
    fs.writeFileSync(
      receipted,
      "[[event:protocol]]\n[[occurred:2026-12-12]]\n[[proven-by:protocol-receipt-99812.exhibit.md]]\n",
    );

    const deadlinePath = path.join(tmp, "2026-12-18-appeal.deadline.md");

    const missingTarget = validateWriteGuard({
      filePath: deadlinePath,
      content: "[[deadline:appeal]]\n[[occurred:2026-12-18]]\n[[satisfied-by:nonexistent.event.md]]\n",
      mattersRoot: tmp,
    });
    assert.equal(missingTarget.allowed, false);
    assert.match(missingTarget.reason, /CLOSURE-ON-RECEIPT/);

    const noReceipt = validateWriteGuard({
      filePath: deadlinePath,
      content: "[[deadline:appeal]]\n[[occurred:2026-12-18]]\n[[satisfied-by:2026-12-10-counsel-promise.event.md]]\n",
      mattersRoot: tmp,
    });
    assert.equal(noReceipt.allowed, false);
    assert.match(noReceipt.reason, /NO \[\[proven-by/);

    const validClosure = validateWriteGuard({
      filePath: deadlinePath,
      content: "[[deadline:appeal]]\n[[occurred:2026-12-18]]\n[[satisfied-by:2026-12-12-docket-protocol.event.md]]\n",
      mattersRoot: tmp,
    });
    assert.equal(validClosure.allowed, true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("occurrent format gate enforces line-1 opener and timestamp markers", () => {
  const noOpener = validateWriteGuard({
    filePath: "/tmp/case/2026-12-18-appeal.deadline.md",
    content: "# Appeal deadline\n[[occurred:2026-12-18]]\n",
  });
  assert.equal(noOpener.allowed, false);
  assert.match(noOpener.reason, /OCCURRENT FORMAT GATE/);

  const noTs = validateWriteGuard({
    filePath: "/tmp/case/2026-12-18-appeal.deadline.md",
    content: "[[deadline:appeal]]\nNo timestamp marker.\n",
  });
  assert.equal(noTs.allowed, false);
  assert.match(noTs.reason, /OCCURRENT TIMESTAMP GATE/);
});

test("counsel disclosure firewall blocks internal leaks and br-cnj catches bad CNJs on exports/*", () => {
  const leak = validateWriteGuard({
    filePath: "/tmp/case/exports/counsel-memo.html",
    content: "<p>See /workspace/matter/intel-confidential/notes.md via neuros</p>",
  });
  assert.equal(leak.allowed, false);
  assert.match(leak.reason, /COUNSEL DISCLOSURE GATE/);
  assert.ok(detectDisclosureLeaks("/mnt/legal/foo").length > 0);

  const badCnjExport = validateWriteGuard({
    filePath: "/tmp/case/exports/counsel-memo.html",
    content: "<p>Case 0001234-00.2026.8.26.0100</p>",
    jurisdiction: "br-cnj",
  });
  assert.equal(badCnjExport.allowed, false);
  assert.match(badCnjExport.reason, /CNJ CHECKSUM GATE/);
});

test("enmeshment audit detects sparse files, missing subtype slots, and bare-stem ghost risks", () => {
  const sparse = auditEnmeshment("/tmp/case/memo.md", "# Memo\nPlain text only.");
  assert.match(sparse, /ENMESHMENT GAP/);

  const bareStem = auditEnmeshment(
    "/tmp/case/2026-12-18-appeal.deadline.md",
    "[[deadline:appeal]]\n[[occurred:2026-12-18]]\n[[deadline-for:main-case]]\n[[started-by:pub]]\n[[deadline-governed-by:FRCP-Rule-4]]\n[[deadline-obligates:claim-1.claim.md]]\n",
  );
  assert.match(bareStem, /bare-stem ghost risk/);

  const saturated = auditEnmeshment(
    "/tmp/case/2026-12-18-appeal.deadline.md",
    "[[deadline:appeal]]\n[[occurred:2026-12-18]]\n[[deadline-for:main-case.matter.md]]\n[[started-by:pub.event.md]]\n[[deadline-governed-by:FRCP-Rule-4]]\n[[deadline-obligates:claim-1.claim.md]]\n",
  );
  assert.match(saturated, /ENMESHMENT OK/);
});

test("auto-discovers LEGAL_KNOWLEDGE mount inside workspace", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "opencode-legal-disc-"));
  try {
    const lk = path.join(tmp, "LEGAL_KNOWLEDGE");
    fs.mkdirSync(lk);
    assert.equal(discoverKnowledgeRoot(tmp, null), lk);
    assert.equal(discoverKnowledgeRoot(tmp, "/custom/mount"), "/custom/mount");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("LIVE CLOCKS banner calculates business days and honors neurOS graph SATISFIED_BY edges", () => {
  assert.equal(businessDaysBetween("2026-12-03", "2026-12-08"), 3);
  assert.equal(businessDaysBetween("2026-12-03", "2026-12-01"), -2);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "opencode-legal-clocks-"));
  try {
    fs.mkdirSync(path.join(tmp, "deadlines"), { recursive: true });
    fs.writeFileSync(
      path.join(tmp, "deadlines", "2026-12-01-overdue.deadline.md"),
      "[[deadline:ov]]\n[[valid-to:2026-12-01]]\n[[deadline-for:m1.matter.md]]\nfatal: true\n",
    );
    fs.writeFileSync(
      path.join(tmp, "deadlines", "2026-12-20-amber.deadline.md"),
      "[[deadline:am]]\n[[valid-to:2026-12-20]]\n[[deadline-for:m1.matter.md]]\n",
    );

    const b1 = buildLiveClocksBanner({ knowledgeRoot: tmp, todayIso: "2026-12-03" });
    assert.match(b1, /open="2" closed="0"/);
    assert.match(b1, /\[RED\/FATAL\] 2026-12-01-overdue\.deadline\.md/);
    assert.match(b1, /\[AMBER\] 2026-12-20-amber\.deadline\.md/);

    // Satisfy via neurOS graph edge by-label -> by-dep/<uuid>/SATISFIED_BY
    const uuid = "11111111-2222-3333-4444-555555555555";
    fs.mkdirSync(path.join(tmp, "by-label"), { recursive: true });
    fs.writeFileSync(path.join(tmp, "by-label", "2026-12-20-amber.deadline.md"), `${uuid}\n`);
    fs.mkdirSync(path.join(tmp, "by-dep", uuid, "SATISFIED_BY"), { recursive: true });
    fs.writeFileSync(path.join(tmp, "by-dep", uuid, "SATISFIED_BY", "receipt.event.md"), "ok");

    const b2 = buildLiveClocksBanner({ knowledgeRoot: tmp, todayIso: "2026-12-03" });
    assert.match(b2, /open="1" closed="1"/);
    assert.doesNotMatch(b2, /2026-12-20-amber\.deadline\.md/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("autoActivateOnLegalMount & persisted /legal-mode toggle precedence", () => {
  const codeDir = fs.mkdtempSync(path.join(os.tmpdir(), "opencode-code-"));
  const legalDir = fs.mkdtempSync(path.join(os.tmpdir(), "opencode-legal-ws-"));
  try {
    fs.writeFileSync(path.join(legalDir, "2026-12-18-brief.deadline.md"), "[[deadline:b]]\n[[occurred:2026-12-18]]\n");

    assert.equal(isLegalWorkspace(codeDir, null), false);
    assert.equal(isLegalWorkspace(legalDir, null), true);

    // autoActivateOnLegalMount: OFF in coding repo, ON in legal workspace
    assert.equal(
      resolveInitialEnabled({ autoActivateOnLegalMount: true, mattersRoot: codeDir, knowledgeRoot: null }),
      false,
    );
    assert.equal(
      resolveInitialEnabled({ autoActivateOnLegalMount: true, mattersRoot: legalDir, knowledgeRoot: null }),
      true,
    );

    // Explicit /legal-mode persisted state overrides auto-detect and defaultEnabled
    assert.equal(
      resolveInitialEnabled({
        persistedEnabled: true,
        autoActivateOnLegalMount: true,
        mattersRoot: codeDir,
        knowledgeRoot: null,
      }),
      true,
    );
    assert.equal(
      resolveInitialEnabled({
        persistedEnabled: false,
        defaultEnabled: true,
        mattersRoot: legalDir,
        knowledgeRoot: null,
      }),
      false,
    );

    // High-speed retrieval mode ("fast") normalization, persistence, and substrate-first banner
    assert.equal(normalizeMode("fast"), "fast");
    assert.equal(normalizeMode("speed"), "fast");
    assert.equal(normalizeMode("enmesh"), "on");
    assert.equal(
      resolveInitialMode({ persistedMode: "fast", defaultMode: "on", mattersRoot: legalDir }),
      "fast",
    );
    const fastBanner = buildLiveClocksBanner({
      knowledgeRoot: "/mnt/legal-demo",
      mattersRoot: legalDir,
      todayIso: "2026-12-03",
      mode: "fast",
    });
    assert.match(fastBanner, /mode="fast"/);
    assert.match(fastBanner, /HIGH-SPEED SUBSTRATE RETRIEVAL MODE/);
    assert.match(fastBanner, /\/mnt\/legal-demo\/by-query\//);
    assert.doesNotMatch(fastBanner, /CONTINUOUS ENMESHMENT LAW/);
  } finally {
    fs.rmSync(codeDir, { recursive: true, force: true });
    fs.rmSync(legalDir, { recursive: true, force: true });
  }
});
