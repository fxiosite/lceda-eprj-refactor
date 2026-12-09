---
name: eprj-refactor
description: Safe, transactional engineering refactor and KiCad 5 migration workflow for EasyEDA Pro (.eprj3) projects using deterministic offline AST parsing, Constraint Guard, 7-rule BOM semantic gating, lceda-pro CLI closed-loop verification, ECO generation, and SHA-256 lossless rollback. Use when refactoring an existing .eprj3 PCB/schematic project, swapping BOM parts, migrating KiCad 5 projects to EasyEDA Pro, auditing PCB copper/netlist conservation, or generating structured ECO reports.
---

# EprjRefactor Agent Skill

> **Project**: `lceda-eprj-refactor` (`#嘉立创EDA AI生态热身赛`)  
> **Compatible Agents**: Claude Code · Codex · Antigravity · Trae · Qoder · EasyEDA Pro Agent

## Core Principle

Never edit an EasyEDA Pro (`.eprj3`) project blindly or rely on LLM self-assessment.
Delegate all deterministic parsing, constraint locking, BOM semantic validation, diffing, ECO generation, and SHA-256 rollback to the `eprj-refactor` CLI, while reserving the LLM for intent understanding and structured `RefactorPlan` synthesis.

---

## Mandatory 5-Phase Workflow

### Phase 1 — Inspect & Snapshot (Read-Only Baseline)

Before touching any file, inspect the project and capture a SHA-256 snapshot:

```bash
node packages/cli/src/cli.ts inspect <projectDir> --json
node packages/cli/src/cli.ts snapshot <projectDir> <snapshotDir> --json
```

Record the baseline `sha256`, `bomComponentCount`, `pcbComponentCount`, `pcbNetCount`, and `boardOutlineMm`.

### Phase 2 — Plan & Pre-Check (Before Any Mutation)

Generate a structured `RefactorPlan` JSON file matching the schema below:

```json
{
  "planId": "PLAN-T1-001",
  "intent": "Upgrade R3 from 3kΩ to 2.4kΩ 0603 basic library part for 500mA charge current",
  "operations": [
    {
      "op": "replace_component",
      "designator": "R3",
      "targetValue": "2.4kΩ",
      "targetSupplierPart": "C25882",
      "reason": "Adjust TP4056 PROG resistor to 2.4kΩ"
    }
  ]
}
```

Supported `op` values:
- `replace_component`: `{ op, designator, targetValue?, targetSupplierPart?, targetFootprint?, reason }`
- `add_component`: `{ op, designator, value, supplierPart, footprint?, nets?, reason }`
- `remove_component`: `{ op, designator, reason }`
- `move_component`: `{ op, designator, xMil, yMil, angle?, reason }`
- `modify_outline`: `{ op, reason }`
- `connect_nets`: `{ op, netA, netB, reason }`

Run the deterministic pre-check against `refactor-lock.yaml`:

```bash
node packages/cli/src/cli.ts precheck <projectDir> --plan <plan.json> --lock <refactor-lock.yaml> --json
```

- If `exitCode !== 0`, **STOP immediately**. Do not mutate the project. Report the exact violation codes (`LOCKED_COMPONENT_DELETE`, `LOCKED_COMPONENT_MOVE`, `LOCKED_OUTLINE_MODIFY`, `PROTECTED_NET_SHORT`, `INVALID_LCSC_PART`, `UNKNOWN_DESIGNATOR`).

### Phase 3 — Dual-Track Apply & 7-Rule BOM Semantic Gate

- **LCSC Part Readback (Anti-Hallucination)**: Never invent a `C`-number. Always query live LCSC via `eda.lib_Device.search` / `getByLcscIds` and validate every candidate through `@lceda-eprj-refactor/kicad5-migrator`'s `validateBomBinding()` (7 rules: existence, value-unit normalization, category, footprint/mounting/pin-count, voltage rating, polarity/pin1, MPN reverse-check). If `shouldWriteSupplierPart === false`, do not write `Supplier Part`.
- **Track A (Offline `.eprj3` Patch)** or **Track B (`lceda-pro` CLI Live Session)**:
  - Wait for `eda.dmt_Project.waitForReady()` and `eda.dmt_EditorControl.waitForDocumentReady(tab)` before reading/writing.
  - Always save modified documents (`eda.sch_Document.save()`, `eda.pcb_Document.save()`).
  - After PCB sync (`importChanges`), call `eda.pcb_PrimitivePour.rebuildAllCopperRegions()` if copper pours exist.

### Phase 4 — Triple Gate Verification

1. **Format Integrity**:
   ```bash
   lceda-pro format validate --file <projectDir>/sch/<name>/<page>.esch2 --lenient true
   lceda-pro format validate --file <projectDir>/pcb/<name>.epcb2 --lenient true
   ```
2. **Online ERC & Strict DRC**:
   - `eda.sch_Drc.check(false, false, true)` -> **0 Fatal, 0 Error**
   - `eda.pcb_Drc.checkDetailed({ strict: true })` -> **`state: "passed"`, `totalCount: 0`**
   - Never relax PCB design-rule clearances to silence a DRC error.
3. **Offline Constraint Guard + ECO Generation**:
   ```bash
   node packages/cli/src/cli.ts verify <snapshotDir> <projectDir> \
     --lock <refactor-lock.yaml> \
     --eco-id <ECO-ID> \
     --intent "<summary>" \
     --eco-md reports/eco.md \
     --eco-json reports/eco.json \
     --json
   ```

### Phase 5 — Commit or Lossless Rollback

- If all gates pass (`guard.passed === true`, ERC 0 Error, Strict DRC 0 Error, netlist 100% conserved), deliver the updated `.eprj3` project alongside `eco.md` and `eco.json`.
- If any gate fails or an exception occurs, execute deterministic rollback and confirm SHA-256 equality:
  ```bash
  node packages/cli/src/cli.ts rollback <snapshotDir> <projectDir> --expected-hash <baselineSha256> --json
  ```

---

## KiCad 5 → EasyEDA Pro Migration Add-On

When migrating a KiCad 5 project:
1. Run `kicad-sanitize` before importing into EasyEDA Pro (splits `*-cache.lib` into relative `${KIPRJMOD}` libraries so symbols are not silently dropped):
   ```bash
   node packages/cli/src/cli.ts kicad-sanitize <kicad5Dir> <sanitizedOutDir> --json
   ```
2. After importing into `.eprj3`, audit copper tracks and vias against the source `.kicad_pcb`:
   ```bash
   node packages/cli/src/cli.ts kicad-audit <source.kicad_pcb> <imported.epcb2> --json
   ```
3. Run the 7-rule BOM semantic gate on all bound LCSC C-parts before finalizing ERC/DRC.
