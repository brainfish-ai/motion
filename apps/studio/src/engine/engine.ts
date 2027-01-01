// In-memory project session for the browser preview. Mirrors crates/studio-cmd/src/engine.rs,
// and both are tested against fixtures/.

import { apply, CommandError, fixedOnSample, NOT_DRAGGABLE, range } from "./apply";
import { diff } from "./diff";
import { readModifiers, syncModifiers } from "./modifiers";
import * as script from "./script";
import type {
  BindingTarget,
  Command,
  SceneDocument,
  Seed,
  Snapshot,
  Thread,
  Turn,
  TurnRequest,
  TurnStatus,
  VerifyReport,
} from "./types";
import { verify } from "./verify";

interface TurnMark {
  id: string;
  before: TurnStatus;
  after: TurnStatus;
}

interface Entry {
  label: string;
  doc: SceneDocument;
  mark?: TurnMark;
}

class History {
  past: Entry[] = [];
  future: Entry[] = [];

  record(label: string, before: SceneDocument, mark?: TurnMark) {
    this.future = [];
    this.past.push({ label, doc: before, mark });
    if (this.past.length > 200) this.past.shift();
  }
}

interface Branch {
  doc: SceneDocument;
  history: History;
}

/** Order-independent structural hash, used to detect no-op edits. */
export function hashDocument(doc: SceneDocument): string {
  const stable = (v: unknown): string =>
    Array.isArray(v)
      ? `[${v.map(stable).join(",")}]`
      : v && typeof v === "object"
        ? `{${Object.keys(v)
            .sort()
            .map((k) => `${k}:${stable((v as Record<string, unknown>)[k])}`)
            .join(",")}}`
        : JSON.stringify(v);
  let h = 0xcbf29ce484222325n;
  for (const c of stable(doc)) h = BigInt.asUintN(64, (h ^ BigInt(c.codePointAt(0)!)) * 0x100000001b3n);
  return h.toString(16).padStart(16, "0");
}

function applyBound(doc: SceneDocument, target: BindingTarget, value: script.BoundValue) {
  const number = () => {
    if (typeof value !== "number") throw new CommandError("expected a number");
    return value;
  };
  let command: Command;
  switch (target.kind) {
    case "material":
      command = {
        type: "SetMaterialParam",
        material: target.material,
        param: target.param as "roughness",
        value: typeof value === "string" ? value : number(),
      };
      break;
    case "modifier":
      command = {
        type: "SetModifierParam",
        object: target.object,
        modifier: target.modifier,
        param: target.param,
        value: number(),
      };
      break;
    case "position":
      if (!Array.isArray(value)) throw new CommandError("expected [x, y, z]");
      command = { type: "SetTransform", object: target.object, position: value };
      break;
    case "light":
      command = { type: "SetLightParam", light: target.light, param: target.param as "kelvin", value: number() };
      break;
    case "camera":
      command = { type: "SetCameraParam", camera: target.camera, param: target.param as "focal_mm", value: number() };
      break;
    case "post":
      command = { type: "SetPostParam", param: target.param as "ao", value: number() };
      break;
    case "size": {
      const v = range(target.dim, number(), 0.5, 5000);
      const size = doc.objects.find((o) => o.id === target.object)?.size_mm;
      if (!size) throw new CommandError(`unknown object \`${target.object}\``);
      if (target.dim === "radius") size.diameter = v * 2;
      else size.height = v;
      return;
    }
  }
  apply(doc, command);
}

/** Stores a script and applies the bound values it now contains. */
function updateScript(doc: SceneDocument, file: string, source: string) {
  const target = doc.scripts.find((s) => s.name === file);
  if (!target) throw new CommandError(`unknown script \`${file}\``);
  const before = structuredClone(doc);
  const previous = target.source;
  target.source = source;
  if (script.checkSyntax(file, source).length) return;
  if (file === doc.main_script) readModifiers(doc, previous, source);
  for (const binding of doc.bindings) {
    if (binding.script !== file) continue;
    const wanted = script.read(source, binding);
    const now = script.current(doc, binding.target);
    if (wanted === null || now === null || script.same(wanted, now)) continue;
    try {
      applyBound(doc, binding.target, wanted);
    } catch (error) {
      if (error instanceof CommandError) error.line = script.literalLine(source, binding);
      throw error;
    }
  }
  script.sync(before, doc, file);
}

/** The line of the value that makes this script edit unacceptable, if one value is at fault. */
export function rejectedLine(doc: SceneDocument, file: string, source: string): number | null {
  try {
    updateScript(structuredClone(doc), file, source);
    return null;
  } catch (error) {
    return error instanceof CommandError ? (error.line ?? null) : null;
  }
}

const isSceneEdit = (command: Command) =>
  !["SelectNode", "RevertTurn", "CreateBranch", "SwitchBranch"].includes(command.type);

/** Applies one scene edit to a mutable document and keeps the scripts in step. */
export function edit(doc: SceneDocument, command: Command): { label: string; inverse: Command } {
  const before = structuredClone(doc);
  if (command.type === "UpdateSceneScript") {
    const previous = before.scripts.find((s) => s.name === command.file)?.source;
    if (previous === undefined) throw new CommandError(`unknown script \`${command.file}\``);
    updateScript(doc, command.file, command.source);
    return {
      label: `Edit ${command.file}`,
      inverse: { type: "UpdateSceneScript", file: command.file, source: previous },
    };
  }
  const applied = apply(doc, command);
  script.sync(before, doc);
  syncModifiers(before, doc);
  return applied;
}

export function preview(doc: SceneDocument, commands: Command[]): VerifyReport {
  const fork = structuredClone(doc);
  for (const command of commands) edit(fork, command);
  return verify(fork);
}

export class Studio {
  private branchName: string;
  private doc: SceneDocument;
  private history = new History();
  private others = new Map<string, Branch>();
  private branches: string[] = ["main"];
  private baseScript: string;
  private selection: string | null;
  private threads: Thread[];
  private turns: Turn[];
  private coalesce: string | null = null;

  constructor(seed: Seed) {
    this.doc = structuredClone(seed.document);
    this.threads = structuredClone(seed.threads);
    this.turns = structuredClone(seed.turns);
    this.branchName = seed.branch;
    this.selection = seed.document.default_selection;

    let oldest = structuredClone(this.doc);
    const applied = this.turns.filter((t) => t.status === "applied").reverse();
    const seeded: Entry[] = [];
    for (const turn of applied) {
      const next = structuredClone(oldest);
      for (const command of turn.inverse) edit(next, command);
      oldest = next;
      seeded.push({
        label: turn.label,
        doc: next,
        mark: { id: turn.id, before: "undone", after: "applied" },
      });
    }
    // The newest turn must sit on top of the stack.
    this.history.past = seeded.reverse();

    const main = this.doc.main_script;
    this.baseScript = this.doc.scripts.find((s) => s.name === main)?.source ?? "";
    if (seed.branch !== "main") {
      this.branches.push(seed.branch);
      const mainDoc = structuredClone(oldest);
      if (seed.main_branch_script !== null) {
        this.baseScript = seed.main_branch_script;
        updateScript(mainDoc, main, seed.main_branch_script);
      }
      this.others.set("main", { doc: mainDoc, history: new History() });
    }
  }

  /** The live document. Treat as read-only; edits go through `dispatch`. */
  get document(): SceneDocument {
    return this.doc;
  }

  private pruneSelection() {
    if (this.selection !== null && !this.doc.objects.some((o) => o.id === this.selection)) this.selection = null;
  }

  snapshot(): Snapshot {
    return structuredClone({
      document: this.doc,
      selection: this.selection,
      branch: this.branchName,
      branches: this.branches,
      undo: this.history.past.map((e) => e.label),
      redo: this.history.future.map((e) => e.label).reverse(),
      turns: this.turns,
      threads: this.threads,
      base_script: this.baseScript,
      hash: hashDocument(this.doc),
      diagnostics: this.doc.scripts.flatMap((s) => script.checkSyntax(s.name, s.source)),
    });
  }

  createThread(title: string): string {
    const id = `thread_${this.threads.length + 1}`;
    this.threads.push({ id, title });
    return id;
  }

  private setStatus(id: string, status: TurnStatus) {
    const turn = this.turns.find((t) => t.id === id);
    if (turn) turn.status = status;
  }

  private switchTo(name: string) {
    if (name === this.branchName) return;
    const next = this.others.get(name);
    if (!next) throw new CommandError(`unknown branch \`${name}\``);
    this.others.delete(name);
    this.others.set(this.branchName, { doc: this.doc, history: this.history });
    this.doc = next.doc;
    this.history = next.history;
    this.branchName = name;
  }

  /** Runs one command. Consecutive calls sharing `coalesce` form one undo step. */
  dispatch(command: Command, coalesce?: string): void {
    switch (command.type) {
      case "SelectNode":
        if (command.object !== null && !this.doc.objects.some((o) => o.id === command.object)) {
          throw new CommandError(`unknown object \`${command.object}\``);
        }
        this.selection = command.object;
        return;
      case "SwitchBranch":
        this.switchTo(command.name);
        break;
      case "CreateBranch": {
        const { name } = command;
        if (!/^[a-z0-9\-_/]{1,64}$/.test(name)) {
          throw new CommandError("branch names use a-z, 0-9, `-`, `_` and `/`");
        }
        if (this.branches.includes(name)) throw new CommandError(`branch ${name} exists`);
        this.others.set(name, { doc: structuredClone(this.doc), history: new History() });
        this.branches.push(name);
        this.switchTo(name);
        break;
      }
      case "RevertTurn":
        this.revert(command.turn_id);
        break;
      default: {
        const fork = structuredClone(this.doc);
        const { label } = edit(fork, command);
        if (hashDocument(fork) === hashDocument(this.doc)) return;
        const merge = !!coalesce && coalesce === this.coalesce && this.history.past.length > 0;
        if (!merge) this.history.record(label, this.doc);
        this.doc = fork;
        this.coalesce = coalesce ?? null;
        this.pruneSelection();
        return;
      }
    }
    this.coalesce = null;
    this.pruneSelection();
  }

  private revert(turnId: string) {
    const turn = this.turns.find((t) => t.id === turnId);
    if (!turn) throw new CommandError(`unknown turn \`${turnId}\``);
    if (turn.status !== "applied" || turn.branch !== this.branchName) {
      throw new CommandError("only an applied turn on this branch can be reverted");
    }
    const fork = structuredClone(this.doc);
    for (const command of turn.inverse) edit(fork, command);
    this.history.record(`Revert ${turn.label}`, this.doc, {
      id: turnId,
      before: "applied",
      after: "reverted",
    });
    this.doc = fork;
    this.setStatus(turnId, "reverted");
  }

  undo(): string | null {
    const entry = this.history.past.pop();
    if (!entry) return null;
    this.history.future.push({ ...entry, doc: this.doc });
    this.doc = entry.doc;
    if (entry.mark) this.setStatus(entry.mark.id, entry.mark.before);
    this.coalesce = null;
    this.pruneSelection();
    return entry.label;
  }

  redo(): string | null {
    const entry = this.history.future.pop();
    if (!entry) return null;
    this.history.past.push({ ...entry, doc: this.doc });
    this.doc = entry.doc;
    if (entry.mark) this.setStatus(entry.mark.id, entry.mark.after);
    this.coalesce = null;
    this.pruneSelection();
    return entry.label;
  }

  /** Applies every command or none, verifies, and records a single undo step. */
  runTurn(request: TurnRequest): Turn {
    const started = performance.now();
    const fork = structuredClone(this.doc);
    const ops: string[] = [];
    const inverse: Command[] = [];
    let failure: string | null = null;
    for (const command of request.commands) {
      if (!isSceneEdit(command)) {
        failure = "only scene edits can run inside a turn";
        break;
      }
      try {
        if (command.type === "SetTransform") {
          const object = fork.objects.find((o) => o.id === command.object);
          if (object && !object.locked && fixedOnSample(fork, object)) {
            throw new CommandError(`\`${object.name}\` ${NOT_DRAGGABLE}`);
          }
        }
        const applied = edit(fork, command);
        ops.push(applied.label);
        inverse.unshift(applied.inverse);
      } catch (error) {
        if (!(error instanceof CommandError)) throw error;
        failure = error.message;
        break;
      }
    }

    const report = verify(fork);
    const changes = diff(this.doc, fork);
    const changed = hashDocument(fork) !== hashDocument(this.doc);
    const status: TurnStatus = failure !== null || (changed && !report.passed) ? "rejected" : "applied";
    const summary = request.title ?? ops[0] ?? "No scene changes";
    const reply =
      failure !== null
        ? `Nothing was changed: ${failure}.`
        : status === "rejected"
          ? "Nothing was changed: the edit failed scene checks."
          : request.reply;
    const turn: Turn = {
      id: `turn_${this.turns.length + 1}`,
      thread: request.thread,
      branch: this.branchName,
      label: `Bot: ${summary}`,
      prompt: request.prompt,
      reply,
      status,
      ops,
      duration_ms: Math.round(performance.now() - started),
      provider: request.provider,
      verify_source: request.verify_source,
      verify: report,
      file: this.doc.main_script,
      added: changes.added,
      removed: changes.removed,
      diff: changes.lines,
      inverse,
      cost_usd: request.cost_usd ?? 0,
      ...(request.assets?.length && { assets: request.assets }),
      ...(request.memory && Object.keys(request.memory).length > 0 && { memory: request.memory }),
      ...(request.no_model && { no_model: request.no_model }),
      ...(request.thinking && { thinking: request.thinking }),
      ...(request.previews?.length && { previews: request.previews }),
      ...(request.unreviewed && { unreviewed: request.unreviewed }),
      ...(request.project_skills?.length && { project_skills: request.project_skills }),
    };
    if (status === "applied" && changed) {
      this.history.record(turn.label, this.doc, { id: turn.id, before: "undone", after: "applied" });
      this.doc = fork;
      this.coalesce = null;
      this.pruneSelection();
    }
    this.turns.push(turn);
    return structuredClone(turn);
  }

  verify(): VerifyReport {
    return verify(this.doc);
  }
}
