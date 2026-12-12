import { describe, it } from "node:test";
import * as assert from "node:assert/strict";
import { MasteryStore } from "../mastery";
import {
  CursorStyle,
  getEnvironmentNotice,
  resolveVimEnvironment,
  SelectionLike,
} from "../modeDetector";
import { applyTextChanges, Pos0, VSCodeVimTracker } from "../tracker";
import { Candidate, CoachConfig, createConfig } from "../types";

function collapsed(line: number, ch: number): SelectionLike {
  return { anchorLine: line, anchorChar: ch, activeLine: line, activeChar: ch, isEmpty: true };
}

function range(aLine: number, aChar: number, bLine: number, bChar: number): SelectionLike {
  return {
    anchorLine: aLine,
    anchorChar: aChar,
    activeLine: bLine,
    activeChar: bChar,
    isEmpty: aLine === bLine && aChar === bChar,
  };
}

function createHarness(overrides?: Partial<CoachConfig>) {
  let clock = 1000;
  const cfg = createConfig(overrides);
  const hints: Candidate[] = [];
  const reverted: Pos0[] = [];
  let statsUpdates = 0;
  const mastery = new MasteryStore(null, () => cfg, () => clock);

  const tracker = new VSCodeVimTracker(
    () => cfg,
    mastery,
    {
      onHint(c) {
        hints.push(c);
      },
      onStatsUpdated() {
        statsUpdates += 1;
      },
      revertCursor(_docId, pos) {
        reverted.push(pos);
      },
      scheduleTimer(_ms, _cb) {
        return 1;
      },
      cancelTimer() {},
      nowMs: () => clock,
    }
  );

  return {
    tracker,
    mastery,
    hints,
    reverted,
    getStatsUpdates: () => statsUpdates,
    tick(ms: number) {
      clock += ms;
    },
  };
}

describe("VSCodeVimTracker end-to-end event simulations", () => {
  it('detects visually stepping inside quotes and deleting -> di"', () => {
    const h = createHarness();
    const docId = "file:///demo.ts";
    const line = 'const msg = "hello";';
    const lines = [line];

    h.tracker.setActiveDocument(docId, lines, collapsed(0, 13), CursorStyle.Block);

    for (let endCol = 14; endCol <= 18; endCol++) {
      h.tick(100);
      h.tracker.onSelectionChanged({
        docId,
        languageId: "typescript",
        selection: range(0, 13, 0, endCol),
        isMouse: false,
        cursorStyle: CursorStyle.Block,
        lines,
      });
    }

    h.tick(100);
    h.tracker.onDocumentChanged({
      docId,
      languageId: "typescript",
      changes: [
        {
          rangeStart: { line: 0, character: 13 },
          rangeEnd: { line: 0, character: 18 },
          rangeLength: 5,
          text: "",
        },
      ],
      postLines: ['const msg = "";'],
    });

    assert.equal(h.hints.length, 1);
    assert.equal(h.hints[0].ruleId, "textobj_quotes");
    assert.equal(h.hints[0].suggested, 'di"');
  });

  it("detects Normal-mode jjjjjj to blank line -> }", () => {
    const h = createHarness();
    const docId = "file:///demo.ts";
    const lines = ["a", "b", "c", "d", "e", "f", "", "g"];

    h.tracker.setActiveDocument(docId, lines, collapsed(0, 0), CursorStyle.Block);
    for (let r = 1; r <= 6; r++) {
      h.tick(80);
      h.tracker.onSelectionChanged({
        docId,
        languageId: "typescript",
        selection: collapsed(r, 0),
        isMouse: false,
        cursorStyle: CursorStyle.Block,
        lines,
      });
    }

    h.tracker.flushNav(false);
    assert.equal(h.hints.length, 1);
    assert.equal(h.hints[0].ruleId, "nav_paragraph");
    assert.equal(h.hints[0].suggested, "}");
    assert.equal(h.getStatsUpdates(), 0);
  });

  it("ignores mouse clicks completely", () => {
    const h = createHarness();
    const docId = "file:///demo.ts";
    const lines = ["const msg = 'hello world';"];

    h.tracker.setActiveDocument(docId, lines, collapsed(0, 0), CursorStyle.Block);
    h.tick(100);
    h.tracker.onSelectionChanged({
      docId,
      languageId: "typescript",
      selection: collapsed(0, 20),
      isMouse: true,
      cursorStyle: CursorStyle.Block,
      lines,
    });
    h.tracker.flushNav(false);
    assert.equal(h.hints.length, 0);
  });

  it("distinguishes dw + pause + i (-> cw) from atomic cw (praised, NOT nagged)", () => {
    const h = createHarness();
    const docId = "file:///demo.ts";
    const lines = ["const alpha = 1;"];

    // Atomic `cw` (delete + Insert within 20ms)
    h.tracker.setActiveDocument(docId, lines, collapsed(0, 6), CursorStyle.Block);
    h.tick(100);
    h.tracker.onDocumentChanged({
      docId,
      languageId: "typescript",
      changes: [
        {
          rangeStart: { line: 0, character: 6 },
          rangeEnd: { line: 0, character: 12 },
          rangeLength: 6,
          text: "",
        },
      ],
      postLines: ["const = 1;"],
    });
    h.tick(15);
    h.tracker.onModeChanged({
      docId,
      languageId: "typescript",
      cursorStyle: CursorStyle.Line,
      selection: collapsed(0, 6),
      lines: ["const = 1;"],
    });
    assert.equal(h.hints.length, 0);
    assert.ok(h.mastery.state.total_good_motions >= 1);

    h.tick(200);
    h.tracker.onModeChanged({
      docId,
      languageId: "typescript",
      cursorStyle: CursorStyle.Block,
      selection: collapsed(0, 6),
      lines: ["const = 1;"],
    });

    // Separate `dw`, pause, then `i`
    const lines2 = ["const beta = 2;"];
    h.tracker.setActiveDocument(docId, lines2, collapsed(0, 6), CursorStyle.Block);
    h.tick(100);
    h.tracker.onDocumentChanged({
      docId,
      languageId: "typescript",
      changes: [
        {
          rangeStart: { line: 0, character: 6 },
          rangeEnd: { line: 0, character: 11 },
          rangeLength: 5,
          text: "",
        },
      ],
      postLines: ["const = 2;"],
    });
    h.tick(250);
    h.tracker.onModeChanged({
      docId,
      languageId: "typescript",
      cursorStyle: CursorStyle.Line,
      selection: collapsed(0, 6),
      lines: ["const = 2;"],
    });
    assert.equal(h.hints.length, 1);
    assert.equal(h.hints[0].ruleId, "edit_delete_then_insert");
    assert.equal(h.hints[0].suggested, "cw");
  });

  it("detects xiA<Esc> on lowercase 'a' -> ~", () => {
    const h = createHarness();
    const docId = "file:///demo.ts";
    h.tracker.setActiveDocument(docId, ["apple"], collapsed(0, 0), CursorStyle.Block);

    h.tick(100);
    h.tracker.onDocumentChanged({
      docId,
      languageId: "typescript",
      changes: [
        {
          rangeStart: { line: 0, character: 0 },
          rangeEnd: { line: 0, character: 1 },
          rangeLength: 1,
          text: "",
        },
      ],
      postLines: ["pple"],
    });

    h.tick(150);
    h.tracker.onModeChanged({
      docId,
      languageId: "typescript",
      cursorStyle: CursorStyle.Line,
      selection: collapsed(0, 0),
      lines: ["pple"],
    });

    h.tick(100);
    h.tracker.onDocumentChanged({
      docId,
      languageId: "typescript",
      changes: [
        {
          rangeStart: { line: 0, character: 0 },
          rangeEnd: { line: 0, character: 0 },
          rangeLength: 0,
          text: "A",
        },
      ],
      postLines: ["Apple"],
    });

    h.tick(100);
    h.tracker.onModeChanged({
      docId,
      languageId: "typescript",
      cursorStyle: CursorStyle.Block,
      selection: collapsed(0, 0),
      lines: ["Apple"],
    });

    assert.equal(h.hints.length, 1);
    assert.equal(h.hints[0].ruleId, "edit_toggle_case");
    assert.equal(h.hints[0].suggested, "~");
  });

  it("detects repeated xxxxx deleting to EOL -> D", () => {
    const h = createHarness();
    const docId = "file:///demo.ts";
    let text = "const x = 12345";
    h.tracker.setActiveDocument(docId, [text], collapsed(0, 10), CursorStyle.Block);

    for (let i = 0; i < 5; i++) {
      h.tick(100);
      text = text.slice(0, 10) + text.slice(11);
      h.tracker.onDocumentChanged({
        docId,
        languageId: "typescript",
        changes: [
          {
            rangeStart: { line: 0, character: 10 },
            rangeEnd: { line: 0, character: 11 },
            rangeLength: 1,
            text: "",
          },
        ],
        postLines: [text],
      });
    }

    // Move cursor to flush x-run
    h.tick(100);
    h.tracker.onSelectionChanged({
      docId,
      languageId: "typescript",
      selection: collapsed(0, 9),
      isMouse: false,
      cursorStyle: CursorStyle.Block,
      lines: [text],
    });

    assert.equal(h.hints.length, 1);
    assert.equal(h.hints[0].ruleId, "edit_repeated_x");
    assert.equal(h.hints[0].suggested, "D");
  });

  it("detects Insert mode repeated <BS> -> <C-w> and arrows -> <Esc>", () => {
    const h = createHarness();
    const docId = "file:///demo.ts";
    let text = "const hello";
    h.tracker.setActiveDocument(docId, [text], collapsed(0, 10), CursorStyle.Block);

    h.tick(100);
    h.tracker.onModeChanged({
      docId,
      languageId: "typescript",
      cursorStyle: CursorStyle.Line,
      selection: collapsed(0, 11),
      lines: [text],
    });

    for (let i = 0; i < 5; i++) {
      h.tick(80);
      const col = text.length;
      text = text.slice(0, col - 1);
      h.tracker.onDocumentChanged({
        docId,
        languageId: "typescript",
        changes: [
          {
            rangeStart: { line: 0, character: col - 1 },
            rangeEnd: { line: 0, character: col },
            rangeLength: 1,
            text: "",
          },
        ],
        postLines: [text],
      });
    }

    h.tick(100);
    h.tracker.onModeChanged({
      docId,
      languageId: "typescript",
      cursorStyle: CursorStyle.Block,
      selection: collapsed(0, 5),
      lines: [text],
    });

    assert.equal(h.hints.length, 1);
    assert.equal(h.hints[0].ruleId, "insert_ctrl_w");
    assert.equal(h.hints[0].suggested, "<C-w>");
  });

  it("strict mode blocks repeated j spamming and reverts cursor", () => {
    const h = createHarness({ mode: "strict" });
    const docId = "file:///demo.ts";
    const lines = ["1", "2", "3", "4", "5", "6", "7"];
    h.tracker.setActiveDocument(docId, lines, collapsed(0, 0), CursorStyle.Block);

    for (let r = 1; r <= 5; r++) {
      h.tick(80);
      h.tracker.onSelectionChanged({
        docId,
        languageId: "typescript",
        selection: collapsed(r, 0),
        isMouse: false,
        cursorStyle: CursorStyle.Block,
        lines,
      });
    }

    assert.equal(h.reverted.length, 1);
    assert.equal(h.reverted[0].line, 4);
    assert.equal(h.hints.length, 1);
    assert.equal(h.hints[0].isStrictBlock, true);
  });
});

describe("Vim environment detection", () => {
  it("resolves installed extension combinations cleanly", () => {
    assert.equal(resolveVimEnvironment(true, false), "vscodevim");
    assert.equal(resolveVimEnvironment(true, true), "vscodevim");
    assert.equal(resolveVimEnvironment(false, true), "vscode-neovim");
    assert.equal(resolveVimEnvironment(false, false), "none");
  });

  it("returns the right dashboard notice for each environment", () => {
    assert.equal(getEnvironmentNotice("vscodevim"), null);

    const missingNotice = getEnvironmentNotice("none");
    assert.ok(missingNotice);
    assert.equal(missingNotice.actionType, "installVSCodeVim");

    const neovimNotice = getEnvironmentNotice("vscode-neovim");
    assert.ok(neovimNotice);
    assert.equal(neovimNotice.actionType, "openNeovimDocs");
  });
});

describe("applyTextChanges", () => {
  it("handles single-line insert, replace, and delete (fast path)", () => {
    const lines = ["hello world"];

    applyTextChanges(lines, [
      {
        rangeStart: { line: 0, character: 5 },
        rangeEnd: { line: 0, character: 5 },
        rangeLength: 0,
        text: ",",
      },
    ]);
    assert.deepEqual(lines, ["hello, world"]);

    applyTextChanges(lines, [
      {
        rangeStart: { line: 0, character: 7 },
        rangeEnd: { line: 0, character: 12 },
        rangeLength: 5,
        text: "vim",
      },
    ]);
    assert.deepEqual(lines, ["hello, vim"]);

    applyTextChanges(lines, [
      {
        rangeStart: { line: 0, character: 5 },
        rangeEnd: { line: 0, character: 10 },
        rangeLength: 5,
        text: "",
      },
    ]);
    assert.deepEqual(lines, ["hello"]);
  });

  it("handles multi-line insert with \\n and \\r\\n", () => {
    const lfLines = ["alphaomega"];
    applyTextChanges(lfLines, [
      {
        rangeStart: { line: 0, character: 5 },
        rangeEnd: { line: 0, character: 5 },
        rangeLength: 0,
        text: "\nbeta\ngamma",
      },
    ]);
    assert.deepEqual(lfLines, ["alpha", "beta", "gammaomega"]);

    const crlfLines = ["startend"];
    applyTextChanges(crlfLines, [
      {
        rangeStart: { line: 0, character: 5 },
        rangeEnd: { line: 0, character: 5 },
        rangeLength: 0,
        text: "\r\nmid\r\n",
      },
    ]);
    assert.deepEqual(crlfLines, ["start", "mid", "end"]);
  });

  it("handles multi-line deletions (dd middle, dd last, 1-line dd, and J join)", () => {
    const middle = ["one", "two", "three"];
    applyTextChanges(middle, [
      {
        rangeStart: { line: 1, character: 0 },
        rangeEnd: { line: 2, character: 0 },
        rangeLength: 4,
        text: "",
      },
    ]);
    assert.deepEqual(middle, ["one", "three"]);

    const last = ["one", "two"];
    applyTextChanges(last, [
      {
        rangeStart: { line: 0, character: 3 },
        rangeEnd: { line: 1, character: 3 },
        rangeLength: 4,
        text: "",
      },
    ]);
    assert.deepEqual(last, ["one"]);

    const single = ["only"];
    applyTextChanges(single, [
      {
        rangeStart: { line: 0, character: 0 },
        rangeEnd: { line: 0, character: 4 },
        rangeLength: 4,
        text: "",
      },
    ]);
    assert.deepEqual(single, [""]);

    const joined = ["hello", "world"];
    applyTextChanges(joined, [
      {
        rangeStart: { line: 0, character: 5 },
        rangeEnd: { line: 1, character: 0 },
        rangeLength: 1,
        text: " ",
      },
    ]);
    assert.deepEqual(joined, ["hello world"]);
  });

  it("handles multi-change batches (bottom-to-top visual indent and outdent)", () => {
    const lines = ["a", "b", "c"];
    applyTextChanges(lines, [
      { rangeStart: { line: 2, character: 0 }, rangeEnd: { line: 2, character: 0 }, rangeLength: 0, text: "  " },
      { rangeStart: { line: 1, character: 0 }, rangeEnd: { line: 1, character: 0 }, rangeLength: 0, text: "  " },
      { rangeStart: { line: 0, character: 0 }, rangeEnd: { line: 0, character: 0 }, rangeLength: 0, text: "  " },
    ]);
    assert.deepEqual(lines, ["  a", "  b", "  c"]);

    applyTextChanges(lines, [
      { rangeStart: { line: 2, character: 0 }, rangeEnd: { line: 2, character: 2 }, rangeLength: 2, text: "" },
      { rangeStart: { line: 1, character: 0 }, rangeEnd: { line: 1, character: 2 }, rangeLength: 2, text: "" },
      { rangeStart: { line: 0, character: 0 }, rangeEnd: { line: 0, character: 2 }, rangeLength: 2, text: "" },
    ]);
    assert.deepEqual(lines, ["a", "b", "c"]);
  });

  it("handles large multi-line paste without overflowing the call stack", () => {
    const lines = ["head", "tail"];
    const pasted = Array.from({ length: 12000 }, (_, i) => `line-${i}`).join("\n");
    applyTextChanges(lines, [
      {
        rangeStart: { line: 0, character: 4 },
        rangeEnd: { line: 0, character: 4 },
        rangeLength: 0,
        text: "\n" + pasted,
      },
    ]);
    assert.equal(lines.length, 12002);
    assert.equal(lines[0], "head");
    assert.equal(lines[1], "line-0");
    assert.equal(lines[12000], "line-11999");
    assert.equal(lines[12001], "tail");
  });
});

describe("VSCodeVimTracker incremental caching and lifecycle", () => {
  it("tracks nav, visual, insert, dd+O, and undo when lines/postLines are omitted after seed", () => {
    const h = createHarness();
    const docId = "file:///inc.ts";
    const initialLines = [
      'const msg = "hello";',
      "a",
      "b",
      "c",
      "d",
      "e",
      "f",
      "",
      "apple",
      "drop me",
      "keep me",
    ];

    h.tracker.setActiveDocument(docId, initialLines, collapsed(1, 0), CursorStyle.Block);

    // 1. Navigation (jjjjjj -> }) without passing lines
    for (let r = 2; r <= 7; r++) {
      h.tick(80);
      h.tracker.onSelectionChanged({
        docId,
        languageId: "typescript",
        selection: collapsed(r, 0),
        isMouse: false,
        cursorStyle: CursorStyle.Block,
      });
    }
    h.tracker.flushNav(false);
    assert.equal(h.hints.length, 1);
    assert.equal(h.hints[0].ruleId, "nav_paragraph");
    assert.equal(h.hints[0].suggested, "}");

    // 2. Visual quote delete (vlllld -> di") without passing lines/postLines
    h.tick(100);
    h.tracker.onSelectionChanged({
      docId,
      languageId: "typescript",
      selection: collapsed(0, 13),
      isMouse: false,
      cursorStyle: CursorStyle.Block,
    });
    for (let endCol = 14; endCol <= 18; endCol++) {
      h.tick(100);
      h.tracker.onSelectionChanged({
        docId,
        languageId: "typescript",
        selection: range(0, 13, 0, endCol),
        isMouse: false,
        cursorStyle: CursorStyle.Block,
      });
    }
    h.tick(100);
    h.tracker.onDocumentChanged({
      docId,
      languageId: "typescript",
      changes: [
        {
          rangeStart: { line: 0, character: 13 },
          rangeEnd: { line: 0, character: 18 },
          rangeLength: 5,
          text: "",
        },
      ],
      postLineCount: 11,
    });
    assert.equal(h.hints.length, 2);
    assert.equal(h.hints[1].ruleId, "textobj_quotes");
    assert.equal(h.hints[1].suggested, 'di"');

    // 3. Insert xiA<Esc> -> ~ without passing lines/postLines
    h.tick(100);
    h.tracker.onSelectionChanged({
      docId,
      languageId: "typescript",
      selection: collapsed(8, 0),
      isMouse: false,
      cursorStyle: CursorStyle.Block,
    });
    h.tick(100);
    h.tracker.onDocumentChanged({
      docId,
      languageId: "typescript",
      changes: [
        {
          rangeStart: { line: 8, character: 0 },
          rangeEnd: { line: 8, character: 1 },
          rangeLength: 1,
          text: "",
        },
      ],
      postLineCount: 11,
    });
    h.tick(150);
    h.tracker.onModeChanged({
      docId,
      languageId: "typescript",
      cursorStyle: CursorStyle.Line,
      selection: collapsed(8, 0),
    });
    h.tick(100);
    h.tracker.onDocumentChanged({
      docId,
      languageId: "typescript",
      changes: [
        {
          rangeStart: { line: 8, character: 0 },
          rangeEnd: { line: 8, character: 0 },
          rangeLength: 0,
          text: "A",
        },
      ],
      postLineCount: 11,
    });
    h.tick(100);
    h.tracker.onModeChanged({
      docId,
      languageId: "typescript",
      cursorStyle: CursorStyle.Block,
      selection: collapsed(8, 0),
    });
    assert.equal(h.hints.length, 3);
    assert.equal(h.hints[2].ruleId, "edit_toggle_case");
    assert.equal(h.hints[2].suggested, "~");

    // 4. Undo restores "Apple" -> "pple" -> "apple" so a subsequent edit still sees "a"
    h.tick(100);
    h.tracker.onDocumentChanged({
      docId,
      languageId: "typescript",
      reason: "undo",
      changes: [
        {
          rangeStart: { line: 8, character: 0 },
          rangeEnd: { line: 8, character: 1 },
          rangeLength: 1,
          text: "",
        },
      ],
      postLineCount: 11,
    });
    h.tick(50);
    h.tracker.onDocumentChanged({
      docId,
      languageId: "typescript",
      reason: "undo",
      changes: [
        {
          rangeStart: { line: 8, character: 0 },
          rangeEnd: { line: 8, character: 0 },
          rangeLength: 0,
          text: "a",
        },
      ],
      postLineCount: 11,
    });
    // Repeat xiA<Esc> after undo; must still see lowercase "a" and suggest ~
    h.tick(100);
    h.tracker.onDocumentChanged({
      docId,
      languageId: "typescript",
      changes: [
        {
          rangeStart: { line: 8, character: 0 },
          rangeEnd: { line: 8, character: 1 },
          rangeLength: 1,
          text: "",
        },
      ],
      postLineCount: 11,
    });
    h.tick(150);
    h.tracker.onModeChanged({
      docId,
      languageId: "typescript",
      cursorStyle: CursorStyle.Line,
      selection: collapsed(8, 0),
    });
    h.tick(100);
    h.tracker.onDocumentChanged({
      docId,
      languageId: "typescript",
      changes: [
        {
          rangeStart: { line: 8, character: 0 },
          rangeEnd: { line: 8, character: 0 },
          rangeLength: 0,
          text: "A",
        },
      ],
      postLineCount: 11,
    });
    h.tick(100);
    h.tracker.onModeChanged({
      docId,
      languageId: "typescript",
      cursorStyle: CursorStyle.Block,
      selection: collapsed(8, 0),
    });
    assert.equal(h.hints.length, 4);
    assert.equal(h.hints[3].ruleId, "edit_toggle_case");
    assert.equal(h.hints[3].suggested, "~");

    // 5. dd + O -> cc without passing lines/postLines
    h.tick(100);
    h.tracker.onSelectionChanged({
      docId,
      languageId: "typescript",
      selection: collapsed(9, 0),
      isMouse: false,
      cursorStyle: CursorStyle.Block,
    });
    h.tick(100);
    h.tracker.onDocumentChanged({
      docId,
      languageId: "typescript",
      changes: [
        {
          rangeStart: { line: 9, character: 0 },
          rangeEnd: { line: 10, character: 0 },
          rangeLength: 8,
          text: "",
        },
      ],
      postLineCount: 10,
    });
    h.tick(250);
    h.tracker.onModeChanged({
      docId,
      languageId: "typescript",
      cursorStyle: CursorStyle.Line,
      selection: collapsed(9, 0),
    });
    h.tick(10);
    h.tracker.onDocumentChanged({
      docId,
      languageId: "typescript",
      changes: [
        {
          rangeStart: { line: 9, character: 0 },
          rangeEnd: { line: 9, character: 0 },
          rangeLength: 0,
          text: "\n",
        },
      ],
      postLineCount: 11,
    });
    assert.equal(h.hints.length, 5);
    assert.equal(h.hints[4].ruleId, "edit_delete_then_insert");
    assert.equal(h.hints[4].suggested, "cc");
    assert.equal(h.tracker.getDocumentLineCount(docId), 11);
  });

  it("closeDocument evicts cached lines and state without disturbing another active document", () => {
    const h = createHarness();
    const docA = "file:///a.ts";
    const docB = "file:///b.ts";

    h.tracker.setActiveDocument(docA, ["a1", "a2", "a3"], collapsed(0, 0), CursorStyle.Block);
    assert.equal(h.tracker.hasDocument(docA), true);

    h.tracker.setActiveDocument(
      docB,
      ["b1", "b2", "b3", "b4", "b5", "b6", "", "b8"],
      collapsed(0, 0),
      CursorStyle.Block
    );
    assert.equal(h.tracker.hasDocument(docB), true);

    for (let r = 1; r <= 6; r++) {
      h.tick(80);
      h.tracker.onSelectionChanged({
        docId: docB,
        languageId: "typescript",
        selection: collapsed(r, 0),
        isMouse: false,
        cursorStyle: CursorStyle.Block,
      });
    }

    h.tracker.closeDocument(docA);
    assert.equal(h.tracker.hasDocument(docA), false);
    assert.equal(h.tracker.getDocumentLineCount(docA), undefined);
    assert.equal(h.tracker.hasDocument(docB), true);

    h.tracker.flushNav(false);
    assert.equal(h.hints.length, 1);
    assert.equal(h.hints[0].suggested, "}");

    // Closing the active document clears its active nav state
    h.tick(80);
    h.tracker.onSelectionChanged({
      docId: docB,
      languageId: "typescript",
      selection: collapsed(5, 0),
      isMouse: false,
      cursorStyle: CursorStyle.Block,
    });
    h.tracker.closeDocument(docB);
    assert.equal(h.tracker.hasDocument(docB), false);
    h.tracker.flushNav(false);
    assert.equal(h.hints.length, 1);
  });

  it("does not leak lastCompletedNav across documents when switching within 900ms", () => {
    const h = createHarness();
    const docA = "file:///navA.ts";
    const docB = "file:///navB.ts";

    h.tracker.setActiveDocument(docA, ["    return 1;"], collapsed(0, 9), CursorStyle.Block);
    for (let col = 8; col >= 4; col--) {
      h.tick(60);
      h.tracker.onSelectionChanged({
        docId: docA,
        languageId: "typescript",
        selection: collapsed(0, col),
        isMouse: false,
        cursorStyle: CursorStyle.Block,
      });
    }

    // Switch to docB within 900ms and enter Insert mode at first non-blank
    h.tick(100);
    h.tracker.setActiveDocument(docB, ["  x"], collapsed(0, 2), CursorStyle.Block);
    h.tick(100);
    h.tracker.onModeChanged({
      docId: docB,
      languageId: "typescript",
      cursorStyle: CursorStyle.Line,
      selection: collapsed(0, 2),
    });

    assert.equal(h.hints.length, 0);
  });
});
