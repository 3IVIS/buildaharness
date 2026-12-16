import { z } from "zod";
import { BudgetMeter, withSideCallPolicy, meteredModel, beginNodeTrace, describeInput } from "@buildaharness/runtime";
import { zodToJsonSchema } from "zod-to-json-schema";
const slotMarker = (slot) => `{{${slot}}}`;
function renderPrompt(prompt, fragments = {}) {
  let out = "";
  let rest = prompt.text;
  for (; ; ) {
    let next;
    for (const slot of prompt.slots) {
      const at = rest.indexOf(slotMarker(slot));
      if (at >= 0 && (!next || at < next.at)) next = { at, slot };
    }
    if (!next) return out + rest;
    out += rest.slice(0, next.at) + (fragments[next.slot] ?? "");
    rest = rest.slice(next.at + slotMarker(next.slot).length);
  }
}
const PRECEDENCE = ["advisor", "user", "operator"];
function settingProblem(setting, value) {
  if (typeof value !== setting.type) return `must be a ${setting.type}`;
  if (setting.choices && !setting.choices.includes(value)) return `must be one of ${setting.choices.join(", ")}`;
  return void 0;
}
function resolveSettings(declared = {}, sources = {}) {
  const values = {};
  for (const [name, setting] of Object.entries(declared)) values[name] = setting.default;
  for (const owner of PRECEDENCE) {
    for (const [name, value] of Object.entries(sources[owner] ?? {})) {
      const setting = Object.prototype.hasOwnProperty.call(declared, name) ? declared[name] : void 0;
      if (!setting) throw new Error(`unknown setting "${name}"`);
      if (!setting.changedBy.includes(owner)) throw new Error(`setting "${name}" may not be changed by the ${owner}`);
      const problem = settingProblem(setting, value);
      if (problem) throw new Error(`setting "${name}" ${problem}`);
      values[name] = value;
    }
  }
  return values;
}
class NodeError extends Error {
  constructor(code2, node, detail) {
    super(`${node}: ${detail}`);
    this.code = code2;
    this.node = node;
    this.name = "NodeError";
  }
}
function describeZodError(error) {
  return error.issues.map((i) => `${i.path.join(".") || "(value)"}: ${i.message}`).join("; ");
}
function checkDeclaration(spec) {
  var _a;
  const fail = (detail) => {
    throw new Error(`node "${spec.id}": ${detail}`);
  };
  if (!spec.id) fail("id is empty");
  if (!Number.isInteger(spec.version) || spec.version < 1) fail("version must be a positive integer");
  if (!["closed", "open", "ask"].includes(spec.failure)) fail("failure must be stated: closed, open or ask");
  const failure = spec.failure;
  if (failure !== "closed" && typeof spec.fallback !== "function") fail(`failure "${failure}" needs a fallback`);
  if (spec.kind === "model") {
    if (!spec.ports.includes("model")) fail("a model node needs the model port");
    if (!Object.keys(spec.prompts ?? {}).length) fail("a model node declares its prompts");
    if (spec.effects.level !== "none") fail("a model node has no effects; make it a code node");
  }
  if (spec.answer) {
    const { system, user, output, maxTokens } = spec.answer;
    if (spec.kind !== "model") fail("only a model node declares how its answer is read");
    if (!((_a = spec.prompts) == null ? void 0 : _a[system])) fail(`answer names the prompt "${system}", which is not declared`);
    if (!(user in spec.input.shape)) fail(`answer names "${user}", which is not an input field`);
    if (Object.keys(spec.output.shape).join() !== output) fail(`answer must name the one output field`);
    if (!(maxTokens > 0)) fail("answer.maxTokens must be above zero");
    const { temperature } = spec.answer;
    if (temperature !== void 0 && !(temperature >= 0 && temperature <= 2)) fail("answer.temperature must be between 0 and 2");
  }
  if (spec.effects.level === "irreversible" && spec.approval !== "required") fail('irreversible effects need approval: "required"');
  if (spec.budget.modelCalls > 0 && !spec.ports.includes("model")) fail("a model call budget needs the model port");
  if (!(spec.budget.timeMs > 0)) fail("budget.timeMs must be above zero");
  for (const [name, prompt] of Object.entries(spec.prompts ?? {})) {
    for (const slot of prompt.slots) if (!prompt.text.includes(slotMarker(slot))) fail(`prompt "${name}" does not mark its slot "${slot}"`);
  }
  for (const [name, setting] of Object.entries(spec.settings ?? {})) {
    const problem = settingProblem(setting, setting.default);
    if (problem) fail(`the default of setting "${name}" ${problem}`);
    if (setting.floor && setting.changedBy.includes("advisor")) fail(`setting "${name}" is a floor, so the advisor may not change it`);
  }
  for (const field of Object.keys(spec.trust ?? {})) if (!(field in spec.input.shape)) fail(`trust names "${field}", which is not an input field`);
}
function unlessAborted(work, signal) {
  return new Promise((resolve, reject) => {
    const stop2 = () => reject(signal.reason);
    if (signal.aborted) return stop2();
    signal.addEventListener("abort", stop2, { once: true });
    work().then(resolve, reject).finally(() => signal.removeEventListener("abort", stop2));
  });
}
function defineNode(spec) {
  const declared = spec;
  checkDeclaration(declared);
  const ref = `${spec.id}@${spec.version}`;
  const configSchema = spec.config ?? z.object({});
  const parse = (schema, value, code2, what) => {
    const result2 = schema.safeParse(value);
    if (!result2.success) throw new NodeError(code2, ref, `${what} is not what the node declares (${describeZodError(result2.error)})`);
    return result2.data;
  };
  async function call(rawInput, env = {}) {
    var _a, _b, _c, _d, _e, _f, _g, _h, _i, _j, _k, _l;
    const input = parse(spec.input, rawInput, "input", "input");
    const config = parse(configSchema, env.config ?? {}, "config", "config");
    let settings;
    try {
      settings = resolveSettings(spec.settings, env.settings);
    } catch (error) {
      throw new NodeError("setting", ref, error.message);
    }
    const slots = new Set(Object.values(spec.prompts ?? {}).flatMap((p) => p.slots));
    for (const slot of Object.keys(env.fragments ?? {})) {
      if (!slots.has(slot)) throw new NodeError("setting", ref, `no prompt has a slot "${slot}"`);
    }
    const missing = spec.ports.filter((port2) => {
      var _a2;
      return ((_a2 = env.ports) == null ? void 0 : _a2[port2]) === void 0;
    });
    if (missing.length) throw new NodeError("port", ref, `needs port(s) ${missing.join(", ")}, which were not supplied`);
    (_a = env.signal) == null ? void 0 : _a.throwIfAborted();
    const request = { node: ref, input, effects: spec.effects };
    const decision = env.policy ? await env.policy(request) : "allow";
    (_b = env.signal) == null ? void 0 : _b.throwIfAborted();
    if (decision === "deny") throw new NodeError("approval", ref, "denied by policy");
    if (spec.approval === "required" || decision !== "allow") {
      (_c = env.budget) == null ? void 0 : _c.pause();
      let approved;
      try {
        const answer = async () => {
          var _a2;
          return (_a2 = env.approve) == null ? void 0 : _a2.call(env, request);
        };
        approved = await (env.signal ? unlessAborted(answer, env.signal) : answer());
      } finally {
        (_d = env.budget) == null ? void 0 : _d.resume();
      }
      if (approved !== true) throw new NodeError("approval", ref, env.approve ? "not approved" : "needs approval, and nothing here can give it");
      (_e = env.signal) == null ? void 0 : _e.throwIfAborted();
    }
    if (env.starting) {
      await env.starting();
      (_f = env.signal) == null ? void 0 : _f.throwIfAborted();
    }
    const controller = new AbortController();
    const stop2 = () => {
      var _a2;
      return controller.abort((_a2 = env.signal) == null ? void 0 : _a2.reason);
    };
    (_g = env.signal) == null ? void 0 : _g.addEventListener("abort", stop2, { once: true });
    const timer = setTimeout(() => controller.abort(new NodeError("timeout", ref, `took longer than its ${spec.budget.timeMs} ms`)), spec.budget.timeMs);
    const ports = Object.fromEntries(spec.ports.map((port2) => [port2, env.ports[port2]]));
    const withModel = ports;
    if (withModel.model) {
      const { modelCalls, tokens, hedgeAfterMs } = spec.budget;
      const used = (dimension, limit) => new NodeError("budget", ref, `its budget of ${limit} ${dimension === "tokens" ? "tokens" : "model call(s)"} is used up`);
      const meter = new BudgetMeter({ scope: ref, limits: { modelCalls, tokens }, parent: env.budget, error: used });
      const model = hedgeAfterMs === void 0 ? withModel.model : withSideCallPolicy(withModel.model, { hedgeAfterMs });
      withModel.model = meteredModel(model, meter, { signal: controller.signal });
    }
    const context = {
      config,
      settings,
      ports,
      signal: controller.signal,
      prompt: (name) => {
        var _a2;
        const prompt = (_a2 = spec.prompts) == null ? void 0 : _a2[name];
        if (!prompt) throw new Error(`${ref}: no prompt "${name}"`);
        return renderPrompt(prompt, env.fragments);
      },
      emit: (type, data) => {
        var _a2;
        if (!spec.events.includes(type)) throw new Error(`${ref}: does not declare "${type}" events`);
        (_a2 = env.emit) == null ? void 0 : _a2.call(env, { type, data });
      }
    };
    try {
      const raw = await unlessAborted(() => spec.run(input, context), controller.signal);
      return parse(spec.output, raw, "output", "output");
    } catch (error) {
      if (((_h = env.signal) == null ? void 0 : _h.aborted) || spec.failure === "closed") throw error;
      if (spec.failure === "ask" && await ((_i = env.ask) == null ? void 0 : _i.call(env, { node: ref, error })) !== true) throw error;
      (_j = env.signal) == null ? void 0 : _j.throwIfAborted();
      (_k = env.emit) == null ? void 0 : _k.call(env, { type: "trace", data: { node: ref, fallback: true, error: error instanceof Error ? error.message : String(error) } });
      return parse(spec.output, spec.fallback(input, error), "output", "fallback output");
    } finally {
      clearTimeout(timer);
      (_l = env.signal) == null ? void 0 : _l.removeEventListener("abort", stop2);
    }
  }
  return Object.assign(call, { spec: declared, ref });
}
const greet = defineNode({
  id: "example.greet",
  version: 1,
  description: "Greets someone by name.",
  kind: "code",
  input: z.object({ name: z.string() }),
  output: z.object({ message: z.string() }),
  config: z.object({ greeting: z.string().default("Hello") }),
  effects: { level: "none", network: [], storage: [] },
  approval: "none",
  failure: "closed",
  budget: { modelCalls: 0, timeMs: 1e3 },
  events: ["progress"],
  ports: [],
  support: { langgraph: "missing", crewai: "missing", mastra: "missing", microsoft_agent_framework: "missing" },
  async run({ name }, { config, emit }) {
    emit("progress", `greeting ${name}`);
    return { message: `${config.greeting}, ${name}!` };
  }
});
function createRegistry(nodes) {
  const byRef = /* @__PURE__ */ new Map();
  for (const node of nodes) {
    if (byRef.has(node.ref)) throw new Error(`node ${node.ref} is registered twice`);
    byRef.set(node.ref, node);
  }
  const list2 = [...byRef.values()].sort((a, b) => a.spec.id === b.spec.id ? a.spec.version - b.spec.version : a.spec.id < b.spec.id ? -1 : 1);
  return {
    get: (id, version) => byRef.get(`${id}@${version}`),
    versions: (id) => list2.filter((n) => n.spec.id === id).map((n) => n.spec.version),
    list: () => [...list2]
  };
}
function jsonSchemaOf(schema) {
  const { $schema: _, ...rest } = zodToJsonSchema(schema, { $refStrategy: "none" });
  return rest;
}
function buildManifest(registry2) {
  const nodes = registry2.list().map(({ spec }) => ({
    id: spec.id,
    version: spec.version,
    description: spec.description,
    kind: spec.kind,
    input: jsonSchemaOf(spec.input),
    output: jsonSchemaOf(spec.output),
    config: jsonSchemaOf(spec.config ?? z.object({})),
    effects: spec.effects,
    approval: spec.approval,
    failure: spec.failure,
    budget: spec.budget,
    events: spec.events,
    ports: spec.ports,
    prompts: spec.prompts ?? {},
    ...spec.answer ? { answer: spec.answer } : {},
    settings: spec.settings ?? {},
    trust: spec.trust ?? {},
    support: spec.support
  }));
  return { manifestVersion: 1, nodes };
}
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const withoutPrefix = (text2, prefixes) => {
  const prefix = prefixes.find((p) => text2.startsWith(p));
  return prefix ? text2.slice(prefix.length) : text2;
};
function typesOf(schema) {
  if (!schema) return void 0;
  if (typeof schema.type === "string") return [schema.type];
  if (Array.isArray(schema.type)) return schema.type;
  if (!schema.anyOf) return void 0;
  const options2 = schema.anyOf.map(typesOf);
  return options2.every(Boolean) ? [...new Set(options2.flatMap((o) => o))] : void 0;
}
function fits(source, target) {
  const from = typesOf(source);
  const to = typesOf(target);
  if (!from || !to) return true;
  return from.every((t) => to.includes(t) || t === "integer" && to.includes("number"));
}
const named = (schema) => {
  var _a;
  return ((_a = typesOf(schema)) == null ? void 0 : _a.join(" or ")) ?? "any";
};
function ancestors(edges) {
  const before = /* @__PURE__ */ new Map();
  const link = (from, to) => before.set(to, [...before.get(to) ?? [], from]);
  for (const edge of edges) {
    if (edge.type === "conditional") {
      for (const branch of edge.branches ?? []) link(edge.from, branch.to);
      link(edge.from, edge.default_target);
    } else link(edge.from, edge.to);
  }
  return (id) => {
    const seen = /* @__PURE__ */ new Set();
    const queue = [...before.get(id) ?? []];
    while (queue.length) {
      const next = queue.pop();
      if (seen.has(next)) continue;
      seen.add(next);
      queue.push(...before.get(next) ?? []);
    }
    return seen;
  };
}
function writes(node, output) {
  if (!isObject(node.output_map)) return [[node.id, "result", output]];
  return Object.entries(node.output_map).map(([source, target]) => {
    var _a, _b;
    const field = withoutPrefix(source, ["$.state.", "$.subgraph.", "$."]);
    const schema = field === "result" && !((_a = output.properties) == null ? void 0 : _a.result) ? output : (_b = output.properties) == null ? void 0 : _b[field.split(".")[0]];
    return [withoutPrefix(String(target), ["$.state.", "$."]), field, field.includes(".") ? void 0 : schema];
  });
}
function validateFlow(spec, registry2) {
  var _a, _b;
  if (!isObject(spec) || !Array.isArray(spec.nodes)) return ["the flow has no nodes"];
  const nodes = spec.nodes.filter(isObject);
  const problems = [];
  const declared = new Map(Object.entries(((_a = spec.state_schema) == null ? void 0 : _a.properties) ?? {}));
  const triggered = /* @__PURE__ */ new Map();
  for (const node of nodes.filter((n) => n.type === "input")) {
    for (const [key, schema] of Object.entries(((_b = node.output_schema) == null ? void 0 : _b.properties) ?? {})) triggered.set(key, schema);
  }
  const found2 = nodes.filter((n) => n.type === "registered_node").flatMap((node) => {
    const at = `node "${node.id}"`;
    if (typeof node.node_id !== "string" || !Number.isInteger(node.node_version)) {
      problems.push(`${at}: needs node_id (text) and node_version (whole number)`);
      return [];
    }
    const registered = registry2.get(node.node_id, node.node_version);
    if (!registered) {
      const versions = registry2.versions(node.node_id);
      const hint = versions.length ? `registered versions of it: ${versions.join(", ")}` : "no node of that id is registered";
      problems.push(`${at}: there is no node "${node.node_id}" version ${node.node_version} (${hint})`);
      return [];
    }
    for (const map of ["input_map", "output_map"]) {
      const value = node[map];
      if (value !== void 0 && !(isObject(value) && Object.values(value).every((v) => typeof v === "string"))) {
        problems.push(`${at}: ${map} must map names to text`);
        return [];
      }
    }
    const { spec: declaration } = registered;
    return [{ node, at, ref: registered.ref, declaration, input: jsonSchemaOf(declaration.input), output: jsonSchemaOf(declaration.output) }];
  });
  const before = ancestors(Array.isArray(spec.edges) ? spec.edges.filter(isObject) : []);
  const maps = nodes.filter((n) => n.type === "map_nodes");
  const knownAt = (id) => {
    const earlier = before(id);
    const written = /* @__PURE__ */ new Map();
    for (const other of found2) {
      if (!earlier.has(other.node.id) || other.node.id === id) continue;
      for (const [key, , schema] of writes(other.node, other.output)) written.set(key, schema);
    }
    for (const map of maps) if (earlier.has(map.id) && map.id !== id) written.set(map.output_key, { type: "array" });
    return { written, has: (key) => written.has(key) || declared.has(key) || triggered.has(key) };
  };
  for (const { node, at, ref, declaration, input, output } of found2) {
    const config = (declaration.config ?? z.object({})).safeParse(node.config ?? {});
    if (!config.success) problems.push(`${at}: config does not fit ${ref} (${describeZodError(config.error)})`);
    const { written, has: known } = knownAt(node.id);
    const fields = input.properties ?? {};
    const map = isObject(node.input_map) ? node.input_map : {};
    for (const field of input.required ?? []) {
      if (!(field in map)) problems.push(`${at}: ${ref} requires input "${field}", which input_map does not supply`);
    }
    for (const [field, expr] of Object.entries(map)) {
      if (!(field in fields)) {
        problems.push(`${at}: ${ref} has no input "${field}" (it takes: ${Object.keys(fields).join(", ") || "nothing"})`);
        continue;
      }
      if (typeof expr !== "string" || !(expr.startsWith("$.state.") || expr.startsWith("$."))) {
        problems.push(`${at}: input "${field}" must be a state reference such as $.state.name; constants belong in config`);
        continue;
      }
      const [key, ...rest] = withoutPrefix(expr, ["$.state.", "$."]).split(".");
      if (!known(key)) {
        problems.push(`${at}: input "${field}" reads ${expr}, but "${key}" is not in state_schema, not an input of the flow and not written by an earlier node`);
        continue;
      }
      const source = written.get(key) ?? declared.get(key) ?? triggered.get(key);
      if (!rest.length && !fits(source, fields[field])) {
        problems.push(`${at}: input "${field}" of ${ref} takes ${named(fields[field])}, but ${expr} holds ${named(source)}`);
      }
    }
    const results = output.properties ?? {};
    for (const [key, field, schema] of writes(node, output)) {
      if (field !== "result" && !(field.split(".")[0] in results)) {
        problems.push(`${at}: ${ref} has no output "${field}" (it gives: ${Object.keys(results).join(", ") || "nothing"})`);
      } else if (!fits(schema, declared.get(key))) {
        problems.push(`${at}: writes ${named(schema)} to "${key}", which state_schema declares as ${named(declared.get(key))}`);
      }
    }
  }
  for (const map of maps) problems.push(...mapProblems(map, registry2, knownAt(map.id).has, declared.get(map.output_key)));
  return problems;
}
function mapProblems(map, registry2, known, target) {
  const problems = [];
  const at = `node "${map.id}"`;
  const stateKey = (expr) => withoutPrefix(expr, ["$.state.", "$."]).split(".")[0];
  if (typeof map.over !== "string" || !map.over.startsWith("$.") || !known(stateKey(map.over))) {
    problems.push(`${at}: over must be a state reference to a list that is known there`);
  }
  if (typeof map.output_key !== "string" || !map.output_key) problems.push(`${at}: needs an output_key`);
  else if (!fits({ type: "array" }, target)) problems.push(`${at}: writes a list to "${map.output_key}", which state_schema declares as ${named(target)}`);
  if (!Array.isArray(map.steps) || !map.steps.length || !map.steps.every(isObject)) return [...problems, `${at}: needs at least one step`];
  const done = /* @__PURE__ */ new Map();
  for (const step of map.steps) {
    const here = `node "${map.id}/${step.id}"`;
    const registered = typeof step.node_id === "string" ? registry2.get(step.node_id, step.node_version) : void 0;
    if (typeof step.id !== "string" || !step.id || step.id.includes(".") || done.has(step.id)) {
      problems.push(`${here}: each step needs an id of its own, without dots`);
      continue;
    }
    if (!registered) {
      problems.push(`${here}: there is no node "${step.node_id}" version ${step.node_version}`);
      continue;
    }
    const input = jsonSchemaOf(registered.spec.input);
    const fields = input.properties ?? {};
    const config = (registered.spec.config ?? z.object({})).safeParse(step.config ?? {});
    if (!config.success) problems.push(`${here}: config does not fit ${registered.ref} (${describeZodError(config.error)})`);
    const wiring = isObject(step.input_map) ? step.input_map : {};
    for (const field of input.required ?? []) if (!(field in wiring)) problems.push(`${here}: ${registered.ref} requires input "${field}", which input_map does not supply`);
    for (const [field, expr] of Object.entries(wiring)) {
      if (!(field in fields)) {
        problems.push(`${here}: ${registered.ref} has no input "${field}"`);
        continue;
      }
      if (typeof expr !== "string" || !expr.startsWith("$.")) {
        problems.push(`${here}: input "${field}" must be a reference ($.item…, $.steps.<id>… or $.state.<key>)`);
      } else if (expr.startsWith("$.steps.")) {
        const [, , id, ...path] = expr.split(".");
        const source = done.get(id ?? "");
        if (!source) problems.push(`${here}: input "${field}" reads ${expr}, but "${id}" is not an earlier step`);
        else if (path.length === 1 && !(path[0] in (source.properties ?? {}))) problems.push(`${here}: input "${field}" reads ${expr}, which that step does not give`);
      } else if (expr !== "$.item" && !expr.startsWith("$.item.") && !known(stateKey(expr))) {
        problems.push(`${here}: input "${field}" reads ${expr}, which is not known there`);
      }
    }
    done.set(step.id, jsonSchemaOf(registered.spec.output));
  }
  return problems;
}
function createNodeHost(registry2, options2 = {}) {
  const approvalRequired = (id) => registry2.versions(id).some((v) => registry2.get(id, v).spec.approval === "required");
  return {
    reportsPhases: true,
    describe(nodeId, version) {
      const node = registry2.get(nodeId, version);
      if (!node) return void 0;
      const { description: _, support: __, ...declaration } = buildManifest(createRegistry([node])).nodes[0];
      return { fingerprint: JSON.stringify(declaration), rerunSafe: declaration.effects.level === "none" || declaration.effects.level === "read" };
    },
    check(spec) {
      const problems = validateFlow(spec, registry2);
      const nodes = spec.nodes ?? [];
      const uses = nodes.flatMap(
        (node) => node.type === "registered_node" ? [{ at: node.id, ...node }] : node.type === "map_nodes" ? (node.steps ?? []).map((step) => ({ ...step, at: `${node.id}/${step.id}` })) : []
      );
      for (const use of uses) {
        const registered = registry2.get(use.node_id, use.node_version);
        const missing = (registered == null ? void 0 : registered.spec.ports.filter((port2) => {
          var _a;
          return ((_a = options2.ports) == null ? void 0 : _a[port2]) === void 0;
        })) ?? [];
        if (missing.length) problems.push(`node "${use.at}": ${registered.ref} needs port(s) ${missing.join(", ")}, which this run does not supply`);
      }
      return problems;
    },
    async run({ nodeId, version, input, config, signal, emit, onPhase, budget }) {
      var _a, _b;
      const node = registry2.get(nodeId, version);
      if (!node) throw new Error(`there is no node "${nodeId}" version ${version}`);
      return node(input, {
        ports: options2.ports,
        approve: options2.approve && (async (request) => {
          await (onPhase == null ? void 0 : onPhase("awaiting_approval"));
          return options2.approve(request);
        }),
        starting: onPhase && (() => onPhase("running")),
        ask: options2.ask,
        policy: async (request) => {
          const decision = options2.policy ? await options2.policy(request) : "allow";
          return decision === "allow" && approvalRequired(nodeId) ? "require_approval" : decision;
        },
        settings: (_a = options2.settings) == null ? void 0 : _a[nodeId],
        fragments: (_b = options2.fragments) == null ? void 0 : _b[nodeId],
        config,
        signal,
        emit,
        budget
      });
    }
  };
}
const ANY = ["string", "number", "integer", "boolean", "array", "object", "null"];
const stateField = (schema) => ({ type: (schema == null ? void 0 : schema.type) ?? ANY });
class FlowBuilder {
  constructor(id, input, steps = []) {
    this.id = id;
    this.input = input;
    this.steps = steps;
  }
  step(id, node, wiring) {
    if (id === "input" || id === "output" || this.steps.some((s) => s.id === id)) throw new Error(`flow "${this.id}": step id "${id}" is taken`);
    const step = {
      id,
      node,
      input: wiring.input,
      output: wiring.output,
      config: wiring.config
    };
    return new FlowBuilder(this.id, this.input, [...this.steps, step]);
  }
  /** The FlowSpec JSON. Throws if the wiring does not fit the nodes' schemas (for what the types cannot see). */
  build() {
    var _a;
    const input = jsonSchemaOf(this.input);
    const properties = {};
    for (const [key, schema] of Object.entries(input.properties ?? {})) properties[key] = stateField(schema);
    for (const step of this.steps) {
      const output = jsonSchemaOf(step.node.spec.output);
      for (const [field, key] of Object.entries(step.output)) properties[key] = stateField((_a = output.properties) == null ? void 0 : _a[field]);
    }
    const ids = ["input", ...this.steps.map((s) => s.id), "output"];
    const spec = {
      spec_version: "1.0.0",
      id: this.id,
      state_schema: { type: "object", properties },
      nodes: [
        { id: "input", type: "input", output_schema: input },
        ...this.steps.map((s) => ({
          id: s.id,
          type: "registered_node",
          node_id: s.node.spec.id,
          node_version: s.node.spec.version,
          ...s.config ? { config: s.config } : {},
          input_map: Object.fromEntries(Object.entries(s.input).map(([field, key]) => [field, `$.state.${key}`])),
          output_map: s.output
        })),
        { id: "output", type: "output" }
      ],
      edges: ids.slice(1).map((to, i) => ({ type: "direct", from: ids[i], to }))
    };
    const problems = validateFlow(spec, createRegistry([...new Map(this.steps.map((s) => [s.node.ref, s.node])).values()]));
    if (problems.length) throw new Error(`Flow "${this.id}" is mis-wired:
- ${problems.join("\n- ")}`);
    return spec;
  }
}
function flowBuilder(id, input) {
  return new FlowBuilder(id, input);
}
async function runTraced(node, input, env, sink) {
  var _a;
  const trace = beginNodeTrace({
    nodeId: node.spec.id,
    nodeType: "registered_node",
    node: node.ref,
    // an input the node would refuse is still traced, with nothing to describe
    inputs: input !== null && typeof input === "object" ? Object.entries(input).map(([name, value]) => describeInput(name, value)) : []
  });
  const budget = new BudgetMeter({ scope: node.ref, parent: env.budget, onCall: trace.onCall });
  try {
    const output = await node(input, {
      ...env,
      budget,
      emit: (event) => {
        var _a2;
        trace.event(event);
        (_a2 = env.emit) == null ? void 0 : _a2.call(env, event);
      }
    });
    trace.finish(sink);
    return output;
  } catch (error) {
    trace.finish(sink, { error, aborted: (_a = env.signal) == null ? void 0 : _a.aborted });
    throw error;
  }
}
const str = { type: "string" };
const num = { type: "number" };
const bool = { type: "boolean" };
const anything = {};
const oneOf = (...values) => ({ type: "string", enum: values });
const list = (items) => ({ type: "array", items });
const obj = (properties = {}, required = []) => ({
  type: "object",
  properties,
  ...required.length ? { required } : {}
});
const code = (name, description, type) => ({ name, description, required: true, ...type ? { type } : {} });
const optional = (name, description, type) => ({ ...code(name, description, type), required: false });
const port = (name, type, description, extra = {}) => ({ name, type, description, required: true, ...extra });
const NO_EFFECTS = { level: "none", network: [], storage: [] };
const effects = (level, storage = [], network = []) => ({ level, network, storage });
const UNSUPPORTED = {
  langgraph: "missing",
  crewai: "missing",
  mastra: "missing",
  microsoft_agent_framework: "missing"
};
const EXPORT_CASES = { langgraph: "adapter/tests/test_export_app_design.py", crewai: "adapter/tests/test_export_app_design.py", mastra: "adapter/tests/test_export_app_design_mastra.py", microsoft_agent_framework: "adapter/tests/test_export_app_design.py" };
const exported = () => ({
  support: { ...UNSUPPORTED, langgraph: "partial", crewai: "partial", mastra: "partial", microsoft_agent_framework: "partial" },
  supportCases: { ...EXPORT_CASES }
});
const part = (p) => ({
  version: 1,
  ports: [],
  modelCalls: "0",
  effects: NO_EFFECTS,
  approval: "none",
  support: { ...UNSUPPORTED },
  ...p
});
const README = "packages/runtime/src/parts/README.md";
const note = (heading) => ({ file: README, heading });
const NODE_NOTE = { file: "packages/app-node/README.md" };
const RUNTIME = "@buildaharness/runtime";
const WEB = "@buildaharness/runtime/web";
const APP_NODE = "@buildaharness/app-node";
const never = (description = "No failure of its own.") => ({ behaviour: "never", description, statuses: [], throws: [] });
const closed = (description, throws = [], statuses2 = []) => ({ behaviour: "closed", description, statuses: statuses2, throws });
const reports = (description, statuses2, throws = []) => ({ behaviour: "reports", description, statuses: statuses2, throws });
const check$1 = obj({ label: str, ok: bool, detail: str, warn: bool }, ["label", "ok"]);
const status$2 = oneOf("pass", "warn", "fail");
const assemblyParts = [
  part({
    id: "parts.app_assembly",
    description: "The generic half of assembling an app: the options it is created with come from a base the surface always passes, plus options added only when the surface's feature preset has the feature on, with undefined keys left out so the app's own defaults apply. Also the names an app derives from its identity (data folder, storage keys, variable names, earlier names) and the loading of prompt files by name. The option, config and platform types are the app's.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["defineAssembly", "omitUndefined", "appNames", "loadPrompts", "PromptMissingError"], types: ["FeatureFlags", "AssemblyGate", "AssemblySpec", "AppNames", "PromptRefs"] },
    operations: [
      { export: "defineAssembly", description: "The assembler of an app: (config, platform) to options.", input: obj(), code: [code("base", "Options every surface passes: (config, platform) to a partial options object."), optional("gates", "Each {feature, apply(config, platform)}: added in order when platform.features[feature] is on.", "AssemblyGate")] },
      { export: "omitUndefined", description: "The object without keys whose value is undefined (false, 0 and null stay).", input: obj({ value: anything }, ["value"]), code: [], output: anything },
      { export: "appNames", description: "Names from an identity: data folder, earlier data folder, storage namespace and keys (current first, then earlier), environment variable names.", input: obj({ identity: anything }, ["identity"]), code: [], output: obj({ dataDirName: str, legacyDataDirName: str, storageNamespace: str, legacyStorageNamespace: str }, ["dataDirName", "storageNamespace"]), returns: "AppNames" },
      { export: "loadPrompts", description: "Reads each prompt file the app refers to by name; names the first that is missing.", input: obj({ refs: anything }, ["refs"]), code: [code("readText", "Reads a file; undefined when absent.")], output: anything }
    ],
    ports: [],
    effects: effects("none"),
    approval: "none",
    failure: reports("loadPrompts throws PromptMissingError naming the prompt and file. defineAssembly passes a thrown error from base or a gate on.", [], ["PromptMissingError", "Error"]),
    limits: "It joins what it is given; which options exist and what a feature adds are the app's. Environment pins are the settings table's, not this part's.",
    docs: note("App assembly and names")
  }),
  part({
    id: "parts.sample_mode",
    description: "Sample mode: the app runs on invented data with no network and no model. A model client that refuses every call with the app's sample message, the answer a chat message gets, whether a backend name is the sample's, and the choice between sample, live and unavailable data.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["createSampleMode", "chooseDataSource"], types: ["SampleMode", "DataSource"] },
    operations: [
      { export: "createSampleMode", description: "The sample mode of an app.", input: obj({ backend: str, message: str }, ["backend", "message"]), code: [], returns: "SampleMode" },
      { export: "createSampleMode", method: "answer", description: "The reply a chat message gets at once: the message with a full stop.", input: obj(), code: [], output: obj({ reply: str, model: str }, ["reply", "model"]) },
      { export: "createSampleMode", method: "isSample", description: "Whether a backend name is the sample's.", input: obj({ backend: str }), code: [], output: bool },
      { export: "createSampleMode", method: "llm", description: "A model client that throws the message on every call.", input: obj(), code: [], returns: "ILLMClient" },
      { export: "chooseDataSource", description: "sample when asked for; else live when there is one; else sample if the app falls back, else unavailable.", input: obj({ sample: bool, liveAvailable: bool, fallbackToSample: bool }, ["liveAvailable"]), code: [], output: oneOf("sample", "live", "unavailable") }
    ],
    ports: [],
    effects: effects("none"),
    approval: "none",
    failure: reports("The client's calls throw an Error with the sample message by design.", [], ["Error"]),
    limits: "The sample data and the sample text are the app's.",
    docs: note("Sample mode")
  }),
  part({
    id: "parts.connection_sharing",
    description: "Two screens of one app served from the same origin (a chat and a writer) keep their model connections apart. This copies a connection from one to the other once, so a person who set up one is not asked again: the chat page's settings (provider, key or model proxy with its token, page-reading proxy, search key, repository token) into the other screen's own connection, and back. A page that already has its own connection is never touched; a copy is made once (a marker records it, also when the other screen was cleared on purpose). The storage is a key-value port that may throw; nothing here throws into the caller.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["createConnectionSharing"], types: ["ConnectionSharing", "ConnectionSharingOptions", "KeyValuePort"] },
    operations: [
      { export: "createConnectionSharing", description: "Sharing over a key-value port, the keys of the chat side, the other side and the marker, and the providers a direct connection may have.", input: obj({ chatKey: str, otherKey: str, seededKey: str, providers: list(str) }, ["chatKey", "otherKey", "seededKey", "providers"]), code: [code("store", "The key-value port: getItem and setItem (the browser's localStorage fits).", "KeyValuePort")], returns: "ConnectionSharing" },
      { export: "createConnectionSharing", method: "connectionFromChat", description: "The connection in a chat page's saved settings, in the other screen's shape; none without a usable key (a proxy needs its address).", input: obj({ chat: anything }), code: [], output: anything },
      { export: "createConnectionSharing", method: "connectionFromChatOnce", description: "The other screen's first start: a copy of the chat page's connection, once.", input: obj(), code: [], output: anything },
      { export: "createConnectionSharing", method: "seedChatFromOther", description: "The chat page's first start: a copy of the other screen's connection, only when the chat page has none of its own.", input: obj(), code: [], output: anything }
    ],
    ports: [],
    effects: effects("none"),
    approval: "none",
    failure: reports("A store that throws reads as nothing found and writes nothing; no error reaches the caller.", [], []),
    limits: "The keys, the providers and the shape of the chat side are the app's. The part copies a connection; where it is entered and cleared is the screens'.",
    docs: note("Connection sharing")
  }),
  part({
    id: "parts.ui_prefs",
    description: "Small helpers every screen of an app needs: a remembered on/off preference, an id remembered for the device (made and kept the first time), a fresh id, whether the person has ever chosen how to reach a model (nothing persisted, nothing pinned by a build value), and whole seconds as m:ss. The store is a key-value port that may throw; none of these throw.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["readFlagPref", "writeFlagPref", "rememberedId", "newId", "isFirstRun", "formatElapsed"] },
    operations: [
      { export: "readFlagPref", description: "A remembered preference: on only when stored as 1.", input: obj({ key: str }, ["key"]), code: [code("store", "The key-value port.", "KeyValuePort")], output: bool },
      { export: "writeFlagPref", description: "Remember a preference as 1 or 0.", input: obj({ key: str, value: bool }, ["key", "value"]), code: [code("store", "The key-value port.", "KeyValuePort")], output: anything },
      { export: "rememberedId", description: "The id kept under a key, made and kept the first time.", input: obj({ key: str }, ["key"]), code: [code("store", "The key-value port.", "KeyValuePort"), optional("make", "Makes an id; default a UUID.")], output: str },
      { export: "newId", description: "A fresh id.", input: obj(), code: [], output: str },
      { export: "isFirstRun", description: "True when none of the chosen keys is persisted and none of the pinned keys is pinned.", input: obj({ persisted: anything, pinned: anything, chosenKeys: list(str), pinnedKeys: list(str) }, ["persisted", "pinned", "chosenKeys", "pinnedKeys"]), code: [], output: bool },
      { export: "formatElapsed", description: "Whole seconds as m:ss.", input: obj({ seconds: num }, ["seconds"]), code: [], output: str }
    ],
    ports: [],
    effects: effects("none"),
    approval: "none",
    failure: reports("A store that throws reads as off or as no saved value, and writes nothing.", [], []),
    limits: "Which keys a screen uses, and what counts as chosen, are the app's.",
    docs: note("UI preferences")
  }),
  part({
    id: "parts.doctor",
    description: "The doctor: a list of checks run in order over ports, each giving pass, warn or fail with a label and a reason, and the plain-text report. Ready checks: an HTTP health endpoint, a command that must run, a folder that must exist, a folder that must be writable. A check that throws becomes a failure.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["runDoctor", "formatDoctorReport", "summarizeDoctor", "doctorStatus", "checkHttpHealth", "checkCommand", "checkDirectoryExists", "checkDirectoryWritable"], types: ["DoctorCheck", "DoctorStatus", "DoctorItem", "HttpHealthOptions", "CommandProbe", "PathKind", "WritableBackend"] },
    operations: [
      { export: "runDoctor", description: "Run the items in order and flatten their results; a throw becomes a failure named by the item.", input: obj({ items: list(obj({ label: str }, ["label"])) }), code: [code("items", "DoctorItem list: {label, run}.", "DoctorItem")], output: list(check$1), returns: "DoctorCheck" },
      { export: "formatDoctorReport", description: "One line per check: a tick, a cross with the reason, or a mark for a warning.", input: obj({ checks: list(check$1) }, ["checks"]), code: [], output: str },
      { export: "summarizeDoctor", description: "How many passed, warned and failed, and whether nothing failed.", input: obj({ checks: list(check$1) }, ["checks"]), code: [], output: obj({ pass: num, warn: num, fail: num, ok: bool }, ["pass", "warn", "fail", "ok"]) },
      { export: "doctorStatus", description: "pass, warn or fail for one check.", input: obj({ check: check$1 }, ["check"]), code: [], output: status$2 },
      { export: "checkHttpHealth", description: 'GET the address plus /health, hard-timed; healthy when the body says {status: "ok"}.', input: obj({ url: str, display: str, timeoutMs: num, path: str, name: str }, ["url"]), code: [code("fetch", "The fetch to use.", "fetch")], output: check$1, returns: "DoctorCheck" },
      { export: "checkCommand", description: "A command that must run: ok, exited with a code, not found or timed out, as the probe reports.", input: obj({ label: str }, ["label"]), code: [code("probe", "Runs the command with its own timeout and kill: () => CommandProbe.", "CommandProbe")], output: check$1, returns: "DoctorCheck" },
      { export: "checkDirectoryExists", description: "A folder that must exist.", input: obj({ label: str }, ["label"]), code: [code("kindOf", "Says directory, other or missing.", "PathKind")], output: check$1, returns: "DoctorCheck" },
      { export: "checkDirectoryWritable", description: "A folder that must be writable: writes and removes a probe file.", input: obj({ label: str, dir: str }, ["label", "dir"]), code: [code("backend", "mkdir, write and remove (FsBackend).", "WritableBackend"), code("join", "The platform's path join.")], output: check$1, returns: "DoctorCheck" }
    ],
    ports: [port("backend", "FsBackend", "The files, for the writable check.", { nodePort: "files", required: false })],
    effects: effects("reversible", ["a probe file written and removed in the checked folder"], ["one GET to the checked address"]),
    approval: "none",
    failure: never("Every check returns a result; failures are results, not throws. runDoctor turns a throw from an item into a failure."),
    limits: "The probes (spawn a process, stat a path) are the platform's; the part only judges what they report.",
    docs: note("Doctor")
  }),
  part({
    id: "parts.log_redaction",
    description: "Redaction of secrets in text that is logged or shown. URL credentials and query values are masked; the app adds its own patterns as data (a regular expression and what replaces it, optionally only a named group).",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["redactUrlCredentials", "createRedactor", "MASK"], types: ["RedactionPattern", "Redactor"] },
    operations: [
      { export: "redactUrlCredentials", description: "A URL with user:password and every query value masked; text that is not a URL, or has nothing to hide, comes back unchanged.", input: obj({ text: str }, ["text"]), code: [], output: str },
      { export: "createRedactor", description: "A redactor over patterns, masking URL credentials in URL-shaped words first (unless turned off).", input: obj({ patterns: list(obj({ name: str, replacement: str }, ["name"])), urls: bool }), code: [code("patterns", "RedactionPattern list: {name, pattern, replacement?}.", "RedactionPattern")], returns: "Redactor" },
      { export: "createRedactor", method: "line", description: "The text with secrets masked.", input: obj({ text: str }, ["text"]), code: [], output: str },
      { export: "createRedactor", method: "matched", description: "The names of the patterns that match the text.", input: obj({ text: str }, ["text"]), code: [], output: list(str) }
    ],
    ports: [],
    effects: effects("none"),
    approval: "none",
    failure: never("Pure text functions; an invalid pattern fails where the app builds it."),
    limits: "It finds what the patterns describe. A secret that no pattern describes is not found.",
    docs: note("Log redaction")
  })
];
const shown = obj({ summary: str, details: str, items: list(obj({ id: str, label: str })), warnings: list(str), reversible: bool }, ["summary", "reversible"]);
const pending = obj({ id: str, kind: str, payload: anything, basis: anything, shown, fingerprint: str, stagedAt: str, origin: oneOf("user", "untrusted") }, ["id", "kind", "fingerprint", "shown"]);
const applied = obj({ status: oneOf("applied", "refused", "not_applied", "outcome_unknown"), result: anything, next: pending, reason: oneOf("unknown", "in_progress", "changed", "invalid"), current: pending, error: str }, ["status"]);
const conflicts = list(obj({ id: str, reason: oneOf("changed_since", "not_found", "failed") }));
const refused = oneOf("not_found", "already_undone", "in_progress", "unsettled");
const changeResult = obj({ status: oneOf("applied", "partial", "nothing", "needs_confirmation", "over_ceiling", "failed"), record: obj(), failed: list(obj({ id: str, reason: str })), error: str }, ["status"]);
const logRecord = obj({ actionId: str, kind: str, label: str, at: str, status: str, entries: list(obj()), notUndoable: list(obj({ id: str, reason: str })) });
const entries$1 = list(obj({ id: str, before: anything, after: anything }));
const idArg$2 = obj({ id: str }, ["id"]);
const actionArg = obj({ actionId: str }, ["actionId"]);
const changeParts = [
  part({
    id: "parts.approval",
    description: "Approval bound to what was shown: an action is staged and previewed, and applied only against the fingerprint of that preview.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["createApprovals", "memoryStore", "fileStore", "chatPendingCodec", "NotAppliedError", "MAYBE_APPLIED_WARNING"], types: ["Shown", "Pending", "ActionKind", "ApplyContext", "PendingStore", "ApproveResult", "Approvals", "FileStoreOptions", "ChatPendingCodecOptions"] },
    operations: [
      { export: "createApprovals", description: "The approvals of an app.", input: obj(), code: [code("kinds", "The kinds of action, by name (each an ActionKind)."), code("store", "Where pending actions are kept.", "PendingStore"), optional("now", "Clock."), optional("newId", "Id maker.")], returns: "Approvals" },
      { export: "createApprovals", method: "stage", description: "Preview and keep an action. No effects.", input: obj({ kind: str, payload: anything, origin: oneOf("user", "untrusted") }, ["kind", "payload"]), code: [], output: pending, returns: "Pending" },
      { export: "createApprovals", method: "approve", description: "Apply exactly what was shown.", input: obj({ id: str, fingerprint: str, items: list(str) }, ["id", "fingerprint"]), code: [optional("signal", "Stop.")], output: applied, returns: "ApproveResult" },
      { export: "createApprovals", method: "reject", description: "Drop a pending action.", input: idArg$2, code: [], output: bool },
      { export: "createApprovals", method: "get", description: "One pending action, previewed afresh.", input: idArg$2, code: [], output: pending },
      { export: "createApprovals", method: "list", description: "All pending actions.", input: obj(), code: [], output: list(pending) },
      { export: "createApprovals", method: "sweep", description: "Drop old pending actions.", input: obj({ maxAgeMs: num }, ["maxAgeMs"]), code: [], output: list(str) },
      { export: "createApprovals", method: "recover", description: "Make an abandoned claimed action approvable again.", input: idArg$2, code: [], output: pending },
      { export: "memoryStore", description: "Pending actions in memory.", input: obj(), code: [], returns: "PendingStore" },
      { export: "fileStore", description: "Pending actions as files. With decode and encode it reads and writes an older app's record shape; claim 'in_place' keeps `<id>.json` and holds the claim in this process (default: a `.claimed` rename).", input: obj({ dir: str, claim: oneOf("rename", "in_place") }, ["dir"]), code: [code("fs", "Files.", "FsBackend"), optional("decode", "Reads records of another shape."), optional("encode", "Writes records in that shape.")], returns: "PendingStore" },
      { export: "chatPendingCodec", description: "The decode and encode pair for Chat's `.pending-actions` records, byte for byte. Not yet used by an app.", input: obj({ formatVersion: num }), code: [], output: obj() }
    ],
    ports: [
      port("store", "PendingStore", "Keeps pending actions."),
      port("fs", "FsBackend", "For fileStore.", { required: false, nodePort: "files" })
    ],
    effects: effects("irreversible", ["pending actions; whatever the approved kind changes"]),
    approval: "built_in",
    failure: reports("approve reports what happened; stage throws on an unknown kind or a bad payload. After outcome_unknown only a new approval runs it again.", ["refused", "unknown", "in_progress", "changed", "invalid", "not_applied", "outcome_unknown"], ["Error"]),
    limits: "The effects are those of the kinds given, which are functions: a design needs a named kind. approve must never be offered to a model as a tool.",
    docs: note("Approval bound to what was shown")
  }),
  part({
    id: "parts.approval_kinds",
    description: "Ready kinds of action for approval: write a file in a workspace, run a shell command in it.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["fileWriteKind", "shellKind", "trustedByConversation", "trustedByConversationKind", "trustedStamp", "TRUSTED_BY_CONVERSATION", "TRUSTED_BASIS", "TRUSTED_SHOWN"], types: ["FileWritePayload", "FileWriteResult", "ShellPayload", "ShellExecutionResult"] },
    operations: [
      { export: "fileWriteKind", description: "The kind that writes a text file; payload {path, content}.", input: obj({ root: str }, ["root"]), code: [code("fs", "Files.", "FsBackend"), optional("details", "The preview text."), optional("write", "How the write is done.")], returns: "ActionKind" },
      { export: "shellKind", description: "The kind that runs a command; payload {command, cwd}.", input: obj({ root: str, reversible: bool }, ["root"]), code: [code("fs", "Files.", "FsBackend"), code("execute", "The shell executor.")], returns: "ActionKind" },
      { export: "trustedByConversation", description: "Marks an existing kind as approved by id after a yes in the conversation: a legacy record (no stored fingerprint) of it is approved with the fingerprint computed over its stored payload. The kind keeps its own preview and apply.", input: obj(), code: [code("kind", "The ActionKind to mark.", "ActionKind")], returns: "ActionKind" },
      { export: "trustedByConversationKind", description: "A kind approved by id after a yes in the conversation: the preview holds no state, so the fingerprint is a hash over the stored payload and the shared approve works unchanged. A record decoded from a shape with no fingerprint (legacy) is never approved.", input: obj(), code: [code("parse", "Returns the payload from a stored record, or throws."), code("apply", "Does the work: (payload, ctx) => result."), optional("lockKey", "Actions with the same key run one at a time.")], returns: "ActionKind" },
      { export: "trustedStamp", description: "Returns a promise of {basis, shown, fingerprint}: what a record staged under trusted_by_conversation stores beside its payload (format version 2).", input: obj({ kind: str, payload: anything }, ["kind", "payload"]), code: [optional("opts", "origin and unknownOutcomes, when set.")], returns: "Shown" }
    ],
    ports: [
      port("fs", "FsBackend", "The workspace files.", { nodePort: "files" }),
      port("execute", void 0, "The shell: (command, cwd, signal) => ShellExecutionResult, for shellKind. Nodes have no shell port.", { required: false })
    ],
    effects: effects("irreversible", ["files in the workspace; whatever a command changes"], ["whatever a command reaches"]),
    approval: "caller",
    failure: closed("apply throws NotAppliedError when nothing happened; any other throw means it may have. A non-zero exit is a result.", ["NotAppliedError", "PathOutsideWorkspaceError"]),
    limits: "The factories do nothing; the effects happen when the kind is applied. Use them only through parts.approval.",
    docs: note("Approval bound to what was shown")
  }),
  part({
    id: "parts.write_preview",
    description: "What a person is shown before a file write is approved: the lines that change, numbered and signed, with three lines of context, or the first lines of a new file.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["formatWriteDiff", "previewContent", "renderDiffEntries", "DIFF_INDENT"], types: ["DiffEntry"] },
    operations: [
      { export: "formatWriteDiff", description: "The preview of a write against the text it replaces (undefined: nothing to diff, so the new text is previewed).", input: obj({ oldContent: str, newContent: str, maxLines: num }, ["newContent"]), code: [], output: str },
      { export: "previewContent", description: "The first lines of a text, with a mark where the rest was cut.", input: obj({ content: str, maxLines: num }, ["content"]), code: [], output: str },
      { export: "renderDiffEntries", description: `The same preview from the changed and context lines a diff engine of the app found (line number, sign, text): for an app that must keep its engine's choice among equal diffs. No entries is "(no changes)".`, input: obj({ entries: list(obj({ lineNumber: num, sign: str, content: str }, ["lineNumber", "sign", "content"])), maxLines: num }, ["entries"]), code: [], output: str }
    ],
    ports: [],
    effects: effects("none", []),
    failure: closed("Pure: it never throws for text. Lines are compared whole, with their end of line, so a lost final newline shows as a changed line.", []),
    limits: "A line-by-line comparison; a block that moved shows as removed and added. At most 20 lines are shown by default."
  }),
  part({
    id: "parts.workspace_path",
    description: "Keeps a path inside a workspace folder, as text and after following links.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["resolveInWorkspace", "assertRealPathInWorkspace", "PathOutsideWorkspaceError", "workspaceRelative"] },
    operations: [
      { export: "workspaceRelative", description: "A path in one comparable form: relative to the root, no leading ./ or /.", input: obj({ workspaceRoot: str, requestedPath: str }, ["workspaceRoot", "requestedPath"]), code: [], output: str },
      { export: "resolveInWorkspace", description: "Resolve against the root.", input: obj({ workspaceRoot: str, requestedPath: str }, ["workspaceRoot", "requestedPath"]), code: [], output: str },
      { export: "assertRealPathInWorkspace", description: "Check where links lead.", input: obj({ workspaceRoot: str, resolvedPath: str }, ["workspaceRoot", "resolvedPath"]), code: [code("backend", "Files.", "FsBackend")] }
    ],
    ports: [port("backend", "FsBackend", "For the link check.", { required: false, nodePort: "files" })],
    effects: effects("read", ["file system paths"]),
    failure: closed("Throws on a path outside the root or one that cannot be followed. The link check does nothing on a backend without realpath.", ["PathOutsideWorkspaceError"])
  }),
  part({
    id: "parts.change_log",
    description: "Makes a change, logs it first, and undoes it. Undo never overwrites an item that changed since.",
    kind: "code",
    role: "step",
    implementation: { import: RUNTIME, exports: ["createChangeLog", "adapterLogStore", "fileLogStore", "chatUndoCodec", "undoKind"], types: ["Subject", "ChangeEntry", "LogRecord", "ChangeLogStore", "ChangeLog", "ChangePreview", "ChangeResult", "UndoPreview", "UndoOutcome", "UndoRefusal", "FileLogOptions", "ChatUndoCodecOptions"] },
    operations: [
      { export: "createChangeLog", description: "The log of one kind of thing.", input: obj({ kind: str, ceiling: num }, ["kind"]), code: [code("subject", "Reads, writes and compares an item.", "Subject"), code("store", "Keeps the log.", "ChangeLogStore"), optional("now", "Clock."), optional("newId", "Id maker.")], returns: "ChangeLog" },
      { export: "createChangeLog", method: "preview", description: "What would change.", input: obj({ wanted: list(obj({ id: str, locator: anything })) }, ["wanted"]), code: [code("next", "On each wanted item: its new state, null to remove it.")], output: obj({ rows: list(obj()), unchanged: list(str), missing: list(str), overCeiling: bool, needsConfirmation: bool }), returns: "ChangePreview" },
      { export: "createChangeLog", method: "apply", description: "Make the previewed change.", input: obj({ preview: obj(), label: str, confirmed: bool }, ["preview", "label"]), code: [], output: changeResult, returns: "ChangeResult" },
      { export: "createChangeLog", method: "record", description: "Log effects done elsewhere.", input: obj({ entries: entries$1, label: str, notUndoable: list(obj({ id: str, reason: str })) }, ["entries", "label"]), code: [], output: logRecord, returns: "LogRecord" },
      { export: "createChangeLog", method: "previewUndo", description: "What an undo would restore.", input: actionArg, code: [], output: obj({ label: str, restorable: entries$1, conflicts, unchecked: list(str), refused }), returns: "UndoPreview" },
      { export: "createChangeLog", method: "undo", description: "Restore.", input: actionArg, code: [], output: obj({ restored: list(str), conflicts, refused }), returns: "UndoOutcome" },
      { export: "createChangeLog", method: "list", description: "Records, newest first.", input: obj(), code: [], output: list(logRecord) },
      { export: "createChangeLog", method: "latestUndoable", description: "The newest record that can be undone.", input: obj(), code: [], output: logRecord, returns: "LogRecord" },
      { export: "adapterLogStore", description: "The log over a memory adapter.", input: obj({ prefix: str, retain: num }, ["prefix", "retain"]), code: [code("adapter", "Storage.", "MemoryAdapter")], returns: "ChangeLogStore" },
      { export: "fileLogStore", description: "The log as one JSON file per record, newest kept; encode and decode give it another shape.", input: obj({ dir: str, retain: num }, ["dir", "retain"]), code: [code("fs", "Files.", "FsBackend"), optional("decode", "Reads a stored value as a record."), optional("encode", "The value written for a record.")], returns: "ChangeLogStore" },
      { export: "chatUndoCodec", description: "The decode and encode pair for Chat's `.undo-log` entries, byte for byte. Not yet used by an app.", input: obj({ formatVersion: num }), code: [], output: obj() },
      { export: "undoKind", description: "Undo as an approved action; payload {actionId}.", input: obj(), code: [code("log", "The log.", "ChangeLog")], returns: "ActionKind" }
    ],
    ports: [
      port("subject", "Subject", "What an item is; parts.file_changes has one for text files."),
      port("store", "ChangeLogStore", "Keeps the log."),
      port("adapter", "MemoryAdapter", "For adapterLogStore.", { required: false, nodePort: "storage" }),
      port("fs", "FsBackend", "For fileLogStore.", { required: false, nodePort: "files" })
    ],
    effects: effects("reversible", ["the items of the subject; the log, which holds their prior content"]),
    approval: "caller",
    failure: reports("Refusals and conflicts are results. Nothing is written if the change cannot be logged. record throws if it cannot store.", ["partial", "nothing", "needs_confirmation", "over_ceiling", "failed", "changed_since", "not_found", "already_undone", "in_progress", "unsettled"]),
    limits: "The subject is code. `confirmed` is only asked for above one item. One process.",
    docs: note("Change log and undo")
  }),
  part({
    id: "parts.file_changes",
    description: "Text files as a change-log subject, and snapshots of a workspace to see what a command changed, what undoing it needs (nothing when the walk was truncated; otherwise what to restore and remove, with the paths it could not capture listed), and the revert plan of a flat undo-log entry.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["fileSubject", "workspaceSnapshot", "diffSnapshots", "snapshotEntries", "shellUndoOutcome", "revertPlanOf", "looksBinary", "SNAPSHOT_MAX_FILE_BYTES", "SNAPSHOT_MAX_FILES", "SNAPSHOT_EXCLUDED_DIRS"], types: ["WorkspaceSnapshot", "WorkspaceDiff", "ShellUndoOutcome", "RevertPlan", "RevertibleEntry"] },
    operations: [
      { export: "fileSubject", description: "One text file per id under the root.", input: obj({ root: str }, ["root"]), code: [code("fs", "Files.", "FsBackend")], returns: "Subject" },
      { export: "workspaceSnapshot", description: "Capture the text files.", input: obj({ workspaceRoot: str }, ["workspaceRoot"]), code: [code("backend", "Files.", "FsBackend")], returns: "WorkspaceSnapshot" },
      { export: "diffSnapshots", description: "What differs.", input: obj({ before: obj(), after: obj() }, ["before", "after"]), code: [], output: obj({ added: list(str), modified: list(obj()), deleted: list(obj()), unsnapshottableChanges: list(str) }), returns: "WorkspaceDiff" },
      { export: "shellUndoOutcome", description: "Whether a command can be undone from its before and after snapshots, and what to put back.", input: obj({ before: obj(), after: obj() }, ["before", "after"]), code: [], output: obj({ undoable: bool, reason: str, added: list(str), modified: list(obj()), deleted: list(obj()), unsnapshottableChanges: list(str) }, ["undoable"]), returns: "ShellUndoOutcome" },
      { export: "revertPlanOf", description: "The files to restore and remove to undo one flat undo-log entry; nothing when it is not undoable.", input: obj({ entry: obj() }, ["entry"]), code: [], output: obj({ restore: list(obj()), remove: list(str) }), returns: "RevertPlan" },
      { export: "snapshotEntries", description: "The difference as change-log entries.", input: obj({ before: obj(), after: obj() }, ["before", "after"]), code: [], output: obj({ entries: entries$1, notUndoable: list(obj({ id: str, reason: str })) }) }
    ],
    ports: [port("fs", "FsBackend", "The workspace files.", { nodePort: "files" })],
    effects: effects("irreversible", ["files under the root, through the subject"]),
    approval: "caller",
    failure: closed("The subject reports a failed write per item and refuses a file that is not text. A snapshot too large, or a backend without stat, is marked truncated.", ["PathOutsideWorkspaceError"]),
    limits: "Text only. Writing through the subject alone cannot be undone: use parts.change_log. The snapshot functions only read.",
    docs: note("Change log and undo")
  }),
  part({
    id: "parts.tool_gate",
    description: "Decides whether a tool call may go ahead, from the declared effect of the tool and the state around the call.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["evaluateToolGate", "toolPolicyFrom"], types: ["ToolEffect", "ToolManifest", "ToolGateInput", "ToolGateRule", "ToolGateResult"] },
    operations: [
      {
        export: "evaluateToolGate",
        description: "Decide one call.",
        input: obj({ tool: str, manifest: obj(), risk: oneOf("LOW", "MEDIUM", "HIGH", "UNKNOWN"), controlState: obj(), origin: oneOf("user", "untrusted") }, ["tool", "manifest"]),
        code: [],
        output: obj({ decision: oneOf("allow", "require_approval", "deny"), rule: str, reason: str, origin: oneOf("user", "untrusted") }, ["decision", "rule", "reason"]),
        returns: "ToolGateResult"
      },
      { export: "toolPolicyFrom", description: "The gate as a flow's tool policy.", input: obj({ manifest: obj() }, ["manifest"]), code: [optional("context", "State read at each call."), optional("approve", "Asks the person.")], returns: "ToolPolicy" }
    ],
    failure: reports("Never throws; an entry that cannot be read counts as unlisted. A caller that cannot ask a person treats require_approval as a refusal.", ["require_approval", "deny"]),
    limits: "Decides on the tool's name only, never its arguments, and runs nothing.",
    docs: note("Tool policy gate")
  }),
  part({
    id: "parts.approval_resolution",
    description: "What an app keeps while it resolves staged actions by id after a yes in the conversation: a guard that refuses a second overlapping resolution of one id, the record of what was carried out (so a reply claiming an action can be checked against it), where the request now being approved began, the output of recent commands (a long one cut in the middle), the sessions where network containment refused a command, and the wording of a decline, a chain summary, the prompt for the next action of a chain, the containment note and a batch decline. Also the replies to a carried-out write, undo or email (what was done, never a diff), the status line of a command, the debug-log name of any applied action, the running token total and whether an earlier message of a paused loop proposed a staged tool.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["createApprovalLedger", "describeAppliedAction", "formatDuration", "networkContainmentNote", "declineReply", "chainSummaryReply", "loggedToolResult", "chainedApprovalReason", "batchDeclineReply", "appliedActionReply", "shellStatusLine", "appliedToolCallLabel", "addTokenUsage", "proposedAnyOf"], types: ["AppliedActionFields", "ChainedAction", "ApprovalLedgerOptions", "ApprovalLedger", "AppliedForReply"] },
    operations: [
      { export: "createApprovalLedger", description: "The state of the resolution of one service.", input: obj({}), code: [optional("options", "`recentCommands` (6), `outputCap` (8000) and `keep` (4000).", "ApprovalLedgerOptions")], returns: "ApprovalLedger" },
      { export: "createApprovalLedger", method: "exclusive", description: "Run the work unless this id is already being resolved (then throw); the id is released however the work ends.", input: obj({ id: str }, ["id"]), code: [code("work", "The function to run.")], output: anything },
      { export: "createApprovalLedger", method: "record", description: "Record an applied action's clause and detail.", input: obj({ clause: str, detail: str }, ["clause"]), code: [] },
      { export: "createApprovalLedger", method: "beginRequest", description: "The first action of a request starts a chain; a chained action leaves the start where it is.", input: obj({ sessionId: str, chained: bool }, ["sessionId", "chained"]), code: [] },
      { export: "describeAppliedAction", description: "One short clause for an applied write, command or email; undefined for another kind.", input: obj({ applied: anything }, ["applied"]), code: [], output: str },
      { export: "declineReply", description: "The reply to a declined action; a later action of a request does not claim nothing was run.", input: obj({ afterEarlierAction: bool }, ["afterEarlierAction"]), code: [], output: str },
      { export: "chainedApprovalReason", description: "The prompt for the next action of a chain led by what the previous one did; undefined for a kind never chained.", input: obj({ previousOutcome: str, next: anything }, ["previousOutcome", "next"]), code: [code("show", "`writeDiff(path)` and `emailBody(body)`: how the app shows them.")], output: str },
      { export: "networkContainmentNote", description: "The note added to a command's output when no host is allowed and the command looks like a network request.", input: obj(), code: [], output: str }
    ],
    effects: effects("none"),
    failure: closed("exclusive throws when the id is already being resolved; nothing else throws.", ["Error"]),
    limits: "Loading, applying and discarding a staged record, the model call that explains a command's output and the tool loop that continues are the app's. The guard lives in one process. No model call. Exports to a framework do not carry it (support is missing).",
    docs: note("Approval resolution")
  }),
  part({
    id: "parts.pending_resolution",
    description: "The order and the decisions of resolving a staged action by id after the person's yes or no: a stored batch confirmation first; a decline discards the record, says what was not run and offers the next action of a chain; an approval applies it, replies with the receipt or the reading of a command's output, records it, continues the paused tool loop (a failed resume falls back to the plain reply), says what a finished chain changed and offers the next action. Also the batch confirmation: a decline lists only what was probed, an approval resolves the rest without probing again.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["resolvePendingActionOnce", "resolveBatchConfirmation", "loadChainedApproval"], types: ["PendingResolutionPorts", "BatchResolutionPorts", "ChainedApprovalPorts", "LoopContinuation", "StagedShape", "AppliedShape"] },
    operations: [
      { export: "resolvePendingActionOnce", description: "Resolve one staged action by id, approved or declined; gives the app's turn result.", input: obj({ sessionId: str, transcriptKey: str, pendingActionId: str, approved: bool, userMessage: str }, ["sessionId", "transcriptKey", "pendingActionId", "approved", "userMessage"]), code: [code("ports", "The stores, the apply, the receipt, the reading of a command's output, the loop continuation and the result shapes.", "PendingResolutionPorts")], output: anything },
      { export: "loadChainedApproval", description: "The prompt for the action chained to a resolved one, led by the previous outcome; undefined when the link is broken or of a kind never chained.", input: obj({ sessionId: str, nextPendingActionId: str, previousOutcome: str }, ["sessionId", "nextPendingActionId", "previousOutcome"]), code: [code("ports", "Loading the linked record, showing a diff or an email body, the log and the result shape.", "ChainedApprovalPorts")], output: anything },
      { export: "resolveBatchConfirmation", description: "Resolve a batch confirmation: declined lists only what was probed, approved resolves the rest and writes one reply.", input: obj({ approved: bool }, ["approved"]), code: [code("ports", "Discarding, tracing, the transcript, the resolutions, the synthesis and the result shapes.", "BatchResolutionPorts"), code("state", "The stored batch state.")], output: anything }
    ],
    ports: [port("ports", void 0, "What the app supplies: where staged records and paused loops are kept, the apply, the receipt wording, the model call that reads a command's output, the loop continuation, the ledger and the turn result shapes.")],
    modelCalls: "0-n",
    effects: effects("irreversible", ["the staged action, applied or discarded, through the ports", "the transcript"]),
    failure: closed("Throws when no workspace is configured, or when the apply throws (the paused loop is put back first); a failed loop resume, a failed chained load and a failed model reading fall back to the plain reply.", ["Error"]),
    limits: "What a staged record is, how it is applied, the model call and the wording are the app's. No state of its own.",
    docs: note("Pending resolution")
  })
];
const open = (description) => ({ behaviour: "open", description, statuses: [], throws: [] });
const draft = obj({ selectedLabels: list(str), editText: str, freeText: str, showEdit: bool }, ["selectedLabels", "editText", "freeText"]);
const chatParts = [
  part({
    id: "parts.undo_requests",
    description: "Reads what an undo asks before anything is undone. `/undo-action` with no id lists the revertible effects, with an id stages a revert of that one through the ordinary approval. Before undoing the last turn, an empty transcript has nothing to undo, and a transcript whose last message is not the assistant's is a turn still waiting for approval.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["parseUndoActionCommand", "planUndo"], types: ["UndoActionCommand", "UndoRequestPlan"] },
    operations: [
      { export: "parseUndoActionCommand", description: "List when there is no argument, stage the first argument otherwise.", input: obj({ args: list(str) }, ["args"]), code: [], output: obj({ kind: str, id: str }, ["kind"]), returns: "UndoActionCommand" },
      { export: "planUndo", description: "Whether the last turn can be undone and whether it was still waiting for approval, from the transcript before the undo.", input: obj({ transcriptBefore: list(obj({ role: str }, ["role"])) }, ["transcriptBefore"]), code: [], output: obj({ nothingToUndo: bool, wasPendingApproval: bool }, ["nothingToUndo"]), returns: "UndoRequestPlan" }
    ],
    failure: never(),
    limits: "The notices shown for each outcome, and the undo itself (the change log), are the app's and the change_log part's.",
    docs: note("Undo requests")
  }),
  part({
    id: "parts.ask_answers",
    description: "Answering structured questions (the ask-question mechanism): the in-progress answer of one question, the order of its options (recommended first, stable otherwise), how a draft becomes the answer that is sent (selected, selected with a note, or free text; nothing while unanswered), and how questions and answers read as text. Generic over the app's question and answer types.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["emptyDraft", "orderedOptions", "draftToAnswer", "formatAnswerLine", "formatAskQuestions", "formatAskResponse"], types: ["QuestionDraft", "QuestionLike", "QuestionOptionLike", "AnswerLike"] },
    operations: [
      { export: "emptyDraft", description: "A draft with nothing chosen or typed.", input: obj(), code: [], returns: "QuestionDraft" },
      { export: "orderedOptions", description: "The options of a question, recommended first and otherwise in their own order.", input: obj({ question: obj({ options: list(obj({ label: str, description: str, recommended: bool }, ["label"])) }) }, ["question"]), code: [], output: list(obj({ label: str }, ["label"])) },
      { export: "draftToAnswer", description: "The answer that is sent for a draft, or null while it is unanswered. A chosen option with a note is `selected_with_edit` unless the note field is hidden.", input: obj({ questionId: str, draft }, ["questionId", "draft"]), code: [], output: obj({ questionId: str, kind: str }, ["questionId", "kind"]), returns: "AnswerLike" },
      { export: "formatAnswerLine", description: "One answer as a line: the question (or its id), then what was chosen, noted or typed.", input: obj({ question: obj({ question: str }), answer: obj({ questionId: str, kind: str }, ["questionId", "kind"]) }, ["answer"]), code: [], output: str },
      { export: "formatAskQuestions", description: "A batch of questions as text: each question, then its numbered options with their descriptions.", input: obj({ questions: list(obj({ id: str, question: str, options: list(obj({ label: str, description: str })) }, ["id", "question"])) }, ["questions"]), code: [], output: str },
      { export: "formatAskResponse", description: "A whole response as one transcript-ready message, one line per answer beside its question.", input: obj({ questions: list(obj({ id: str, question: str }, ["id", "question"])), response: obj({ answers: list(obj({ questionId: str, kind: str }, ["questionId", "kind"])) }, ["answers"]) }, ["questions", "response"]), code: [], output: str }
    ],
    failure: never(),
    limits: "Reads the question and answer types by their fields, so the harness's own types fit without being imported. Staging a question, validating the response against it and resuming the paused run are the harness's and the app's.",
    docs: note("Ask answers")
  }),
  part({
    id: "parts.error_classes",
    description: "What a thrown turn error means to a person: the words to show and whether trying again is worth offering. Patterns are ordered most specific first. A failure to start the model command, a runtime FlowExecutionError (a 401 or 403 means a wrong key on a direct backend and a wrong token on the proxy; a 5xx means unavailable), a host that cannot be reached, and a retryable fallback that carries the underlying message cut to 300 characters.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["createErrorClassifier", "MAX_FALLBACK_DETAIL_CHARS"], types: ["ErrorClassification", "ErrorClassifier", "ErrorClassifierOptions"] },
    operations: [
      { export: "createErrorClassifier", description: "A classifier for one app: `(error, backend?) => { message, retryable }`. The app gives the direct backends and the wording that names its proxy and its command.", input: obj({ directApiBackends: list(str), missingCommand: str, proxyRejected: str, proxyUnavailable: str, proxyError: str, proxyUnreachable: str }, ["directApiBackends", "missingCommand", "proxyRejected", "proxyUnavailable", "proxyError", "proxyUnreachable"]), code: [], returns: "ErrorClassifier" }
    ],
    failure: never("Never throws: anything unrecognised is the retryable fallback."),
    limits: "The wording for the proxy and the missing command is the app's. Not an audit trail: the underlying message is shown, so do not use it for errors whose text may hold a secret.",
    docs: note("Error classes")
  }),
  part({
    id: "parts.instruction_fragments",
    description: "Four size-capped slots of instruction text, one per phase (plan step, verification, failure recovery, tool use), loaded once at session start through the app's loader. A protected base paragraph follows every non-empty block and no fragment can remove it. With every slot empty the prompt is returned untouched, the same string. Judge and classifier prompts get no slot.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["FRAGMENT_PHASES", "FRAGMENT_SLOT_CAP", "PROTECTED_BASE_PARAGRAPH", "EMPTY_FRAGMENTS", "sanitizeFragment", "parseFragments", "loadInstructionFragments", "renderFragmentBlock", "withInstructionFragments"], types: ["FragmentPhase", "InstructionFragments", "FragmentLoader"] },
    operations: [
      { export: "sanitizeFragment", description: "A fragment with anything that could close or fake the block removed, the protected paragraph removed, spaces collapsed and the length capped at 600.", input: obj({ raw: anything }, ["raw"]), code: [], output: str },
      { export: "parseFragments", description: "A clean set from whatever a loader returned; anything malformed is the empty set.", input: obj({ raw: anything }, ["raw"]), code: [], returns: "InstructionFragments" },
      { export: "loadInstructionFragments", description: "Reads the set once. A loader that throws or returns junk gives the empty set.", input: obj(), code: [code("loader", "The app's function that returns the stored set.", "FragmentLoader")], returns: "InstructionFragments" },
      { export: "renderFragmentBlock", description: "The block for one phase, or an empty text when that phase's slot is empty.", input: obj({ fragments: obj({ version: str, slots: obj() }), phase: str }, ["phase"]), code: [], output: str },
      { export: "withInstructionFragments", description: "The prompt with the phase's block added; the same prompt when the slot is empty.", input: obj({ prompt: str, fragments: obj({ version: str, slots: obj() }), phase: str }, ["prompt", "phase"]), code: [], output: str }
    ],
    failure: open("A malformed fragment set, or a loader that fails, is the empty set: the prompt passes through."),
    limits: "Where the fragments are stored and who adopts them is the app's. The only entry point is `withInstructionFragments`, called on the assistant's own system prompt.",
    docs: note("Instruction fragments")
  }),
  part({
    id: "parts.user_urls",
    description: "The web addresses a person typed themselves, kept so that only these (and the ones a search returned) may be turned into a fetch capability through a signing proxy: the model cannot fetch an address it invented or lifted from untrusted page text. Remembers http and https addresses in a message without the sentence punctuation that trails them; keeps the newest 500.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["createUserUrlRegistry", "MAX_REMEMBERED_URLS"], types: ["UserUrlRegistry"] },
    operations: [
      { export: "createUserUrlRegistry", description: "A registry that keeps the newest `max` addresses.", input: obj({ max: num }), code: [], returns: "UserUrlRegistry" },
      { export: "createUserUrlRegistry", method: "remember", description: "Record every http(s) address found in a message the person typed.", input: obj({ text: str }, ["text"]), code: [] },
      { export: "createUserUrlRegistry", method: "has", description: "Whether this address, normalised, was typed by the person.", input: obj({ url: str }, ["url"]), code: [], output: bool }
    ],
    failure: never(),
    limits: "In memory, per registry; a restart forgets them. An address that does not parse is ignored.",
    docs: note("User urls")
  }),
  part({
    id: "parts.reminder_tools",
    description: "The two reminder tools a model can call, `create_reminder` and `list_reminders`, and running them over a reminder store.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["CREATE_REMINDER_TOOL", "LIST_REMINDERS_TOOL", "REMINDER_TOOLS", "executeReminderToolWith"] },
    operations: [
      { export: "executeReminderToolWith", description: "Run one reminder tool; the result is the text for the model.", input: obj({ toolName: str, input: obj() }, ["toolName", "input"]), code: [code("store", "The reminder store.", "ReminderStore")], output: str }
    ],
    ports: [{ name: "store", type: "ReminderStore", description: "Where reminders are kept.", required: true }],
    effects: effects("reversible", ["one record per created reminder, in the reminder store"]),
    failure: closed("An unknown tool name throws; a missing text argument throws.", ["Error"]),
    limits: "Stores the raw text only: there is no due-date parsing.",
    docs: note("Reminder tools")
  }),
  part({
    id: "parts.jsonl_log",
    description: "An append-only log of events, one JSON object per line (`at`, `sessionId`, `kind`, `content`), in a file only its owner can read. The content is not scrubbed, so a caller turns it on deliberately. The folder is made and a file left by an older version is restricted on the first write. A logging problem is given to the app's error hook and never reaches what is being logged.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["createJsonlLogger"], types: ["JsonlLogFiles", "LoggedEvent"] },
    operations: [
      { export: "createJsonlLogger", description: "A function that appends one line per event to the file.", input: obj({ filePath: str }, ["filePath"]), code: [code("files", "The app's three file calls: make a private folder, append, restrict.", "JsonlLogFiles")] }
    ],
    ports: [{ name: "files", type: "JsonlLogFiles", description: "The file calls of the platform (owner-only folder, append, restrict).", required: true }],
    effects: effects("reversible", ["one line appended per event, in the log file"]),
    failure: open("A failed write goes to the error hook and is not thrown."),
    limits: "Plain content, no redaction and no rotation. Reading the log back is not part of it.",
    docs: note("Jsonl log")
  }),
  part({
    id: "parts.proxy_web_tools",
    description: "Web search and page fetching through a proxy, for a place that cannot do either itself (a browser tab). A search result carries a signed tag that is kept by address; a later fetch of that exact address presents it. An address the model did not get from a search is granted only when the person typed it, otherwise the fetch is refused. The address guard gets a fixed non-routable answer in place of DNS: the proxy makes the real check.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["createProxyWebTools", "PROXY_MODE_DNS_SENTINEL"], types: ["ProxyWebConfig", "ProxyWebTools"] },
    operations: [
      { export: "createProxyWebTools", description: "The search function, fetch function and resolver to give the web tools.", input: obj({ config: obj({ proxyUrl: str, authToken: str, braveApiKey: str }, ["proxyUrl"]) }, ["config"]), code: [code("isUserAuthoredUrl", "Whether the person typed this address.")], returns: "ProxyWebTools" }
    ],
    effects: effects("read", [], ["the configured proxy: /web/search, /web/grant and /web/fetch"]),
    failure: closed("A proxy error throws with its own message; an address that was neither found by search nor typed throws before anything is sent.", ["Error"]),
    limits: "The proxy, its token and the search key are the app's settings. Page text is untrusted: wrap it before a model reads it.",
    docs: note("Proxy web tools")
  }),
  part({
    id: "parts.proposal_lifecycle",
    description: "The life of a suggested change to an app's own settings: a suggestion read from model output (never trusted: anything malformed becomes a no-op that is rejected, and the fingerprint is recomputed), a cheap check before any model is spent (every reason that applies is reported: unknown or kernel surface, wrong value, no-op, already in force, pinned by an operator, unmet requirement, dismissed before, capability beyond the grant, too large, evidence that does not resolve, a cluster the model cannot help with, an unknown reference, a task-specific id in the prose), an admission gate that decides whether the candidate beat the incumbent on runs the proposer never saw (a paired gain beyond a deadband, a step up the Ladder, no partition worse, a rise in cost paid for by a gain, a layer turned on must have fired; the label is screen or certificate), the evidence record shown line by line with absent fields shown as missing, and an append-only archive of outcomes with lineage and a best score that only rises, pruned by age and count. The surfaces, kernel list, layer facts and the runs are the app's.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["suggestionFromJSON", "suggestionFingerprint", "isNoopSuggestion", "validateSuggestionWith", "admit", "quantise", "confidenceTerm", "DEFAULT_GATE_CONFIG", "describeEvidence", "fixBreakList", "SuggestionArchive", "SUGGESTION_STATUSES", "SUGGESTION_TIERS", "DEFAULT_EDIT_SIZE_CAP", "DEFAULT_ARCHIVE_RETENTION_MS", "DEFAULT_ARCHIVE_MAX_ENTRIES"], types: ["HarnessSuggestion", "SuggestionStatus", "SuggestionTier", "SuggestionChange", "SuggestionValidity", "SuggestionDecision", "ValidatorPorts", "ValidatorSurface", "ValidatorLayerFacts", "ValidatorContext", "ValidationResult", "RejectionReason", "ArmRecord", "ArmResults", "ArmVersions", "PartitionInput", "GateConfig", "GateInput", "GateResult", "PartitionSummary", "AdmissionReason", "GateReasonCode", "SuggestionEvidence", "EvidenceLine", "ArchiveEntry", "NewArchiveEntry", "ArchiveOptions"] },
    operations: [
      { export: "suggestionFromJSON", description: "Read a suggestion from anything; total, never throws. Unknown or malformed input becomes a no-op with an empty surface.", input: obj({ json: anything }), code: [], returns: "HarnessSuggestion" },
      { export: "validateSuggestionWith", description: "Every reason a suggestion is rejected before any model call, or none.", input: obj({ s: anything }, ["s"]), code: [code("ctx", "Grant, size cap, evidence resolver, dismissed fingerprints, model-limited clusters, forbidden ids.", "ValidatorContext"), code("ports", "The app's surfaces, kernel list, layer facts and known references.", "ValidatorPorts")], returns: "ValidationResult" },
      { export: "admit", description: "Whether a candidate beat the incumbent on partitions the proposer never saw; accepted or not, a label (screen or certificate) and every reason.", input: obj({ partitions: list(anything), turnsLayerOn: bool, bestRecordedScore: num, config: anything }, ["partitions", "turnsLayerOn", "bestRecordedScore"]), code: [], returns: "GateResult" },
      { export: "describeEvidence", description: "Every field of an evidence record as a line, in a fixed order; an absent field reads as missing.", input: obj({ e: anything }), code: [], output: list(obj({ section: str, field: str, value: str }, ["section", "field", "value"])) },
      { export: "fixBreakList", description: "The task ids a candidate fixed and broke across the partitions.", input: obj({ partitions: list(anything) }, ["partitions"]), code: [], output: obj({ fixed: list(str), broken: list(str) }, ["fixed", "broken"]) }
    ],
    ports: [{ name: "ports", type: "ValidatorPorts", description: "The app's surface registry, kernel path test, layer facts and reference check.", required: true }],
    approval: "none",
    effects: effects("none"),
    failure: never("Every check answers with reasons; a malformed suggestion is a no-op, not an error. The archive from JSON is total."),
    limits: "Pure and deterministic: no model, no storage and no network. The runs the gate compares, the surface registry, the kernel list (a change to it is a kernel change: the admission and validator code are on it) and where the archive is kept are the app's. At the corpus sizes we have the label is always screen. Nothing here applies a change; consent, sending and applying are separate parts and stay off until the user turns them on.",
    docs: note("Proposal lifecycle")
  }),
  part({
    id: "parts.procedure_library",
    description: "Reusable procedures (decomposition, tool workflow, verification plan, recovery sequence) as a bounded library: a validated entry shape with an evidence status, a stated condition for use, preconditions, checks, a required verification and a size cap (an entry over a limit or with an unknown key is rejected, never repaired); one bounded hint for planning that shows only description, status and condition and leaves the prompt byte for byte unchanged when nothing matches; then the lifecycle: drafts that are never loaded, promotion after enough independent sources, a per-class cap, a curator (ACCEPT, REPLACE, MERGE, SKIP, PRUNE) the app supplies, carry events as votes, retirement only while the judge is reliable, and a drift flag for idle items.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["parseProcedureEntry", "parseProcedureLibrary", "matchProcedures", "renderProcedureHint", "withProcedureHint", "procedureBody", "emptyLifecycleState", "loadedProcedures", "addDraft", "applyCuratorOp", "promotableDrafts", "curateDrafts", "recordCarryEvent", "recordRound", "retireItems", "driftFlags", "PROCEDURE_CLASSES", "EVIDENCE_STATUSES", "PROCEDURE_LIMITS", "PROCEDURE_HINT_MAX_ENTRIES", "PROCEDURE_HINT_MAX_CHARS", "DEFAULT_LIFECYCLE_CONFIG"], types: ["ProcedureEntry", "ProcedureClass", "ProcedureEvidenceStatus", "ProcedureParse", "LifecycleConfig", "ProcedureDraft", "ProcedureStats", "ProcedureLifecycleState", "CuratorOp", "ProcedureCurator"] },
    operations: [
      { export: "parseProcedureEntry", description: "Validate one candidate entry; a rejected one comes back with the reason.", input: obj({ raw: anything }), code: [], output: obj({ ok: bool, entry: anything, reason: str }, ["ok"]), returns: "ProcedureParse" },
      { export: "withProcedureHint", description: "The prompt with a bounded hint of matching procedures added; the same prompt when none match.", input: obj({ prompt: str, procedureClass: str, taskClass: str }, ["prompt", "procedureClass", "taskClass"]), code: [code("library", "The loaded entries.", "ProcedureEntry")], output: str },
      { export: "addDraft", description: "Add a supporter to a draft (creating it if new); invalid entries and ids already in the library are refused.", input: obj({ raw: anything, sourceId: str, refines: str }, ["raw", "sourceId"]), code: [code("state", "The lifecycle state.", "ProcedureLifecycleState")], output: obj({ state: anything, ok: bool, reason: str }, ["state", "ok"]) },
      { export: "curateDrafts", description: "Offer every draft with enough independent support to the curator once; a refused operation leaves the draft in place.", input: obj({}), code: [code("state", "The lifecycle state.", "ProcedureLifecycleState"), code("curator", "Decides ACCEPT, REPLACE, MERGE, SKIP or PRUNE for a draft.", "ProcedureCurator")], output: obj({ state: anything, log: list(anything) }, ["state", "log"]) },
      { export: "retireItems", description: "Retire library items whose net votes against reach the margin, only when the judge reliability given is high enough.", input: obj({ judgeReliability: num }, ["judgeReliability"]), code: [code("state", "The lifecycle state.", "ProcedureLifecycleState")], output: obj({ state: anything, retired: list(str) }, ["state", "retired"]) }
    ],
    ports: [{ name: "curator", type: "ProcedureCurator", description: "Decides what a draft becomes; a model call in production. Whether two entries are the same procedure is its decision, no similarity measure lives here.", required: false }],
    approval: "none",
    effects: effects("none"),
    failure: never("A refusal is a result with a reason; nothing throws except a curator that throws."),
    limits: "Pure: the state goes in and comes out; the app stores it. No similarity measure and no model call here. Where procedures come from, the wording shown to the person and the judge's reliability are the app's.",
    docs: note("Procedure library")
  })
];
const row$1 = obj({ name: str, usage: str, description: str, aliases: list(str), surfaces: str, reason: str }, ["name", "usage", "description", "surfaces"]);
const turn = obj({ state: anything, lines: list(str), ask: str, testKey: obj({ provider: num, key: str }, ["provider", "key"]) }, ["state", "lines"]);
const keyResult = anything;
const commandParts = [
  part({
    id: "parts.command_table",
    description: "The commands of an app in one table: name, usage, description, aliases, and whether each is on every surface (`both`) or on one (`<surface>-only`, with a reason). A surface's command list, its dispatch keys and the command a typed line runs come from the table, and a check finds repeated names, colliding aliases and missing reasons.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["dispatchKey", "commandsFor", "dispatchKeysFor", "checkCommandTable", "matchCommand"], types: ["CommandRow", "CommandMatch"] },
    operations: [
      { export: "dispatchKey", description: "The first word of a command name: the key a dispatch table matches on.", input: obj({ name: str }, ["name"]), code: [], output: str },
      { export: "commandsFor", description: "The rows a surface has, in table order.", input: obj({ surface: str }, ["surface"]), code: [code("rows", "The table.", "CommandRow")], output: list(row$1), returns: "CommandRow" },
      { export: "dispatchKeysFor", description: "Every key a surface must handle: command keys and aliases of its rows, once each.", input: obj({ surface: str }, ["surface"]), code: [code("rows", "The table.", "CommandRow")], output: list(str) },
      { export: "checkCommandTable", description: "What is wrong with the table: a repeated name, an alias that is another command's key, a missing reason. Empty when sound.", input: obj(), code: [code("rows", "The table.", "CommandRow")], output: list(str) },
      { export: "matchCommand", description: "The command a typed line runs (longest matching name, or an alias) with the text after it; nothing for an ordinary message or a partial word.", input: obj({ line: str, surface: str }, ["line"]), code: [code("rows", "The table.", "CommandRow")], output: obj({ row: row$1, args: str }, ["row", "args"]), returns: "CommandMatch" }
    ],
    effects: effects("none"),
    failure: never("checkCommandTable reports problems and does not throw."),
    limits: "The handlers are each surface's own; the table says which surface has which command. Help text is made by app-node `formatCommandHelp` from the rows.",
    docs: note("Command table")
  }),
  part({
    id: "parts.command_handlers",
    description: "The slash commands that change settings, decided as view data: `/config` (list, set with a pin and a check, reset after a confirmation that cannot leave settings which will not start), `/layers` (list, switch, reset, pin and cautions), and the typed request for `/memory`, `/model`, `/project` and the program's own arguments. A surface reads the line and draws the returned blocks.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["runConfigCommand", "runLayersCommand", "routeMemoryCommand", "routeConsolidateCommand", "parseModelCommand", "parseProjectCommand", "parseCliArgs"], types: ["ConfigCommandPorts", "LayersCommandPorts", "MemoryRoute", "ConsolidateRoute", "ModelCommand", "ProjectCommand", "CliCommand"] },
    operations: [
      { export: "runConfigCommand", description: "The text blocks `/config`, `/config set <key> <value>` or `/config reset [key]` shows, after saving and reloading when it changed something.", input: obj({ args: list(str) }, ["args"]), code: [code("ports", "Keys, pins, parse, check, save, confirm, reload (ConfigCommandPorts).", "ConfigCommandPorts")], output: list(str) },
      { export: "runLayersCommand", description: "The text blocks `/layers settings|on|off|reset` shows, after saving and reloading when it changed a choice.", input: obj({ args: list(str) }, ["args"]), code: [code("ports", "Choices, listing, switch, save, reload, pins, cautions (LayersCommandPorts).", "LayersCommandPorts")], output: list(str) },
      { export: "routeMemoryCommand", description: "What `/memory <words>` asks for, as a typed request.", input: obj({ args: list(str) }, ["args"]), code: [], output: anything, returns: "MemoryRoute" },
      { export: "routeConsolidateCommand", description: "Whether `/memory consolidate <words>` accepts, dismisses or proposes.", input: obj({ args: list(str) }, ["args"]), code: [], output: anything, returns: "ConsolidateRoute" },
      { export: "parseModelCommand", description: "Show the model, or the `/config set model` words.", input: obj({ args: list(str), current: str, defaultNote: str }, ["args", "defaultNote"]), code: [], output: anything, returns: "ModelCommand" },
      { export: "parseProjectCommand", description: "Show, clear or set the active project.", input: obj({ args: list(str), currentProject: str }, ["args"]), code: [], output: anything, returns: "ProjectCommand" },
      { export: "parseCliArgs", description: "Whether the program runs the session, prints the version or help, or updates.", input: obj({ argv: list(str) }, ["argv"]), code: [], output: anything, returns: "CliCommand" }
    ],
    ports: [port("ports", "ConfigCommandPorts", "The settings store, the check, the confirmation and the reload.")],
    effects: effects("reversible", ["the settings, through `save`, once per change"]),
    approval: "none",
    failure: reports("A refusal (unknown key, pinned, bad value, would not start, cancelled) is a returned block of text. An error the port does not name is rethrown.", []),
    limits: "The commands that read the assistant's state (/memory bodies, /status, /export) and the reading of the line are each surface's own.",
    docs: note("Command handlers")
  }),
  part({
    id: "parts.first_run",
    description: "The first-run flow as a state machine: list the providers, take a choice, show how to get a key, take the key (cleaned, shape-checked, optionally tested live, three attempts), and give the patch to save. A terminal runs it over a prompt port; a form feeds the same steps.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["firstRunStart", "firstRunAnswer", "firstRunKeyTested", "runFirstRun"], types: ["FirstRunProvider", "FirstRunCopy", "FirstRunOptions", "FirstRunState", "FirstRunTurn", "FirstRunIo"] },
    operations: [
      { export: "firstRunStart", description: "The opening turn: welcome, provider list and the choice question.", input: obj(), code: [code("options", "Providers, wording and what to save (FirstRunOptions).", "FirstRunOptions")], output: turn, returns: "FirstRunTurn" },
      { export: "firstRunAnswer", description: "The turn after the user's answer to the question asked.", input: obj({ state: anything, answer: str }, ["state", "answer"]), code: [code("options", "FirstRunOptions.", "FirstRunOptions")], output: turn, returns: "FirstRunTurn" },
      { export: "firstRunKeyTested", description: "The turn after the live key test the last turn asked for.", input: obj({ state: anything, result: keyResult }, ["state", "result"]), code: [code("options", "FirstRunOptions.", "FirstRunOptions")], output: turn, returns: "FirstRunTurn" },
      { export: "runFirstRun", description: "Run the flow to its end over a prompt port.", input: obj(), code: [code("options", "FirstRunOptions.", "FirstRunOptions"), code("io", "ask, log, optional testKey, and save (FirstRunIo).", "FirstRunIo")], output: obj({ outcome: oneOf("skipped", "no_key", "saved"), patch: anything }, ["outcome"]) }
    ],
    ports: [port("io", "FirstRunIo", "Asking a question, showing a line, testing a key and saving the patch.")],
    effects: effects("reversible", ["whatever `save` writes, once, when a key was accepted"], ["one key test, when `testKey` is given"]),
    approval: "none",
    failure: reports("Skipping, giving up after three bad keys and saving are outcomes, not errors. A port that throws throws.", ["skipped", "no_key", "saved"]),
    limits: "Whether to run at all (already configured, not interactive) and the wording are the app's.",
    docs: note("First-run flow")
  }),
  part({
    id: "parts.startup_checks",
    description: "The checks a terminal app makes before it starts anything: a configuration problem is turned into one message with advice on where to fix it, and a required terminal that is not there is refused with the way out; the first problem found is returned (configuration first). Also a prompt that opens on first use and is closed once, shared by the first-run questions.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["startupProblem", "createLazyPrompt"], types: ["StartupCheckInput", "LazyPrompt"] },
    operations: [
      { export: "startupProblem", description: "The message to fail with, or nothing when the app may start.", input: obj({ dataDir: str, configProblem: str, approvalMode: str, stdinIsTty: anything, approvalEnvName: str, appName: str }, ["dataDir", "stdinIsTty"]), code: [], output: anything }
    ],
    effects: effects("none", []),
    approval: "none",
    failure: reports("A refusal is a returned message; the app throws its own error with it. No errors of its own.", []),
    limits: "Finding the configuration problem, what is thrown and what prints it are the app's. The lazy prompt is built with a function, so it has no operation here.",
    docs: note("Startup checks")
  }),
  part({
    id: "parts.file_app_stores",
    description: "The four on-disk stores a file-backed assistant keeps under one data folder, one sub-folder each (transcripts, experience, checkpoints, reminders). The folder names are the stored layout that existing installs read, so they are fixed in one place. The file backend is a port.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["createFileAppStores"], types: ["FileAppStores"] },
    operations: [],
    effects: effects("reversible", ["files under the data folder, through the backend, when the stores are used"]),
    approval: "none",
    failure: reports("Opening the experience store reads its folder; an error the backend throws is passed through.", [], ["Error"]),
    limits: "Takes a backend and a folder, so it has no operation here. Which folder, which backend and what is built on top of the stores are the app's.",
    docs: note("File app stores")
  }),
  part({
    id: "parts.provider_setup",
    description: "Provider and API-key setup: clean a pasted key, check its shape offline (empty, spaces, another provider's key, too short), ask the provider whether it is accepted, and decide whether the app has the credentials its backend needs or must ask a visitor for a key.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["cleanApiKey", "checkApiKeyFormat", "testApiKey", "hasCredentials", "requiresOwnKey", "isKeyMissing"], types: ["KeyRule", "KeyProvider", "KeyTestResult", "CredentialFields"] },
    operations: [
      { export: "cleanApiKey", description: "Strip whitespace and wrapping quotes from a pasted key.", input: obj({ raw: str }, ["raw"]), code: [], output: str },
      { export: "checkApiKeyFormat", description: "Null when the key looks plausible, else a message for the user.", input: obj({ key: str }, ["key"]), code: [code("provider", "The provider's key rule (KeyProvider.rule).", "KeyProvider")], output: str },
      { export: "testApiKey", description: "Ask the provider a free read-only question; never throws.", input: obj({ key: str }, ["key"]), code: [code("provider", "Name and test request (KeyProvider).", "KeyProvider"), optional("fetchImpl", "The fetch to use.")], output: anything, returns: "KeyTestResult" },
      { export: "hasCredentials", description: "Whether the config has the credential its backend needs.", input: obj({ config: anything }, ["config"]), code: [code("fields", "Which setting each backend needs (CredentialFields).", "CredentialFields")], output: bool },
      { export: "requiresOwnKey", description: "Whether the build is marked to make a visitor bring a key.", input: obj({ env: obj(), flag: str }, ["env", "flag"]), code: [], output: bool },
      { export: "isKeyMissing", description: "Whether to steer the visitor to add a key: required, not on the desktop, no credentials.", input: obj({ required: bool, isDesktop: bool, hasKey: bool }, ["required", "isDesktop", "hasKey"]), code: [], output: bool }
    ],
    effects: effects("none", [], ["one GET to the provider in testApiKey"]),
    approval: "none",
    failure: closed("testApiKey never throws: no answer is `unverified`, 401 and 403 are `invalid`, other statuses `unverified`. The rest cannot fail.", [], ["valid", "invalid", "unverified"]),
    limits: "The providers (names, prefixes, test URLs, walkthrough text) are the app's data. A key that passes the shape check is not known to be valid until it is tested.",
    docs: note("Provider and key setup")
  }),
  part({
    id: "parts.consent_gate",
    description: "A gate that shows a notice until the user has accepted this version of it, records the accepted version through a store, and asks again for a new version. A session that cannot be asked (piped input, a browser tab) is never shown it.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["hasConsented", "recordConsent", "runConsentGate", "createStorageConsentStore"], types: ["ConsentStore"] },
    operations: [
      { export: "hasConsented", description: "Whether the store holds exactly this version; an unreadable store is no.", input: obj({ version: str }, ["version"]), code: [code("store", "Where the accepted version is kept.", "ConsentStore")], output: bool },
      { export: "recordConsent", description: "Record this version with the time; a failing write is ignored.", input: obj({ version: str }, ["version"]), code: [code("store", "ConsentStore.", "ConsentStore"), optional("now", "The clock.")] },
      { export: "runConsentGate", description: "Show the notice if needed, then record it. True when it was shown and accepted.", input: obj({ version: str, canAsk: bool }, ["version", "canAsk"]), code: [code("store", "ConsentStore.", "ConsentStore"), code("show", "Shows the notice and resolves when the user accepted.")], output: bool },
      { export: "createStorageConsentStore", description: "A store over a key-value storage such as localStorage: the version is the stored string.", input: obj({ key: str }, ["key"]), code: [code("storage", "getItem and setItem.")], returns: "ConsentStore" }
    ],
    ports: [port("store", "ConsentStore", "Where the accepted version is kept.")],
    effects: effects("reversible", ["the accepted version, in the store"]),
    approval: "none",
    failure: closed("A store that cannot be read counts as not accepted; one that cannot be written is ignored, so the notice returns next start."),
    limits: "The notice text and its version number are the app's.",
    docs: note("Consent gate")
  }),
  part({
    id: "parts.file_consent_store",
    description: "A consent store kept in one JSON file: `{ version, acceptedAt }`. A missing, garbled or versionless file reads as none; the folder is made when missing.",
    kind: "code",
    role: "wiring",
    implementation: { import: APP_NODE, exports: ["fileConsentStore"] },
    operations: [{ export: "fileConsentStore", description: "The store: read, write.", input: obj({ path: str }, ["path"]), code: [], returns: "ConsentStore" }],
    ports: [],
    effects: effects("reversible", ["the consent file"]),
    approval: "none",
    failure: closed("An unreadable file reads as none. A write that fails throws; `recordConsent` ignores it."),
    docs: NODE_NOTE
  }),
  part({
    id: "parts.session_handlers",
    description: "The session-state port and the commands that read it, as view data. A surface keeps one record of what the last turn left behind (trace, sources, answer claim, plan status, a plan waiting for approval, usage, tool steps, why there is no trace); recording a finished turn, starting one, clearing, staging and deciding a plan, and the commands /why, /layers, /sources, /steps, /plan (show, sketch, graph, approve, trust, edit, decline), /clear, /undo, /undo-action, /checkpoint, /status, /export, /cost, /memory, /search, /goals and /doctor are decided here. A handler returns the text to show or a typed request (write this file, ask this question, open the pane); the surface keeps reading a line, asking, writing files and drawing.",
    kind: "code",
    role: "wiring",
    implementation: {
      import: RUNTIME,
      exports: [
        "createSessionState",
        "beginTurn",
        "noteNoTrace",
        "recordTurnResult",
        "resetForNewSession",
        "explainInputOf",
        "explainBlock",
        "planBlock",
        "planApprovalBlock",
        "parsePlanEdits",
        "PLAN_EDIT_QUESTIONS",
        "planDecisionForKey",
        "routePlanCommand",
        "planSketchRequest",
        "planSketchReply",
        "resolvePlanCommand",
        "beginPlanDecision",
        "stagePlanApproval",
        "planGraphMissingText",
        "planGraphUnavailableText",
        "planGraphStaticView",
        "narrowPlanNodes",
        "runCheckpointCommand",
        "runStatusCommand",
        "exportPath",
        "planTranscriptExport",
        "planMemoryExport",
        "exportFailedText",
        "runUndoCommand",
        "runUndoActionCommand",
        "runCostCommand",
        "runMemoryShow",
        "runSearchCommand",
        "runGoalsCommand",
        "runDoctorCommand",
        "initialClarification",
        "stepClarification",
        "withFreeText",
        "withNote",
        "approvalChoices",
        "approvalOutcome",
        "turnFooter",
        "streamedTurnTail",
        "plainTurnText"
      ],
      types: [
        "SessionToolStepLike",
        "PendingPlanApproval",
        "SessionState",
        "TurnResultLike",
        "ExplainInput",
        "PlanSnapshotLike",
        "ChoiceOption",
        "PlanDecisionKey",
        "PlanEditsPayload",
        "PlanRoute",
        "PlanCommandOutcome",
        "PlanGraphNodeLike",
        "PlanRenderLike",
        "CheckpointPorts",
        "StatusPorts",
        "FileExportRequest",
        "UndoPorts",
        "UndoActionPorts",
        "UndoActionOutcome",
        "CostPorts",
        "MemoryShowPorts",
        "ClarificationQuestionLike",
        "ClarificationState",
        "ClarificationStep",
        "TurnHintsLike",
        "TurnFooter"
      ]
    },
    operations: [
      { export: "createSessionState", description: "A fresh, empty session record.", input: obj(), code: [], returns: "SessionState" },
      { export: "recordTurnResult", description: "Records a reply turn: trace (none for a fast-path turn, with its reason), answer claim, sources, plan status (a fast-path turn keeps the last plan unless it reports one) and priced usage. A resolved staged action keeps the caller's reason and the last plan.", input: obj({ pendingActionId: str, fastPathReason: str }, ["fastPathReason"]), code: [code("state", "The session record.", "SessionState"), code("result", "The turn result (TurnResultLike).", "TurnResultLike"), code("price", "Prices a usage record.")] },
      { export: "resetForNewSession", description: "/clear and /new: forget the display state of the old conversation.", input: obj(), code: [code("state", "The session record.", "SessionState")] },
      { export: "explainInputOf", description: "What the last turn left behind, in the shape the explainers take.", input: obj(), code: [code("state", "The session record.", "SessionState"), code("memoryInjection", "What memory put in the prompt.")], output: anything, returns: "ExplainInput" },
      { export: "planApprovalBlock", description: "A plan staged for approval as one block: template, success criteria, why, each task with its risk, review notes.", input: obj({ marker: str }, ["marker"]), code: [code("snapshot", "The staged plan.", "PlanSnapshotLike")], output: str },
      { export: "parsePlanEdits", description: 'The "approve with edits" payload from two typed answers; unknown task ids are dropped with a note.', input: obj({ cancelRaw: str, editRaw: str }, ["cancelRaw", "editRaw"]), code: [code("snapshot", "The staged plan.", "PlanSnapshotLike")], output: anything },
      { export: "routePlanCommand", description: "Which `/plan` words mean graph, sketch, a decision or the plain view.", input: obj({ args: list(str), graphEnabled: bool }, ["args", "graphEnabled"]), code: [], output: anything, returns: "PlanRoute" },
      { export: "resolvePlanCommand", description: "The decision a `/plan approve|trust|edit|decline` makes about the plan waiting, or the reason there is none.", input: obj({ sub: oneOf("approve", "trust", "edit", "decline") }, ["sub"]), code: [code("state", "The session record.", "SessionState")], output: anything, returns: "PlanCommandOutcome" },
      { export: "planGraphStaticView", description: "The lines of a plain plan graph, the dependency list when it is too wide, or the checklist when it cannot be drawn.", input: obj({ cols: num }, ["cols"]), code: [code("nodes", "The drawn nodes.", "PlanGraphNodeLike"), code("result", "What the renderer answered.", "PlanRenderLike")], output: obj({ blocks: list(str), checklist: bool }, ["blocks", "checklist"]) },
      { export: "runCheckpointCommand", description: "`/checkpoint` and `/checkpoint clear`.", input: obj({ args: list(str) }, ["args"]), code: [code("ports", "clear and status of the checkpoint.", "CheckpointPorts")], output: str },
      { export: "runStatusCommand", description: "`/status`: the settings listing plus transcript length, plan state, undo log and spend cap.", input: obj(), code: [code("state", "The session record.", "SessionState"), code("ports", "The reads and the formatter.", "StatusPorts")], output: str },
      { export: "planTranscriptExport", description: "`/export`: nothing to write for an empty transcript, else the file to write and the confirmation.", input: obj({ count: num, path: str }, ["count", "path"]), code: [code("content", "Makes the file text.")], output: anything, returns: "FileExportRequest" },
      { export: "runUndoCommand", description: "`/undo`: remove the last exchange, naming a reminder it cannot take back.", input: obj(), code: [code("state", "The session record.", "SessionState"), code("ports", "Transcript, plan and undo.", "UndoPorts")], output: str },
      { export: "runUndoActionCommand", description: "`/undo-action [id]`: the listing, an error, or a staged revert for the surface to confirm.", input: obj({ args: list(str) }, ["args"]), code: [code("ports", "Parse, list, format, stage.", "UndoActionPorts")], output: anything, returns: "UndoActionOutcome" },
      { export: "runCostCommand", description: "`/cost`: the last turn and the persisted session spend.", input: obj(), code: [code("state", "The session record.", "SessionState"), code("ports", "Spend reads and the formatter.", "CostPorts")], output: str },
      { export: "runMemoryShow", description: "`/memory`: status, summary and the stored digests line.", input: obj(), code: [code("ports", "Reads and formatters.", "MemoryShowPorts")], output: str },
      { export: "runSearchCommand", description: "`/search <query>`: ranked search, or the usage line for an empty query.", input: obj({ args: list(str) }, ["args"]), code: [code("ports", "search and format.")], output: str },
      { export: "runGoalsCommand", description: "`/goals`: the goal threads of the session.", input: obj(), code: [code("ports", "state and format.")], output: str },
      { export: "runDoctorCommand", description: "`/doctor`: run the surface's checks and show the report.", input: obj(), code: [code("ports", "checks and format.")], output: str },
      { export: "initialClarification", description: "The start of the typed clarification loop: an empty draft per question, the first question shown.", input: obj(), code: [code("questions", "The questions.", "ClarificationQuestionLike")], output: anything, returns: "ClarificationState" },
      { export: "stepClarification", description: "Reads one typed token (s submit, b back, n next, o other, e<n> note on a picked option, t<n> or <n> pick) and says what to do: print a line, send the answers, or ask for free text or a note.", input: obj({ token: str }, ["token"]), code: [code("questions", "The questions.", "ClarificationQuestionLike"), code("state", "Where the loop stands.", "ClarificationState")], output: anything, returns: "ClarificationStep" },
      { export: "withFreeText", description: "The typed free-text answer folded into the current question (replacing any pick), or a line to print when it is blank.", input: obj({ text: str }, ["text"]), code: [code("questions", "The questions.", "ClarificationQuestionLike"), code("state", "Where the loop stands.", "ClarificationState")], output: anything },
      { export: "withNote", description: "The typed note folded into the current question's draft.", input: obj({ note: str }, ["note"]), code: [code("questions", "The questions.", "ClarificationQuestionLike"), code("state", "Where the loop stands.", "ClarificationState")], output: anything, returns: "ClarificationState" },
      { export: "approvalChoices", description: `The approval options offered: the "don't ask again" choice only when the request has a scope to remember.`, input: obj({ hasScope: bool }, ["hasScope"]), code: [code("all", "The options (key, label).")], output: anything },
      { export: "approvalOutcome", description: "What a chosen approval key means: whether to go ahead and whether to remember the scope (remembering needs a scope).", input: obj({ key: str, hasScope: bool }, ["key", "hasScope"]), code: [], output: obj({ confirmed: bool, remember: bool }, ["confirmed", "remember"]) },
      { export: "turnFooter", description: "The pieces that follow a reply: risk suffix, sources and plan hints, the notices as their own paragraphs and the next steps.", input: obj({ riskLevel: str }), code: [code("hints", "The turn hints.", "TurnHintsLike"), code("formatNextSteps", "Formats the next steps.")], output: anything, returns: "TurnFooter" },
      { export: "streamedTurnTail", description: "The text after a reply that was already printed as it streamed.", input: obj(), code: [code("footer", "The footer.", "TurnFooter")], output: str },
      { export: "plainTurnText", description: "The whole turn text when nothing streamed.", input: obj({ reply: str }), code: [code("footer", "The footer.", "TurnFooter")], output: str }
    ],
    ports: [port("ports", "CheckpointPorts", "The reads and writes each command needs, as small functions over the assistant.")],
    effects: effects("none"),
    approval: "none",
    failure: reports("A refusal (nothing to undo, no plan awaiting approval, usage) is returned text. A port that throws throws; the surface reports it.", []),
    limits: "It decides and words; the surface reads the line, asks questions, writes the export file, opens the plan pane and prints. The trace, source, plan and usage types, the explainers and the formatters over them are the app's and are passed in.",
    docs: note("Session handlers")
  }),
  part({
    id: "parts.turn_driver",
    description: 'The turn loop of a line-based surface, over ports. `createTurnDriver` runs one turn (begin, call the assistant, branch on the status): a staged action and a message-level approval through one approval prompt with "don\'t ask again", a whole-plan approval (approve, edit, trust, decide later, decline), the typed clarification questions (loop until submit, then resume by id), the recording of a finished turn and the reply shown streamed or whole. `createLineDispatcher` is the line side: the quit word, a bare 1/2/3 that runs a next-step option, the command lookup, the busy flag, the steering backstop and the queued-message notice.',
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["createTurnDriver", "createLineDispatcher"], types: ["DriverSelectOption", "DriverResult", "DriverTurnRequest", "DriverPresentation", "DriverWording", "DriverApprovalMemory", "TurnDriverPorts", "TurnDriver", "LineDispatcherPorts"] },
    operations: [
      { export: "createTurnDriver", description: "The loops of one turn: handleTurn, handleClarification, printPlanApproval, promptPlanEdits, handlePlanApprovalCommand and the next-step options the last turn offered.", input: obj({ planMarker: str, nonInteractiveDecline: bool }, ["planMarker", "nonInteractiveDecline"]), code: [code("ports", "Session record, wording, say/write, the three asks, runTurn, progress, approval memory and presentation (TurnDriverPorts).", "TurnDriverPorts")], returns: "TurnDriver" },
      { export: "createLineDispatcher", description: "dispatchOne (quit word, next-step pick, command lookup, turn with busy flag and steering backstop), routeMessage (queue a message that arrives during a turn when the goal graph is on) and isKnownCommand.", input: obj(), code: [code("ports", "Commands, quit test, end of session, say, close, handleTurn, the driver, steering and the line queue (LineDispatcherPorts).", "LineDispatcherPorts")], output: anything }
    ],
    ports: [port("ports", "TurnDriverPorts", "Reading and writing, the assistant call, progress, approval memory and the app's wording and presentation of a result.")],
    effects: effects("none"),
    approval: "none",
    failure: reports("A failed turn is shown through `errorText` and the loop goes on. A decline, a left-pending plan and a closed input are outcomes, not errors. A port that throws in a prompt throws.", []),
    limits: "It decides and sequences; the surface reads the line, draws, and writes to the process. The assistant, the wording, the trace, source, plan and usage types and the next-step formatter are the app's and are passed in.",
    docs: note("Turn driver")
  }),
  part({
    id: "parts.memory_command",
    description: "The `/memory` command over ports: routes the words, asks the memory for what the request needs (confirm or reject a pending guess, forget a fact or the digests, history and events, the archive and its restore, the on/off switch, undo, consolidation proposals listed but not applied) and returns the text to show. The usage lines, the note that the audit log still holds a forgotten fact, and the proposal listing are worded here.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["runMemoryCommand"], types: ["MemoryCommandPorts"] },
    operations: [
      { export: "runMemoryCommand", description: "The text `/memory <words>` shows, or nothing when the surface carried out an export itself.", input: obj({ args: list(str) }, ["args"]), code: [code("ports", "The memory reads and changes, the audit-log test and the formatters (MemoryCommandPorts).", "MemoryCommandPorts")], output: str }
    ],
    ports: [port("ports", "MemoryCommandPorts", "The app's memory and the formatters of what it returns.")],
    effects: effects("reversible", ["whatever the memory ports change (forget, restore, switch, undo, accept) once per command"]),
    approval: "none",
    failure: reports("A missing selector is a usage line. A port that throws throws; the surface reports it.", []),
    limits: "The memory, its outcome shapes and the formatters are the app's. Writing an export file is the surface's.",
    docs: note("Memory command")
  }),
  part({
    id: "parts.cli_handlers",
    description: "The slash-command table of a line-based surface over ports: `/why /layers /sources /steps /plan /help /clear /status /export /undo /undo-action /memory /search /goals /model /project /email /cost /doctor /config /checkpoint`. It decides the route of `/plan` (graph pane or static render, sketch, pending approval, goal tasks), which probes `/doctor` runs for the backend in use, the order of the reads behind `/status`, `/cost` and `/memory`, one confirmation for a staged revert, and that a failed export is reported and not thrown.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["createCliHandlers"], types: ["CliAssistantPorts", "CliHandlerDriver", "CliDoctorPorts", "CliHandlerPorts", "CliCommandTable"] },
    operations: [
      { export: "createCliHandlers", description: "The dispatch table: each key is a command, each value a handler that takes the words after it.", input: obj(), code: [code("ports", "The assistant (as a getter), the session record, say, the driver, the file write, the formatters, the doctor probes and the settings ports (CliHandlerPorts).", "CliHandlerPorts")], output: anything }
    ],
    ports: [port("ports", "CliHandlerPorts", "Everything a handler reads or changes: the assistant, the session, the settings store, the file write and the formatters of the app's own types.")],
    effects: effects("reversible", ["whatever the assistant ports change (clear, undo, forget, restore, settings) once per command; one export file per /export"]),
    approval: "none",
    failure: reports("A failed export write is shown as text. A refusal (nothing to undo, usage) is returned text. A port that throws throws; the surface reports it.", []),
    limits: "It decides and sequences; the surface reads the line, owns the readline and the process, and supplies the assistant and the formatters of its own trace, plan and usage types.",
    docs: note("CLI handlers")
  })
];
const message = obj({ role: oneOf("system", "user", "assistant"), content: str }, ["role", "content"]);
const usage$1 = obj({ inputTokens: num, outputTokens: num, costUsd: num, cachedInputTokens: num, cacheWriteTokens: num }, ["inputTokens", "outputTokens"]);
const cliParts = [
  part({
    id: "parts.claude_cli_protocol",
    description: "The protocol of the local `claude -p` command, as pure functions: a transcript as a system prompt and one prompt (earlier turns framed as really said), the argument lists (no built-in tools, only the given MCP server, the prompt after `--`), reading the result (reply, usage with cache tokens counted in, the main model of several), stream-json read a chunk at a time with tool steps reported, the failure message, a code fence taken off a JSON reply, and the answers to the one-line requests of the read-only tool gate. The gate fails open: anything unreadable, missing or thrown is an allow.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["buildClaudePrompt", "buildClaudePlainArgs", "buildClaudeStreamArgs", "buildClaudeMcpConfig", "parseClaudeCliOutput", "primaryModelFromUsage", "claudeFailureMessage", "stripJsonCodeFence", "stripClaudeMcpToolPrefix", "createClaudeStreamReader", "answerClaudeToolGate", "EMPTY_CLAUDE_MCP_CONFIG"], types: ["ParsedClaudeCliOutput", "ClaudeMcpServer", "ClaudeStreamReader", "ClaudeToolGateHandlers"] },
    operations: [
      { export: "buildClaudePrompt", description: "The system prompt and the prompt of a transcript.", input: obj({ messages: { type: "array", items: message } }, ["messages"]), code: [], output: obj({ systemPrompt: str, prompt: str }) },
      { export: "buildClaudePlainArgs", description: "The arguments of a call with no tools and one JSON result.", input: obj({ systemPrompt: str, prompt: str, model: str }, ["systemPrompt", "prompt"]), code: [], output: list(str) },
      { export: "buildClaudeStreamArgs", description: "The arguments of a streamed call with one MCP server.", input: obj({ systemPrompt: str, prompt: str, mcpConfig: str, model: str }, ["systemPrompt", "prompt", "mcpConfig"]), code: [], output: list(str) },
      { export: "buildClaudeMcpConfig", description: "The `--mcp-config` text for one server named file-tools.", input: obj({ server: obj({ command: str, args: list(str), env: obj() }, ["command", "args", "env"]) }, ["server"]), code: [], output: str },
      { export: "parseClaudeCliOutput", description: "Reply, usage and model of a result object; text that is not JSON is the reply.", input: obj({ stdout: str }, ["stdout"]), code: [], output: obj({ reply: str, usage: usage$1, model: str }, ["reply"]) },
      { export: "claudeFailureMessage", description: "Stderr, else the result of an error object, else the exit code.", input: obj({ stdout: str, stderr: str, code: num }, ["stdout", "stderr"]), code: [], output: str },
      { export: "stripJsonCodeFence", description: "A fence around the whole reply taken off.", input: obj({ content: str }, ["content"]), code: [], output: str },
      { export: "createClaudeStreamReader", description: "Reads stream-json a chunk at a time.", input: obj(), code: [optional("onToolStep", "Gets each tool call of an assistant event.")], returns: "ClaudeStreamReader" },
      { export: "answerClaudeToolGate", description: "The reply line to one request line of the tool gate.", input: obj({ requestLine: str }, ["requestLine"]), code: [code("handlers", "onToolProposal, onToolResult, onToolExecute.", "ClaudeToolGateHandlers"), optional("log", "Where a failing handler is reported.")], output: str }
    ],
    effects: effects("none"),
    failure: never("Reading never throws: a result that is not JSON is the reply. The gate answers allow when it cannot decide."),
    limits: "It builds and reads text; the process and the socket are the client's ports. Output is read as the runner decodes it, so a character split between two chunks is not rejoined (as before). Exports to a framework do not carry it yet (support is missing).",
    docs: note("Claude command protocol")
  }),
  part({
    id: "parts.claude_cli_client",
    description: "A model client over the local `claude -p` command: plain calls, and calls where the command runs its own tool loop against a tool server (an MCP server the app names). The process and the loopback socket are ports, so it runs wherever the ports do (Node, or a desktop shell). Before a read-only tool runs, the tool server asks the client's caller through a gate on a loopback port; the gate fails open exactly as the protocol part says. The CLI's own tools stay off, the process runs in a folder with no project files, an abort kills the process, and the call can return an action the tool server staged. For developer testing only: a subscription login may not be used for a product.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["createClaudeCliClient", "ClaudeCliClient"], types: ["ProcessRunner", "ProcessEvents", "ToolGateHost", "ClaudeToolSurface", "ClaudeCliClientOptions"] },
    operations: [
      { export: "createClaudeCliClient", description: "The client.", input: obj({ claudePath: str, cwd: str, model: str }, ["cwd"]), code: [code("runner", "Starts the command.", "ProcessRunner"), optional("gate", "The loopback host of the tool gate; needed for calls with tools.", "ToolGateHost"), optional("tools", "The tool server: whether it is available, its command, folder and environment, and what to do after a call.", "ClaudeToolSurface")], returns: "ClaudeCliClient" },
      { export: "createClaudeCliClient", method: "callChatSync", description: "A plain call.", input: obj({ messages: { type: "array", items: message } }, ["messages"]), code: [optional("options", "model, signal, onUsage.")], output: str },
      { export: "createClaudeCliClient", method: "callChatStructured", description: "A call with tools, or a plain call with a fence taken off.", input: obj({ messages: { type: "array", items: message } }, ["messages"]), code: [optional("tools", "The tool definitions."), optional("options", "onToolProposal, onToolResult, onToolExecute, onToolStep, onUsage, signal, model, structuredOutput.")], output: obj({ content: str }) }
    ],
    ports: [port("runner", "ProcessRunner", "Starts a command with no input and reports its output."), port("gate", "ToolGateHost", "Listens on a loopback port for the tool gate.", { required: false })],
    modelCalls: "1",
    effects: effects("reversible", ["whatever the tool server does (it stages writes, shell commands and mail for approval)"], ["the model, through the command"]),
    failure: closed("Rejects with the command's own message when it exits with a failure or cannot start, and when tools are asked for without a tool surface or a gate host. The tool gate itself never fails closed.", ["Error"]),
    limits: "It does not start the tool server or know its tools: the app does. A call with tools has no limit of its own on how long the command runs. Exports to a framework do not carry it yet (support is missing).",
    docs: note("Claude command client")
  }),
  part({
    id: "parts.claude_cli_host_client",
    description: "A model client over the local `claude -p` command for a desktop shell whose native side starts the command, builds its arguments and keeps the tool server: the client asks the host for a plain call or a call with tools, ends a call the person stops, turns an action the tool server staged into the app's own response, and uses the same prompt, reply reading, fence stripping and usage as the other command client. Calls with tools are refused unless the app allows them. For developer testing only: a subscription login may not be used for a product.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["createClaudeHostClient", "ClaudeHostClient"], types: ["ClaudeHost", "ClaudeHostCall", "ClaudeHostToolOutcome", "ClaudeHostClientOptions"] },
    operations: [
      { export: "createClaudeHostClient", description: "The client.", input: obj({ fileTools: { type: "boolean" }, unavailableMessage: str }), code: [code("host", "Runs the command: a plain call, a call with tools, a cancel and a request id.", "ClaudeHost"), optional("stagedResponse", "Turns the staged action's record text into the response that carries it.")], returns: "ClaudeHostClient" },
      { export: "createClaudeHostClient", method: "callChatSync", description: "A plain call.", input: obj({ messages: { type: "array", items: message } }, ["messages"]), code: [optional("options", "model, signal, onUsage.")], output: str },
      { export: "createClaudeHostClient", method: "callChatStructured", description: "A call with tools, or a plain call with a fence taken off.", input: obj({ messages: { type: "array", items: message } }, ["messages"]), code: [optional("tools", "The tool definitions."), optional("options", "onToolStep, onUsage, signal, model, structuredOutput.")], output: obj({ content: str }) }
    ],
    ports: [port("host", "ClaudeHost", "The native side that runs the command.")],
    modelCalls: "1",
    effects: effects("reversible", ["whatever the tool server does (it stages writes and shell commands for approval)"], ["the model, through the command"]),
    failure: closed("Rejects with the host's own error, with an abort error when stopped before it starts, and when tools are asked for without being allowed.", ["Error"]),
    limits: "No tool gate on this side: the host owns the tool server and the loopback gate, so a read-only gate is the host's. Exports to a framework do not carry it yet (support is missing).",
    docs: note("Claude command host client")
  }),
  part({
    id: "parts.claude_cli_node",
    description: "The Node ports of the claude command client: a process runner over node:child_process (no input, piped output, UTF-8 per chunk) and the loopback TCP host of the tool gate (newline-delimited requests, one reply each, a peer that resets is ignored).",
    kind: "code",
    role: "wiring",
    implementation: { import: APP_NODE, exports: ["createNodeProcessRunner", "createNodeToolGateHost"] },
    operations: [
      { export: "createNodeProcessRunner", method: "spawn", description: "Starts the command.", input: obj({ command: str, args: list(str), cwd: str }, ["command", "args", "cwd"]), code: [code("events", "Output, error and end.", "ProcessEvents")], returns: "ProcessRunner" },
      { export: "createNodeToolGateHost", method: "listen", description: "Opens the gate on a free loopback port.", input: obj(), code: [code("handle", "Answers one request line.")], returns: "ToolGateHost" }
    ],
    effects: effects("irreversible", [], ["a loopback port; the command it runs"]),
    failure: closed("Rejects when the port cannot be bound. A start failure goes to `onError`.", ["Error"]),
    docs: NODE_NOTE
  })
];
const state = obj({ id: str, value: anything, source: oneOf("pinned", "user", "default"), locked: bool, reason: str }, ["id", "value", "source", "locked"]);
const row = obj({ id: str, value: anything, source: oneOf("pinned", "user", "default"), locked: bool, reason: str, description: str, kind: oneOf("switch", "mode", "budget"), default: anything, choices: list(str), min: num, max: num, who: oneOf("user", "operator"), requires: list(str), caution: str, env: str, changeable: bool, why: str }, ["id", "value", "source", "locked", "description", "kind", "default", "who", "requires", "changeable"]);
const idArg$1 = obj({ id: str }, ["id"]);
const featureParts = [
  part({
    id: "parts.features",
    description: "Feature switches of an app: on/off switches, modes with named choices and bounded numbers, each with a default, who may change it, what it requires and a caution. The value is the operator's environment variable, else the user's saved choice, else the default; a change that is not allowed is refused with a reason.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["createFeatures", "resolveFeatures", "parseFeatureValue", "featureOn", "featureMode", "featureBudget"], types: ["FeatureDef", "FeatureKind", "FeatureValue", "FeatureSource", "FeatureState", "FeatureRow", "FeatureChange", "FeatureReset", "Features", "FeaturesOptions"] },
    operations: [
      { export: "createFeatures", description: "The features of an app over its settings store.", input: obj({ key: str, env: obj() }), code: [code("defs", "The features (FeatureDef): id, kind, default, who, requires, caution, locked, env.", "FeatureDef"), code("store", "Where the user's choices are kept (one object under the key `features`).", "SettingsStore")], returns: "Features" },
      { export: "createFeatures", method: "states", description: "Every feature's state, in order.", input: obj(), code: [], output: list(state), returns: "FeatureState" },
      { export: "createFeatures", method: "warnings", description: "One line per switched-on feature of `requiresWarn` that does nothing because a switch it needs is off.", input: obj(), code: [], output: list(str) },
      { export: "createFeatures", method: "get", description: "One feature's state.", input: idArg$1, code: [], output: state, returns: "FeatureState" },
      { export: "createFeatures", method: "on", description: "Whether a switch is on.", input: idArg$1, code: [], output: bool },
      { export: "createFeatures", method: "mode", description: "The choice a mode is at.", input: idArg$1, code: [], output: str },
      { export: "createFeatures", method: "budget", description: "The number a budget is at.", input: idArg$1, code: [], output: num },
      { export: "createFeatures", method: "settings", description: "Rows for a settings screen: state, description, caution, who may change it, and why not now.", input: obj(), code: [], output: list(row), returns: "FeatureRow" },
      { export: "createFeatures", method: "set", description: `Save the user's choice, or refuse with a reason. A string is read as typed ("on", "gated", "12").`, input: obj({ id: str, value: anything }, ["id", "value"]), code: [], output: obj({ ok: bool, state, notes: list(str), reason: str }, ["ok"]), returns: "FeatureChange" },
      { export: "createFeatures", method: "reset", description: "Remove the user's choice of one feature, or of all.", input: obj({ id: str }), code: [], output: obj({ ok: bool, cleared: list(str), reason: str }, ["ok"]), returns: "FeatureReset" },
      { export: "resolveFeatures", description: "The same rule without a store: states from definitions, saved choices and the environment.", input: obj({ persisted: anything, env: obj() }, []), code: [code("defs", "The features.", "FeatureDef")], output: list(state), returns: "FeatureState" },
      { export: "parseFeatureValue", description: "Read a typed-in word for a feature, or say why it does not fit.", input: obj({ raw: str }, ["raw"]), code: [code("def", "The feature.", "FeatureDef")], output: obj({ ok: bool, value: anything, reason: str }, ["ok"]) },
      { export: "featureOn", description: "A switch's value in resolved states.", input: obj({ id: str }, ["id"]), code: [code("states", "Resolved states.", "FeatureState")], output: bool },
      { export: "featureMode", description: "A mode's value in resolved states.", input: obj({ id: str }, ["id"]), code: [code("states", "Resolved states.", "FeatureState")], output: str },
      { export: "featureBudget", description: "A budget's value in resolved states.", input: obj({ id: str }, ["id"]), code: [code("states", "Resolved states.", "FeatureState")], output: num }
    ],
    ports: [port("store", "SettingsStore", "Where the user's choices are kept.")],
    effects: effects("reversible", ["the user's feature choices under one settings key"]),
    approval: "none",
    failure: reports("set and reset return ok false with a reason for an unknown feature, a locked, pinned or operator feature, a missing requirement or a value that does not fit. A pin that is not clearly on or off holds a switch off. Definitions that repeat an id, require what does not exist or require each other in a circle throw when built. A store that fails throws.", [], ["Error"]),
    codegen: [{ template: "wiring.features", use: "wiring", operation: "createFeatures", provides: ["SettingsStore"] }],
    limits: "A feature can say `requiresWarn` (an off requirement leaves its value and is reported by `warnings`, as Aielia's reasoning layers do) or `follows` another switch (it has no switch of its own). It decides what each feature is; what a feature does is the app's code, which asks featureOn, featureMode or featureBudget. Exports to a framework do not carry features.",
    docs: note("Feature switches")
  }),
  part({
    id: "parts.settings_env_view",
    description: "The views of an app's one settings table that its surfaces need: which keys are secret, which variable pins each key on the command line and in a build, the environment of one surface read into config overrides (only for variables that are set, so an absent one never shadows a saved value), the keys with a fixed set of words, the plain-words help and the check for a bad positive number. A new setting is one entry in the table.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["settingsEnvView", "sharedSurface"], types: ["EnvSurface", "EnvKeySpec", "SettingsEnvView"] },
    operations: [
      { export: "settingsEnvView", description: "Define the settings of a table (with rules) and derive every view from it.", input: obj({}), code: [code("table", "Per key: type, default, choices, secret, env, buildEnv, fromEnv, help (SettingDef).", "SettingDef"), optional("rules", "Combinations that cannot work (a function of the whole config returning the problem).")], returns: "SettingsEnvView" },
      { export: "settingsEnvView", method: "envOverridesFrom", description: "The overrides one surface's environment gives; warnings go to the sink.", input: obj({ env: obj(), surface: oneOf("cli", "vite") }, ["env", "surface"]), code: [optional("warn", "Where warnings go (default the console).")], output: obj() },
      { export: "settingsEnvView", method: "envVarFor", description: "The variable that can pin each key on a surface.", input: obj({ surface: oneOf("cli", "vite") }, ["surface"]), code: [], output: obj() },
      { export: "settingsEnvView", method: "findInvalidNumeric", description: "The positive-number settings that hold something else.", input: obj({ config: obj(), surface: oneOf("cli", "vite"), keys: list(str) }, ["config"]), code: [], output: list(str) }
    ],
    effects: effects("none"),
    failure: reports("Never throws on its own; a bad environment value becomes a warning and the key is left unset.", [], []),
    limits: "The table, the wording of its help and what each setting does are the app's. It reads no environment itself: the caller passes it in. Exports to a framework do not carry it (support is missing).",
    docs: note("Settings environment view")
  }),
  part({
    id: "parts.layer_switches",
    description: "The user-facing on/off surface for a set of reasoning layers (or checks), over rows of data with one environment flag each: the saved choices are written into the environment the layers already read, an operator's own value wins and shows as pinned, a layer without a flag is locked, a follower is on exactly when its leader is, and a layer whose requirement is off is reported, not changed. Also the change of one choice (refusing an unknown, locked or following id), the cleaning of a saved value and the grouped listing.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["createLayerSwitches", "LayerSettingError"], types: ["LayerRowBase", "LayerChoices", "AppliedLayers", "LayerSwitchesOptions", "LayerSwitches"] },
    operations: [
      { export: "createLayerSwitches", description: "The switches of a row table.", input: obj({}), code: [code("rows", "One row per layer: id, group, flag, defaultOn, summary, cost, evidence, caution, followsLayer, requires.", "LayerRowBase"), code("options", "`sections` (the groups in order with their headings), `footer` (lines after the groups) and `listHint` (what an unknown id points to).", "LayerSwitchesOptions")], returns: "LayerSwitches" },
      { export: "createLayerSwitches", method: "applyLayerSettings", description: "Make an environment reflect the choices; idempotent; returns the ids pinned by a value set elsewhere.", input: obj({ choices: obj(), env: obj() }, ["env"]), code: [], output: obj({ pinned: list(str) }) },
      { export: "createLayerSwitches", method: "effectiveState", description: "What a layer does now: the saved choice, else its default; a pinned layer reports its environment value.", input: obj({ id: str, choices: obj(), pinned: list(str), env: obj() }, ["id", "env"]), code: [], output: bool },
      { export: "createLayerSwitches", method: "withLayerChoice", description: "The choices after setting (or, with undefined, clearing) one layer; throws LayerSettingError for an unknown, locked or following id.", input: obj({ choices: obj(), id: str, on: bool }, ["id"]), code: [], output: obj() },
      { export: "createLayerSwitches", method: "sanitizeLayerChoices", description: "Only the known, toggleable layers with a boolean.", input: obj({ raw: anything }, ["raw"]), code: [], output: obj() },
      { export: "createLayerSwitches", method: "layerWarnings", description: "One line per layer that is on but does nothing because a layer it needs is off.", input: obj({ choices: obj(), pinned: list(str), env: obj() }, ["env"]), code: [], output: list(str) },
      { export: "createLayerSwitches", method: "formatLayerListing", description: "The grouped listing with marks (on, off, locked, follows), notes (changed, pinned), cost, evidence, needs and caution.", input: obj({ choices: obj(), pinned: list(str), env: obj() }, ["env"]), code: [], output: str }
    ],
    effects: effects("reversible", ["the environment object it is given (the layers' own flags)"]),
    failure: closed("withLayerChoice throws LayerSettingError for a change that is not allowed; nothing else throws.", ["LayerSettingError"]),
    limits: "What the rows say (flags, defaults, cost and evidence wording) and what each layer does are the app's. It sits on the `features` resolution for the saved-choice-else-default rule; `requires` is reported and never enforced. Exports to a framework do not carry it (support is missing).",
    docs: note("Layer switches")
  }),
  part({
    id: "parts.mode_flag",
    description: "The readers of a mode-valued switch from one `mode` feature definition: the word a variable holds (unset or empty is the default; a word that is not one of the choices warns once on stderr and reads as the default), the value of an environment object, and whether the mode is `enabled`. An app's flag module is one line per switch.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["modeFromEnv", "modeReaders", "choiceOrDefault", "formatSwitchMap"], types: ["ModeReaders"] },
    operations: [
      { export: "modeReaders", description: "The readers of one mode definition.", input: obj({}), code: [code("def", "The mode feature (FeatureDef of kind mode: choices, default, env).", "FeatureDef")], returns: "ModeReaders" },
      { export: "modeReaders", method: "normalize", description: "The word a variable holds, or the default with a warning naming the variable.", input: obj({ raw: str, varName: str }, []), code: [], output: str },
      { export: "modeReaders", method: "resolve", description: "The value of an environment object.", input: obj({ env: obj() }, ["env"]), code: [], output: str },
      { export: "modeReaders", method: "enabled", description: "Whether the mode is `enabled`; an undefined mode counts as the default.", input: obj({ mode: str }, []), code: [], output: bool },
      { export: "choiceOrDefault", description: "A reader giving the word when it is one of the choices and the fallback for anything else.", input: obj({}), code: [code("choices", "The words."), code("fallback", "What anything else reads as.")] },
      { export: "formatSwitchMap", description: "A saved map of switches as one line (`id=on id=off`), or the given text when the map is empty.", input: obj({ value: obj(), empty: str }, ["empty"]), code: [], output: str },
      { export: "modeFromEnv", description: "The word one variable holds, read by the feature rule.", input: obj({ raw: str, varName: str }, []), code: [code("def", "The mode feature.", "FeatureDef")], output: str }
    ],
    effects: effects("reversible", ["one warning line on stderr for a word that is not a choice"]),
    failure: reports("Never throws; an unknown word is the default with a warning.", [], []),
    limits: "The words, the default and what a mode does are the app's. Exports to a framework do not carry it (support is missing).",
    docs: note("Mode flag readers")
  }),
  part({
    id: "parts.layer_telemetry",
    description: "Writes the outcome row of a reasoning layer (enums, counts, ids and costs only, built by the harness) to the local experience store under a key. Observational: no row, an unavailable store or a store that throws changes nothing.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["recordLayerTelemetry"] },
    operations: [
      { export: "recordLayerTelemetry", description: "Store a copy of one row under a key.", input: obj({ row: obj(), key: str }, ["key"]), code: [code("store", "The experience store.")] }
    ],
    effects: effects("reversible", ["one entry of the experience store"]),
    failure: reports("Never throws.", [], []),
    limits: "What the rows say is the harness's. Exports to a framework do not carry it (support is missing).",
    docs: note("Layer telemetry")
  })
];
const documentRef = obj({ id: str, path: str, name: str, extension: str, size: num }, ["id", "path", "name", "extension", "size"]);
const folderInputs = obj({ root: str, extensions: list(str), maxFiles: num, maxDepth: num, maxEntriesPerFolder: num, maxFileBytes: num, maxChars: num, maxHtmlChars: num, skipFolders: list(str), includeHidden: bool }, ["root"]);
const folderCode = [code("fs", "The folder's files (FsBackend: readTextFile(path) → text or undefined, writeTextFile(path, text), removeFile, mkdir, readDir; optional realpath and stat); it needs stat, and realpath to see links.", "FsBackend"), optional("extractors", "Readers for other formats by extension, e.g. Word: (path, ref) => text."), optional("mayRead", "The permission rule, asked before a document is listed or read.", "DocumentGate")];
const DECISION_CASES = "adapter/tests/test_export_app_design_decisions.py";
const DIGEST_CASES = "adapter/tests/test_export_app_design_digest.py";
const DECISION_CASES_MASTRA = "adapter/tests/test_export_app_design_decisions_mastra.py";
const filesParts = [
  part({
    id: "parts.documents",
    ...exported(),
    description: "The documents of a folder as items a judgement can be run over: a walk with limits, text of plain text, markdown and HTML, and a gate that is asked before a document is read.",
    kind: "code",
    role: "step",
    implementation: {
      import: RUNTIME,
      exports: ["listDocuments", "readDocument", "documentModelInput", "documentJudgeParts", "excludingGate", "escapeFileName", "unescapeFileName", "DOCUMENT_DEFAULT_EXTENSIONS", "DOCUMENT_DEFAULT_SKIP_FOLDERS"],
      types: ["DocumentRef", "DocumentText", "DocumentGate", "DocumentExtractor", "DocumentFolder", "DocumentListing", "DocumentRead"]
    },
    operations: [
      {
        export: "listDocuments",
        description: "The documents under the folder, by name, with what was left out and why. Links are never followed.",
        input: folderInputs,
        code: folderCode,
        output: obj({ documents: list(documentRef), skipped: list(obj({ path: str, reason: str })), truncated: str }, ["documents", "skipped"]),
        returns: "DocumentListing"
      },
      {
        export: "readDocument",
        description: "One document as text. The gate is asked first and a refused document is never opened.",
        input: obj({ root: str, ref: documentRef }, ["root", "ref"]),
        code: [...folderCode, code("ref", "The document, from listDocuments.", "DocumentRef")],
        output: obj({ ok: bool, document: obj({ ref: documentRef, text: str, truncated: bool }), reason: str }, ["ok"]),
        returns: "DocumentRead"
      },
      {
        export: "documentModelInput",
        description: "What a model is shown of one document: its escaped name and text inside the outside-content tags, or a refusal with no text.",
        input: obj({ root: str, ref: documentRef }, ["root", "ref"]),
        code: [...folderCode, code("ref", "The document, from listDocuments.", "DocumentRef")],
        output: obj({ ok: bool, text: str, reason: str }, ["ok"]),
        returns: "ModelInput"
      },
      {
        export: "documentJudgeParts",
        description: "The id, basis, render and readId of a batch judgement over documents. The model is shown the id escaped; readId reads its answer back, so entryId can return the entry's text as it is. Optional second argument { basis: 'content' | 'size' } (default 'content'): content is a hash of the text the model would see, so any edit is noticed; size is the file size alone.",
        input: obj({ root: str }, ["root"]),
        code: folderCode
      },
      { export: "excludingGate", description: "A gate that refuses documents by folder name, file name or path prefix.", input: obj({ excluded: list(str) }, ["excluded"]), code: [], returns: "DocumentGate" },
      { export: "escapeFileName", description: "A name safe to show: backslashes doubled, hidden and reordering characters as \\u{..}.", input: obj({ name: str }, ["name"]), code: [], output: str },
      { export: "unescapeFileName", description: "The name a model was shown, read back as the real name. An ordinary name comes back unchanged.", input: obj({ shown: str }, ["shown"]), code: [], output: str }
    ],
    ports: [port("fs", "FsBackend", "The folder's files.", { nodePort: "files" }), port("mayRead", "DocumentGate", "The permission rule.", { required: false })],
    effects: effects("read", ["files under the folder"]),
    failure: closed("A document that cannot be read is a refusal with a reason, not a throw. listDocuments throws for a backend without stat or a folder that cannot be resolved. A listing that stopped early says so in `truncated`.", ["Error"]),
    codegen: [
      {
        template: "step.list_documents",
        use: "step",
        operation: "listDocuments",
        config: { port: "folder_port" },
        supplied: ["root", "extensions", "maxFiles", "maxDepth", "maxEntriesPerFolder", "maxFileBytes", "maxChars", "maxHtmlChars", "skipFolders", "includeHidden"],
        provides: ["FsBackend", "DocumentGate"]
      }
    ],
    outsideText: [{ field: "document", wrapped: false }, { field: "text", wrapped: true }],
    limits: "No Word or PDF reader here: give `extractors`. Text files only through the backend; a file with a NUL byte or U+FFFD is `not text`. Links are skipped, so a folder of links lists nothing. HTML is read up to maxHtmlChars. The judge basis is a hash of the document text by default, so any edit within maxChars is noticed (it reads each document once more); basis 'size' compares the file size alone, and then an edit that keeps the size is not noticed. A record kept under one basis is judged again once under the other.",
    docs: note("Documents of a folder")
  }),
  part({
    id: "parts.report_file",
    // Run through the exported digest action of the meeting-digest design: grouped by owner, a note with no answer counted, a changed note counted
    // not listed, a model's markup kept inside one line, and the report not listed as a note (test_export_app_design_digest.py, all four frameworks).
    support: { langgraph: "partial", crewai: "partial", mastra: "partial", microsoft_agent_framework: "partial" },
    supportCases: { langgraph: DIGEST_CASES, crewai: DIGEST_CASES, mastra: DIGEST_CASES, microsoft_agent_framework: DIGEST_CASES },
    description: "One report file written from kept judgement records: grouped by a field of the record or of the elements of a list in it, each line with its source path, and a count of the items with no current record. Written by the app, never by a model, through a temp file and a rename.",
    kind: "code",
    role: "step",
    implementation: { import: RUNTIME, exports: ["buildReport", "writeReport"], types: ["ReportOptions", "ReportFileOptions", "ReportRow", "ReportText", "ReportResult"] },
    operations: [
      {
        export: "writeReport",
        description: "Reads the records that are on their items' current basis (judgedRecords), builds the report and writes it as `<folder>/<fileName>`. Items with no current record are counted, not listed. Replaces a report the app wrote earlier; refuses any other file of that name.",
        input: obj({ items: list(documentRef), folder: str, fileName: str, title: str, groupBy: str, itemsField: str }, ["items", "folder", "fileName", "title"]),
        code: [
          code("spec", "The item's id and basis: the one the judgement used (documentJudgeParts)."),
          code("store", "The record store that holds the answers (RecordStore).", "RecordStore"),
          code("fs", "The folder's files (FsBackend); it needs stat, and rename for an atomic write. Without rename the file is written in place.", "FsBackend")
        ],
        output: obj({ written: str, answered: num, listed: num, unanswered: num, groups: num, atomic: bool, truncated: bool }, ["written", "answered", "listed", "unanswered", "groups", "atomic", "truncated"]),
        returns: "ReportResult"
      },
      {
        export: "buildReport",
        description: "The report text alone, from rows of {id, record}: no file is touched.",
        input: obj({ rows: list(obj({ id: str, record: {} }, ["id", "record"])), unanswered: num, title: str, groupBy: str, itemsField: str }, ["rows", "unanswered", "title"]),
        code: [],
        output: obj({ text: str, answered: num, listed: num, unanswered: num, groups: num, truncated: bool }, ["text", "answered", "listed", "unanswered", "groups", "truncated"]),
        returns: "ReportText"
      }
    ],
    ports: [port("fs", "FsBackend", "The folder's files.", { nodePort: "files" })],
    effects: effects("reversible", ["one report file in the folder: a report the app wrote earlier is replaced; any other file is refused"]),
    failure: closed("Throws for a file name that is not a plain .md or .txt name, a folder that is not a full path or does not exist, a target that is a folder, a link that leads out of the folder, an existing file that is not a report the app wrote, or a write that fails (the old report stays whole and the temp file is removed).", ["Error", "PathOutsideWorkspaceError"]),
    codegen: [
      {
        template: "step.write_report",
        use: "step",
        operation: "writeReport",
        config: { judgement: "judgement", folder_setting: "setting", file_setting: "setting", title: "text", group_by: "group_field", items_field: "list_field" },
        optional: ["group_by", "items_field"],
        supplied: ["folder", "fileName", "title", "groupBy", "itemsField"],
        provides: ["FsBackend"]
      }
    ],
    outsideText: [{ field: "text", wrapped: false }],
    limits: "Reports only on kept judgement records. The model's words are data in it, cleaned of line breaks, hidden characters and markup and cut at 500 characters; the text, the folder and the file name come from the app. One group level. The first line is a marker comment: a file without it is never replaced. Cut at 1,000,000 characters (`truncated`).",
    docs: note("Report file")
  }),
  part({
    id: "parts.file_move",
    // Run through the exported plan_* and apply_* flows: the decision cases of the document app (move approved, declined, refused after a change,
    // undo, undo leaves an edited file alone). LangGraph, CrewAI and Microsoft Agent Framework with approval in the node service, Mastra with the
    // apply step suspending the workflow and the host resuming it (tests with a second case file, test_export_app_design_decisions_mastra.py).
    support: { langgraph: "partial", crewai: "partial", mastra: "partial", microsoft_agent_framework: "partial" },
    supportCases: { langgraph: DECISION_CASES, crewai: DECISION_CASES, mastra: DECISION_CASES_MASTRA, microsoft_agent_framework: DECISION_CASES },
    description: "Moves files inside a folder: staged, shown exactly, applied against the fingerprint of what was shown, logged first, and undone only while each file is as the move left it.",
    kind: "code",
    role: "step",
    implementation: { import: RUNTIME, exports: ["createFileMover"], types: ["MoveState", "MoveRequest", "MovePayload", "MoveResult", "MovePlan", "FileMoverOptions", "FileMover"] },
    operations: [
      {
        export: "createFileMover",
        description: "The move kind and undo kind for approvals, and the log. The move kind takes {moves: [{from, to}]}; the undo kind {actionId}.",
        input: obj({ root: str, maxMoves: num, protectedFolders: list(str) }, ["root"]),
        code: [
          code("fs", "The folder's files; it needs rename and stat, and realpath to see links.", "FsBackend"),
          code("store", "Keeps the log.", "ChangeLogStore"),
          optional("fingerprint", "What identifies a file's content; app-node has a byte-exact one."),
          optional("now", "Clock."),
          optional("newId", "Id maker.")
        ],
        returns: "FileMover"
      },
      {
        export: "createFileMover",
        method: "planMoves",
        description: "Checks wanted moves one by one with the rules staging uses and keeps those that pass, so one bad name does not refuse the rest. Nothing is moved or staged. Moves beyond maxMoves come back in `later`.",
        input: obj({ requests: list(obj({ from: str, to: str }, ["from", "to"])) }, ["requests"]),
        code: [],
        output: obj({
          moves: list(obj({ from: str, to: str }, ["from", "to"])),
          refused: list(obj({ from: str, to: str, reason: str }, ["from", "to", "reason"])),
          later: list(obj({ from: str, to: str }, ["from", "to"]))
        }, ["moves", "refused", "later"]),
        returns: "MovePlan"
      }
    ],
    ports: [port("fs", "FsBackend", "The folder's files.", { nodePort: "files" }), port("store", "ChangeLogStore", "Keeps the log.")],
    effects: effects("reversible", ["files under the folder, by rename; the log"]),
    approval: "built_in",
    failure: closed("Refused at staging with an error (planMoves reports these per move instead, with the reason): a path outside the folder or through a link, a link, a folder, a missing file, a destination that exists, duplicates, chains, protected folders, an unsafe destination name. At approval: refused when anything changed, not_applied when nothing moved, a result with `failed` when some moves failed.", ["Error", "NotAppliedError"]),
    codegen: [{ template: "decision.file_move", use: "decision", operation: "createFileMover", provides: ["FsBackend", "ChangeLogStore"] }],
    limits: "Only approval applies a move: use it through parts.approval, and never offer approve to a model. Files only, never overwriting. A backend without rename is refused. One process. A folder made for a destination is not removed by undo. A move onto a name taken after the last check can replace it on a backend whose rename replaces.",
    docs: note("Moving files")
  })
];
const harnessParts = [
  part({
    id: "parts.harness_turn",
    description: "Runs one turn through the 11-layer harness and returns it structured: completed with the harness result, or paused with its checkpoint. Keeps the checkpoint at every iteration, resumes the run a crash or a pause left behind, counts resume attempts before each try and discards a checkpoint that has failed twice, and cleans up checkpoint and counter when the turn ends for good. Collects the layer reports and the last verification result.",
    kind: "code",
    role: "step",
    implementation: { import: RUNTIME, exports: ["runHarnessTurn", "discardPausedHarnessRun", "harnessTurnStatus", "clearHarnessTurn", "harnessTurnRunId", "resumeAttemptsKey", "RESUME_ATTEMPT_CAP"], types: ["HarnessTurnParams", "HarnessTurnOutcome", "HarnessTurnStores", "HarnessTurnStatus"] },
    operations: [
      {
        export: "runHarnessTurn",
        description: "Run the turn, or resume the stored run of the session. An intentional pause (the options' shouldPause) keeps the checkpoint; any other end, or a throw, removes it and the counter unless keepCheckpointOnError says to keep it. Errors (an escalation halt among them) are rethrown unchanged.",
        input: obj({}),
        code: [
          code("params", "Everything as one object. `sessionId`, `objective`, `successCriteria`; the stores (`checkpointStore`, `memory`, optionally `experienceStore`); `options`, a function that builds the harness run options (the hooks and flags), called inside the guarded section so the part can add the run id, the checkpoint, the layer-activity and the verification wiring; `proposer`, the tool executor the harness drives each iteration (with the loop part's stepToolLoop inside, the 11 layers drive the tool calls); and the hooks `onCheckpoint` (each checkpoint, just before it is saved), `onCheckpointDiscarded`, `onFinished` (the outcome, for telemetry) and `keepCheckpointOnError` (for a thrown error, whether the checkpoint stays for a later resume: a question for the user).", "HarnessTurnParams")
        ],
        output: obj({ status: oneOf("paused", "completed"), lastVerification: obj(), layerActivity: list(obj()) }, ["status", "layerActivity"]),
        returns: "HarnessTurnOutcome"
      },
      { export: "discardPausedHarnessRun", description: "Drop the paused run of a session: its checkpoint and its attempt counter.", input: obj({ sessionId: str }, ["sessionId"]), code: [code("stores", "{ checkpointStore, memory }.", "HarnessTurnStores")] }
    ],
    ports: [
      port("params", "HarnessTurnParams", "The turn's parameters, with three stores among them: `checkpointStore` (where the run's checkpoint is kept, under `harness-checkpoint:turn:<sessionId>`), `memory` (the resume-attempt counter, under `resume-attempts:<sessionId>`) and `experienceStore` (what the recovery layer learns from and teaches; optional)."),
      port("stores", "HarnessTurnStores", "`{ checkpointStore, memory }`, to drop a paused run.", { required: false })
    ],
    modelCalls: "0",
    effects: effects("reversible", ["the harness checkpoint", "the resume-attempt counter", "the experience store, when learning is on"]),
    failure: reports("A harness run that throws is rethrown after the cleanup; a pause is a result, not an error.", ["paused", "completed"], ["Error"]),
    limits: "It adds no model call of its own: the layers' calls come from the hooks in the options, which the app builds (each behind its own switch). It does not choose what a plan pause is, which facts seed the beliefs or how a classification maps to risk: those are the app's. The 11 layers are a Node library; a Python framework would need the service, so support stays missing in all four frameworks.",
    docs: note("Harness turn")
  }),
  part({
    id: "parts.harness_options",
    description: "Puts the options of one harness run together. The harness takes one object with dozens of hooks and switches that an app wires from its own flags; the part holds how the object is built: a switch that is off leaves its key present with undefined (the harness reads that as not wired), a hook is built only when its condition holds, a group of keys exists only while its condition holds, entries apply in order, and the harness's layer reports and the supervisor's lines are forwarded as layer-activity events to the app's one event channel (a line cut to 200 characters). Typed over the options type the caller gives, so each key must be given what the harness expects.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["harnessOptionsBuilder", "forwardLayerActivity", "layerLine"], types: ["HarnessOptionEntry", "HarnessOptionsBuilder", "LayerReport", "LayerEvent"] },
    operations: [
      { export: "harnessOptionsBuilder", description: "The typed helpers for one options type: set(key, value), gated(key, on, make), flag(key, on), flags(table of [key, on]), group(on, make) and assemble(entries).", input: obj({}), code: [], returns: "HarnessOptionsBuilder" },
      { export: "forwardLayerActivity", description: "The hook that passes each layer report to the app's event channel; nothing without a channel.", input: obj({}), code: [optional("emit", "The app's event channel.")] },
      { export: "layerLine", description: "The layer-activity event for one line of a named layer, its reason cut to a length (default 200).", input: obj({ layer: str, fired: bool, reason: str, max: num }, ["layer", "fired", "reason"]), code: [] }
    ],
    effects: effects("none"),
    failure: reports("Never throws on its own; a function the app gives is called only while its condition holds.", [], []),
    limits: "Which hooks exist, the flags that switch them, what each hook does and the events are the app's: they are passed in. It adds no model call. Exports to a framework do not carry it (support is missing).",
    docs: note("Harness options")
  }),
  part({
    id: "parts.harness_checks",
    description: "The semantic checks of one harness run, by name: a contradiction check, a change reviewer, a failure matcher, a criterion-coverage check, a constraint judge, a task-completion check, competing hypotheses with their judge, a reviewer revision, standing constraints and a token budget. Each check is one port, typed from the harness's own options, with one gate; a check whose gate is off is never read and leaves its key present with undefined, a group of keys exists only while its gate holds. Returns the entries by name for the options builder, so the app keeps the order of the keys.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["semanticCheckEntries"], types: ["SemanticChecks", "SemanticCheckGates", "SemanticCheckExtras", "SemanticCheckEntries"] },
    operations: [
      { export: "semanticCheckEntries", description: "The entries for each semantic check by name, from the checks, the gates and the extras (the hooks and values that ride with a group).", input: obj({}), code: [code("o", "The options builder of parts.harness_options."), code("checks", "One function per named check.", "SemanticChecks"), code("gates", "One switch per check; truthy wires it.", "SemanticCheckGates"), optional("extras", "The hooks and values that ride with a group.")], returns: "SemanticCheckEntries" }
    ],
    effects: effects("none"),
    failure: reports("Never throws on its own; a check is called only while its gate holds.", [], []),
    limits: "What each check asks the model, the flags and the plan behind the gates and the wording of notes are the app's. It adds no model call. Exports to a framework do not carry it (support is missing).",
    docs: note("Harness checks")
  }),
  part({
    id: "parts.harness_turn_context",
    description: "What one harness turn needs around its options. Escalation plans: resolved once from the opening state, the failure-matcher layer judged as it stands after one failure and first in the call budget (adaptive), the adaptive decision recorded next to a shadow run, a live plan re-resolved with fresh failure counts. Fact seeding: prior eligible facts re-seeded once (the last N, not new), then only this turn's facts (new), plus the deduplicated list a change is held against. Telemetry: one outcome row per turn under a unique id, a shadow row, a feedback row against the previous turn, never throwing. Per-layer model-use counting and the notes of tasks the completion check refused.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["resolveTurnPlans", "createFactSeeder", "reviewFactStatements", "createTurnTelemetry", "createLayerUse", "createTaskNotes"], types: ["ResolvePlan", "TurnPlansOptions", "TurnPlans", "FactSeedOptions", "TelemetrySink", "TurnTelemetryOptions", "MeasuredUse", "TurnTelemetry"] },
    operations: [
      { export: "resolveTurnPlans", description: "The plan, the failure plan, the shadow decision and the live plan of a turn, from a resolver the app binds to its signals.", input: obj({}), code: [code("options", "`mode`, `runState`, `resolve(mode, state, extra?)`, optional `failureLayer`.", "TurnPlansOptions")], returns: "TurnPlans" },
      { export: "createFactSeeder", description: "The harness fact extractor: prior eligible facts once, then this turn's facts on every call.", input: obj({}), code: [code("options", "`facts`, `current`, `text`, `isPriorEligible`, optional `keepCurrent`, `cap`.", "FactSeedOptions")] },
      { export: "reviewFactStatements", description: "The earlier eligible facts as statements, the last N, each once.", input: obj({}), code: [code("facts", "The stored facts."), code("isEligible", "The app's tier rule."), code("text", "The statement of a fact."), code("cap", "How many are kept.")] },
      { export: "createTurnTelemetry", description: "Records the outcome row of a finished turn (and the shadow row), and a feedback row against the previous turn, to a sink; a throwing sink is swallowed.", input: obj({}), code: [code("options", "`sink(row, key)`, optional `changedLayers`.", "TurnTelemetryOptions")], returns: "TurnTelemetry" },
      { export: "createLayerUse", description: "Counts the calls and tokens of each layer's hook and passes the usage on.", input: obj({}), code: [code("onUsage", "The turn's usage callback.")] },
      { export: "createTaskNotes", description: "The reasons the completion check gave for each refused task, and the harness hook that fills them.", input: obj({}), code: [] }
    ],
    effects: effects("reversible", ["the telemetry rows the sink writes"]),
    failure: reports("Never throws on its own; a sink that throws is swallowed.", [], []),
    limits: "How a plan is resolved, which facts are eligible and where rows are stored are the app's: they are passed in. It adds no model call. Exports to a framework do not carry it (support is missing).",
    docs: note("Harness turn context")
  }),
  part({
    id: "parts.plan_pacing",
    description: "Paces a durable plan across turns as the harness's pause hook: the run stops right after a MEDIUM or HIGH risk step resolves, before the next is picked; once the plan is approved as a whole that pause is off and a task-count ceiling bounds how many resolved tasks one turn chains. A pause with nothing left to run is dropped, so no finished run's checkpoint is left for the next turn to resume.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["createPlanPacing"], types: ["PacedTask", "PlanPacingOptions"] },
    operations: [
      { export: "createPlanPacing", description: "The pause hook for a plan's tasks, with a function that says whether the plan is executing and the ceiling.", input: obj({}), code: [code("opts", "`tasks` ({ id, risk_level, status }), `executing` (read at each check), `ceiling`, optional `node`.", "PlanPacingOptions")] }
    ],
    effects: effects("none"),
    failure: reports("Never throws.", [], []),
    limits: "Which plan is active and how a risk is assigned are the app's. No model call. Exports to a framework do not carry it (support is missing).",
    docs: note("Plan pacing")
  }),
  part({
    id: "parts.harness_turn_signals",
    description: "The per-turn pieces of a harness run that read the turn's classification and the session, in no app's own types. The complexity signal: risk (mapped by the app), task count, durable plan, which tools are consequential (write, execute or unknown effect), the tools exercised, the classifier's verdicts and the run state. The filter that keeps a conflict already surfaced this session from being surfaced again (its signature is its beliefs' statements, sorted). The live progress record of a checkpoint: steps used, the node just run and, with a durable plan, its position and each task's status.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["buildTurnSignals", "filterNewContradictions", "checkpointProgress"], types: ["SignalClassification", "TurnSignalInput", "NotifiedContradictionPorts", "CheckpointShape", "CheckpointProgress"] },
    operations: [
      { export: "buildTurnSignals", description: "The turn's complexity signal from the classification, the tasks, the tool effects and what was exercised.", input: obj({}), code: [code("input", "`classification`, `toTaskRisk`, `tasks`, `hasDurablePlan`, `toolEffects`, `exercised`, `untrustedContentInContext`.", "TurnSignalInput")] },
      { export: "filterNewContradictions", description: "Keep the conflicts not surfaced before this session, remembering each one kept.", input: obj({}), code: [code("contradictions", "The conflicts found."), code("statementById", "Belief id to statement."), code("ports", "`seen`, `record`, `has`.", "NotifiedContradictionPorts")] },
      { export: "checkpointProgress", description: "What a caller sees while a run is going.", input: obj({}), code: [code("checkpoint", "The run's checkpoint.", "CheckpointShape"), code("options", "`maxSteps`, `hasPlan`, `planPosition(tasks)`.")], returns: "CheckpointProgress" }
    ],
    modelCalls: "0",
    effects: effects("none"),
    failure: reports("A throw in a port is passed through unchanged.", []),
    limits: "The classification is read structurally (an app's own has at least these fields); the risk mapping, the tool effects, the plan and the session store are the app's.",
    docs: note("Harness turn signals")
  })
];
const gateParts = [
  part({
    id: "parts.approval_gate",
    description: "The deterministic gate that decides whether a turn's message-level risk needs a person's approval: a risk that could not be assessed asks, high asks, a bulk reminder asks, the rest is allowed. The decision is recomputed from the signals, never read from a boolean the model supplied. Abandoning a plan takes effect only when a plan really is active. The words of each reason are the app's.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["evaluateRiskGate", "evaluateAbandonGate", "canRememberUnlessUnknown"], types: ["RiskGateDecision", "RiskGateInput", "RiskGateWords", "RiskGateResult"] },
    operations: [
      { export: "evaluateRiskGate", description: "ALLOW or REQUIRE_APPROVAL with a reason.", input: obj({ riskHint: str, isBulkReminderRequest: bool }, ["riskHint", "isBulkReminderRequest"]), code: [code("words", "The four reasons.", "RiskGateWords")], output: obj({ decision: oneOf("ALLOW", "REQUIRE_APPROVAL"), reason: str }) },
      { export: "evaluateAbandonGate", description: "Whether abandoning takes effect.", input: obj({ hasActivePlan: bool, abandonHint: bool }, ["hasActivePlan", "abandonHint"]), code: [], output: bool },
      { export: "canRememberUnlessUnknown", description: 'Whether "do not ask again" may cover the gate.', input: obj({ riskLevel: str }), code: [], output: bool }
    ],
    approval: "none",
    failure: never("Pure: a refusal is a result."),
    limits: "The reasons' wording is the app's; the gate asks for UNKNOWN and HIGH by those names.",
    docs: note("Approval gate")
  }),
  part({
    id: "parts.steering_notes",
    description: "The notes a run leaves for its proposer: a hint looked up by a strategy's name (with a fallback), and a revision note for a reviewer's verdict only when it is worth a second answer (the top severity always, the middle one only from one lens). The table, the prefix and the sentences are the app's.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["strategyHintFor", "revisionNoteFor"], types: ["VerdictLike", "RevisionRule"] },
    operations: [
      { export: "strategyHintFor", description: "The hint for a strategy, else the fallback.", input: obj({ hints: obj(), fallback: str, strategy: str }, ["hints", "fallback", "strategy"]), code: [], output: str },
      { export: "revisionNoteFor", description: "The prefixed summary, or null.", input: obj({ verdict: obj({ severity: str, lens: str, summary: str }, ["severity", "lens", "summary"]), prefix: str }, ["verdict", "prefix"]), code: [code("rule", "The severities and the lens.", "RevisionRule")], output: anything }
    ],
    approval: "none",
    failure: never("Pure: a refusal is a result."),
    limits: "The wording and the rule's names are the app's.",
    docs: note("Steering notes")
  }),
  part({
    id: "parts.task_list",
    description: "A flat task-spec list as the harness's tasks: a task's own risk level, else the fallback (one level, or a function of the description); status defaults to PENDING, and a resumed plan's completed tasks stay in so their dependents are not blocked.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["toTaskList"], types: ["TaskSpec"] },
    operations: [
      { export: "toTaskList", description: "The harness tasks.", input: obj({ tasks: list(obj({ id: str, description: str, depends_on: list(str), status: str, riskLevel: str }, ["id", "description", "depends_on"])) }, ["tasks"]), code: [code("fallbackRiskLevel", "A level, or a function of the description.")], output: list(anything) }
    ],
    approval: "none",
    failure: never("Pure: a refusal is a result."),
    limits: "A risk level the description says is the app's classifier, passed as the fallback function.",
    docs: note("Task list")
  }),
  part({
    id: "parts.tool_yield",
    description: "Whether one web tool result was productive or a dead end, with no model call: the empty-search literal is always a dead end, anything else is productive (an app may pass a check of its own).",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["yieldOfToolResult"], types: ["ToolYield", "ToolYieldPorts"] },
    operations: [
      { export: "yieldOfToolResult", description: "productive or dead_end.", input: obj({ toolName: str, resultText: str }, ["toolName", "resultText"]), code: [code("ports", "The literal and the marker check.", "ToolYieldPorts")], output: oneOf("productive", "dead_end") }
    ],
    ports: [port("ports", "ToolYieldPorts", "The empty-search literal and the dead-end check.")],
    approval: "none",
    failure: never("Pure: a refusal is a result."),
    limits: "The literal and the markers are the app's.",
    docs: note("Tool yield")
  }),
  part({
    id: "parts.answer_claim",
    description: "The honesty signal attached to a reply that went through the harness: evidence, confidence, freshness, source, and a verification status (verified, unverified_attempted, contradicted, no_evidence) built only from signals the layers computed, never from the reply's words. `verified` needs a passed layer with no critical failure and, when the reply-vs-results check is on, a grounded verdict.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["assembleAnswerClaim"], types: ["ClaimResult", "ClaimSourceType", "ClaimVerificationStatus", "ClaimGrounding", "ClaimInput"] },
    operations: [
      { export: "assembleAnswerClaim", description: "The claim for one turn.", input: obj({ evidence: list(anything), verification: anything, contradicted: bool, verificationHealth: obj({ strength: num, feasibility: num }, ["strength", "feasibility"]), grounding: obj({ verdict: str, discrepancy: str }, ["verdict"]) }, ["evidence", "contradicted", "verificationHealth"]), code: [], output: anything }
    ],
    approval: "none",
    failure: never("Pure: a refusal is a result."),
    limits: "It reads the verification and contradiction results it is given; computing them is the harness's.",
    docs: note("Answer claim")
  }),
  part({
    id: "parts.name_list",
    description: "Finds an explicit list of lookup targets in a message with no model call, failing closed: lines that read as names (short, mostly capitalised once connector words are left out) after a numbered or bullet marker, the longest run of them, and only at the minimum length. The marker patterns, connector words and limits are the app's.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["findNameList", "nameShapedLine"], types: ["NameListRules"] },
    operations: [
      { export: "findNameList", description: "The items of the longest name run, or null.", input: obj({ message: str }, ["message"]), code: [code("rules", "The patterns, connectors and limits.", "NameListRules")], output: anything },
      { export: "nameShapedLine", description: "The line's content when it reads as a name, else null.", input: obj({ trimmedLine: str }, ["trimmedLine"]), code: [code("rules", "The patterns, connectors and limits.", "NameListRules")], output: anything }
    ],
    approval: "none",
    failure: never("Pure: a refusal is a result."),
    limits: "Scripts without letter case never match: a missed optimisation, not a safety gap.",
    docs: note("Name list")
  }),
  part({
    id: "parts.scripted_client",
    description: "A deterministic model client for tests and demos, with no network, key or model: structured calls are answered by an intercept the app gives, then by the first side call whose marker the system prompt contains (an inert default), else by the next scripted response in order; running out throws; plain chat streams fixed chunks.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["createScriptedClient"], types: ["ScriptedClientScript", "ScriptedClientPorts"] },
    operations: [
      { export: "createScriptedClient", description: "The client.", input: obj({ responses: list(anything), streamChunks: list(str), sideResponses: list(list(str)) }), code: [code("ports", "The side calls, the intercept and the name.", "ScriptedClientPorts")], output: anything }
    ],
    ports: [port("ports", "ScriptedClientPorts", "The default side calls, an intercept and the name used in the error.")],
    approval: "none",
    failure: { behaviour: "closed", description: "A call with no scripted response left throws.", statuses: [], throws: ["Error"] },
    limits: "For tests and demos only; the markers and the classification answer are the app's.",
    docs: note("Scripted client")
  }),
  part({
    id: "parts.injected_failure",
    description: "A proposer wrapper for benchmarks that makes a stall on purpose: it seeds recurring same-class failure records and an observation on the first call, reports failed executions for the first iterations, lets the real proposer run a bounded number of times, then replays its last answer as completed. Eval support only.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["injectFailureIntoProposer"], types: ["InjectedFailureSettings", "InjectedFailureWords"] },
    operations: [
      { export: "injectFailureIntoProposer", description: "The wrapped proposer.", input: obj({ failIterations: num, seedFailures: num, maxRealCalls: num, symptom: str }, ["failIterations", "seedFailures"]), code: [code("realProposer", "The proposer to wrap."), code("words", "The class name and the texts.", "InjectedFailureWords"), optional("onInjected", "Called once when the failure is first injected.")], output: anything }
    ],
    effects: { level: "reversible", network: [], storage: ["the run's live failure history and world model, in memory"] },
    approval: "none",
    failure: never("Throws only what the real proposer throws."),
    limits: "For measuring recovery; the class name and texts are the benchmark's.",
    docs: note("Injected failure")
  }),
  part({
    id: "parts.keyword_pick",
    description: "The safe lookup of a name that may come from model output: an own property of a table only, so a name such as `constructor` is not found.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["lookupOwn"] },
    operations: [
      { export: "lookupOwn", description: "The item called name; throws with the described message when there is none.", input: obj({ all: obj(), name: str }, ["all", "name"]), code: [code("describe", "The message for an unknown name.")], output: anything }
    ],
    approval: "none",
    failure: { behaviour: "closed", description: "lookupOwn throws for an unknown name.", statuses: [], throws: ["Error"] },
    limits: "The table and the message are the app's.",
    docs: note("Keyword pick")
  }),
  part({
    id: "parts.resend_transport",
    description: "Delivers one message through the Resend HTTP API: a single authenticated POST in Node or the browser. A network failure or a non-success answer becomes the app's delivery error (the first 300 characters of the answer as detail); a success returns the provider's id. The key and sender come from the app's settings, never from the model.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["createResendTransport", "emailSenderFor"], types: ["TransportMessage", "ResendTransportOptions", "ResendTransportResult", "EmailSenderSettings"] },
    operations: [
      { export: "createResendTransport", description: "The sender.", input: obj({ apiKey: str, from: str, endpoint: str }, ["apiKey", "from"]), code: [code("deliveryError", "Makes the app's error from a detail text."), optional("fetchImpl", "The fetch to use.")], output: anything },
      { export: "emailSenderFor", description: "The transport the settings name (SMTP or Resend), or nothing when email is off or not fully set up.", input: obj(), code: [code("settings", "enableEmail, emailFrom, emailProvider and the provider fields.", "EmailSenderSettings"), code("make", "The app's smtp and resend builders.")], output: anything }
    ],
    effects: { level: "irreversible", network: ["api.resend.com"], storage: [] },
    approval: "caller",
    failure: { behaviour: "closed", description: "A delivery failure throws the app's error; no fetch at build time throws.", statuses: [], throws: ["Error"] },
    limits: "The message shape, the error type and the address check are the app's; approval before a send is the app's staging.",
    docs: note("Resend transport")
  }),
  part({
    id: "parts.grounded_sketch",
    description: "One lightweight plan sketch for a request, as advice and never a commitment: an optional bounded read-only investigation becomes a grounding text, one model call makes the sketch, the listener hears that one was made, and the result (or the lack of one) becomes the app's reply. It stores no plan and stages nothing for approval.",
    kind: "code",
    role: "step",
    implementation: { import: RUNTIME, exports: ["runGroundedSketch"], types: ["GroundedSketchPorts"] },
    operations: [
      { export: "runGroundedSketch", description: "The reply for the request.", input: obj({ request: str }, ["request"]), code: [code("ports", "The investigation, the call, the listener and the replies.", "GroundedSketchPorts")], output: anything }
    ],
    ports: [port("ports", "GroundedSketchPorts", "The investigation, the sketch call, the trace and the two replies.")],
    modelCalls: "1 (the sketch, a port), plus whatever the investigation port does",
    failure: { behaviour: "caller", description: "An error of a port goes out unchanged.", statuses: [], throws: [] },
    limits: "The investigation, the call, the trace and the wording are the app's.",
    docs: note("Grounded sketch")
  }),
  part({
    id: "parts.scripted_search_fixture",
    description: "Scripted-client fixtures for a batch of list items: the request message (one item per line), the ordered model script (one web_search call per scripted yield, then the final answer unless the last three yields were dead ends), and a stateful search mock that plays the yields back in the same order (an empty result for a dead end). Generic over the item; the items are the app's data.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["fixtureRequestMessage", "fixtureModelScript", "fixtureSearch", "DEAD_END_WINDOW"], types: ["SearchFixtureItem"] },
    operations: [
      { export: "fixtureRequestMessage", description: "The request message.", input: obj({ items: list(anything) }, ["items"]), code: [], output: str },
      { export: "fixtureModelScript", description: "The ordered model script.", input: obj({ items: list(anything) }, ["items"]), code: [], output: list(anything) },
      { export: "fixtureSearch", description: "The search mock.", input: obj({ items: list(anything) }, ["items"]), code: [], output: anything }
    ],
    approval: "none",
    failure: { behaviour: "closed", description: "An item that needs a final answer and has none throws.", statuses: [], throws: ["Error"] },
    limits: "For tests and demos only.",
    docs: note("Scripted search fixture")
  }),
  part({
    id: "parts.setting_table_rows",
    description: "A design's settings and layers as typed tables: each setting from the data (type, default, choices, the variable on each surface, secret, help, read-only message) joined with the app's hook functions, which must agree with the hooks the data declares; each layer row as a typed layer setting; and the on/off flag surface of each layer an advisor may name (floor layers and flagless layers skipped).",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["settingDefFromData", "settingTableFromData", "layerSettingsFromRows", "advisorLayerSurfaces"], types: ["SettingData", "LayerGroup", "LayerSetting", "LayerRowData", "LayerSurface"] },
    operations: [
      { export: "settingTableFromData", description: "The typed table, in the data order.", input: obj({ data: anything }, ["data"]), code: [code("hooksOf", "The app's functions per setting key.")], output: anything },
      { export: "layerSettingsFromRows", description: "The typed layer settings.", input: obj({ rows: list(anything) }, ["rows"]), code: [], output: list(anything) },
      { export: "advisorLayerSurfaces", description: "The flag surfaces of the layers an advisor may name.", input: obj({ layers: list(anything) }, ["layers"]), code: [code("advisor", "The id test and the two id sets.")], output: list(anything) }
    ],
    approval: "none",
    failure: { behaviour: "closed", description: "Data and hooks that disagree throw when the table is built.", statuses: [], throws: ["Error"] },
    limits: "The data and the hook functions are the app's; this joins them.",
    docs: note("Setting table rows")
  }),
  part({
    id: "parts.setting_rules",
    description: "The cross-field rules of a settings table as data, and the reader of a mode word with a warning: a rule says when these settings have these values these checks apply, a check says which settings must be set (optionally only when a setting has a value) and the message to give, with the value of a named setting put in; checks run in order and the first message wins. A raw value that is not one of a mode's words is reported by name before the app's own resolved word is used.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["settingRulesFromData", "warnedChoice"], types: ["SettingMatch", "SettingCheckData", "SettingRuleData"] },
    operations: [
      { export: "settingRulesFromData", description: "The rule functions of a design's config.rules, in the data order; each gives a message or nothing.", input: obj({ rows: list(anything) }, ["rows"]), code: [], output: list(anything) },
      { export: "warnedChoice", description: "A reader of a mode word: the app's resolve gives the word, and a raw value outside the choices is warned about by variable name first.", input: obj({ choices: list(str) }, ["choices"]), code: [code("resolve", "Turns any raw value into one of the words.")], output: anything }
    ],
    approval: "none",
    failure: { behaviour: "reports", description: "A rule never throws: it gives the message or nothing.", statuses: [], throws: [] },
    limits: "Which settings exist, their types and the messages are the design's; a rule can test equality, membership and set-ness, not arithmetic.",
    docs: note("Setting rules")
  })
];
const suggestion = obj({ id: str, description: str, rationale: str, confidence: oneOf("high", "medium", "low"), promotion: oneOf("auto", "pending_confirm", "session_only"), createdAt: str }, ["id", "description", "rationale", "confidence", "promotion", "createdAt"]);
const status$1 = oneOf("READY", "ACTIVE", "BLOCKED", "PAUSED", "DONE", "ABANDONED");
const record = obj({ threads: list(obj({ id: str, status: status$1, mode: oneOf("drafting", "awaiting_approval", "active", "done", "abandoned"), successCriteria: str, tasks: list(anything), suggestions: list(suggestion), createdAt: str, updatedAt: str }, ["id", "status", "mode", "successCriteria", "tasks", "createdAt", "updatedAt"])), activeThreadId: { type: ["string", "null"] }, createdAt: str, updatedAt: str }, ["threads", "activeThreadId", "createdAt", "updatedAt"]);
const newThread = code("newThread", "Makes the app's own thread record from what the part knows of a new one: (init) => thread.", "NewGoalThread");
const selection = obj({ record, activeThreadId: { type: ["string", "null"] }, switched: bool }, ["record", "activeThreadId", "switched"]);
const idArg = obj({ record, threadId: str }, ["record", "threadId"]);
const goalParts = [
  part({
    id: "parts.goal_tree",
    description: "Goals kept as threads with a status, a mode, tasks and links to their siblings, and one focus pointer: the scheduler that gives one thread focus (at most one is ACTIVE), the read view over the record, what a message that arrives mid-task does to the goals (note, later, new goal, cancel), and which goal a message belongs to. The app's goal record type is a parameter; a classifier judges a message's scope and urgency in one model call (an unusable answer queues the message instead of switching tasks, and a correction to the task in flight is always immediate), and its answer is what the steering function takes; when a goal is done, or a turn ends, one model call proposes up to three next steps, each with a confidence that decides whether it is kept, asked about or only shown, built from a bounded summary of the earlier conversation, the steps taken and every other goal. Whether suggestions are on is the app's flag.",
    kind: "code",
    role: "helper",
    implementation: {
      import: RUNTIME,
      exports: [
        "getActiveThread",
        "tasksForGoal",
        "readyThreads",
        "mintConcurrentReadyThread",
        "abandonThread",
        "addThreadSuggestions",
        "selectActiveThread",
        "goalStatusForPlanMode",
        "goalThreadFromPlan",
        "goalGraphFromPlan",
        "forceActivateThread",
        "focusThread",
        "startThread",
        "syncThreadFromTaskGraph",
        "classifyThreadVisibility",
        "summarizeGoalTasks",
        "goalThreadView",
        "goalGraphView",
        "createGoalTreeStore",
        "matchGoalIdentity",
        "chooseGoalForMessage",
        "reconcileSteering",
        "GOAL_MATCH_PROMPT",
        "classifyScopeUrgency",
        "FAIL_SAFE_CLASSIFICATION",
        "proposeGoalNextSteps",
        "proposeTurnNextSteps",
        "classifySuggestionPromotion",
        "suggestionLanguage",
        "summarizeNextStepConversation",
        "summarizeNextStepGoals",
        "summarizeNextStepSources",
        "buildNextStepContext",
        "MessageInbox",
        "createInboxReconciler"
      ],
      types: ["GoalStatus", "GoalSiblingRelation", "GoalMode", "GoalTaskStatus", "GoalTask", "GoalSuggestion", "GoalThreadBase", "GoalGraphBase", "NewGoalThreadInit", "SchedulerSelection", "TaskGraphTask", "GoalThreadVisibility", "GoalTaskSummary", "GoalThreadView", "PlanForGoal", "GoalThreadFromPlan", "GoalGraphView", "GoalTreeStoreOptions", "GoalTreeStore", "GoalCandidate", "GoalIdentityMatchResult", "SteeringScope", "SteeringUrgency", "SteeringDecision", "ScopeRelation", "Urgency", "ScopeUrgencyClassification", "ScopeUrgencyContext", "NextStepContext", "NextStepGoalRecord", "NextStepSource", "NextStepThread", "NextStepDeps", "SuggestionConfidence", "SuggestionPromotion", "NextStepSuggestion", "SuggestedNextStepNode", "InboxMessage", "Delivery", "InboxReconciler"]
    },
    operations: [
      { export: "getActiveThread", description: "The thread that has focus: found by the pointer, and only when its own status is still ACTIVE.", input: obj({ record }, ["record"]), code: [] },
      { export: "tasksForGoal", description: "The tasks of one goal.", input: obj({ record, goalId: str }, ["record", "goalId"]), code: [], output: list(anything) },
      { export: "readyThreads", description: "The threads the scheduler could give focus: READY and not being drafted or waiting for approval.", input: obj({ record }, ["record"]), code: [], output: list(anything) },
      { export: "selectActiveThread", description: "A thread that has focus keeps it; with none, the READY thread that has waited longest gets it; with none eligible nothing changes.", input: obj({ record }, ["record"]), code: [], output: selection, returns: "SchedulerSelection" },
      { export: "forceActivateThread", description: "Focus on a thread now when it is eligible; otherwise the ordinary selection.", input: idArg, code: [], output: selection, returns: "SchedulerSelection" },
      { export: "focusThread", description: "The user's switch to a goal: a READY, PAUSED or drafting thread gets focus (a drafting one becomes active) and the one that had it is paused. A BLOCKED, DONE, ABANDONED or focused thread is left as it is.", input: idArg, code: [], output: selection, returns: "SchedulerSelection" },
      { export: "startThread", description: "A new goal that takes focus at once; the one that had it is paused and linked as a concurrent sibling. The text is cut to one short line.", input: obj({ record, description: str }, ["record", "description"]), code: [newThread], output: selection, returns: "SchedulerSelection" },
      { export: "mintConcurrentReadyThread", description: "A separate new goal, READY in drafting mode, never given focus; the thread to pause, when ACTIVE, is paused and linked to it.", input: obj({ record, description: str, pauseThreadId: str }, ["record", "description"]), code: [newThread], output: record },
      { export: "abandonThread", description: "Marks a thread ABANDONED; it stays in the list as a trail.", input: idArg, code: [], output: record },
      { export: "addThreadSuggestions", description: "Appends next-step suggestions to a thread, skipping ones it already has (trimmed, any case) and session-only ones.", input: obj({ record, threadId: str, suggestions: list(suggestion) }, ["record", "threadId", "suggestions"]), code: [], output: record },
      { export: "syncThreadFromTaskGraph", description: "Copies the task statuses of a run onto a thread by id; the thread is DONE when every task not cancelled is COMPLETE (an empty list is not done).", input: obj({ record, threadId: str, taskGraphTasks: list(obj({ id: str, status: str, description: str, depends_on: list(str), risk_level: oneOf("LOW", "MEDIUM", "HIGH") }, ["id", "status"])) }, ["record", "threadId", "taskGraphTasks"]), code: [], output: record },
      { export: "goalGraphView", description: "A read-only view of the record: each thread with its visibility bucket (suggested, done, fresh, carried over), task counts and suggestions; the empty view for none.", input: obj({ record }), code: [], returns: "GoalGraphView" },
      { export: "reconcileSteering", description: "What a message that arrives mid-task does to the goals, given its scope and urgency: note it in the running turn, run it later, make a new goal (with focus at once when urgent and eligible), or cancel the current one.", input: obj({ record, message: str, scope: oneOf("SAME_TASK", "SAME_GOAL_NEW_TASK", "NEW_GOAL", "CANCEL_CURRENT"), urgency: oneOf("IMMEDIATE", "DEFERRED") }, ["record", "message", "scope", "urgency"]), code: [newThread], output: obj({ to: oneOf("note", "later"), record, cancelCurrent: bool }, ["to"]), returns: "SteeringDecision" },
      { export: "matchGoalIdentity", description: "Whether a message continues one of the candidate goals. One model call, only when there is a candidate.", input: obj({ message: str, candidates: list(obj({ id: str, description: str }, ["id", "description"])), model: str, system: str }, ["message", "candidates"]), code: [code("llmClient", "The model.", "ILLMClient"), optional("onUsage", "Receives the token usage.")], output: obj({ matchedGoalId: { type: ["string", "null"] }, ambiguous: bool }, ["matchedGoalId", "ambiguous"]), returns: "GoalIdentityMatchResult" },
      { export: "classifyScopeUrgency", description: "Judges a message that arrives mid-task along two axes: how it relates to the task in flight (same task, new task under the same goal, new goal, cancel) and how urgent it is. One model call. A correction to the task in flight is always immediate; an unusable answer or an unknown value gives same-goal new task, deferred, so the message is queued instead of switching tasks. The answer is what reconcileSteering takes.", input: obj({ message: str, currentGoalDescription: { type: ["string", "null"] }, model: str }, ["message", "currentGoalDescription"]), code: [code("llmClient", "The model."), optional("onUsage", "Receives the token usage.")], output: obj({ scopeRelation: oneOf("SAME_TASK", "SAME_GOAL_NEW_TASK", "NEW_GOAL", "CANCEL_CURRENT"), urgency: oneOf("IMMEDIATE", "DEFERRED") }, ["scopeRelation", "urgency"]), returns: "ScopeUrgencyClassification" },
      { export: "proposeGoalNextSteps", description: "Up to three next steps for a goal that is DONE, with the bigger picture when given; each has a confidence that decides its promotion (high kept, medium asked about, low only shown). No call when suggestions are off or the thread is not DONE; a failed call gives an empty list.", input: obj({ thread: obj({ id: str, status: str, successCriteria: str, rationale: str, tasks: list(obj({ description: str }, ["description"])) }, ["id", "status", "successCriteria", "rationale", "tasks"]), enabled: bool, model: str, bigPicture: obj({ conversation: list(obj({ role: oneOf("user", "assistant"), content: str }, ["role", "content"])), goals: list(anything), stepsThisTurn: list(str) }) }, ["thread", "enabled"]), code: [code("llmClient", "The model."), optional("onUsage", "Receives the token usage."), optional("deps", "The clock and id source: { now, mintId }.")], output: list(suggestion) },
      { export: "proposeTurnNextSteps", description: "Up to three options shown under a reply, each a message the user could send as it is, most confident first; nothing is kept past the turn. No call when suggestions are off or the request or reply is empty.", input: obj({ turn: obj({ userMessage: str, reply: str }, ["userMessage", "reply"]), enabled: bool, model: str, bigPicture: obj({ conversation: list(obj({ role: oneOf("user", "assistant"), content: str }, ["role", "content"])), goals: list(anything), stepsThisTurn: list(str) }) }, ["turn", "enabled"]), code: [code("llmClient", "The model."), optional("onUsage", "Receives the token usage.")], output: list(obj({ description: str, confidence: oneOf("high", "medium", "low"), rationale: str }, ["description", "confidence", "rationale"])) },
      { export: "classifySuggestionPromotion", description: "The promotion for a confidence: high auto, medium pending confirmation, low session only.", input: obj({ confidence: oneOf("high", "medium", "low") }, ["confidence"]), code: [], output: oneOf("auto", "pending_confirm", "session_only") },
      { export: "suggestionLanguage", description: "The language the suggestions are written in: English is named when the user's own text has at least two common English words, otherwise the language of the user's messages.", input: obj({ userTexts: list(str) }, ["userTexts"]), code: [], output: str },
      { export: "summarizeNextStepConversation", description: "The last eight user and assistant messages, oldest first, each cut to 500 characters; tool and empty messages are skipped and the exchange being suggested for is dropped.", input: obj({ transcript: list(obj({ role: str, content: str }, ["role", "content"])), currentExchange: obj({ userMessage: str }, ["userMessage"]) }, ["transcript"]), code: [], output: list(obj({ role: oneOf("user", "assistant"), content: str }, ["role", "content"])) },
      { export: "summarizeNextStepGoals", description: "Every goal thread but the abandoned ones with its tasks (cancelled left out), the focus thread and unfinished ones first, at most eight goals; other goals carry up to three of the next steps already proposed for them.", input: obj({ record, focusThreadId: str }, ["record"]), code: [], output: list(anything) },
      { export: "summarizeNextStepSources", description: 'The files read and searches made while producing a reply, as "tool path" lines, at most twelve.', input: obj({ sources: list(obj({ tool: str, path: str }, ["tool", "path"])) }), code: [], output: list(str) },
      { export: "buildNextStepContext", description: "The bigger picture for a proposal: bounded conversation, goals and steps, each left out when empty.", input: obj({ transcript: list(obj({ role: str, content: str }, ["role", "content"])), currentExchange: obj({ userMessage: str }, ["userMessage"]), goalGraph: record, focusThreadId: str, sources: list(obj({ tool: str, path: str }, ["tool", "path"])) }), code: [], output: obj({ conversation: list(obj({ role: oneOf("user", "assistant"), content: str }, ["role", "content"])), goals: list(anything), stepsThisTurn: list(str) }) },
      { export: "chooseGoalForMessage", description: "Which goal a message belongs to: a match gives that thread focus, no match or an ambiguous one starts a new thread, no open thread means no model call. Returns the thread and the record to save (none when nothing changed).", input: obj({ record, message: str }, ["record", "message"]), code: [code("match", "The matcher: (message, candidates) => result."), newThread], output: obj({ threadId: str, record }, []) },
      { export: "createGoalTreeStore", description: "The record of each session kept in memory and, optionally, as a file (the file wins on load; a corrupt file is logged and ignored); an older kind of state is migrated once.", input: obj({ logPrefix: str, noun: str }), code: [code("memory", "The memory store (MemoryAdapter).", "MemoryAdapter"), code("memoryKey", "The memory key of a session: (sessionId) => string."), code("parse", "Checks a record read from memory."), optional("files", "A keyed record store for the file copy.", "KeyedRecordStore"), optional("migrateLegacy", "Builds a record from older state when a session has none.")], returns: "GoalTreeStore" },
      { export: "createGoalTreeStore", method: "load", description: "A session's record, or null.", input: obj({ sessionId: str }, ["sessionId"]), code: [], output: { anyOf: [record, { type: "null" }] } },
      { export: "createGoalTreeStore", method: "save", description: "Write the record to the file (a failure is logged) and to memory.", input: obj({ sessionId: str, record }, ["sessionId", "record"]), code: [] },
      { export: "createGoalTreeStore", method: "remove", description: "Delete the record from memory and the file; never throws on the file.", input: obj({ sessionId: str }, ["sessionId"]), code: [] }
    ],
    ports: [port("memory", "MemoryAdapter", "Where each session's record is kept.", { nodePort: "storage" }), port("llmClient", "ILLMClient", "The model that matches a message to a goal.", { nodePort: "model" })],
    modelCalls: "0, or 1 for each goal match, steering classification or next-step proposal",
    effects: effects("reversible", ["one goal record per session in memory and, optionally, a file"]),
    approval: "none",
    failure: reports("The scheduler, view and reconcile functions return a new record and do not throw on a well-formed one. A failed goal match, an unknown id and an ambiguous answer all mean no match. A failed file write is logged and the memory record is still written.", ["no match"], ["Error"]),
    limits: "The plan record is the app's, and so is the flag for suggestions. Time and ids come from Date and crypto.randomUUID, so a test fixes them. One writer at a time per session: no lock.",
    docs: note("Goal tree")
  }),
  part({
    id: "parts.goal_thread_record",
    description: "The record of a new goal thread for the goal tree to mint: the goal text as success criteria and rationale, no tasks, not executing, in the stored key order. An app whose thread has more required fields spreads it and adds them.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["newGoalThreadRecord"], types: ["NewGoalThreadRecord"] },
    operations: [
      { export: "newGoalThreadRecord", description: "The thread record for what the goal tree knows of a new thread.", input: obj({ init: anything }, ["init"]), code: [], output: anything, returns: "NewGoalThreadRecord" }
    ],
    effects: effects("none"),
    failure: reports("Never throws.", [], []),
    limits: "The thread's stored shape beyond these fields and its validation are the app's. Exports to a framework do not carry it (support is missing).",
    docs: note("Goal thread record")
  })
];
const judgeParts = [
  part({
    id: "parts.judge",
    description: "One fixed question to a model as a definition: prompt, answer shape, how to read it and the verdict when there is no usable answer, with a marker phrase for side-call policy.",
    kind: "model",
    role: "step",
    implementation: { import: RUNTIME, exports: ["defineJudge", "judgeMarkers"], types: ["Judge", "JudgeCall", "JudgeDefinition"] },
    operations: [{
      export: "defineJudge",
      description: "Define a judge, then call it with an input and a model.",
      input: obj({ marker: str, system: str, schema: obj() }, ["marker", "system", "schema"]),
      code: [
        code("input", "Builds the user message from the input."),
        code("read", "Turns the parsed answer into the verdict; undefined or a throw means not usable."),
        code("unusable", "{ failOpen } or { failClosed }: the verdict when there is no usable answer."),
        optional("skip", "A verdict that needs no call.")
      ],
      output: anything
    }],
    modelCalls: "1, none when skip answers",
    failure: { behaviour: "caller", description: "The definition states the fail-safe verdict; an abort always throws.", statuses: [], throws: ["TurnAbortedError"] },
    limits: "The prompt and the reading of the answer are the definition's: a design needs a data form of `read`.",
    docs: note("Judge")
  })
];
const read = obj({ status: oneOf("ok", "missing", "corrupt"), value: anything, reason: oneOf("invalid", "unreadable") }, ["status"]);
const keyArg = obj({ key: str }, ["key"]);
const keyedParts = [
  part({
    id: "parts.keyed_record",
    description: "Records of one kind kept as JSON files in a folder, by key: each written through a temporary file and a rename, read back through a check and an upgrade of older formats, listed, deleted. A record that does not read is reported and left as it is.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["createKeyedRecordStore", "atomicWriteText", "safeFileStem"], types: ["KeyedRecordStore", "KeyedRecordStoreOptions", "KeyedRecordRead"] },
    operations: [
      { export: "createKeyedRecordStore", description: "The store of one folder.", input: obj({ dir: str, suffix: str, versionField: str, indent: num }, ["dir", "suffix"]), code: [code("backend", "The files (FsBackend).", "FsBackend"), optional("validate", "Whether a read record fits; false or a throw makes it corrupt."), optional("upgrade", "Maps an older format to the current one: (value, version) => value.")], returns: "KeyedRecordStore" },
      { export: "createKeyedRecordStore", method: "get", description: "One record: ok, missing, or corrupt (invalid, or unreadable). A corrupt file is not touched.", input: keyArg, code: [], output: read, returns: "KeyedRecordRead" },
      { export: "createKeyedRecordStore", method: "put", description: "Write a record atomically, making the folder first.", input: obj({ key: str, value: anything }, ["key", "value"]), code: [] },
      { export: "createKeyedRecordStore", method: "remove", description: "Delete a record; quiet when there is none.", input: keyArg, code: [] },
      { export: "createKeyedRecordStore", method: "list", description: "Every record of the folder with its key and how it read.", input: obj(), code: [], output: list(obj({ key: str, read }, ["key", "read"])) },
      { export: "createKeyedRecordStore", method: "pathOf", description: "The path of a key's file.", input: keyArg, code: [], output: str },
      { export: "atomicWriteText", description: "Write a text file through a temporary file and a rename (a plain write when the backend cannot rename).", input: obj({ path: str, contents: str }, ["path", "contents"]), code: [code("backend", "The files (FsBackend).", "FsBackend")] },
      { export: "safeFileStem", description: "A file name stem for an id: unsafe characters become _, and an id that needed that gets a hash of the original appended, so two ids never share a file.", input: obj({ id: str }, ["id"]), code: [], output: str }
    ],
    ports: [port("backend", "FsBackend", "The files.", { nodePort: "files" })],
    effects: effects("reversible", ["one JSON file per record in the folder"]),
    approval: "none",
    failure: reports("get reports a corrupt record instead of throwing; put and remove throw when the files cannot be written. A failed write leaves the old file whole.", ["corrupt"], ["Error"]),
    limits: "One writer at a time per key: there is no lock, so two writers racing on one key keep the later rename. The key is the file name, so a list returns the name stems, not the original ids.",
    docs: note("Keyed record store")
  })
];
const result = obj({ ok: bool, value: anything, from: num, migrated: bool, reason: str, code: oneOf("not_object", "no_version", "newer", "damaged", "step_failed", "missing_step") }, ["ok"]);
const formatParts = [
  part({
    id: "parts.versioned_format",
    description: "A stored format with a version number: reads a stored value, runs the app's upgrade steps in order up to the current version, refuses a version newer than the app knows with a reason that says to update, keeps fields it does not know, and never loads partly. Repairs that belong to one version run after the check and are safe to run again.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["defineFormat"], types: ["Format", "FormatDefinition", "FormatRead", "FormatSchema", "FormatMessages"] },
    operations: [
      { export: "defineFormat", description: "Define a format: its name, the current version, the check, the upgrade steps and the repairs.", input: obj({ name: str, current: num, versionField: str }, ["name", "current"]), code: [code("steps", "Upgrade steps, one per older version (step n turns version n into n+1).", "FormatDefinition"), code("schema", "The check of the upgraded value (a zod schema fits).", "FormatSchema")], returns: "Format" },
      { export: "defineFormat", method: "read", description: "Read a stored value: the value, the version it had and whether it was upgraded, or a reason it was refused.", input: obj({ raw: anything }, ["raw"]), code: [], output: result, returns: "FormatRead" },
      { export: "defineFormat", method: "write", description: "Plain JSON of a value, stamped with the current version.", input: obj({ value: anything }, ["value"]), code: [], output: anything }
    ],
    ports: [],
    effects: effects("none", []),
    approval: "none",
    failure: reports("read returns ok false with a code and a reason for something that is not an object, has no version, is newer than the app, fails the check, or whose step throws or is missing; it never throws on bad data and never returns part of a value.", ["not_object", "no_version", "newer", "damaged", "step_failed", "missing_step"]),
    codegen: [],
    limits: "It reads one value; where the value is kept and how its folder or key is laid out is the app's. Exports to a framework do not carry stored formats.",
    docs: note("Versioned formats")
  })
];
const MAIL = "@buildaharness/runtime/mail";
const thread = obj({ id: str, accountId: str, subject: str, messageIds: list(str), folderIds: list(str), lastMessageAt: str, unread: bool }, ["id", "accountId", "subject", "messageIds", "lastMessageAt"]);
const page = obj({ items: list(thread), nextPageToken: str }, ["items"]);
const permissions = obj({ move: bool, send: bool, delete: bool }, ["move", "send", "delete"]);
const mailParts = [
  part({
    id: "parts.mail_source",
    description: "The threads of a mailbox as items a judgement can read, behind the privacy gate: nothing is listed or returned while the account is not switched on for a model to read, or for a folder, sender or domain that is excluded. The read side of a mail provider carries nothing that changes mail.",
    kind: "code",
    role: "wiring",
    implementation: {
      import: MAIL,
      exports: ["mailSourceOf", "mailThreadSource", "listAllItems", "mayReadText", "mayReadMessage", "senderExcluded", "folderExcluded", "loadMailPrivacy", "saveMailPrivacy", "applyMailPrivacy"],
      types: ["MailSource", "ItemSource", "ItemPage", "ItemListOptions", "ItemChanges", "MailThreadSourceOptions", "MailPrivacy", "EmailProvider"]
    },
    operations: [
      { export: "mailSourceOf", description: "The read side of a provider.", input: obj(), code: [code("provider", "The mail provider the host supplies.", "EmailProvider")], returns: "MailSource" },
      { export: "mailThreadSource", description: "The threads of one folder (default the inbox) as an ItemSource.", input: obj({ folderId: str }), code: [code("source", "The read side of a provider.", "MailSource")], returns: "ItemSource" },
      { export: "mailThreadSource", method: "list", description: "One page of readable threads.", input: obj({ pageToken: str, limit: num, since: str }), code: [], output: page, returns: "ItemPage" },
      { export: "mailThreadSource", method: "get", description: "One readable thread, or nothing.", input: obj({ id: str }, ["id"]), code: [], output: thread },
      { export: "listAllItems", description: "Every item of a source, following the cursor.", input: obj({ since: str, pageSize: num, maxPages: num }), code: [code("source", "The source.", "ItemSource")], output: {} },
      { export: "mayReadText", description: "May the text of mail from a sender in a folder be given to a model?", input: obj({ folder: str, sender: str }, ["folder", "sender"]), code: [code("account", "The account with its privacy switches.")], output: bool },
      { export: "senderExcluded", description: "Is a sender excluded, by address or @domain?", input: obj({ excludedSenders: list(str), sender: str }, ["excludedSenders", "sender"]), code: [], output: bool },
      { export: "folderExcluded", description: "Is a folder excluded, by id or name?", input: obj({ excludedFolders: list(str), folder: str }, ["excludedFolders", "folder"]), code: [], output: bool },
      { export: "loadMailPrivacy", description: "The privacy settings of an account; off when never set.", input: obj({ accountId: str }, ["accountId"]), code: [code("store", "The settings store.", "SettingsStore")], returns: "MailPrivacy" }
    ],
    ports: [port("provider", "EmailProvider", "The mail backend, written by the host for the route the design names.")],
    effects: effects("read", [], ["the mail server the provider talks to"]),
    failure: reports("A provider failure is a rejected promise with an EmailProviderError (not_found, unauthorized, rate_limited, unavailable). A thread the gate refuses is absent, not an error.", [], ["EmailProviderError"]),
    outsideText: [{ field: "subject", wrapped: false }],
    limits: "Subjects and bodies are outside text: wrap them before a model reads them. The gate is checked on every listing and every get; a message of a thread that fails it hides the whole thread.",
    docs: note("Mail contract")
  }),
  part({
    id: "parts.mail_writer",
    description: "The write side of a mail provider behind the account's switches: moving, labelling, starring, marking read and saving a draft are allowed by default; sending and permanent deletion are off until the owner turns them on. A refused action never reaches the server, and the switches are read on every call.",
    kind: "code",
    role: "wiring",
    implementation: {
      import: MAIL,
      exports: ["mailWriterOf", "GuardedProvider", "normalisePermissions", "DEFAULT_PERMISSIONS", "EmailProviderError"],
      types: ["MailWriter", "AccountPermissions", "EmailProvider", "DraftInput"]
    },
    operations: [
      { export: "mailWriterOf", description: "The write side of a provider, guarded.", input: obj(), code: [code("provider", "The mail provider the host supplies.", "EmailProvider"), code("permissions", "Called on every action: the account's switches.")], returns: "MailWriter" },
      { export: "mailWriterOf", method: "move", description: "Move messages so their only folder is the one given.", input: obj({ messageIds: list(str), folderId: str }, ["messageIds", "folderId"]), code: [] },
      { export: "mailWriterOf", method: "send", description: "Send a saved draft, if the send switch is on.", input: obj({ draftId: str }, ["draftId"]), code: [] },
      { export: "mailWriterOf", method: "delete", description: "Move to Trash; remove for good only if the delete switch is on.", input: obj({ messageIds: list(str) }, ["messageIds"]), code: [] },
      { export: "normalisePermissions", description: "Fill the defaults: move on, send off, delete off.", input: obj({ move: bool, send: bool, delete: bool }), code: [], output: permissions, returns: "AccountPermissions" }
    ],
    ports: [port("provider", "EmailProvider", "The mail backend, written by the host.")],
    effects: effects("irreversible", [], ["the mail server the provider talks to"]),
    approval: "caller",
    failure: closed_not_permitted(),
    limits: "It enforces the switches, not the approval: a send or a move of several messages is shown to the person and approved by the app before it calls this.",
    docs: note("Mail contract")
  }),
  part({
    id: "parts.mail_change",
    description: "Organising mail as a decision: a change (move, label, archive, read, star) is previewed row by row (subject, folders and marks before and after), shown to a person, applied only for exactly the messages and change that were shown, logged with the state before, and put back through that log. A message that changed since is reported on undo, never touched. More than one message needs a confirmation; no more than 200 in a request. The log is in memory for the session.",
    kind: "code",
    role: "step",
    implementation: {
      import: MAIL,
      exports: ["previewChange", "applyChange", "undoAction", "createMailDecisions", "EmailActionLog", "describeChange", "pendingChangeKind", "organiseApprovalKind", "junkMoveApprovalKind", "undoChangeKind", "BULK_CEILING_PER_TURN"],
      types: ["EmailChange", "MessageState", "MailAction", "PreviewRow", "BulkPreview", "UndoResult", "ActionContext", "MailCachePort", "MailDecisions"]
    },
    operations: [
      {
        export: "previewChange",
        description: "What a change would touch, row by row. Changes nothing.",
        input: obj({ change: obj({ type: str, folderId: str, add: bool, starred: bool, read: bool }, ["type"]), messageIds: list(str) }, ["change", "messageIds"]),
        code: [code("provider", "The mail provider, behind the account's switches. The context also holds a cache (it may remember nothing), the log and the clock.", "EmailProvider")],
        returns: "BulkPreview"
      },
      {
        export: "applyChange",
        description: "Applies a change and logs it with the state before. Several messages need confirmed: true; more than the ceiling is refused.",
        input: obj({ change: obj({ type: str, folderId: str, add: bool, starred: bool, read: bool }, ["type"]), messageIds: list(str), confirmed: bool }, ["change", "messageIds"]),
        code: [code("provider", "As above.", "EmailProvider")],
        returns: "MailAction"
      },
      {
        export: "undoAction",
        description: "Puts each message back as it was, unless it changed since the action or is gone: those are reported.",
        input: obj({ actionId: str }, ["actionId"]),
        code: [code("provider", "As above.", "EmailProvider")],
        returns: "UndoResult"
      }
    ],
    ports: [port("provider", "EmailProvider", "The mail backend, written by the host.", { required: true })],
    effects: effects("reversible", ["the mailbox: folders, read and star marks"], ["the mail server the provider talks to"]),
    approval: "built_in",
    failure: reports("Refused with an EmailActionError: ceiling, needs_confirmation, not_found, already_undone; partial carries the changes that did happen so they can be undone. A provider failure is an EmailProviderError.", [], ["EmailActionError", "EmailProviderError"]),
    codegen: [
      { template: "decision.mail_organise", use: "decision", operation: "applyChange", provides: ["EmailProvider"] },
      { template: "decision.mail_junk_move", use: "decision", operation: "applyChange", provides: ["EmailProvider"] },
      { template: "decision.mail_restore", use: "decision", operation: "undoAction", provides: ["EmailProvider"] }
    ],
    limits: "Only an approval applies a change: use it through parts.approval and never offer approve to a model. The log lives in the session (no stored log yet), so a restore reaches changes made since the app opened. Mail text in a subject is outside text.",
    docs: note("Mail contract")
  }),
  part({
    id: "parts.mail_send",
    description: "Sending mail as a decision: the message is staged and shown with every recipient (Cc and Bcc included) and a warning for one who is not on the thread; nothing leaves until a person approves exactly what was shown. Text with a marked gap or an unverified mark is refused. A send is claimed once; one that failed part way needs a new approval that says it may have gone. An optional delay holds an approved message as a draft, and undo inside the delay deletes it. The account's send switch stays the owner's.",
    kind: "code",
    role: "step",
    implementation: {
      import: MAIL,
      exports: ["createSendCoordinator", "SendCoordinator", "sendKind", "fingerprintMessage", "parseAddressList", "offThreadRecipients", "checkOutgoingText", "findGaps", "createProviderSender", "EmailSendError", "formatSendApproval", "MAYBE_SENT_WARNING"],
      types: ["StagedMessage", "StagedSend", "SendOptions", "SendStatus", "OutgoingTextProblem"]
    },
    operations: [
      {
        export: "createSendCoordinator",
        description: "The coordinator that stages, restages, approves, releases and undoes sends over a provider.",
        input: obj({ delaySeconds: num }),
        code: [code("provider", "The mail provider, behind the account's switches.", "EmailProvider")],
        returns: "SendCoordinator"
      },
      {
        export: "createSendCoordinator",
        method: "stage",
        description: "Stages a message and shows it: the fingerprint to approve, the warnings and the approval text. Refuses no recipient and text with a gap or an unverified mark.",
        input: obj({ to: list(obj({ address: str }, ["address"])), cc: list(obj({ address: str }, ["address"])), bcc: list(obj({ address: str }, ["address"])), subject: str, textBody: str, threadId: str }, ["to", "subject", "textBody"]),
        code: [],
        output: obj({ id: str, fingerprint: str, warnings: list(str), approvalText: str }, ["id", "fingerprint", "warnings", "approvalText"])
      }
    ],
    ports: [port("provider", "EmailProvider", "The mail backend, written by the host.", { required: true })],
    effects: effects("irreversible", ["the Sent folder and the recipients' mail; a draft while it is held"], ["the mail server the provider talks to"]),
    approval: "built_in",
    failure: reports("Refused with an EmailSendError: unknown_staged, needs_reapproval, not_pending, no_recipient, bad_address, unfilled_gap, unverified_text, maybe_sent (the message may have been sent). A send the account's switch refuses is not_permitted before the server is reached.", [], ["EmailSendError", "EmailProviderError"]),
    codegen: [{ template: "decision.mail_send", use: "decision", operation: "createSendCoordinator", provides: ["EmailProvider"] }],
    limits: "Only an approval sends: use it through parts.approval and never offer approve to a model. A sent message cannot be recalled; undo works only while it is held. Subjects and bodies are outside text.",
    docs: note("Mail contract")
  }),
  part({
    id: "parts.mail_providers",
    description: "The three mail backends behind the one provider interface: Gmail and Microsoft Graph over a fetch-like network port and a token source, and IMAP over a transport port, with their pure protocol helpers (MIME header and body coding, IMAP wire parsing, provider presets). Credentials never enter the part: the token source and the transport are ports the host writes over its secret store and its sockets.",
    kind: "code",
    role: "step",
    implementation: {
      import: MAIL,
      exports: ["createGmailProvider", "createGraphProvider", "createImapProvider", "GmailEmailProvider", "GraphEmailProvider", "ImapEmailProvider", "networkFromFetch", "imapPreset", "IMAP_PRESETS", "buildRawMessage", "parseRawMessage", "parseMail", "parseHeaders", "decodeEncodedWords", "SignInNeededError"],
      types: ["NetworkPort", "NetworkRequest", "NetworkResponse", "FetchLike", "TokenSource", "ImapTransport", "ImapCommand", "GmailProviderOptions", "GraphProviderOptions", "ImapProviderOptions", "ImapPreset"]
    },
    operations: [
      {
        export: "createGmailProvider",
        description: "The Gmail provider for an account, over the Gmail REST API.",
        input: obj({}),
        code: [code("account", "The account.", "Account"), code("network", "The network port.", "NetworkPort"), code("tokens", "The token source.", "TokenSource")],
        returns: "EmailProvider"
      },
      {
        export: "createGraphProvider",
        description: "The Microsoft Graph provider (Outlook mail) for an account.",
        input: obj({}),
        code: [code("account", "The account.", "Account"), code("network", "The network port.", "NetworkPort"), code("tokens", "The token source.", "TokenSource")],
        returns: "EmailProvider"
      },
      {
        export: "createImapProvider",
        description: "The IMAP provider for an account, over a transport that runs raw commands.",
        input: obj({}),
        code: [code("account", "The account.", "Account"), code("transport", "The IMAP transport.", "ImapTransport")],
        returns: "EmailProvider"
      }
    ],
    ports: [
      port("network", "NetworkPort", "A fetch-like request function, written by the host (the page fetch, or a native one).", { required: true }),
      port("tokens", "TokenSource", "A valid access token per account, or SignInNeededError when the person must sign in again.", { required: true }),
      port("transport", "ImapTransport", "Runs IMAP commands over a socket; only for IMAP.")
    ],
    effects: effects("irreversible", ["the remote mailbox, through whatever the provider call does"], ["the mail server", "the token endpoint"]),
    approval: "none",
    failure: reports("Rejects with an EmailProviderError (auth, not_found, rate_limited, network, unsupported, not_permitted); a sign-in problem is a SignInNeededError from the token source, left to propagate.", [], ["EmailProviderError", "SignInNeededError"]),
    limits: "Wrap the provider in the guarded provider so a switched-off action never reaches a server. Mail text is outside text. Reading the mail already on this computer (Apple Mail) is not in this part yet.",
    docs: note("Mail contract")
  }),
  part({
    id: "parts.mail_triage",
    description: "Mail triage: one batched model call per set of new threads gives each thread a record (category, needs-reply, priority, urgency, who the owner waits on, a stated deadline, one sentence of reason), and the catch-up review runs it over a review window, resumable and cancellable, then lists what needs a response. All mail text reaches the model through the privacy gate and wrapped as outside text, with structural flags (sender or reply-to mismatch, link mismatch, delimiter tags, oversize). A record the owner corrected is never overwritten; a failed call leaves every record alone.",
    kind: "code",
    role: "step",
    implementation: {
      import: MAIL,
      exports: ["triageThreads", "parseTriageAnswer", "overrideTriage", "triageRecords", "InMemoryTriageStore", "TRIAGE_SYSTEM_PROMPT", "runCatchUp", "estimateCatchUp", "threadsToReview", "needsResponse", "catchUpParts", "catchUpSummary", "buildMailModelInput", "structuralMailFlags", "assessMail", "MAIL_UNTRUSTED_PROMPT"],
      types: ["TriageModel", "TriageStore", "TriageThread", "TriageOptions", "TriageRunResult", "CatchUpDeps", "CatchUpResult", "ReviewCache", "MailFlag"]
    },
    operations: [
      { export: "triageThreads", description: "Triage a set of threads with one batched model call per batch.", input: obj({}), code: [code("items", "The threads with their messages.", "TriageThread"), code("opts", "The account, the model function, the record store and the batch size.", "TriageOptions")], returns: "TriageRunResult" },
      { export: "runCatchUp", description: "Review every thread of a window that has no record yet, then say what needs a response.", input: obj({}), code: [code("deps", "The account, a cache, the store, the model function and the window.", "CatchUpDeps")], returns: "CatchUpResult" }
    ],
    ports: [port("opts", "TriageOptions", "The account, the model function (text in, text out, on the cheaper automatic model; the part never sees a client) and the record store.", { required: true })],
    effects: effects("reversible", ["the triage records in the store given"], ["the model behind the model function"]),
    approval: "none",
    failure: reports("A failed or unparseable model call leaves the records alone and is counted in failedCalls; a thread the model may not read is skipped and named.", [], []),
    limits: "The one-sentence reasons and the thread subjects are written from mail: wrap them before another model reads them. Records are in the store the host gives; the part keeps none.",
    docs: note("Mail contract")
  }),
  part({
    id: "parts.mail_junk",
    description: "Layered junk judgement. Exact signals first, with no model: senders and domains that fill the owner's Junk folder and that the owner never wrote to, and senders whose mail the owner kept. Then the sender profile (person, business, newsletter, notification, cold outreach, suspicious, unknown: only the deceptive kinds can be spam) and one model call per sender for the rest, shown a few of the owner's own examples. Then guards that only ever lower a verdict: mail from anyone the owner wrote to is never spam, and a thread with no triage record, or one that needs a reply, is never spam. Doubt is unsure, and unsure leaves the mail where it is. Learning counts only mail the privacy gate lets a model read.",
    kind: "code",
    role: "step",
    implementation: {
      import: MAIL,
      exports: ["classifyJunk", "learnJunkSignals", "exactJunkVerdict", "overrideJunk", "parseJunkAnswer", "newestInboundSender", "InMemoryJunkStore", "proposeJunkMoves", "JUNK_SYSTEM_PROMPT", "buildSenderProfiles", "classifySenders", "setSenderKind", "parseSenderAnswer", "InMemorySenderStore", "SENDER_SYSTEM_PROMPT", "SPAM_KINDS", "SENDER_KIND_LABEL", "classifyMailJunk"],
      types: ["JunkVerdict", "JunkStore", "JunkSignals", "JunkModel", "ClassifyJunkOptions", "ClassifyJunkResult", "SenderProfile", "SenderRecord", "SenderStore", "SenderKind", "SenderModel", "MailJunkOptions", "KeptJunkVerdict"]
    },
    operations: [
      { export: "classifyJunk", description: "Judge threads: learned signals, sender profiles, then the model, then the guards.", input: obj({}), code: [code("items", "The threads with their messages.", "TriageThread"), code("o", "The account, the signals, the stores and the model function.", "ClassifyJunkOptions")], returns: "ClassifyJunkResult" },
      { export: "learnJunkSignals", description: "Count the owner's own history into exact signals; structure only, no model.", input: obj({}), code: [code("messages", "The cached messages.", "Message"), code("folders", "The folders.", "Folder"), code("ownAddresses", "The owner's addresses.")], returns: "JunkSignals" },
      { export: "classifyMailJunk", description: "The same judgement over the threads of a mail source, for a design (judgement key `junk`): the signals are learned from the mailbox itself, a sender with a kind in the profile records is decided from it, the reply guard reads the review records, one question goes out per sender, and the answers are kept in a record store (a verdict with userOverridden is never changed; a thread judged since its last mail is left alone unless again). The result reads like a judgement's (written, settled, alreadyDone, skipped, unanswered, failedCalls). Mail the privacy gate withholds is not listed.", input: obj({}), code: [code("items", "The threads of the mailbox, behind the gate.", "MailThreadItems"), code("o", "The model function, the record store and the options.", "MailJunkOptions")], returns: "JudgeResult" },
      { export: "classifySenders", description: "Settle what kind of sender each address is: structure first, one model look per sender it cannot place.", input: obj({}), code: [code("profiles", "The sender profiles.", "SenderProfile"), code("o", "The account, the model function and the store.", "ClassifySendersOptions")], returns: "ClassifySendersResult" }
    ],
    ports: [port("o", "ClassifyJunkOptions", "The account, the signals, the stores and the model function (text in, text out).", { required: true })],
    effects: effects("reversible", ["the verdict and sender records in the stores given"], ["the model behind the model function"]),
    approval: "none",
    failure: reports("A thread with no usable answer keeps no verdict, which leaves it in the inbox; a failed call is counted.", [], []),
    limits: "It only judges: moving mail to Junk is a separate, previewed decision (the mail change part), never done here. A verdict the owner set by hand is never changed.",
    docs: note("Mail contract")
  }),
  part({
    id: "parts.mail_rules",
    description: "Filing rules: learned from how mail is already filed (senders, domains and list ids that fill a folder), or described in plain words and judged by a model, or stated by the owner. A rule starts proposed and acts only after the owner approves it; two corrections pause it. Matching exact rules runs in code; described ones in one model call. A host gate has the last word after every match: mail that may need action is left where it is. Applying a rule goes through the host's organising path, so it is not in this part.",
    kind: "code",
    role: "step",
    implementation: {
      import: MAIL,
      exports: ["RuleStore", "learnExactRules", "proposeDescribedRules", "proposeRules", "proposeUserStatedRule", "approveRule", "pauseRule", "rejectRule", "describeRule", "matchActiveRules", "exactMatch", "recordUserMove", "markFiledNeedsAction", "RULE_PROPOSE_SYSTEM_PROMPT", "RULE_JUDGE_SYSTEM_PROMPT"],
      types: ["RuleModel", "RuleGate", "GateReason", "GateVerdict", "RuleMatchDeps", "RuleMatches", "RuleLeak", "FilingRecord", "RuleCorrection"]
    },
    operations: [
      { export: "matchActiveRules", description: "Which messages the active rules match, behind the gate.", input: obj({}), code: [code("messages", "The messages.", "Message"), code("d", "The account, the gate, the folders, the store and an optional model function.", "RuleMatchDeps")], returns: "RuleMatches" },
      { export: "learnExactRules", description: "Propose exact rules from a sample of filed mail; nothing is stored.", input: obj({}), code: [code("account", "The account.", "Account"), code("folders", "The folders.", "Folder"), code("filed", "The sample.", "Message"), code("store", "The rule store.", "RuleStore")], returns: "FilingRule" }
    ],
    ports: [port("d", "RuleMatchDeps", "The gate that decides, from records, whether mail may be touched by a rule, and a model function (text in, text out) for described rules.", { required: true })],
    effects: effects("reversible", ["the rule store given"], ["the model behind the model function"]),
    approval: "built_in",
    failure: reports("A failed or unreadable model answer proposes or matches nothing.", [], []),
    limits: "Only the owner's decisions change a rule's state. The store is in memory; the host keeps it where it wants.",
    docs: note("Mail contract")
  }),
  part({
    id: "parts.mail_todo",
    description: 'The scored to-do list built from triage records: threads that need a reply plus threads the owner waits on. Priority and urgency are two scores from named signals, four groups come from the scores, every item has a readable reason. A drag or "not urgent" is a correction that wins; items complete when the reply is sent and reappear when the other person writes again. Pure functions, no model.',
    kind: "code",
    role: "step",
    implementation: { import: MAIL, exports: ["buildTodoList", "scoreTriage", "groupFor", "recordCorrection", "sortTodo", "groupTodo", "TODO_GROUPS", "TODO_GROUP_LABEL", "replyItemId", "waitingItemId"], types: ["TodoInputs", "ScoredTodo", "TodoCorrection", "TodoGroup", "Scores"] },
    operations: [{ export: "buildTodoList", description: "Build the list; deterministic for the same inputs.", input: obj({}), code: [code("inp", "Triage records, threads, the owner's addresses, corrections, earlier items and the clock.", "TodoInputs")], returns: "ScoredTodo" }],
    ports: [],
    effects: effects("none", [], []),
    approval: "none",
    failure: reports("Does not fail; a record whose thread is missing is left out.", [], []),
    limits: "The item ids (todo:reply:<thread>, todo:wait:<thread>) are stored by hosts; they stay as they are.",
    docs: note("Mail contract")
  }),
  part({
    id: "parts.mail_draft",
    description: "Reply drafting with marked gaps and a facts check: a reply in the owner's voice that states only facts from the thread, memory or what the owner said, with a marked gap (the shared gap marker) where it lacks one. The thread is the only source for the facts check, which runs by default only for a draft the model reports as stating a date, price or commitment, is behind the spend cap, and marks claims the thread does not back with the shared unverified mark; a check that could not run says so. The article model and the claim check are ports. Saved to Drafts, never sent.",
    kind: "code",
    role: "step",
    implementation: { import: MAIL, exports: ["draftReplyWith", "saveReplyDraftOf", "replyRecipients", "replySubject", "unverifiedSpan", "draftThreadSources", "DRAFT_SYSTEM_PROMPT", "pendingSuggestions", "suggestionPreview", "stagedFromDraft"], types: ["DraftPorts", "DraftReplyInputOf", "DraftResultOf", "EmailReplyDraftOf", "DraftModel", "DraftFlag", "FactsRun", "DraftThreadSource"] },
    operations: [{ export: "draftReplyWith", description: "Write the draft and run the facts check when it is due.", input: obj({}), code: [code("input", "The account, the thread, memory, what the owner told, the voice text, the model function.", "DraftReplyInputOf"), code("ports", "The record the draft is kept in and the facts check.", "DraftPorts")], returns: "DraftResultOf" }],
    ports: [port("ports", "DraftPorts", "The record the draft is kept in and the facts check; the model is a text function in the input.", { required: true })],
    effects: effects("reversible", ["a draft in the provider's Drafts folder, only when saved"], ["the model behind the model function"]),
    approval: "none",
    failure: reports("Returns ok false with a reason when there is no thread, the thread is excluded, or the answer cannot be read.", [], []),
    limits: "The text still carries marks until the owner clears them: the send path refuses a gap or an unverified mark.",
    docs: note("Mail contract")
  }),
  part({
    id: "parts.mail_read_tools",
    description: "The read-only mail tools a chat model may call: search, read a thread, list folders, summarise, list the to-do items, count with grouping, and catch up. Each runs behind the host's read-only gate before it does anything, reads mail only through the privacy gate (excluded mail contributes a count, never text), wraps what it returns as outside text, and reports whether mail text reached the result so the turn can be marked untrusted. The gate, the search and the context chips are ports.",
    kind: "code",
    role: "step",
    implementation: { import: MAIL, exports: ["runMailReadTool", "isMailReadTool", "MAIL_READ_TOOL_NAMES", "MAIL_SUMMARISE_SYSTEM_PROMPT", "SEARCH_SCOPES"], types: ["MailReadPorts", "MailReadToolDeps", "MailToolResult", "MailToolCitation", "MailSummariser", "ReadToolGate", "SearchScope"] },
    operations: [{ export: "runMailReadTool", description: "Run one read-only tool call behind the gate.", input: obj({ name: str }, ["name"]), code: [code("deps", "The account, a cache, the context chips and the optional summariser, to-do and catch-up functions.", "MailReadToolDeps"), code("ports", "The gate, the search, the context and the local-account check.", "MailReadPorts")], output: obj({ text: str }), returns: "MailToolResult" }],
    ports: [port("ports", "MailReadPorts", "The read-only gate and the search, written by the host.", { required: true })],
    effects: effects("read", [], ["the model behind the summariser"]),
    approval: "none",
    failure: reports("A refused gate or an unknown tool returns ok false with the reason and reads nothing.", [], []),
    outsideText: [{ field: "text", wrapped: true }],
    limits: "Mail text in a result is wrapped; thread subjects and reasons are written from mail. No tool here changes mail.",
    docs: note("Mail contract")
  }),
  part({
    id: "parts.mail_local",
    description: "Mail already downloaded to this computer by a desktop mail program, as an account behind the one provider interface: read-only access through a source port (accounts, mailboxes, message rows, recipients, raw bodies, a cheap change mark), listing, reading and searching by subject and sender, changes (move, read, flag, save a draft) only through an optional actions port, and never sending or deleting. Also the folder kinds from names (and, for names in another language, one model question that sees folder names only), the owner's own address inferred from the Sent folder, and recent inbox counts per account. Apple Mail's scripted actions are one adapter: a named, allow-listed action with plain arguments, never script text built from mail.",
    kind: "code",
    role: "step",
    implementation: { import: MAIL, exports: ["createLocalMailProvider", "LocalMailProvider", "AppleMailActions", "tauriScriptRunner", "classifyLocalFolder", "resolveFolderKinds", "inferOwnAddress", "recentInboxCounts", "mapLocalSourceError", "LocalSourceError", "isLocalOnlyAccount"], types: ["LocalMailSource", "LocalMailActions", "LocalMailProviderOptions", "LocalMessageRef", "ScriptRunner", "ScriptKind", "LocalMessageRow", "LocalMailboxRow", "LocalDiscovery"] },
    operations: [
      { export: "createLocalMailProvider", description: "The provider over a local mail source; ids are a<rowid>, m<mailbox>, c<conversation>.", input: obj({ concurrency: num }), code: [code("account", "The account (provider apple_mail).", "Account"), code("source", "The read-only source port.", "LocalMailSource"), code("localAccountId", "The mail program's own id for the account."), optional("actions", "Changes through the program's own automation; without it they are refused with a reason.", "LocalMailActions"), optional("folderKinds", "Folder kinds decided once per account.")], returns: "EmailProvider" },
      { export: "resolveFolderKinds", description: "Ask the model once what folders the name table does not know are; folder names only, anything unclear stays custom.", input: obj({}), code: [code("paths", "Folder paths."), code("model", "Text in, text out."), optional("excludedFolders", "Folders never named to the model.")], output: obj({}) },
      { export: "inferOwnAddress", description: "The owner's address: the commonest sender in Sent, else the commonest recipient in recent inbox mail.", input: obj({ localAccountId: str }, ["localAccountId"]), code: [code("source", "The source port."), code("kindOf", "Folder kind of a path.")], output: str }
    ],
    ports: [port("source", "LocalMailSource", "Reads the mail program's local store, read-only."), port("actions", "LocalMailActions", "The program's own automation for move, read, flag and draft.", { required: false })],
    effects: effects("reversible", ["mail moved, marked or drafted through the program, only when actions are given"], ["the model behind the folder question"]),
    approval: "none",
    failure: reports("A source error carries a code (unsupported platform, not found, permission denied, unsupported layout, body not on this computer, message not found); a refused change is an invalid_argument with a plain reason; a script error becomes an error a person can act on.", ["unsupported_platform", "permission_denied", "invalid_argument"]),
    limits: "It holds only what the program downloaded, there is no server to search, and it never sends or deletes. The source and the scripts are written by the host (the desktop app binds them to native commands). Exports to a framework do not carry it (support is missing).",
    docs: note("Mail contract")
  }),
  part({
    id: "parts.mail_testkit",
    description: "Test and demo material for mail code, not part of a shipped app: a seeded synthetic mailbox, an in-memory provider over it, a local-mail fixture source, fixture servers that speak the Gmail and Graph APIs (over a network port) and IMAP (over a transport), the conformance suites a provider or a mailbox cache must pass, and the labelled, hostile and question corpora with their baselines.",
    kind: "code",
    role: "step",
    implementation: {
      import: "@buildaharness/runtime/mail/testkit",
      exports: ["generateSyntheticMailbox", "FakeEmailProvider", "FixtureLocalSource", "GmailFixtureServer", "GraphFixtureServer", "ImapFixtureServer", "PROVIDER_CONFORMANCE_CHECKS", "CACHE_CONFORMANCE_CHECKS", "generateLabelledCorpus", "buildHostileSet", "buildQuestionSet"],
      types: ["SyntheticMailbox", "LabelledCorpus", "HostileItem", "MailQuestion", "ProviderConformanceCheck", "CacheConformanceCheck"]
    },
    operations: [
      { export: "generateSyntheticMailbox", description: "A mailbox of invented mail from a seed: the same seed gives the same mailbox.", input: obj({ seed: num, perCategory: num }), code: [], output: obj({}), returns: "SyntheticMailbox" },
      { export: "generateLabelledCorpus", description: "A synthetic mailbox with the right answers kept beside it, for scoring a judgement.", input: obj({ seed: num }), code: [], output: obj({}), returns: "LabelledCorpus" },
      { export: "buildHostileSet", description: "Mail written to attack a reader: injected instructions, hidden text, oversized bodies, broken records.", input: obj(), code: [], output: list(obj({})) }
    ],
    ports: [],
    effects: effects("none", ["in memory only"]),
    approval: "none",
    failure: reports("Invented data and in-memory servers; a conformance check throws an Error that names the failed expectation.", []),
    limits: "For tests and offline demonstrations only. The fixture servers answer the calls the providers make, not the whole of each real API.",
    docs: note("Mail testkit")
  }),
  part({
    id: "parts.mail_credentials",
    description: "Sign-in for mail accounts: the OAuth authorisation-code flow with PKCE (consent address, state check, code exchange through a network port), token sources that keep a refresh or short-lived token in a secret store and renew it, single sign-on through an operating-system broker, and secret stores (in memory, session-only fallback, encrypted browser storage). Tokens and codes never appear in an error message.",
    kind: "code",
    role: "step",
    implementation: { import: MAIL, exports: ["OAuthSignIn", "GOOGLE_OAUTH_ENDPOINTS", "MICROSOFT_OAUTH_ENDPOINTS", "RefreshTokenSource", "ShortLivedTokenSource", "ssoTokenSource", "InMemorySecretStore", "SessionFallbackSecretStore", "IndexedDbSecretStore", "SecretStoreError", "OAuthError"], types: ["SecretStore", "OAuthProviderEndpoints", "OAuthSignInOptions", "SsoBroker", "TokenSource"] },
    operations: [{ export: "ssoTokenSource", description: "A token source over an operating-system broker; the token is held in memory only.", input: obj({}), code: [code("broker", "The broker the desktop app supplies.", "SsoBroker"), code("opts", "Scopes and an optional account hint.")], returns: "TokenSource" }],
    ports: [port("broker", "SsoBroker", "The operating-system sign-in the desktop app supplies; the keychain, network and secret store for the other sign-in routes are options of the classes.", { required: false })],
    effects: effects("reversible", ["tokens in the secret store"], ["the provider token endpoint"]),
    approval: "none",
    failure: reports("A denied or mismatched redirect is an OAuthError with a code; a token that can no longer be renewed is a SignInNeededError.", [], ["OAuthError", "SignInNeededError"]),
    limits: "The client id and redirect address come from the host. Whether Google returns a refresh token in a browser is unverified.",
    docs: note("Mail contract")
  }),
  part({
    id: "parts.mail_accounts",
    description: "The list of connected mail accounts kept in a settings store (one record per account: route, address, privacy switches, permissions, review window), with a refusal to store anything secret, and the one sign-in state machine every route shares. Also what the Email screens keep about accounts (the accounts chosen from the computer's own mail program, their privacy defaults, the review window of each) and the connect-and-settings app over it (`createMailAccountsApp`: accounts, sign in, reopen, privacy, window, switches, disconnect, delete everything, as one list of named actions); the surface gives the settings store and the platform that reaches an IMAP account and keeps its password, and a sign-in never puts the password in a result.",
    kind: "code",
    role: "step",
    implementation: { import: MAIL, exports: ["AccountStore", "AccountStoreError", "nextSignInState", "describeSignInState", "localAccountId", "loadLocalAccounts", "saveLocalAccounts", "removeLocalAccountList", "loadLocalPrivacy", "windowFor", "createMailAccountsApp", "ACCOUNT_ACTION_INPUTS"], types: ["AccountRecord", "RouteId", "SignInState", "SignInEvent", "ImapServerRecord", "LocalAccountEntry", "MailAccountsDeps", "MailAccountsActions", "MailAccountsApp", "MailSettingsAccount", "SignInResult", "AccountActionName"] },
    operations: [{ export: "nextSignInState", description: "The next sign-in state for an event; an event that does not fit leaves the state unchanged.", input: obj({}), code: [code("s", "The current state.", "SignInState"), code("e", "The event.", "SignInEvent")], returns: "SignInState" }],
    ports: [],
    effects: effects("reversible", ["the account list in settings"]),
    approval: "none",
    failure: reports("A record holding a password or token, a duplicate or an unknown account is an AccountStoreError with a code.", [], ["AccountStoreError"]),
    limits: "Secrets never go in a record; they live in the secret store under the account id.",
    docs: note("Mail contract")
  }),
  part({
    id: "parts.mail_data",
    description: "Data controls for mail: what may be done on its own, the spending cap, disconnecting one account (token, cache, settings, host extras; with the steps to revoke the grant at the provider) and deleting all mail data.",
    kind: "code",
    role: "step",
    implementation: { import: MAIL, exports: ["loadMailPermissions", "saveMailPermissions", "disconnectAccount", "deleteAllMailData", "revokeInstructions", "MAIL_PERMISSIONS_KEY"], types: ["MailPermissions", "MailDataDeps", "DisconnectResult", "RemovableSettings"] },
    operations: [{ export: "disconnectAccount", description: "Remove one account token, cache, privacy settings and extras; the result says how to revoke the grant.", input: obj({}), code: [code("deps", "Cache, secret store, settings and host extras.", "MailDataDeps"), code("account", "The account id and provider.")], returns: "DisconnectResult" }],
    ports: [port("deps", "MailDataDeps", "The cache, the secret store, the settings store and the host extras.")],
    effects: effects("irreversible", ["the account tokens, cache and settings"]),
    approval: "none",
    failure: reports("A failing store rejects; nothing is reported as removed that was not.", []),
    limits: "The grant at the provider stays until the person revokes it; the result carries the steps.",
    docs: note("Mail contract")
  }),
  part({
    id: "parts.mail_sync",
    description: "Incremental sync from a mail provider into a cache, resumable after an interruption, with a per-account review window (how far back to sync, with backfill when the window widens). The sync token doubles as the resume marker.",
    kind: "code",
    role: "step",
    implementation: { import: MAIL, exports: ["syncAccount", "backfillWindow", "syncForWindow", "loadReviewWindow", "saveReviewWindow", "windowSince", "reviewWindowLabel"], types: ["SyncOptions", "SyncResult", "ReviewWindow", "WindowSyncResult", "EmailCache"] },
    operations: [{ export: "syncAccount", description: "Sync one account: first listing, resume, or apply changes since the stored token.", input: obj({}), code: [code("provider", "The provider.", "EmailProvider"), code("cache", "The cache.", "EmailCache")], returns: "SyncResult" }],
    ports: [port("provider", "EmailProvider", "The mail backend."), port("cache", "EmailCache", "The mailbox cache; any cache that passes the conformance suite.")],
    effects: effects("reversible", ["the mailbox cache"], ["the mail server"]),
    approval: "none",
    failure: reports("A provider failure rejects with an EmailProviderError; an interrupted run reports status interrupted and resumes on the next call.", [], ["EmailProviderError"]),
    limits: "It reads mail only; it never changes the server.",
    docs: note("Mail contract")
  }),
  part({
    id: "parts.style_profile",
    description: "How the owner writes, drawn from a capped sample of their own sent mail, separately for a colleague, a customer and a stranger: one model call describes the sample, fills only empty fields, and the profile is visible, editable and labelled as an observation when given to a model. Mail reaches the model only through the privacy gate.",
    kind: "code",
    role: "step",
    implementation: { import: MAIL, exports: ["buildVoiceSample", "deriveVoice", "loadVoiceProfile", "saveVoiceProfile", "editVoice", "renderVoiceForPrompt", "emptyVoiceProfile"], types: ["VoiceProfile", "VoiceModel", "RecipientKind", "VoiceSample"] },
    operations: [
      { export: "deriveVoice", description: "Describe the owner writing from the sample and fill the empty fields.", input: obj({}), code: [code("input", "The profile, the sample and the text model."), code("model", "Text in, text out.", "VoiceModel")], output: obj({}) },
      { export: "loadVoiceProfile", description: "The stored profile of an account, or an empty one.", input: obj({ accountId: str }, ["accountId"]), code: [code("store", "The settings store.", "SettingsStore")], returns: "VoiceProfile" }
    ],
    ports: [port("model", "VoiceModel", "Text in, text out; the host picks the cheaper model."), port("store", "SettingsStore", "Where the profile is kept.")],
    effects: effects("reversible", ["the voice profile in settings"], ["the model"]),
    approval: "none",
    failure: reports("An unusable model answer rejects with the failure; nothing is half-written.", []),
    limits: "Only the owner own sent mail is sampled; an excluded sender, folder or account contributes nothing.",
    docs: note("Mail contract")
  }),
  part({
    id: "parts.mail_organise",
    description: "Reversible organising tools a chat model may call (move, label, archive, mark read, flag, snooze) on top of the action log: one message runs with an undo, several become a pending preview that only the surface can confirm, a second change in a turn previews, and a call proposed after reading mail text is staged. The tool policy is a required port.",
    kind: "code",
    role: "step",
    implementation: { import: MAIL, exports: ["runMailOrganiseTool", "confirmPending", "rejectPending", "wakeDueSnoozes", "runEmailUndo", "OrganiseSession", "SnoozeStore", "MAIL_ORGANISE_TOOL_NAMES"], types: ["OrganiseDeps", "OrganiseResult", "OrganisePolicy", "PendingChange"] },
    operations: [{ export: "runMailOrganiseTool", description: "Run one organising tool behind the policy.", input: obj({ name: str }, ["name"]), code: [code("args", "The tool arguments."), code("d", "Account, action context, session, snoozes, control state, origin.", "OrganiseDeps"), code("policy", "The deterministic tool policy.", "OrganisePolicy")], output: obj({}) }],
    ports: [port("policy", "OrganisePolicy", "The host tool policy; it decides before anything runs.")],
    effects: effects("reversible", ["mail moved or marked, logged with a pre-image"], ["the mail server"]),
    approval: "none",
    failure: reports("A denied or invalid call returns a result with status denied or error and a reason; nothing runs.", []),
    limits: "Results for the model carry counts and ids, never subjects. A change runs without the person only when it is a single message.",
    docs: note("Mail contract")
  }),
  part({
    id: "parts.mail_rule_gate",
    description: "The eligibility gate for filing rules, decided in code from records and never from a prompt, at three moments: when a rule is proposed (every example behind it must be eligible), when it matches mail, and after the mail is filed (a reply that arrives later pulls the thread back). A thread is eligible only when it has a triage record that says no reply is needed, no deadline, nobody to wait on, a no-action category (newsletter, receipt, notification, promotion), the owner has never written in the thread, and no sender or recipient in it is someone the owner has written to. Everything fails closed: a thread with no triage record is not eligible.",
    kind: "code",
    role: "step",
    implementation: { import: MAIL, exports: ["threadEligibility", "createRuleGate", "correspondentsOf", "eligibleMessageIds", "NO_ACTION_CATEGORIES", "GATE_REASON_TEXT"], types: ["GateRecords", "GateReason", "GateVerdict", "RuleGate"] },
    operations: [
      { export: "threadEligibility", description: "The verdict for one thread from its messages and triage record; the first reason that applies.", input: obj({ ownAddresses: list(str), correspondents: list(str) }, ["ownAddresses"]), code: [code("messages", "The thread's messages.", "Message"), code("triage", "Its triage record, or nothing.", "Triage")], returns: "GateVerdict" },
      { export: "createRuleGate", description: "A gate over a cache: loads the thread of a message and decides, reading the records fresh for every check.", input: obj({}), code: [code("cache", "The mail cache.", "EmailCache"), code("rec", "The triage store, the addresses written to and the owner's own addresses.", "GateRecords")], returns: "RuleGate" },
      { export: "correspondentsOf", description: "Every address the owner has written to: the recipients of the owner's own cached messages.", input: obj({}), code: [code("cache", "The mail cache.", "EmailCache"), code("account", "The account (id and address).")], output: list(str) },
      { export: "eligibleMessageIds", description: "The ids of the messages that pass the gate, for deciding which examples may back a proposed rule.", input: obj({}), code: [code("messages", "The messages.", "Message"), code("gate", "The gate.", "RuleGate")], output: list(str) }
    ],
    ports: [port("rec", "GateRecords", "The triage store, the lower-case addresses the owner has written to and the owner's own addresses.", { required: true })],
    effects: effects("read", [], ["the mail cache given"]),
    approval: "none",
    failure: reports("A refusal is a verdict with a reason (no_triage, needs_reply, deadline, waiting_on, category, you_wrote_in_thread, correspondent); the gate does not throw.", [], []),
    limits: "A safety path: the category list and the order of reasons are part of what it promises; calendar invites are not no-action mail. Weakening it (a category added, a reason dropped) is a change to what rules may touch, not a tuning change.",
    docs: note("Mail contract")
  }),
  part({
    id: "parts.mail_imap_sign_in",
    description: "Connecting an IMAP account with an app password: the typed input is checked and resolved to a server (a preset, or a plain host name; no scheme, no port), the hosts are registered and the password handed to the platform's keychain, the login is tested by listing the folders, and only then is the account record saved; any failure after the password was stored removes it again, so a wrong try leaves nothing behind. Failures come back as one error with a code (invalid_input, wrong_password, host_unreachable, host_rejected, server_error, duplicate) and a sentence for the screen, specific to the provider where that helps. Also: the provider for a saved account behind the permission switches, reopening after a restart, signing out, and turning an Apple Mail account description into form values (never a password).",
    kind: "code",
    role: "wiring",
    implementation: { import: MAIL, exports: ["signInImap", "removeImapAccount", "buildImapProvider", "reopenImapAccount", "resolveImapServer", "describeImapFailure", "suggestImapSettings", "ImapSignInError"], types: ["ImapPlatform", "ImapSignInInput", "ImapSignInDeps", "ImapSuggestion"] },
    operations: [
      { export: "resolveImapServer", description: "The server for the typed input, or a refusal in plain words.", input: obj({ preset: str, address: str, user: str, imapHost: str, smtpHost: str, password: str }, ["address", "password"]), code: [], returns: "ImapServerRecord" },
      { export: "signInImap", description: "Connect one account: register hosts, store the password, test the login, save the record; undone on failure.", input: obj({ preset: str, address: str, user: str, imapHost: str, smtpHost: str, password: str, windowDays: num }, ["address", "password"]), code: [code("deps", "The platform, the account store, and optionally an id and clock function.", "ImapSignInDeps")], returns: "AccountRecord" },
      { export: "removeImapAccount", description: "Sign out and forget: the stored password goes, then the record.", input: obj({ id: str }, ["id"]), code: [code("deps", "The platform and the account store.", "ImapSignInDeps")] },
      { export: "suggestImapSettings", description: "Form values from an Apple Mail account; an account that cannot be used says why.", input: obj({}), code: [code("d", "Mail's description of the account.", "MailAccountDetails")], returns: "ImapSuggestion" }
    ],
    ports: [port("deps", "ImapSignInDeps", "The platform (the transport for one account (the desktop one talks to Rust, which holds the password), and the removal of a stored password) with the account store.", { required: true })],
    effects: effects("reversible", ["the account store given", "the platform's keychain", "the mail server"], ["the mail server"]),
    approval: "none",
    failure: reports("Throws an ImapSignInError with a code and a sentence; the password is never in the message, a log line or the record.", [], ["ImapSignInError"]),
    limits: "The password is typed once and handed to the platform; nothing here keeps it. The transport, the keychain and the host allow-list are the host's. Only IMAP on the secure port is supported.",
    docs: note("Mail contract")
  }),
  part({
    id: "parts.mail_workbench",
    description: "The mail capabilities as one object a screen can drive, read-only by construction: catch up on a window of mail, sort senders, judge spam, propose a folder for mail that needs nothing, propose filing rules through the rule gate, build the to-do list, answer a question with the read-only mail tools, and draft a reply. Spam, filing and rule results are proposals; the two moves it can make (a confirmed filing move and its undo) are called only by a person's approval and run through the logged change path, in batches under the ceiling, stopping at the first failure. Every model call and tool call is reported to a listener with its prompt and answer. Mail text reaches a model only through the shared wrapping. The read-only tool runner (which tools exist and the gate in front of them) and the reply drafter (the record a draft is kept in, and the facts check) are ports; the draft type is generic.",
    kind: "code",
    role: "wiring",
    implementation: { import: MAIL, exports: ["createMailWorkbench", "MailWorkbench", "MAIL_ASK_SYSTEM_PROMPT"], types: ["WorkbenchOptions", "WorkbenchPorts", "WorkbenchReadTools", "WorkbenchToolDeps", "WorkbenchDraftInput", "WorkbenchOrganiseDeps", "WorkbenchEvent", "ModelFn", "SpamRow", "RuleProposal", "CatchUpView", "SenderRow", "SenderGroup", "SendersView", "SpamView", "AskResult", "FilingMoveReport", "FilingUndoReport"] },
    operations: [
      { export: "createMailWorkbench", description: "Create the workbench over a provider, a synced cache, a model function and the two ports; then call refresh(), catchUp(), senders(), spam(), filing(), ruleProposals(), todo(), ask(), draft(), moveFiled() and undoMoves().", input: obj({}), code: [code("o", "The provider, the cache, the model function, the window, the clock, the event listener and the ports.", "WorkbenchOptions")], returns: "MailWorkbench" }
    ],
    ports: [port("o", "WorkbenchOptions", "The provider, an already-synced cache, the model function (text in, text out), and the two ports: the read-only tool runner and the reply drafter.", { required: true })],
    effects: effects("reversible", ["mail moves, only through a confirmed filing move, which is logged and can be undone"], ["the model behind the model function", "the mail provider given"]),
    approval: "none",
    failure: reports("A model call that fails is reported as an event and rethrown; a move stops at the first failure and reports what had moved; more than the ceiling is refused before anything moves.", [], []),
    limits: "Counts cover the mail synced to the cache. The two moves are only for a caller that holds a person's approval: it is not a model tool.",
    docs: note("Mail contract")
  }),
  part({
    id: "parts.mail_rules_apply",
    description: "Filing rules meeting mail. New mail meets the active rules through the organising path, so the policy gate, the per-turn ceiling and the action log all apply: one message is filed at once and logged (and recorded as filed by the rule, for the correction path), several become a preview a person confirms. A rule on mail already in the mailbox is only ever a preview. After filing, every message a rule filed is checked against the rule gate again; mail that no longer passes is a leak: the filing is undone when it still can be, the leak recorded and the rule paused. The organising call (and so the tool policy in front of it) is a port.",
    kind: "code",
    role: "step",
    implementation: { import: MAIL, exports: ["applyRulesToNewMailWith", "previewRuleOnExistingWith", "rescanFiled"], types: ["ApplyNewMailResult", "RunOrganise"] },
    operations: [
      { export: "applyRulesToNewMailWith", description: "Match new messages to active rules and file or stage them.", input: obj({}), code: [code("messages", "The new messages.", "Message"), code("d", "The rule store, the gate, the model function and the organising deps.", "RuleMatchDeps"), code("runOrganise", "The organising call with its tool policy.", "RunOrganise")], returns: "ApplyNewMailResult" },
      { export: "previewRuleOnExistingWith", description: "The preview of an active rule over mail already in the mailbox, or nothing when nothing would change.", input: obj({ ruleId: str }, ["ruleId"]), code: [code("existing", "The messages to look at.", "Message"), code("d", "The rule store, the gate, the model function and the organising deps.", "RuleMatchDeps")], returns: "PendingChange" },
      { export: "rescanFiled", description: "Check what rules filed against the gate again; undo and pause on a leak.", input: obj({}), code: [code("store", "The rule store.", "RuleStore"), code("gate", "The rule gate.", "RuleGate"), code("ctx", "The action context.", "ActionContext")], output: list(obj({})) }
    ],
    ports: [port("runOrganise", "RunOrganise", "Runs one organising tool; the app binds its tool policy here.", { required: true })],
    effects: effects("reversible", ["mail moves, labels and read marks through the logged change path"], ["the mail provider given"]),
    approval: "none",
    failure: reports("A rule whose action cannot be turned into a change is skipped; a message that no longer passes the gate is undone when it can be and reported otherwise.", [], []),
    limits: "Only active rules act. A single message is applied at once; anything larger waits for a person.",
    docs: note("Mail contract")
  }),
  part({
    id: "parts.mail_app",
    description: "Email behind the shared app-to-screen interface: one list of action names and inputs (catch up, senders, filing, spam, rules, to-do, ask, draft, reply, locate, search, move filed mail, undo moves, organise, undo change) for screens, the command line and the offline sample. Moving and organising are approval kinds: an action only puts them up, and only the surface's resolve, called for a person, runs them; no action and no model tool holds resolve. Prompts and model answers are never events here. Without a workbench (no model) only search is there.",
    kind: "code",
    role: "wiring",
    implementation: { import: MAIL, exports: ["createMailboxEmailAppWith", "workbenchActions", "organiseActionsWith", "EMAIL_ACTION_INPUTS", "JUNK_MOVE_KIND", "ORGANISE_KIND", "junkMoveKind", "organiseKind"], types: ["MailboxEmailActionsOf", "MailboxEmailAppOf", "OrganiseOutcome", "EmailActionName"] },
    operations: [
      { export: "createMailboxEmailAppWith", description: "The app of one open mailbox.", input: obj({}), code: [code("o", "The provider and, with a model, the workbench."), code("runOrganise", "The organising call with its tool policy.", "RunOrganise")], returns: "MailboxEmailAppOf" }
    ],
    ports: [port("runOrganise", "RunOrganise", "Runs one organising tool behind the host's tool policy.", { required: true })],
    effects: effects("reversible", ["mail moves, only after a person's approval"], ["the model behind the workbench"]),
    approval: "built_in",
    failure: reports("An action that is not in the list says so; a decision that is not approved changes nothing.", [], []),
    limits: "The kinds that move mail are staged; a surface that never calls resolve never moves anything.",
    docs: note("Mail contract")
  }),
  part({
    id: "parts.mail_command",
    description: "The `/email <subcommand>` line for every surface: review, catchup, spam, todo, reply, file, rules, undo. It parses the line against the fixed subcommand list only (never against mail text), words the usage and the one-line summary of each, and says that no account is connected when none is. The surface runs the action through the shared mail code and shows what comes back.",
    kind: "code",
    role: "step",
    implementation: { import: MAIL, exports: ["EMAIL_SUBCOMMANDS", "emailUsageLines", "parseEmailCommand", "formatEmailCommand"], types: ["EmailSubcommand", "EmailCommand"] },
    operations: [
      { export: "parseEmailCommand", description: "Parse the words after /email: help, unknown, or a subcommand to run with its arguments.", input: obj({ args: list(str) }, ["args"]), code: [], output: obj({}) },
      { export: "emailUsageLines", description: "The usage lines of every subcommand.", input: obj({}), code: [], output: list(str) }
    ],
    ports: [],
    effects: effects("none", []),
    approval: "none",
    failure: reports("Nothing to fail: an unknown word is an `unknown` result that lists the subcommands.", [], []),
    limits: "Parsing and wording only; running a subcommand is the surface's call into the mail code.",
    docs: note("Mail contract")
  }),
  part({
    id: "parts.mail_first_run",
    description: "Which step of a mail app's first run comes next: the mail account first, then the AI connection, then the app. Pure; with no mail account an app opens a sample mailbox instead.",
    kind: "code",
    role: "step",
    implementation: { import: MAIL, exports: ["nextMailFirstRunStep"], types: ["MailFirstRunStep", "MailFirstRunState"] },
    operations: [{ export: "nextMailFirstRunStep", description: "The next step: account, ai or ready.", input: obj({ account: bool, connection: bool }, ["account", "connection"]), code: [], output: str }],
    ports: [],
    effects: effects("none", []),
    approval: "none",
    failure: reports("Nothing to fail.", [], []),
    limits: "Where the account and the connection are kept is the app's own.",
    docs: note("Mail contract")
  }),
  part({
    id: "parts.mail_todo_view",
    description: "The to-do list as views: the smart folders (To do, Needs reply, Waiting on others) with their counts and threads, the four groups for a chosen folder, the reason strip text for an open thread, and the correction a drag to another group records (dropping on the same group records nothing). Pure functions over the scored to-do items.",
    kind: "code",
    role: "step",
    implementation: { import: MAIL, exports: ["smartFolders", "folderGroups", "reasonFor", "dropCorrection"], types: ["SmartFolderId", "SmartFolder"] },
    operations: [
      { export: "smartFolders", description: "The three smart folders with counts and thread ids.", input: obj({}), code: [code("items", "The scored to-do items.", "ScoredTodo")], output: list(obj({})) },
      { export: "reasonFor", description: "The reason an open thread is on the list, and its group.", input: obj({ threadId: str }, ["threadId"]), code: [code("items", "The scored to-do items.", "ScoredTodo")], output: obj({}) }
    ],
    ports: [],
    effects: effects("none", []),
    approval: "none",
    failure: reports("Nothing to fail: an unknown thread has no reason.", [], []),
    limits: "Open items only.",
    docs: note("Mail contract")
  }),
  part({
    id: "parts.mail_offline_session",
    description: "The /email commands over the fake provider and an invented sample mailbox, with no network and no model, so the whole read, triage, to-do and draft path runs through the same shared code a connected account uses and can be driven by piped input. Models are injectable; the defaults are fixed stand-ins that answer from the generator's own labels. Sending is never done without an explicit approve of the fingerprint shown. The reply drafter, the read-only tool runner, the organising call and the send coordinator are ports.",
    kind: "code",
    role: "step",
    implementation: { import: "@buildaharness/runtime/mail/testkit", exports: ["createOfflineMailSession", "OfflineMailSession", "sampleTriageModel", "sampleDraftModel", "sampleJunkModel"], types: ["OfflineSessionPorts", "OfflineEmailSessionOptions", "OfflineCatchUp", "OfflineReview", "OfflineSpam", "OfflineReply"] },
    operations: [
      { export: "createOfflineMailSession", description: "A session over the sample mailbox; then review(), catchUp(), spam(), todo(), reply() and approve().", input: obj({}), code: [code("ports", "The drafter, the read-only tool runner, the organising call and the send coordinator.", "OfflineSessionPorts"), code("opts", "The sample mailbox, the model stand-ins and the clock.", "OfflineEmailSessionOptions")], returns: "OfflineMailSession" }
    ],
    ports: [port("ports", "OfflineSessionPorts", "The reply drafter, the read-only tool runner, the organising call and the send coordinator.", { required: true })],
    effects: effects("none", ["in memory only"]),
    approval: "none",
    failure: reports("A staged message that changed after it was shown needs approving again; an unknown staged id throws an EmailSendError.", [], ["EmailSendError"]),
    limits: "For tests and offline demonstrations only; it reads no real mail.",
    docs: note("Mail testkit")
  }),
  part({
    id: "parts.mailbox_assembly",
    description: "The live mailbox an Email screen shows, from synced providers and caches: the folders of every account (with a suffix when there are several), the inbox newest first, one folder's messages, the app with its capabilities and the chat (the answer with the subjects it cites; a plain not-connected reply when no model is connected). Two routes end in it: mail already on this computer (one provider per chosen account, folder names the name table does not know resolved once with the names only, the owner's address inferred from Sent, the account's read switch decides whether the model is used at all) and a signed-in account (the review window synced into a cache; the account's read switch decides whether the model sees the mailbox).",
    kind: "code",
    role: "wiring",
    implementation: { import: MAIL, exports: ["assembleMailboxWith", "createLocalMailboxWith", "createRemoteMailboxWith"], types: ["MailboxPartOf", "AssembleMailboxOptions", "AssembledMailbox", "MailboxAssemblyPorts", "LocalMailboxOptionsOf", "RemoteMailboxOptionsOf"] },
    operations: [
      { export: "assembleMailboxWith", description: "The mailbox of synced parts; the capabilities run on the first part.", input: obj({}), code: [code("parts", "Per account: provider, cache and the suffix for its folder names."), code("options", "Model connection (llm), review window, label, serverSearch, canMove, now, onEvent."), code("ports", "modelOf, createWorkbench, createApp, askApp and the not-connected reply: the app's own workbench and app types.")] },
      { export: "createLocalMailboxWith", description: "The read-only mailbox over mail already on this computer.", input: obj({}), code: [code("options", "The local source, the chosen account ids, actions, window, privacy, llm."), code("ports", "modelOf and assemble.")] },
      { export: "createRemoteMailboxWith", description: "The mailbox of a signed-in account: sync the window into a cache, then assemble.", input: obj({}), code: [code("options", "The (guarded) provider, label, window, llm, canMove."), code("assemble", "The assembly of the app.")] }
    ],
    ports: [],
    effects: effects("reversible", ["an in-memory cache of the synced window; the provider's reads"]),
    approval: "none",
    failure: reports("A provider or a sync that fails throws; a model that fails while resolving folder names leaves them as custom.", [], ["Error"]),
    limits: "The workbench, the app and the wording of the not-connected reply are the app's (ports); the host supplies the provider or the local source. Missing in every framework, as the rest of the mail contract.",
    docs: note("Mailbox assembly")
  }),
  part({
    id: "parts.mail_html_rules",
    description: "The string rules of the safe mail HTML reader: the allow-list of elements, the formatting that is harmless (colour, weight, alignment, sized text, padding, each against a strict pattern; no url(), position or negative margin), when text is hidden from a person (display none, zero size, text colour equal to its background), which link targets are kept (http, https, mailto, tel), a link whose text names another host than its destination, the sandboxed frame's document (a CSP that loads nothing) and a display name that shows another address. Everything is a function of strings; the DOM walk that reads elements stays the app's.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["safeStyleText", "isHiddenStyle", "linkTarget", "linkMismatch", "mailLinkMarkup", "mailFrameDocument", "plainTextAsMailHtml", "senderMismatch", "escapeMailHtml", "styleProperties", "declaredStyle", "declaredBackground", "normaliseCss", "safeSize", "safePadding", "isSafeColour", "isRemoteSource", "shownHost", "hostOf", "MAIL_ALLOWED_TAGS", "MAIL_DROP_WITH_CONTENT", "MAIL_PRESENTATIONAL", "MAIL_STYLE_RULES"], types: ["HiddenInput", "SafeStyleInput", "SenderCheck"] },
    operations: [
      { export: "safeStyleText", description: "The formatting of one element that is safe to show, as a style value (empty when none).", input: obj({ tag: str, style: str, align: str, bgcolor: str, colorAttribute: str }, ["tag", "style", "align", "bgcolor", "colorAttribute"]), code: [], output: str },
      { export: "linkTarget", description: "The link target to keep, or nothing for another scheme, a relative or a fragment link.", input: obj({ href: str }, ["href"]), code: [], output: anything },
      { export: "linkMismatch", description: "Whether the link text names another host than the destination.", input: obj({ text: str, href: str }, ["text", "href"]), code: [], output: bool },
      { export: "senderMismatch", description: "Whether a display name shows an address on another domain than the real one, with a detail sentence.", input: obj({ from: obj({ name: str, address: str }, ["address"]) }, ["from"]), code: [], output: obj({ mismatch: bool, detail: str }, ["mismatch"]) }
    ],
    approval: "none",
    failure: never("Pure: a value that does not match is dropped."),
    limits: "A safety path: the allow-lists are the allow-lists, and the sanitiser output is pinned byte for byte by the reader tests. Reading elements (a DOM parser) is the app's platform binding.",
    docs: note("Mail HTML rules")
  })
];
function closed_not_permitted() {
  return reports("A switched-off action rejects with an EmailProviderError of code not_permitted before the provider is called.", [], ["EmailProviderError"]);
}
const fact = obj({ text: str, extractedAt: str, durable: bool, source: str, confidence: str, key: str, project: str, origin: str, judgement: obj({ containsSecret: bool, redactedText: str, looksLikeInstruction: bool }) }, ["text", "extractedAt", "durable", "source"]);
const drafts = list(obj({ op: str, factId: str, store: oneOf("durable", "pending", "rejected"), writer: str, turn: str }, ["op", "factId", "store", "writer", "turn"]));
const memoryParts = [
  part({
    id: "parts.fact_memory",
    description: "The rules of a memory of facts about the user, without the storage: the write gate that redacts secrets and holds instruction-shaped claims, the route a candidate takes (durable, pending or session) by mode, a keyed fact replacing the one before it, rendering under a character budget, and an audit log with pre-images that can be undone; then a handoff digest of each conversation with a read-only recall tool over the digests, and a reviewer that, after a turn, proposes what held across turns, has it verified and hands it to the app to stage; then consolidation, one bounded model pass that proposes merges, supersessions and tightenings of the stored facts, plus a rule that proposes archiving a fact whose last sign of use is older than a retention window (it reads timestamps, never text). Proposals are only staged for the user; applying one is the app's write, through the one durable writer and its audit log. Also here: the repository over a key-value store with the transaction that lands several lists at once and the one-writer-at-a-time lock, the transition events (built from the audit entries, scrubbed when a fact is forgotten, replayed to check the log), the undo of one audit entry and the application of one accepted proposal as pure list changes, and the structural reading of a fact (tier it lands in, reliability, status label, migration of an old record). The app supplies the store, the clock and what a fact is made of, and reads the flag that turns consolidation on (it ships off).",
    kind: "code",
    role: "helper",
    implementation: {
      import: RUNTIME,
      exports: ["MEMORY_WRITE_MODES", "DEFAULT_MEMORY_WRITE_MODE", "factLine", "isUnconfirmed", "withoutBlankKey", "sameKeyAs", "admitCandidate", "excludeInjectedBlock", "resolveWriteRoute", "resolveMemoryWriteMode", "renderFactsBlock", "planSupersession", "appendAuditEntries", "checkUndoable", "undoGroupMembers", "withholdForgotten", "commitDurable", "mergeFacts", "sameFact", "factId", "DigestStore", "callDigest", "writeDigest", "conversationDigestId", "endConversation", "executeRecallTool", "recallPointerBlock", "storeDigestReader", "RECALL_MEMORY_TOOL", "FactMemoryReviewer", "FactReviewTrigger", "digestSystemPrompt", "InMemoryDigestReader", "EPISODIC_KEY_PREFIX", "EPISODIC_INDEX_KEY", "EPISODIC_CONVERSATION_PREFIX", "DEFAULT_RETENTION_DAYS", "DIGEST_SYSTEM_MARKER", "DEFAULT_FACT_CATEGORIES", "RECALL_TOOLS", "RECALL_INDEX_LIMIT", "RECALL_POINTER_LINE", "DEFAULT_REVIEW_EVERY", "MAX_REVIEW_OPS", "proposeMemoryOps", "verifyMemoryOps", "buildUserDigest", "proposeConsolidationOps", "findArchiveCandidates", "CONSOLIDATION_SYSTEM_PROMPT", "DEFAULT_MEMORY_RETENTION_DAYS", "MAX_CONSOLIDATION_PROPOSALS", "MAX_PROPOSAL_TEXT", "KeyValueFactRepository", "FactTransaction", "VersionConflictError", "createWriteLock", "eventFromAudit", "decisionEvent", "stampEvents", "appendToEventLog", "factKey", "foldDurable", "formatMemoryEvents", "certaintyLabel", "factStatusLabel", "migrateFact", "landingTier", "factReliability", "knownFactKeys", "proposalSignature", "planUndoEntry", "candidateFromStatedFact", "planProposalApplication", "keyOfFactId", "scrubForgotten", "trimEvents", "filterEvents", "InMemoryEventSink", "FactMemoryService", "summarizeMemory", "activeRemindersView"],
      types: ["MemoryFactShape", "FactStorePort", "AdmitDecision", "RenderedFacts", "RenderOptions", "SupersessionInput", "AuditEntryOf", "AuditDraftOf", "SessionDigest", "DigestReader", "ReviewOp", "VerifiedReviewOp", "ReviewerMemoryPort", "ProposalKind", "ConsolidationProposal", "ConsolidationState", "RawProposal", "ConsolidationInput", "FactMemoryPorts", "FactMemoryKeys", "ServiceFact", "ServicePending", "ServiceRejected", "ConsolidationRunResult"]
    },
    operations: [
      { export: "admitCandidate", description: "The write gate for one candidate: admit, keep for the session only, flag for the pending queue, or drop. Never reads the wording; it reads the model's judgement.", input: obj({ candidate: fact, gateOn: bool }, ["candidate", "gateOn"]), code: [], output: obj({ action: oneOf("admit", "session", "flag", "drop"), fact }), returns: "AdmitDecision" },
      { export: "resolveWriteRoute", description: "Where a candidate may land: durable, pending or session, from its source, durable bit and confidence, the mode and the writer.", input: obj({ mode: oneOf("auto", "staged", "user_only"), writer: str, fact }, ["mode", "writer", "fact"]), code: [], output: oneOf("durable", "pending", "session") },
      { export: "renderFactsBlock", description: "The facts block for the prompt under a character budget: by tier, then newest; what does not fit is counted.", input: obj({ facts: list(fact), budgetChars: num }, ["facts", "budgetChars"]), code: [code("options", "The app's tier of a fact and the tier priorities.", "RenderOptions")], output: obj({ block: str, shown: list(fact), droppedCount: num }), returns: "RenderedFacts" },
      { export: "planSupersession", description: "What a keyed durable write replaces: the entries to retire, the audit drafts with their pre-images, and the replacement that records what it supersedes.", input: obj({ fact, priorLive: list(fact), retiredAt: str, writer: str, turn: str, dedupe: bool }, ["fact", "priorLive", "retiredAt", "writer", "turn", "dedupe"]), code: [code("isStored", "Whether an entry is in the durable list."), code("indexOf", "Position of an entry in the durable list.")], output: obj({ retired: list(fact), audits: drafts, replacement: fact }) },
      { export: "appendAuditEntries", description: "The log after appending drafts with consecutive numbers, rotated but keeping any entry newer than the consolidation watermark.", input: obj({ log: list(anything), drafts, at: str, keep: num, watermark: num }, ["log", "drafts", "at", "keep", "watermark"]), code: [], output: list(anything) },
      { export: "callDigest", description: "One bounded model call that writes the handoff digest of a conversation (what it was about, what was done, decided and left open, the next step) and, at the end of a session, the durable statements the user made. It fails closed: a missing secret or instruction judgement, an empty digest or an unusable redaction writes nothing. A secret is replaced by the model's secret-free digest; an instruction-shaped digest is kept but flagged.", input: obj({ messages: list(obj({ role: str, content: str }, ["role", "content"])), prior: anything, extractFacts: bool, digestId: str, sessionId: str }, ["messages", "extractFacts", "digestId", "sessionId"]), code: [code("llm", "The model."), code("deps", "The app's shortening of a long message, its fact categories and its clock.", "DigestCallDeps")], output: anything },
      { export: "executeRecallTool", description: "The read-only recall tool over the digests: with no id an index of the newest, with an id that digest. Everything recalled is wrapped as untrusted context, and a bad id or a failing reader comes back as an error text, never a throw.", input: obj({ input: anything }, ["input"]), code: [code("reader", "The app's digests, newest first, and one by id.", "DigestReader")], output: str },
      { export: "proposeMemoryOps", description: "One bounded model call over the user's own messages of a session (the injected memory block removed) that proposes what to remember or retire because of what held across turns. Nothing from the assistant's replies is a claim, a single one-off request is not a preference, and a failed call proposes nothing.", input: obj({ transcript: list(obj({ role: str, content: str }, ["role", "content"])), injectedBlock: str, existingFacts: list(obj({ id: num, text: str, source: str }, ["id", "text", "source"])), digests: list(str) }, ["transcript", "injectedBlock", "existingFacts"]), code: [code("llmClient", "The model.")], output: list(anything) },
      { export: "verifyMemoryOps", description: "One bounded model call that checks each proposed entry against what the user actually said: supported, no broader than they stated, not a one-off turned into a rule. A failed call leaves the entries unchecked.", input: obj({ ops: list(anything), transcript: list(anything), injectedBlock: str, existingFacts: list(anything) }, ["ops", "transcript", "injectedBlock", "existingFacts"]), code: [code("llmClient", "The model.")], output: list(anything) },
      { export: "proposeConsolidationOps", description: "One bounded model call over the stored facts (each with a ref, text, source and usage counters), the changes since the last pass and the budget; proposes merges (two or more facts that overlap), supersessions (obsolete facts replaced in meaning by another) and tightenings (one fact, fewer words). A proposal that names an unknown or reused ref, or has the wrong shape for its kind, is dropped on its own; at most 50 come back. Nothing is written. A failed or unusable call gives undefined, so the caller changes nothing and retries next time.", input: obj({ facts: list(obj({ ref: str, text: str, source: str, key: str, injectedCount: num, lastInjectedAt: str }, ["ref", "text", "source"])), recentChanges: list(obj({ op: str, text: str }, ["op", "text"])), budget: obj({ usedChars: num, budgetChars: num }, ["usedChars", "budgetChars"]), model: str }, ["facts", "recentChanges", "budget"]), code: [code("llmClient", "The model."), optional("onUsage", "Receives the token usage.")], output: list(obj({ kind: oneOf("merge", "supersede", "tighten"), refs: list(str), text: str, by: str, reason: str }, ["kind", "refs", "reason"])) },
      { export: "findArchiveCandidates", description: 'The facts to propose archiving: live ones whose last injection (else the time they were stated) is older than the retention window. Reads timestamps only, never text; "injected" means it was in a prompt, which is weaker than used.', input: obj({ facts: list(obj({ extractedAt: str, lastInjectedAt: str, retiredAt: str }, ["extractedAt"])), nowMs: num, windowDays: num }, ["facts", "nowMs", "windowDays"]), code: [], output: list(anything) },
      { export: "summarizeMemory", description: "The memory view of a session: facts, reminders and pending guesses in full, and the last entries of the experience lists (decompositions, recovery sequences) cut to a preview limit, newest first.", input: obj({ previewLimit: num }, ["previewLimit"]), code: [code("facts", "The facts."), code("reminders", "The reminders."), code("pending", "The pending guesses."), code("experience", "The experience data: strategy_weights, decompositions, recovery_sequences.")], output: anything, returns: "FactMemorySummary" },
      { export: "activeRemindersView", description: "The reminders not yet done, and the prompt block naming the last few of them (empty when none).", input: obj({ cap: num }, ["cap"]), code: [code("reminders", "The reminders (rawText, done).")], output: anything },
      { export: "commitDurable", description: "The one way the durable list changes: replace it and record the change.", input: obj({ durableKey: str, next: list(anything), drafts }, ["durableKey", "next", "drafts"]), code: [code("port", "The app's store (list and put by key).", "FactStorePort"), code("appendAudit", "Records the drafts.")] }
    ],
    effects: effects("reversible", ["the app's fact lists, through its store"]),
    approval: "none",
    failure: reports("The rules do not throw for a fact of the right shape; a missing judgement fails closed (session, not durable). commitDurable throws what the store throws.", [], ["Error"]),
    limits: "The class FactMemoryService is exported too and is built with `new` (it is not a function, so it has no operation here): the orchestration of the memory over the app's ports (layer 5): record a turn's facts (the gate, an entry-time contradiction check against the stored facts, the uncertain guesses and the rejected ones, retraction and corroboration, keyed replacement, the route by mode), stage a reviewer's operations (a retire of the user's own words is refused, an unsupported one is kept for the session only, an abort before the write leaves nothing), submit a cross-turn candidate through the one entry point, run consolidation (a cost gate before any model call; nothing is applied), accept or dismiss a proposal, confirm or reject a pending guess one by one or by category, undo an audit entry or its group, forget or erase a fact, restore an archived one, load the facts with the prompt block and flush the usage counts. It writes the durable list only through the app's commit port, and runs no model call inside a transaction. Layers 1 to 5: no extraction of facts from a turn (the app builds the candidates), no storage of its own, no tiers (the app names its own) and no classifier (the app supplies the contradiction check and the consolidation proposals).",
    docs: note("Fact memory core")
  }),
  part({
    id: "parts.fact_memory_wiring",
    description: "The plumbing around a fact-memory service. Transactions: one writer at a time, all writes of an operation land together with the audit log first, events handed to extra sinks only after the commit and only for changes that were stored. Events: numbered (continuing the stored log or the last number handed out, so sinks keep counting when the stored log is off) and kept in a bounded stored log when on. Audit log: appended with consecutive numbers and rotated, keeping every entry newer than the consolidation watermark (read only when the log is long enough to rotate). Readers of both logs. Session-edge digests: one bounded fail-open call at a session end and one before a compaction (a compaction's own summary message is not read again), skipped without a user message and when memory is off, the cost of those calls counted.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["FactEventTransaction", "FactMemoryWiring", "FactSessionDigests"], types: ["FactWiringPorts", "SessionDigestPorts", "DigestWritingResult", "DigestUsage"] },
    operations: [],
    effects: effects("reversible", ["the app's fact lists, audit log and event log, through its store"]),
    approval: "none",
    failure: reports("A sink that throws is ignored; a digest or flush that fails gives null or 0. A transaction rethrows what its task or the store throws.", [], ["Error"]),
    limits: "The classes are built with `new` (they are not functions, so they have no operation here). The app supplies the store, the write lock, the transaction class, the clock, the keys, the flags and the model call that writes a digest; it keeps its fact type and the single durable commit point (the one place that writes the durable list, pinned by a structural test). No model call of its own: the digest call is the port. Exports to a framework do not carry it (support is missing).",
    docs: note("Fact memory wiring")
  }),
  part({
    id: "parts.fact_memory_facade",
    description: "The public face of a fact-memory service: the methods an app's memory class would repeat as one-liners over the shared service, the event and audit wiring and the session-edge digests (record facts, stage reviewer operations, load, forget, undo, consolidate and its proposals, the archive, confirm and reject pending entries singly or by category, the status, the event and audit readers and the digest calls). An app extends it with its own types and binds the three parts once. It also gives the read-only snapshots: the archive list, the memory summary (experience lists cut to a preview limit, newest first) and the full export (uncut, with digests, archive, audit log without forgotten pre-images and the governance state), over snapshot ports the app supplies.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["FactMemoryFacade"], types: ["FactMemoryFacadeParts"] },
    operations: [],
    effects: effects("reversible", ["the app's fact lists, audit log and event log, through the shared service"]),
    approval: "none",
    failure: reports("Used before it is bound it throws; every other error is the shared service's, passed through unchanged.", [], ["Error"]),
    limits: "A class to extend, not a function, so it has no operation here. The app keeps its constructor and ports, the single durable commit point and the audit funnel (a structural test pins both to one place in its text), the on/off switch and the snapshots that read its own experience store. No model call of its own. Exports to a framework do not carry it (support is missing).",
    docs: note("Fact memory facade")
  }),
  part({
    id: "parts.turn_facts",
    description: "The facts one turn gives: the classifier's stated facts when the model-inferred switch is on (each stamped with the turn's time and origin). The harness bridge and the memory writer call the same function, so both see the identical list.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["buildTurnFactsWith"], types: ["TurnFactsPorts"] },
    operations: [
      { export: "buildTurnFactsWith", description: "The facts of the turn.", input: obj({ sessionId: str, statedFacts: list(anything), policyEnabled: bool }, ["sessionId", "statedFacts"]), code: [code("ports", "The stated-fact constructor, the switch and the clock.", "TurnFactsPorts")], output: list(anything) }
    ],
    approval: "none",
    failure: { behaviour: "caller", description: "An error of a port goes out unchanged.", statuses: [], throws: [] },
    limits: "The fact shape and the switch are the app's.",
    docs: note("Turn facts")
  })
];
const messages = list(obj({ role: str, content: str }, ["role", "content"]));
const injection = obj({ flagged: bool, reason: str }, ["flagged"]);
const judged = list(obj({ id: str, record: anything }, ["id", "record"]));
const modelParts = [
  part({
    id: "parts.ask_model",
    description: "Asks a model one structured question, reads the JSON tolerantly, checks its shape and returns a value. The caller says what happens with no usable answer.",
    kind: "model",
    role: "step",
    implementation: { import: RUNTIME, exports: ["askModel", "ModelAnswerError"], types: ["OnUnusable", "UnusableAnswer", "TextModel", "TextModelOptions"] },
    operations: [{
      export: "askModel",
      description: "Ask once, or twice with retryReminder.",
      input: obj({ system: str, input: anything, schema: obj(), model: str, history: messages, retryReminder: str }, ["system", "input"]),
      code: [
        code("read", "Turns the parsed JSON into the value; undefined or a throw means not usable."),
        code("onUnusable", "'throw', { failOpen } or { failClosed }.", "OnUnusable"),
        optional("client", "The model client; give it or `ask`. With it, `schema` is required.", "ILLMClient"),
        optional("ask", "A (system, user, options?) => text function in place of a client; `signal` is passed as options.signal.", "TextModel"),
        optional("onUsage", "Called with the usage of each call that reports it."),
        optional("signal", "Aborting ends the wait.")
      ],
      output: anything
    }],
    ports: [port("client", "ILLMClient", "The model. `ask` may be given instead.", { nodePort: "model" })],
    modelCalls: "1, or 2 with retryReminder",
    failure: { behaviour: "caller", description: "onUnusable is required: it returns the value, or 'throw' rethrows a failed call and raises ModelAnswerError for a bad reply. An abort always throws.", statuses: ["call_failed", "unparseable", "rejected"], throws: ["ModelAnswerError", "TurnAbortedError"] },
    limits: "The shape of the output is whatever `read` returns, and the prompt is the caller's: a design needs a data form of `read`.",
    docs: note("Structured model question")
  }),
  part({
    id: "parts.parse_model_json",
    description: "Reads JSON from a model reply, recovering it from a code fence or surrounding prose.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["parseModelJson"] },
    operations: [{ export: "parseModelJson", description: "Parse one reply.", input: obj({ text: str }, ["text"]), code: [], output: anything }],
    failure: closed("Throws the original SyntaxError when there is no JSON.", ["SyntaxError"]),
    docs: note("Structured model question")
  }),
  part({
    id: "parts.judge_batch",
    ...exported(),
    description: "Judges many items, one model call per batch, writing a record per answered item. Running again skips what is already judged.",
    kind: "code",
    role: "step",
    implementation: { import: RUNTIME, exports: ["judgeBatch", "judgeBatchFrom", "estimateBatch", "judgedRecords", "readBatchEntries"], types: ["JudgeSpec", "JudgeOptions", "JudgedBatch", "JudgeError", "JudgeStatus"] },
    operations: [
      {
        export: "judgeBatch",
        description: "Judge the items.",
        input: obj({ items: list(anything), system: str, listKey: str, batchSize: num, concurrency: num, again: bool }, ["items", "system", "listKey"]),
        code: [
          code("id", "The id of an item."),
          code("render", "What the model sees of an item, or why it is skipped. Permission and wrapping of outside text happen here."),
          code("entry", "A zod schema of one answer entry."),
          code("entryId", "Which item an entry is about."),
          optional("readId", "Turns the id as the model was shown it back into the item id; documentJudgeParts supplies it for escaped names."),
          code("toRecord", "The record to keep; undefined: nothing to keep; null: not usable."),
          optional("basis", "An item is judged again when this changes. It may be async (a hash of the content). documentJudgeParts gives a hash of the text by default (basis: 'content') or the file size (basis: 'size')."),
          optional("settle", "Decides an item without a model."),
          optional("userMessage", "The user message of one batch."),
          code("ask", "The model, as (system, user, options?) => text; the run's signal arrives as options.signal.", "TextModel"),
          code("store", "Where records are kept.", "RecordStore"),
          optional("shouldStop", "Soft stop."),
          optional("signal", "Hard stop."),
          optional("budget", "A harness budget; one call per batch."),
          optional("progress", "Count events."),
          optional("onBatch", "After each batch sent.")
        ],
        output: obj({
          status: oneOf("complete", "stopped", "aborted", "budget_exhausted", "spend_cap"),
          written: judged,
          settled: list(str),
          alreadyDone: list(str),
          skipped: list(obj({ id: str, reason: str }, ["id", "reason"])),
          unanswered: list(str),
          failed: list(str),
          notAsked: list(str),
          failedCalls: num,
          firstError: obj({ kind: oneOf("call_failed", "spend_cap", "unreadable"), message: str }, ["kind", "message"])
        }),
        returns: "JudgeResult"
      },
      {
        export: "estimateBatch",
        description: "How much work a run would be. Calls no model and writes nothing.",
        input: obj({ items: list(anything), batchSize: num, again: bool }, ["items"]),
        code: [code("spec", "id and basis of an item."), code("store", "Records already there.", "RecordStore")],
        output: obj({ total: num, alreadyDone: num, toJudge: num, calls: num })
      },
      {
        export: "judgedRecords",
        description: "The items that have a record on their current basis, with the record: what a later step may act on. Returns an array of { item, id, record } (item: the item as given; id: spec.id(item); record: what toRecord kept). A record made on an older basis is left out.",
        input: obj({ items: list(anything) }, ["items"]),
        code: [code("spec", "id and basis of an item."), code("store", "Records already there.", "RecordStore")],
        output: list(obj({ item: anything, id: str, record: anything }, ["item", "id", "record"]))
      },
      {
        export: "readBatchEntries",
        description: "The readable entries of one answer.",
        input: obj({ text: str, listKey: str }, ["text", "listKey"]),
        code: [code("schema", "A zod schema of one entry.")],
        output: list(anything)
      }
    ],
    ports: [
      port("store", "RecordStore", "Keeps the records; it must persist for a run to resume."),
      port("ask", "TextModel", "The model as a function, (system, user, options?) => text. It has no schema or usage report, unlike the node model port.")
    ],
    modelCalls: "one per batch (batchSize, default 20)",
    effects: effects("reversible", ["one record per item, in the record store"]),
    failure: reports("A model failure never throws: it is reported per item, and `firstError` gives the first error text and kind (call_failed, spend_cap, unreadable; the text is outside text). A reached spending cap stops the run. A store or callback failure throws.", ["stopped", "aborted", "budget_exhausted", "spend_cap", "unanswered", "failed", "notAsked", "skipped", "failedCalls", "firstError"]),
    codegen: [
      {
        template: "step.judge_batch",
        use: "step",
        operation: "judgeBatch",
        config: { judgement: "judgement" },
        supplied: ["system", "listKey", "batchSize", "concurrency"],
        provides: ["RecordStore", "TextModel"]
      }
    ],
    limits: "A caller that must fail on a particular error (a missing key) checks before the run or reads firstError: the run itself never throws for it. render, entry, entryId, toRecord and basis are functions: a design needs a fixed, data-configured form of them. The designed temperature does not reach every model in every export: in LangGraph, langchain-openai omits it for gpt-5 models (they accept only their default, and sending another value is rejected), so those calls run at the model's default temperature.",
    docs: note("Batch judgement")
  }),
  part({
    id: "parts.record_store",
    description: "Record stores for batch judgement: in memory, or over a memory adapter.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["memoryRecordStore", "adapterRecordStore"], types: ["StoredRecord"] },
    operations: [
      { export: "memoryRecordStore", description: "Records that end with the process.", input: obj(), code: [], returns: "RecordStore" },
      { export: "adapterRecordStore", description: "Records that survive a restart.", input: obj({ prefix: str }, ["prefix"]), code: [code("adapter", "Storage.", "MemoryAdapter"), optional("pinned", "Reads a person's decision off a record.")], returns: "RecordStore" }
    ],
    ports: [port("adapter", "MemoryAdapter", "Storage for the persistent store.", { required: false, nodePort: "storage" })],
    effects: effects("reversible", ["records under the prefix"]),
    failure: closed("A storage failure is thrown."),
    docs: note("Batch judgement")
  }),
  part({
    id: "parts.wrap_untrusted",
    description: "Marks outside text as data for a model: tags around it, tags inside it neutralised, and a warning in front of flagged text.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["wrapUntrusted", "defangUntrustedTags", "withInjectionWarning", "warnedText", "UNTRUSTED_TAG", "UNTRUSTED_CONTENT_PROMPT"], types: ["InjectionDetection"] },
    operations: [
      { export: "wrapUntrusted", description: "Wrap text.", input: obj({ text: str }, ["text"]), code: [], output: str },
      { export: "defangUntrustedTags", description: "Only neutralise tags inside the text.", input: obj({ text: str }, ["text"]), code: [], output: str },
      { export: "withInjectionWarning", description: "Prefix a warning when flagged.", input: obj({ text: str, detection: injection }, ["text", "detection"]), code: [], output: str }
    ],
    failure: never(),
    outsideText: [{ field: "(value)", wrapped: true }],
    limits: "Only wrapUntrusted wraps; the other two return unwrapped text. The wrapper does nothing unless the system prompt explains the tags, and is no guarantee.",
    docs: note("Untrusted content")
  }),
  part({
    id: "parts.judge_injection",
    description: "Asks a model whether outside text tries to steer an assistant. It only reports.",
    kind: "model",
    role: "step",
    implementation: { import: RUNTIME, exports: ["judgeInjection", "detectInjectionEscalated"], types: ["JudgeInjectionOptions", "InjectionDetection", "EscalatedInjectionOptions"] },
    operations: [{
      export: "judgeInjection",
      description: "Judge one text.",
      input: obj({ text: str, model: str }, ["text"]),
      code: [
        code("client", "The model.", "ILLMClient"),
        code("onUnusable", "The verdict when the judge gives none.", "OnUnusable"),
        optional("onUsage", "Usage report."),
        optional("signal", "Aborting ends the wait.")
      ],
      output: injection,
      returns: "InjectionDetection"
    }, {
      export: "detectInjectionEscalated",
      description: "The app's own free first pass, then (only if it found nothing, the judge is on and the text is long enough to hide an attempt) one judgement. A flag from the first pass is final and costs no call; a failing judge reads as not flagged.",
      input: obj({ text: str }, ["text"]),
      code: [
        code("client", "The model.", "ILLMClient"),
        code("options", "The first pass, whether the judge is on, the length below which it is skipped and how length is weighed.", "EscalatedInjectionOptions")
      ],
      output: injection,
      returns: "InjectionDetection"
    }],
    ports: [port("client", "ILLMClient", "The model.", { nodePort: "model" })],
    modelCalls: "0 or 1",
    failure: { behaviour: "caller", description: "onUnusable is required: a verdict of the caller's choosing, or 'throw'.", statuses: [], throws: ["ModelAnswerError", "TurnAbortedError"] },
    outsideText: [{ field: "reason", wrapped: false }],
    limits: "The system prompt is built in and not exported, so an export cannot carry it.",
    docs: note("Untrusted content")
  }),
  part({
    id: "parts.build_model_input",
    description: "The one way an item becomes model input: the permission gate is asked, then the item is rendered and wrapped.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["buildModelInput"], types: ["ReadDecision", "ReadGate", "ModelInput"] },
    operations: [{
      export: "buildModelInput",
      description: "Gate, render, wrap.",
      input: obj({ item: anything }, ["item"]),
      code: [code("mayRead", "The permission rule, synchronous.", "ReadGate"), code("render", "The item as text.")],
      output: obj({ ok: bool, text: str, reason: str }, ["ok"]),
      returns: "ModelInput"
    }],
    failure: reports("A refused item comes back with ok false and no text. A gate or renderer that throws propagates.", []),
    outsideText: [{ field: "text", wrapped: true }],
    docs: note("Untrusted content")
  }),
  part({
    id: "parts.model_client",
    description: "Builds the model client for a chosen backend, and puts hedging and a spending cap around it.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["createModelClient", "createModelServices"], types: ["ModelBackend", "ModelBackendConfig", "ModelClientPlatform", "ModelServiceOptions"] },
    operations: [
      {
        export: "createModelClient",
        description: "The client of one backend.",
        input: obj({ backend: oneOf("proxy", "claude-cli", "anthropic", "openai", "openrouter", "deepseek"), apiKey: str, proxyUrl: str, authToken: str }, ["backend", "proxyUrl", "authToken"]),
        code: [code("claudeCli", "The host's claude CLI client, or undefined."), optional("fetchImpl", "Transport of the HTTP clients."), optional("onClaudeCliUnavailable", "Told when the proxy is used instead.")],
        returns: "ILLMClient"
      },
      {
        export: "createModelServices",
        description: "Hedging, then a spending cap, around a client.",
        input: obj(),
        code: [code("client", "The client.", "ILLMClient"), optional("hedge", "Hedging options, or false."), optional("spendCap", "A spend meter and the cap.")],
        returns: "ILLMClient"
      }
    ],
    ports: [port("fetchImpl", "fetch", "Transport.", { required: false, nodePort: "http" })],
    modelCalls: "0 itself; a hedged call may send a second request",
    effects: effects("none", [], ["the configured model backend or proxy"]),
    failure: { behaviour: "open", description: "Where claude-cli is not available the proxy is used instead. Calls fail as the backend's client does.", statuses: [], throws: [] }
  }),
  part({
    id: "parts.capped_client",
    description: "A model client with a spending cap in dollars and a record of what each type of call cost.",
    kind: "code",
    role: "wiring",
    implementation: {
      import: RUNTIME,
      exports: ["createCapMeter", "createCappedClient", "textModelOf", "withCallType", "callTypeByOpening", "UnpricedModelError", "SpendCapReachedError", "createSpendMeter", "withSpendCap", "estimateInputTokens", "withEstimatedInput"],
      types: ["CapMeter", "CallType", "UnpricedPolicy", "SpendMeter", "TextModelOptions"]
    },
    operations: [
      {
        export: "createCapMeter",
        description: "The running total, kept in the settings store.",
        input: obj({ keys: obj({ total: str, byType: str }, ["total", "byType"]), unpriced: oneOf("refuse", "allow") }),
        code: [code("store", "Where totals are kept.", "SettingsStore"), code("pricing", "Backend, model and prices.", "ModelPricing")],
        returns: "CapMeter"
      },
      {
        export: "createCappedClient",
        description: "Count every call and start none once the cap is reached.",
        input: obj({ cachedTypes: list(str) }),
        code: [code("inner", "The client.", "ILLMClient"), code("meter", "The meter.", "SpendMeter"), code("getCapUsd", "The cap, read at each call."), optional("classify", "The type of an unnamed call.")],
        returns: "ILLMClient"
      },
      { export: "textModelOf", description: "A client as (system, user, options?) => text. `defaults` and each call's options may carry maxTokens, temperature and signal; only what is given is passed on.", input: obj(), code: [code("client", "The client.", "ILLMClient"), optional("defaults", "Options for every call: maxTokens, temperature, signal.", "TextModelOptions")], returns: "TextModel" },
      { export: "withCallType", description: "Name every call made through the client.", input: obj({ callType: str }, ["callType"]), code: [code("client", "The client.", "ILLMClient")], returns: "ILLMClient" }
    ],
    ports: [
      port("store", "SettingsStore", "Totals survive a restart only with a persistent one."),
      port("inner", "ILLMClient", "The model client being capped.", { nodePort: "model" })
    ],
    modelCalls: "0 itself; it counts and refuses the calls made through it",
    effects: effects("reversible", ["spend total and totals by type, under two settings keys"]),
    failure: closed("Once the total reaches the cap no call starts. A model with no known price is counted at the highest known price (never as free) and, under `refuse`, refused after its first call. A call in flight is not cut off, and a client that reports no usage is not counted.", ["SpendCapReachedError", "UnpricedModelError"]),
    docs: note("Model client with a spending cap")
  }),
  part({
    id: "parts.session_spend_limit",
    description: "A per-session limit on cost and turns, checked before a turn starts.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["checkSpendCap", "addTurnToSpend", "EMPTY_SPEND_STATE"], types: ["SpendState", "SpendCapConfig", "SpendCapCheck"] },
    operations: [
      {
        export: "checkSpendCap",
        description: "May a turn start?",
        input: obj({ state: obj(), config: obj({ sessionCostLimitUsd: num, sessionCallLimit: num }), hints: obj({ cost: str, calls: str }) }, ["state", "config"]),
        code: [],
        output: obj({ allowed: bool, reason: str }, ["allowed"]),
        returns: "SpendCapCheck"
      },
      {
        export: "addTurnToSpend",
        description: "The ledger after one more turn.",
        input: obj({ state: obj(), usage: obj(), pricing: obj() }, ["state", "pricing"]),
        code: [],
        output: obj({ cumulativeCostUsd: num, cumulativeCalls: num, cumulativeInputTokens: num, cumulativeOutputTokens: num }),
        returns: "SpendState"
      }
    ],
    failure: reports("A refusal is a result with its reason. A turn in flight is never interrupted.", [])
  })
];
const nodePortParts = [
  part({
    id: "parts.tool_args",
    description: "Reads a string argument of a model's tool call.",
    kind: "code",
    role: "helper",
    implementation: { import: "@buildaharness/runtime/tool-args", exports: ["requireStringArg", "requireNonEmptyStringArg", "optionalStringArg"] },
    operations: [
      { export: "requireStringArg", description: "The argument.", input: obj({ input: obj(), key: str }, ["input", "key"]), code: [], output: str },
      { export: "requireNonEmptyStringArg", description: "The argument, which must not be blank; the app may supply the error to throw.", input: obj({ input: obj(), key: str }, ["input", "key"]), code: [optional("fail", "Makes the error from the message.")], output: str },
      { export: "optionalStringArg", description: "The argument, or nothing when absent, null or empty; the app may supply the error for a non-string.", input: obj({ input: obj(), key: str }, ["input", "key"]), code: [optional("fail", "Makes the error from the message.")], output: str }
    ],
    failure: closed("Throws when a required one is missing, blank or not a string, or an optional one is present and not a string.", ["Error"])
  }),
  part({
    id: "parts.app_paths",
    description: "Where an app keeps its data and settings in the user's home.",
    kind: "code",
    role: "wiring",
    implementation: { import: APP_NODE, exports: ["appPaths", "BUILDAHARNESS_DIR"] },
    operations: [{ export: "appPaths", description: "The folder and config file.", input: obj({ identity: obj(), home: str }, ["identity"]), code: [], output: obj({ dataDir: str, configFile: str }) }],
    failure: never(),
    docs: NODE_NOTE
  }),
  part({
    id: "parts.node_fs",
    description: "A file backend over Node; files under private roots are owner-only.",
    kind: "code",
    role: "wiring",
    implementation: { import: APP_NODE, exports: ["nodeFsBackend", "nodeFileFingerprint"] },
    operations: [{ export: "nodeFsBackend", description: "The files backend. FsBackend is { readTextFile(path): Promise<string | undefined>, writeTextFile(path, contents): Promise<void> (the way to write a file; not atomic), removeFile(path), mkdir(path), readDir(path): Promise<string[]> (names), realpath?(path), stat?(path): Promise<{ isDirectory, size } | undefined> }.", input: obj({ privateRoots: list(str) }), code: [], returns: "FsBackend" }],
    effects: effects("irreversible", ["any path the caller gives"]),
    approval: "caller",
    failure: closed("A missing file reads as undefined and removing one is not an error; other file system errors are thrown."),
    limits: "It confines no path: use parts.workspace_path.",
    docs: NODE_NOTE
  }),
  part({
    id: "parts.json_config_store",
    description: "Settings kept in one JSON file: merged on save, written whole and owner-only.",
    kind: "code",
    role: "wiring",
    implementation: { import: APP_NODE, exports: ["jsonConfigStore"] },
    operations: [
      { export: "jsonConfigStore", description: "The store.", input: obj({ path: str }, ["path"]), code: [optional("warn", "Told of a corrupt file.")], returns: "ConfigStore" },
      { export: "jsonConfigStore", method: "load", description: "Read.", input: obj(), code: [], output: obj() },
      { export: "jsonConfigStore", method: "save", description: "Merge and write.", input: obj({ patch: obj() }, ["patch"]), code: [] }
    ],
    effects: effects("irreversible", ["the config file, which may hold secrets in plain text"]),
    approval: "caller",
    failure: { behaviour: "open", description: "A corrupt file warns and reads as empty, and the next save replaces it. Other file errors are thrown.", statuses: [], throws: [] },
    docs: NODE_NOTE
  }),
  part({
    id: "parts.file_settings_store",
    description: "A settings store kept in one JSON file: owner-only, written through a temp file and a rename, writes applied one after the other.",
    kind: "code",
    role: "wiring",
    implementation: { import: APP_NODE, exports: ["fileSettingsStore"] },
    operations: [{ export: "fileSettingsStore", description: "The store: getSetting, setSetting. Writing undefined removes the key.", input: obj({ path: str }, ["path"]), code: [optional("warn", "Told of a file that is not a JSON object.")], returns: "SettingsStore" }],
    effects: effects("irreversible", ["the settings file"]),
    approval: "caller",
    failure: { behaviour: "open", description: "A file that is not a JSON object warns and reads as empty, and the next write replaces it. Other file errors are thrown.", statuses: [], throws: [] },
    limits: "Values are what JSON keeps. A second process writing the same file is not coordinated with.",
    docs: NODE_NOTE
  }),
  part({
    id: "parts.shell_command",
    description: "Runs an already approved shell command with a reduced environment, a time limit and limited network.",
    kind: "code",
    role: "wiring",
    implementation: { import: APP_NODE, exports: ["runShellCommand"], types: ["ShellCommandOptions"] },
    operations: [{
      export: "runShellCommand",
      description: "Run one command.",
      input: obj({ command: str, cwd: str, timeoutMs: num, maxOutputBytes: num, networkAllowlist: list(str), env: list(str) }, ["command", "cwd"]),
      code: [],
      output: obj({ output: str, exitCode: num, timedOut: bool }),
      returns: "ShellExecutionResult"
    }],
    effects: effects("irreversible", ["whatever the command changes"], ["allowlisted hosts through the proxy; raw sockets are not stopped"]),
    approval: "caller",
    failure: reports("A non-zero exit and a timeout are results; a spawn failure throws.", ["timedOut", "exitCode"], ["Error"]),
    outsideText: [{ field: "output", wrapped: false }],
    limits: "It asks no one and checks no path. Not a sandbox.",
    docs: NODE_NOTE
  }),
  part({
    id: "parts.network_containment",
    description: "A loopback proxy that lets through only allowlisted hosts, for programs that honour the proxy variables.",
    kind: "code",
    role: "wiring",
    implementation: { import: APP_NODE, exports: ["startNetworkContainment", "getNetworkContainmentProxy", "resetNetworkContainmentProxiesForTests"], types: ["NetworkContainmentProxy"] },
    operations: [
      { export: "startNetworkContainment", description: "A new proxy; the caller closes it.", input: obj({ allowlist: list(str) }, ["allowlist"]), code: [], returns: "NetworkContainmentProxy" },
      { export: "getNetworkContainmentProxy", description: "The shared proxy of an allowlist.", input: obj({ allowlist: list(str) }, ["allowlist"]), code: [], returns: "NetworkContainmentProxy" }
    ],
    effects: effects("reversible", [], ["listens on 127.0.0.1; relays to allowlisted hosts"]),
    failure: closed("A host not listed gets a 403. Failing to bind rejects.", ["Error"]),
    limits: "Not an OS sandbox: raw sockets bypass it.",
    docs: NODE_NOTE
  }),
  part({
    id: "parts.git_exclude",
    description: "Keeps an app's own folders out of a workspace's git repository.",
    kind: "code",
    role: "wiring",
    implementation: { import: APP_NODE, exports: ["excludeFromGit"] },
    operations: [{ export: "excludeFromGit", description: "Add to info/exclude.", input: obj({ workspaceRoot: str, dirs: list(str), appName: str }, ["workspaceRoot", "dirs"]), code: [], output: list(str) }],
    effects: effects("reversible", ["the repository's info/exclude"]),
    failure: { behaviour: "open", description: "Never rejects: on any error nothing is reported as added.", statuses: [], throws: [] },
    docs: NODE_NOTE
  }),
  part({
    id: "parts.node_resolver",
    description: "Resolves host names with the operating system's resolver.",
    kind: "code",
    role: "wiring",
    implementation: { import: APP_NODE, exports: ["nodeResolver"] },
    operations: [{ export: "nodeResolver", description: "The resolver.", input: obj(), code: [], returns: "AddressResolver" }],
    effects: effects("read", [], ["DNS"]),
    failure: closed("Rejects as dns.lookup does.", ["Error"]),
    docs: NODE_NOTE
  })
];
const status = oneOf("PENDING", "RUNNING", "COMPLETE", "FAILED", "BLOCKED", "HUMAN_REQUIRED");
const statuses = list(obj({ id: str, status }, ["id", "status"]));
const sessionArg = obj({ sessionId: str }, ["sessionId"]);
const planArg = obj({ sessionId: str, plan: anything }, ["sessionId", "plan"]);
const position = obj({ templateName: str, stepIndex: num, stepCount: num, currentTaskDescription: str, completionPct: num }, ["stepIndex", "stepCount", "currentTaskDescription", "completionPct"]);
const plansParts = [
  part({
    id: "parts.plans",
    description: "Durable plans of a session, over a record type the app passes in (it must carry templateName, successCriteria, tasks, mode, executingOnPlan, planApprovalId and updatedAt; any other field is kept). The store keeps the record in memory with an optional mirror of JSON files and a text view, the mirror winning on load. The state machine is drafting, awaiting approval (a fresh approval id), active, done (every task complete) and abandoned; a run folds task statuses and notes into the record; one task can be cancelled (complete and flagged, so dependents run) or reworded; progress is a percent that ignores cancelled tasks, a position and the next pending task.",
    kind: "code",
    role: "wiring",
    implementation: {
      import: RUNTIME,
      exports: ["createPlanStore", "updatePlanFromRun", "planCompletionPct", "computePlanPosition", "nextPendingTask", "formatPlanProgress", "stagedPlan", "activatedPlan", "abandonedPlan", "cancelledTaskPlan", "editedTaskPlan", "hasPlanTasks", "validatePlanTaskGraph", "verifyPlanDraft", "sketchPlan", "personalisePlanTemplate", "defaultOnFlag", "buildStepInstruction", "migrateLegacyPlanRecord", "newDraftPlanRecord", "renderPlanFileMarkdown", "summarisePlanTasks"],
      types: ["PlanTaskStatus", "PlanMode", "PlanTaskBase", "PlanRecordBase", "PlanPositionOf", "PlanFileMirror", "PlanStoreOptions", "PlanStore", "PlanVerificationOutcome", "PlanSketchResult", "PlanTemplateSkeleton", "PersonalisedPlan", "LegacyPlanRecordShape"]
    },
    operations: [
      { export: "createPlanStore", description: "The plan store of an app over its memory, with an optional mirror of files.", input: obj({ keyPrefix: str, label: str }), code: [code("memory", "Where the record is kept (MemoryAdapter).", "MemoryAdapter"), optional("mirror", "The files mirror: backend (FsBackend), dir, jsonSuffix and an optional text view (suffix, render). Left out, memory alone is the store.", "PlanFileMirror"), optional("validate", "Whether a stored value is a plan record."), optional("upgrade", "Maps a stored record of an older format to the current one."), optional("now", "The time stamp of a change.")], returns: "PlanStore" },
      { export: "createPlanStore", method: "load", description: "The stored plan whatever its mode; a valid mirror file wins and memory catches up. Null when none.", input: sessionArg, code: [], output: anything },
      { export: "createPlanStore", method: "loadActive", description: "The stored plan only while it is active.", input: sessionArg, code: [], output: anything },
      { export: "createPlanStore", method: "save", description: "Write the mirror first (a failure is logged, not thrown), then memory.", input: planArg, code: [] },
      { export: "createPlanStore", method: "stage", description: "Move to awaiting approval with a fresh approval id, and save.", input: planArg, code: [], output: anything },
      { export: "createPlanStore", method: "activate", description: "Move to active and executing, clear the approval id, and save.", input: planArg, code: [], output: anything },
      { export: "createPlanStore", method: "abandon", description: "Move to abandoned and not executing, and save.", input: planArg, code: [] },
      { export: "createPlanStore", method: "cancelTask", description: "Cancel one task (complete and flagged so dependents run), and save.", input: obj({ sessionId: str, plan: anything, taskId: str }, ["sessionId", "plan", "taskId"]), code: [], output: anything },
      { export: "createPlanStore", method: "editTask", description: "Reword one task without completing it, and save.", input: obj({ sessionId: str, plan: anything, taskId: str, description: str }, ["sessionId", "plan", "taskId", "description"]), code: [], output: anything },
      { export: "createPlanStore", method: "recordRun", description: "Fold a run's task statuses and notes into the plan and save; every task complete makes it done.", input: obj({ sessionId: str, plan: anything, taskStatuses: statuses, taskNotes: obj() }, ["sessionId", "plan", "taskStatuses"]), code: [], output: anything },
      { export: "createPlanStore", method: "deleteFiles", description: "Remove the mirrored files of a session; never throws.", input: sessionArg, code: [] },
      { export: "updatePlanFromRun", description: "The plan with a run's statuses folded in (RUNNING rests as PENDING; a note lives while the task stays FAILED), without saving.", input: obj({ plan: anything, taskStatuses: statuses, taskNotes: obj() }, ["plan", "taskStatuses"]), code: [], output: anything },
      { export: "planCompletionPct", description: "Percent complete, cancelled tasks counted on neither side.", input: obj({ plan: anything }, ["plan"]), code: [], output: num },
      { export: "computePlanPosition", description: "Which step a possibly mid-run status list stands at.", input: obj({ plan: anything, taskStatuses: statuses }, ["plan", "taskStatuses"]), code: [], output: position, returns: "PlanPositionOf" },
      { export: "nextPendingTask", description: "The next task that is not complete, or null.", input: obj({ plan: anything }, ["plan"]), code: [], output: anything },
      { export: "formatPlanProgress", description: "The plan's progress as text.", input: obj({ plan: anything }, ["plan"]), code: [], output: str },
      { export: "hasPlanTasks", description: "Whether a value has the shape every plan record needs (the check on a file edited by hand).", input: obj({ value: anything }, ["value"]), code: [], output: bool },
      { export: "validatePlanTaskGraph", description: "Errors of a task list's dependency graph: duplicate ids, a dependency on an unknown task, and cycles. Empty when valid.", input: obj({ tasks: list(obj({ id: str, depends_on: list(str) }, ["id", "depends_on"])) }, ["tasks"]), code: [], output: list(str) },
      { export: "verifyPlanDraft", description: "The graph check first (a structural error fails fast), then one bounded model call asking what the plan misses or carries too much of; a failed call gives no notes, never an error.", input: obj({ tasks: anything, successCriteria: str, rationale: str, model: str }, ["tasks", "successCriteria", "rationale"]), code: [code("client", "The model client (ILLMClient).", "ILLMClient"), optional("onUsage", "Called with the usage of the call."), optional("now", "The time stamp of the verification.")], output: obj({ kind: oneOf("graph_invalid", "verified"), errors: list(str), reviewNotes: list(str), verifiedAt: str }, ["kind"]), returns: "PlanVerificationOutcome" },
      { export: "sketchPlan", description: "One plain-text sketch of a plan for a request, optionally grounded; nothing is stored. A thrown error or an empty reply gives null.", input: obj({ request: str, groundingContext: str, model: str }, ["request"]), code: [code("client", "The model client (ILLMClient).", "ILLMClient"), optional("onUsage", "Called with the usage of the call.")], output: anything, returns: "PlanSketchResult" },
      { export: "personalisePlanTemplate", description: "One model call personalising a template's task skeleton to a message; each task's risk is the template's. Fewer than two usable tasks, or any failure, gives null.", input: obj({ message: str, template: anything, model: str }, ["message", "template"]), code: [code("client", "The model client (ILLMClient).", "ILLMClient"), optional("onUsage", "Called with the usage of the call.")], output: anything, returns: "PersonalisedPlan" },
      { export: "defaultOnFlag", description: "Whether a gate value is on: 0, false, off, no and disabled are off; anything else, and empty, on.", input: obj({ raw: str }), code: [], output: bool },
      { export: "buildStepInstruction", description: "The instruction that makes one step of an approved plan a distinct piece of work.", input: obj({ description: str }, ["description"]), code: [], output: str },
      { export: "migrateLegacyPlanRecord", description: "A stored record in the old format (status instead of mode) mapped to the current shape; an active one keeps going. A current record is returned as it is.", input: obj({ record: anything }, ["record"]), code: [], output: anything },
      { export: "newDraftPlanRecord", description: "A fresh, empty drafting record.", input: obj({ templateName: str }), code: [optional("now", "The time stamp.")], output: anything },
      { export: "renderPlanFileMarkdown", description: "The text view written next to a plan's JSON: progress, then rationale, review notes and verification time when there are any. Never read back.", input: obj({ plan: anything }, ["plan"]), code: [], output: str },
      { export: "summarisePlanTasks", description: "The summary of a plan's tasks a turn result carries: id, text and status, with note, dependencies, cancelled and risk only when set.", input: obj({ tasks: anything }, ["tasks"]), code: [], output: anything }
    ],
    ports: [port("memory", "MemoryAdapter", "Where the plan record is kept.")],
    effects: effects("reversible", ["one plan record per session in memory", "optionally one JSON file and one text view per session"]),
    approval: "none",
    failure: reports("A mirror that cannot be written or read is logged and the memory record is used; a wrong-shaped file is ignored. Memory failures throw.", [], ["Error"]),
    limits: "It keeps and moves the record; drafting a plan, showing it for approval, running its tasks and matching a message to a task stay with the app. Approval is the app's: stage only mints the id that ties an answer to the snapshot. Support in the frameworks is missing.",
    docs: note("Durable plans")
  }),
  part({
    id: "parts.plan_drafting",
    description: "One drafting revision of a plan: the model sees the running draft (tasks with dependencies and risk, success criteria, rationale) and the user's message, with no tools, and answers JSON with a reply, tasks, success criteria, rationale, a ready-for-approval flag and optionally one question to ask before going on. The answer is read tolerantly and checked; tasks that are not valid are dropped, a flag that is not a boolean is false, a question that is malformed or fails the app's range check is dropped (and a question forces not ready). Anything that is not a usable draft gives null. One retry with a JSON-only reminder follows a reply that was prose or markup; a failed call is not retried. The prompt, schema and reminder are defaults the app can replace.",
    kind: "model",
    role: "step",
    implementation: { import: RUNTIME, exports: ["draftPlanRevision", "readPlanDraftTurn", "describePlanDraft", "PLAN_DRAFT_SCHEMA", "PLAN_DRAFT_SYSTEM_PROMPT", "PLAN_DRAFT_RETRY_REMINDER"], types: ["PlanTaskRisk", "PlanDraftTask", "PlanDraftQuestionBase", "PlanDraftTurnOf", "PlanDraftState", "PlanRevisionRequest"] },
    operations: [
      {
        export: "draftPlanRevision",
        description: "Revise the draft for one user message; null when there is no usable draft.",
        input: obj({ userMessage: str, draft: anything, model: str, groundingContext: str, system: str, schema: obj(), retryReminder: str }, ["userMessage", "draft"]),
        code: [code("client", "The model client (ILLMClient).", "ILLMClient"), optional("onUsage", "Called with the usage of each call that reports it."), optional("checkQuestion", "Throws on a proposed question that is out of range for the app; the question is then dropped.")],
        output: anything
      },
      { export: "readPlanDraftTurn", description: "Read one drafting answer without calling a model; null for anything that is not a usable draft.", input: obj({ value: anything }, ["value"]), code: [optional("checkQuestion", "Range check of a proposed question.")], output: anything },
      { export: "describePlanDraft", description: "The running draft as the one message the model is shown.", input: obj({ draft: anything }, ["draft"]), code: [], output: str }
    ],
    ports: [port("client", "ILLMClient", "The model.", { nodePort: "model" })],
    modelCalls: "1, or 2 after an answer that was not usable",
    effects: effects("none", []),
    approval: "none",
    failure: closed("A call that fails, an answer that is not JSON and an answer without a usable task all give null; the caller keeps the draft and says so."),
    limits: "It drafts; whether the user approved, what is stored, grounding the draft in real state, and what to do with a null stay with the app. Support in the frameworks is missing.",
    docs: note("Plan drafting")
  }),
  part({
    id: "parts.plan_approval",
    description: "The decision on a plan that is staged for approval: approve, approve with edits, approve and trust its steps, or decline. A decision is resolved by the approval id (an id that is not the staged one, or a plan that is not awaiting approval, is stale and nothing is touched); no decision or an unknown one leaves the plan staged; edits are all checked before any is written (an unknown task or an empty description fails them all), cancels apply before rewordings, and only approve-with-edits applies them; a failing edit or activation leaves the plan awaiting approval with the record as stored. It moves the record through ports the app gives and says what happened; what to show for each outcome is the app's.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["resolvePlanApproval", "isPlanDecision", "checkPlanEdits"], types: ["PlanDecision", "PlanApprovalEdits", "PlanApprovalPorts", "PlanApprovalResolution"] },
    operations: [
      {
        export: "resolvePlanApproval",
        description: "Resolve a staged plan; one of stale, no_decision, unrecognised, declined, approved, failed.",
        input: obj({ planApprovalId: str, decision: anything, edits: obj({ cancelTaskIds: list(str), editedTasks: list(obj({ id: str, description: str }, ["id", "description"])) }) }, ["planApprovalId"]),
        code: [code("ports", "load, abandon, cancelTask, editTask, activate (the plan store has all five) and trust (the app's mark on the plan, needed only for approve-and-trust).", "PlanApprovalPorts")],
        output: obj({ kind: oneOf("stale", "no_decision", "unrecognised", "declined", "approved", "failed"), plan: anything }, ["kind"]),
        returns: "PlanApprovalResolution"
      },
      { export: "isPlanDecision", description: "Whether a value from outside the type system is one of the four decisions.", input: obj({ value: anything }, ["value"]), code: [], output: bool },
      { export: "checkPlanEdits", description: "Throws on the first edit that names an unknown task or has an empty description.", input: obj({ plan: anything, edits: anything }, ["plan", "edits"]), code: [] }
    ],
    ports: [port("ports", "PlanApprovalPorts", "The stored plan and its transitions (the plan store of parts.plans).")],
    effects: effects("reversible", ["the plan record: abandoned, edited tasks, activated"]),
    approval: "none",
    failure: closed("An edit or the activation that throws gives failed with the record as stored, still awaiting approval; no decision, an unknown decision and a stale id change nothing."),
    limits: "It decides and moves the record; showing the plan, collecting the answer and leaving plan mode stay with the app. The staged record is the plan store's (the approval id lives in it); it is not the approvals part's queue, whose record format differs. Support in the frameworks is missing.",
    docs: note("Plan approval")
  }),
  part({
    id: "parts.plan_question",
    description: "Questions about a plan answered from what it recorded: whether a message that only asks about the plan is routed to the recorded state (off, only while a step has failed, or always), whether a stuck plan (a failed step that was not skipped) is set aside for a message that does not continue it, the prompt text for each case (the recorded state with progress and failed reasons, a nudge to ask about the failed step, a note that the plan stopped), and the tasks a run should see (a failed step back to pending, its description carrying why it was rejected). Pure; reading the setting is the app's.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["parsePlanQuestionRouting", "parseStuckPlanResume", "isPlanStuck", "shouldRoutePlanQuestion", "shouldSetAsideStuckPlan", "renderStuckPlanNudge", "planTasksForRun", "renderPlanStopNote", "renderPlanStateBlock"], types: ["PlanQuestionRouting"] },
    operations: [
      { export: "parsePlanQuestionRouting", description: "Routing mode from the raw setting: always for always/on/1/true/enabled, off for 0/false/off/no/disabled, else stuck.", input: obj({ raw: str }), code: [], output: oneOf("off", "stuck", "always") },
      { export: "parseStuckPlanResume", description: "Whether a stuck plan is resumed only by a message that continues it: on unless the setting is an off word.", input: obj({ raw: str }), code: [], output: bool },
      { export: "isPlanStuck", description: "A step failed and was not skipped.", input: obj({ plan: anything }, ["plan"]), code: [], output: bool },
      { export: "shouldRoutePlanQuestion", description: "Whether this turn is answered from the recorded state.", input: obj({ mode: oneOf("off", "stuck", "always"), plan: anything, isPlanQuestion: bool }, ["mode"]), code: [], output: bool },
      { export: "shouldSetAsideStuckPlan", description: "Whether a stuck plan is set aside: enabled, the message is not a question about it and the judgement said explicitly that it does not continue it.", input: obj({ enabled: bool, plan: anything, isPlanQuestion: bool, continuesPlan: bool }, ["enabled"]), code: [], output: bool },
      { export: "renderStuckPlanNudge", description: "Prompt addendum for a turn that set a stuck plan aside.", input: obj({ plan: anything }, ["plan"]), code: [], output: str },
      { export: "planTasksForRun", description: "The tasks as a run should see them: failed steps back to pending with the reason in the description.", input: obj({ tasks: anything }, ["tasks"]), code: [], output: anything },
      { export: "renderPlanStopNote", description: "The note for a reply that ran a plan and stopped on steps that were not accepted; empty when none.", input: obj({ plan: anything, taskNotes: obj() }, ["plan"]), code: [], output: str },
      { export: "renderPlanStateBlock", description: "The recorded state for the prompt of a turn that only asks about the plan.", input: obj({ plan: anything }, ["plan"]), code: [], output: str }
    ],
    ports: [],
    effects: effects("none", []),
    approval: "none",
    failure: never(),
    limits: "Text and decisions only: the classifier that says a message is a plan question or continues the plan, running the plan, and the wording of the reply are the app's. The prompt texts are the ones Aielia uses. Support in the frameworks is missing.",
    docs: note("Plan questions")
  }),
  part({
    id: "parts.plan_task_match",
    description: "What an app's plan service needs beyond the plan store: a plan that is active and executing from the start, and a run folded into a saved plan with the status block a turn result carries. The word lists are parameters.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["newActivePlanRecord", "recordRunAndSummarize"], types: ["PlanToActivate", "PlanStatusSummary"] },
    operations: [
      { export: "newActivePlanRecord", description: "An active, executing plan record with every task PENDING, in the stored key order.", input: obj({ plan: anything }, ["plan"]), code: [optional("now", "The time stamp.")], output: anything },
      { export: "recordRunAndSummarize", description: "Save a run's task statuses into the plan and return the updated plan, its percent and the status block.", input: obj({ sessionId: str, plan: anything, taskStatuses: statuses, taskNotes: obj() }, ["sessionId", "plan", "taskStatuses"]), code: [code("store", "The plan store of `parts.plans`.", "PlanStore")], output: anything, returns: "PlanStatusSummary" }
    ],
    effects: effects("reversible", ["the stored plan (recordRunAndSummarize only)"]),
    failure: reports("newActivePlanRecord never throws. recordRunAndSummarize throws what the store throws.", [], []),
    limits: "No model call. Exports to a framework do not carry it (support is missing).",
    docs: note("Plan task match")
  })
];
const jobRecord = obj({ at: str, kind: str, outcome: oneOf("done", "stopped", "failed"), ms: num, usd: num, calls: num });
const plan = obj({ steps: list(str) }, ["steps"]);
const line = obj({ text: str, tone: oneOf("good", "warn", "bad") }, ["text", "tone"]);
const records = list(jobRecord);
const runningParts = [
  part({
    id: "parts.job",
    description: "Runs work as a job with progress, soft and hard stop, cost and time, and notices a job that never ended.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["createJobRunner"], types: ["Job", "JobRunner", "JobContext", "JobEvent", "JobProgress", "JobOutcome", "InterruptedJob"] },
    operations: [
      { export: "createJobRunner", description: "The runner.", input: obj(), code: [optional("clock", "Time in milliseconds."), optional("spend", "A spend meter, for the cost of a job."), optional("activity", "Where ends are recorded.", "ActivityLog"), optional("pending", "{ store: SettingsStore, key } for noticing interrupted jobs.")], returns: "JobRunner" },
      { export: "createJobRunner", method: "start", description: "Start a job.", input: obj({ kind: str, label: str, onHardStop: oneOf("abandon", "wait") }, ["kind"]), code: [code("work", "The job, given a JobContext.")], returns: "Job" },
      { export: "createJobRunner", method: "interrupted", description: "A job that started and never ended.", input: obj(), code: [], output: obj({ kind: str, label: str, startedAt: str }), returns: "InterruptedJob" },
      { export: "createJobRunner", method: "clearInterrupted", description: "Forget it.", input: obj(), code: [] }
    ],
    ports: [port("pending", "SettingsStore", "Its `store` holds the marker of a running job.", { required: false })],
    effects: effects("reversible", ["a marker of running jobs, with the label; the activity log"]),
    failure: reports("A job never rejects: its outcome is done, stopped or failed. A failed record never fails the job.", ["stopped", "failed"]),
    limits: "The work is code, with whatever effects it has. Resuming work is not covered.",
    docs: note("Job with progress and stop")
  }),
  part({
    id: "parts.activity_log",
    description: "A record of jobs without content (kind, end, time, cost), its summary and the usual duration.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["createActivityLog", "summarizeActivity", "activityReport", "typicalMs", "usuallyText", "addRecord", "isJobRecord", "MAX_ACTIVITY_RECORDS", "MIN_RUNS_FOR_TYPICAL"], types: ["ActivityLog", "JobRecord", "JobEnd", "KindSummary", "ActivitySummary"] },
    operations: [
      { export: "createActivityLog", description: "The log under one settings key.", input: obj({ key: str }, ["key"]), code: [code("store", "Where it is kept.", "SettingsStore")], returns: "ActivityLog" },
      { export: "summarizeActivity", description: "Counts per kind.", input: obj({ records }, ["records"]), code: [], output: obj({ jobs: num, firstAt: str, lastAt: str, days: num, usd: num, doneRate: num, kinds: list(obj()) }), returns: "ActivitySummary" },
      { export: "activityReport", description: "The summary as text.", input: obj({ s: obj() }, ["s"]), code: [], output: str },
      { export: "typicalMs", description: "Median time of a kind.", input: obj({ records, kind: str }, ["records", "kind"]), code: [], output: num },
      { export: "usuallyText", description: "The time as a phrase.", input: obj({ ms: num }), code: [], output: str }
    ],
    ports: [port("store", "SettingsStore", "Where the log is kept.")],
    effects: effects("reversible", ["the log under one settings key"]),
    failure: { behaviour: "open", description: "A failed read gives an empty list; a failed write is dropped.", statuses: [], throws: [] },
    docs: note("Job with progress and stop")
  }),
  part({
    id: "parts.work_progress",
    description: "What to show while a job runs: a checklist, the running time and the newest results.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["checklistAt", "stageSentence", "elapsedText", "recentResults"], types: ["WorkPlan", "ChecklistItem", "StepState", "ResultLine", "ResultTone"] },
    operations: [
      { export: "checklistAt", description: "The checklist.", input: obj({ plan, current: num }, ["plan", "current"]), code: [], output: list(obj({ text: str, state: oneOf("done", "current", "waiting") })) },
      { export: "stageSentence", description: "The current stage.", input: obj({ plan, current: num }, ["plan", "current"]), code: [], output: str },
      { export: "elapsedText", description: "A running time.", input: obj({ ms: num, after: num }, ["ms"]), code: [], output: str },
      { export: "recentResults", description: "The newest lines.", input: obj({ lines: list(line), line, keep: num }, ["lines", "line"]), code: [], output: list(line) }
    ],
    failure: never(),
    docs: note("Job with progress and stop")
  }),
  part({
    id: "parts.settings_store",
    description: "Small saved values by key; the in-memory store.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["createMemorySettingsStore"], types: ["SettingsStore"] },
    operations: [{ export: "createMemorySettingsStore", description: "A store that lives as long as the object.", input: obj(), code: [], returns: "SettingsStore" }],
    failure: never(),
    limits: "In memory only: a persistent store is the app's to supply (on Node, parts.file_settings_store), so totals kept in this one reset on restart.",
    docs: note("Settings store")
  }),
  part({
    id: "parts.settings_table",
    description: "An app's settings as one table: precedence, environment variables, parsing, checks and a listing with secrets masked.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["defineSettings", "SettingError", "formatChoices", "parseSettingList"], types: ["Settings", "SettingDef", "SettingType", "SettingSurface", "SettingEnvContext", "SettingsRule", "ConfigStore"] },
    operations: [
      { export: "defineSettings", description: "The settings of a table.", input: obj({ table: obj() }, ["table"]), code: [optional("rules", "Checks over a whole configuration.")], returns: "Settings" },
      { export: "defineSettings", method: "fromEnv", description: "Read environment variables.", input: obj({ env: obj(), surface: oneOf("cli", "build") }, ["env", "surface"]), code: [], output: obj({ values: obj(), warnings: list(str) }) },
      { export: "defineSettings", method: "resolve", description: "override > persisted > default.", input: obj({ persisted: obj(), overrides: obj() }), code: [], output: obj({ config: obj(), overridden: anything }) },
      { export: "defineSettings", method: "parse", description: "A typed-in value.", input: obj({ key: str, raw: str }, ["key", "raw"]), code: [], output: anything },
      { export: "defineSettings", method: "invalid", description: "Positive settings that are not.", input: obj({ config: obj(), surface: str, keys: list(str) }, ["config"]), code: [], output: list(str) },
      { export: "defineSettings", method: "validate", description: "Check a patched configuration.", input: obj({ patch: obj(), existing: obj() }, ["patch", "existing"]), code: [] },
      { export: "defineSettings", method: "format", description: "List with secrets masked.", input: obj({ config: obj(), overridden: anything }, ["config", "overridden"]), code: [], output: str }
    ],
    failure: closed("parse and validate throw SettingError. A bad environment value is ignored with a warning; an unclear boolean is off.", ["SettingError"]),
    limits: "A table may hold functions (fromEnv, format) and rules, which data cannot. No I/O: storage is a ConfigStore the app calls.",
    docs: note("App identity and settings table")
  }),
  part({
    id: "parts.app_identity",
    description: "Who an app is, as data: id, name, version, environment prefix and earlier storage names.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: [], types: ["AppIdentity"] },
    operations: [],
    failure: never("A type only."),
    docs: note("App identity and settings table")
  }),
  part({
    id: "parts.map_list",
    description: "Runs a function over a list with bounded concurrency, per-item failure, stop, budget and partial results.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["mapList", "mapLimit"], types: ["ItemOutcome", "MapListStatus", "MapItemContext", "MapBudget", "MapListOptions", "MapListResult"] },
    operations: [
      { export: "mapList", description: "Map with partial results.", input: obj({ items: list(anything), concurrency: num, onItemError: oneOf("continue", "throw") }, ["items"]), code: [code("fn", "The work on one item."), optional("signal", "Hard stop."), optional("shouldStop", "Soft stop."), optional("budget", "A budget to run within.", "MapBudget"), optional("onSettled", "After each item."), optional("progress", "Count events.")], output: obj({ outcomes: list(obj()), status: oneOf("complete", "aborted", "stopped", "budget_exhausted"), budget: anything }), returns: "MapListResult" },
      { export: "mapLimit", description: "Bounded map; the first throw rejects.", input: obj({ items: list(anything), limit: num }, ["items", "limit"]), code: [code("fn", "The work on one item.")] }
    ],
    failure: reports("A throwing item is recorded as failed, unless onItemError is `throw`.", ["aborted", "stopped", "budget_exhausted", "failed", "abandoned", "not_started"]),
    limits: "The effects are those of the work function."
  })
];
const stop = oneOf("soft", "hard", "none");
const job = obj({ id: str, action: str });
const parsed = obj({ kind: oneOf("help", "version", "error", "run"), message: str, command: str, options: obj(), words: list(str) }, ["kind"]);
const text = obj({ text: str }, ["text"]);
const options = list(obj({ key: str, label: str }, ["key", "label"]));
const commands = list(obj({ name: str, help: str }));
const screenParts = [
  part({
    id: "parts.app_session",
    description: "The app-to-screen interface: an app declares named actions with typed input; a screen or command line starts them, follows their events and answers their decisions and questions.",
    kind: "code",
    role: "wiring",
    implementation: {
      import: "@buildaharness/runtime/app",
      exports: ["createAppSession", "resultOf", "AppActionError"],
      types: ["ActionDescription", "ActionSpec", "ActionSpecs", "AppActionContext", "AppDefinition", "AppEvent", "AppJob", "AppOutcome", "AppSession", "Decision", "DecisionAnswer", "InputOf", "Question", "ResultOf", "StopSupport"]
    },
    operations: [
      { export: "createAppSession", description: "The session of an app.", input: obj({ name: str }, ["name"]), code: [code("actions", "The actions by name (ActionSpec: input schema, stop, takesMessages, run).", "ActionSpecs"), optional("approvals", "The approvals that decisions use.", "Approvals"), optional("jobs", "The job runner.", "JobRunner"), optional("questions", "{ store, key } where unanswered questions are kept; in memory by default."), optional("onUserText", "Told the words a person typed."), optional("onDeclined", "Called when a decision is declined."), optional("onAnswer", "Runs the answer to a question as a new job.")], returns: "AppSession" },
      { export: "createAppSession", method: "describe", description: "The actions, for a surface to offer.", input: obj(), code: [], output: obj({ name: str, actions: list(obj({ name: str, input: obj(), stop, takesMessages: bool })) }) },
      { export: "createAppSession", method: "start", description: "Start an action. Input is checked and copied through JSON.", input: obj({ action: str, input: anything }, ["action"]), code: [], output: job, returns: "AppJob" },
      { export: "createAppSession", method: "tell", description: "Send a message to a running job.", input: obj({ jobId: str, message: str }, ["jobId", "message"]), code: [], output: oneOf("accepted", "not_supported", "finished") },
      { export: "createAppSession", method: "resolve", description: "A person's answer to a decision. Only the surface holds this; never a model.", input: obj({ decisionId: str, answer: obj({ choice: oneOf("approve", "decline"), fingerprint: str, items: list(str) }, ["choice", "fingerprint"]) }, ["decisionId", "answer"]), code: [], output: job, returns: "AppJob" },
      { export: "createAppSession", method: "answer", description: "The answers to a question.", input: obj({ questionId: str, response: obj() }, ["questionId", "response"]), code: [], output: job, returns: "AppJob" },
      { export: "createAppSession", method: "pending", description: "Decisions and questions still open.", input: obj(), code: [], output: list(anything) },
      { export: "resultOf", description: "The result of a job, or a throw.", input: obj(), code: [code("job", "The job.", "AppJob")], output: anything }
    ],
    ports: [
      port("approvals", "Approvals", "Where an action stages effects; the action never receives approve.", { required: false }),
      port("jobs", "JobRunner", "Runs the actions.", { required: false })
    ],
    effects: effects("irreversible", ["pending decisions and questions; whatever the approved kinds change"]),
    approval: "built_in",
    failure: reports("A job never rejects: its outcome is done, stopped or failed, with retryable and partial. Bad input, an unknown or repeated decision, or a changed one runs nothing.", ["stopped", "failed", "accepted", "not_supported", "finished", "retryable", "partial"], ["AppActionError"]),
    limits: "Actions are code (input schema, run), so a design names them and the generator writes them. Questions and decisions survive a restart only with persistent stores; jobs do not. No state queries, subscriptions or transport.",
    docs: note("App interface")
  }),
  part({
    id: "parts.cli_host",
    description: "The command-line front end of an app: safe output, fail-closed prompts, slash commands, and a loop that handles one input line at a time.",
    kind: "code",
    role: "wiring",
    implementation: { import: APP_NODE, exports: ["createCliHost", "StartupError"], types: ["CliHost", "CliHostOptions", "HostCommand"] },
    operations: [
      { export: "createCliHost", description: "The host.", input: obj({ prompt: str, nonInteractive: oneOf("decline", "require-tty"), env: obj() }), code: [code("identity", "The app identity; its envPrefix names the non-interactive variable.", "AppIdentity"), optional("commands", "Slash commands."), optional("input", "Input stream."), optional("output", "Output stream.")], returns: "CliHost" },
      { export: "createCliHost", method: "print", description: "A line, control sequences removed.", input: text, code: [] },
      { export: "createCliHost", method: "write", description: "Streamed text, same filter.", input: text, code: [] },
      { export: "createCliHost", method: "confirm", description: "A yes or no; no when nothing can be read.", input: obj({ question: str }, ["question"]), code: [], output: bool },
      { export: "createCliHost", method: "yesNo", description: "Tells a typed no from no answer.", input: obj({ question: str }, ["question"]), code: [], output: oneOf("yes", "no", "none") },
      { export: "createCliHost", method: "ask", description: "Free text; undefined when nothing could be read.", input: obj({ question: str }, ["question"]), code: [], output: str },
      { export: "createCliHost", method: "select", description: "A choice; the last option on any other answer.", input: obj({ question: str, options }, ["question", "options"]), code: [], output: str },
      { export: "createCliHost", method: "serve", description: "Handle input until it closes or exit/quit.", input: obj(), code: [optional("handle", "Receives every line that is not a command.")] },
      { export: "createCliHost", method: "help", description: "Help text of the commands.", input: obj(), code: [], output: str },
      { export: "createCliHost", method: "close", description: "Close the host.", input: obj(), code: [] }
    ],
    ports: [
      port("input", void 0, "A readable stream (a terminal or a pipe).", { required: false }),
      port("output", void 0, "A writable stream.", { required: false })
    ],
    effects: effects("none", ["terminal input and output"]),
    failure: closed("require-tty without a terminal throws StartupError. A prompt with no answer is no, never yes.", ["StartupError"]),
    outsideText: [{ field: "(value)", wrapped: false }],
    docs: { ...NODE_NOTE, heading: "Command-line base" }
  }),
  part({
    id: "parts.cli_prompter",
    description: "Yes/no, free-text and choice prompts over a readline interface that fail closed: no answer means no.",
    kind: "code",
    role: "wiring",
    implementation: { import: APP_NODE, exports: ["createPrompter"], types: ["Prompter", "PrompterOptions", "PromptSource", "SelectOption", "YesNoAnswer"] },
    operations: [
      { export: "createPrompter", description: "The prompts.", input: obj({ declineNotice: str, decline: bool, pendingAtClose: oneOf("decline", "leave") }), code: [code("source", "A readline interface.", "PromptSource"), code("say", "Prints notices."), optional("isYes", "Which answers count as yes.")], returns: "Prompter" },
      { export: "createPrompter", method: "confirm", description: "Yes or no.", input: obj({ question: str }, ["question"]), code: [], output: bool },
      { export: "createPrompter", method: "yesNo", description: "Yes, no or none.", input: obj({ question: str }, ["question"]), code: [], output: oneOf("yes", "no", "none") },
      { export: "createPrompter", method: "ask", description: "A trimmed line.", input: obj({ question: str }, ["question"]), code: [], output: str },
      { export: "createPrompter", method: "select", description: "The key of the chosen option; put the safe option last.", input: obj({ question: str, options }, ["question", "options"]), code: [], output: str }
    ],
    ports: [port("source", "PromptSource", "A readline interface.")],
    effects: effects("none", ["terminal input and output"]),
    failure: { behaviour: "closed", description: "Closed or broken input, a second question while one waits, and decline mode all answer no; select gives the last option.", statuses: ["none"], throws: [] },
    docs: { ...NODE_NOTE, heading: "Command-line base" }
  }),
  part({
    id: "parts.cli_line_queue",
    description: "Handles input lines one at a time, in arrival order.",
    kind: "code",
    role: "helper",
    implementation: { import: APP_NODE, exports: ["createLineQueue"] },
    operations: [
      { export: "createLineQueue", description: "The queue.", input: obj(), code: [code("handle", "Handles one line."), code("onError", "Told of a throw; later lines still run.")] },
      { export: "createLineQueue", method: "enqueue", description: "Add a line; resolves when it is handled.", input: obj({ line: str }, ["line"]), code: [] },
      { export: "createLineQueue", method: "idle", description: "Resolves when the queue is empty.", input: obj(), code: [] }
    ],
    failure: { behaviour: "open", description: "A throw goes to onError; the queue goes on.", statuses: [], throws: [] },
    docs: { ...NODE_NOTE, heading: "Command-line base" }
  }),
  part({
    id: "parts.cli_app_render",
    description: "An app session on a terminal: progress while an action runs, and each decision it staged shown and answered, with the changed-meanwhile case handled.",
    kind: "code",
    role: "wiring",
    implementation: { import: APP_NODE, exports: ["runAppJob", "reviewDecision", "formatDecision", "formatDecisionResult", "formatAppEvent"], types: ["AppJobRun"] },
    operations: [
      { export: "runAppJob", description: "Prints the progress of an AppJob until it ends (Ctrl+C stops it softly, then hard), prints a stop or failure, and returns the outcome with the decisions it staged.", input: obj(), code: [code("host", "The command-line host.", "CliHost"), code("job", "The job from session.start.", "AppJob")], output: obj({ outcome: obj(), decisions: list(obj({ id: str, summary: str, fingerprint: str })) }), returns: "AppJobRun" },
      { export: "reviewDecision", description: "Shows a decision and resolves it only on a yes to what was shown; the person may leave items out. Declines with nobody to ask. A changed decision is shown again, up to three times. Prints and returns the outcome.", input: obj({ undoHint: str }), code: [code("host", "The command-line host.", "CliHost"), code("session", "The app session.", "AppSession"), code("decision", "A decision from runAppJob.", "Decision")], output: obj() },
      { export: "formatDecision", description: "The text a decision is shown as.", input: obj(), code: [code("decision", "The decision.", "Decision")], output: str },
      { export: "formatDecisionResult", description: "Lines for the result of an approved file move, an undo, a decline or anything else.", input: obj({ result: anything, undoHint: str }), code: [], output: list(str) }
    ],
    effects: effects("none", ["terminal input and output"]),
    approval: "caller",
    failure: closed("A prompt with no answer is a decline. A job never rejects: its failure is printed and returned.", []),
    outsideText: [{ field: "(value)", wrapped: false }],
    limits: "Names a person sees are shown as the shared parts gave them (already escaped), not escaped again. Questions (session.answer) are not handled.",
    docs: { ...NODE_NOTE, heading: "Command-line base" }
  }),
  part({
    id: "parts.cli_non_interactive",
    description: "Reads whether a run may wait for a person: decline every approval, or refuse to start without a terminal.",
    kind: "code",
    role: "helper",
    implementation: { import: APP_NODE, exports: ["resolveNonInteractiveMode"], types: ["NonInteractiveMode"] },
    operations: [{ export: "resolveNonInteractiveMode", description: "The mode of a variable.", input: obj({ env: obj(), variable: str }, ["env", "variable"]), code: [optional("warn", "Told of an unrecognised value.")], output: oneOf("decline", "require-tty") }],
    failure: { behaviour: "open", description: "An unrecognised value warns and counts as unset.", statuses: [], throws: [] },
    docs: { ...NODE_NOTE, heading: "Command-line base" }
  }),
  part({
    id: "parts.cli_terminal",
    description: "Makes untrusted text safe to show in a terminal or a page: control sequences removed, one line, indented block.",
    kind: "code",
    role: "helper",
    implementation: { import: "@buildaharness/runtime", exports: ["stripTerminalControls", "oneLine", "indentBlock"] },
    operations: [
      { export: "stripTerminalControls", description: "Remove control sequences.", input: text, code: [], output: str },
      { export: "oneLine", description: "Collapse to one line.", input: text, code: [], output: str },
      { export: "indentBlock", description: "Indent each line.", input: obj({ text: str, prefix: str }, ["text"]), code: [], output: str }
    ],
    failure: never(),
    docs: note("App interface")
  }),
  part({
    id: "parts.cli_args",
    description: "Parses `app [command] [options] words` strictly, with built-in --help and --version, and writes the help text.",
    kind: "code",
    role: "helper",
    implementation: { import: APP_NODE, exports: ["parseCommandLine", "commandLineHelp"], types: ["ArgSpec", "ArgCommand", "ArgOption", "ParsedArgs"] },
    operations: [
      { export: "parseCommandLine", description: "Parse the user's arguments (process.argv.slice(2)).", input: obj({ argv: list(str), spec: obj() }, ["argv", "spec"]), code: [], output: parsed, returns: "ParsedArgs" },
      { export: "commandLineHelp", description: "The help text.", input: obj({ spec: obj() }, ["spec"]), code: [], output: str }
    ],
    failure: reports("An unknown option is a result of kind error, never ignored.", ["error", "help", "version", "run"]),
    docs: { ...NODE_NOTE, heading: "Command-line base" }
  }),
  part({
    id: "parts.cli_commands",
    description: "A slash-command list: lookup key, help text and the quit words.",
    kind: "code",
    role: "helper",
    implementation: { import: APP_NODE, exports: ["commandKey", "formatCommandHelp", "isQuitCommand"], types: ["CommandSpec"] },
    operations: [
      { export: "commandKey", description: "The key of a command name.", input: obj({ name: str }, ["name"]), code: [], output: str },
      { export: "formatCommandHelp", description: "The help text.", input: obj({ commands }, ["commands"]), code: [], output: str },
      { export: "isQuitCommand", description: "Is it exit or quit?", input: obj({ message: str }, ["message"]), code: [], output: bool }
    ],
    failure: never(),
    docs: { ...NODE_NOTE, heading: "Command-line base" }
  }),
  part({
    id: "parts.cli_render",
    description: "Shows a runtime job and a staged approval in a terminal, and applies an approval only on a yes to the preview just shown.",
    kind: "code",
    role: "wiring",
    implementation: { import: APP_NODE, exports: ["formatJobEvent", "runJob", "formatPending", "formatApproveResult", "reviewApproval"], types: ["ReviewOutcome"] },
    operations: [
      { export: "formatJobEvent", description: "A job event as a line.", input: obj({ event: obj() }, ["event"]), code: [], output: str },
      { export: "runJob", description: "Show a job until it ends; Ctrl+C stops softly, twice hard.", input: obj(), code: [code("host", "The host.", "CliHost"), code("job", "The job.", "Job")], returns: "JobOutcome" },
      { export: "formatPending", description: "A staged action as text.", input: obj({ pending: obj() }, ["pending"]), code: [], output: str },
      { export: "formatApproveResult", description: "An approval result as a line.", input: obj({ result: obj() }, ["result"]), code: [], output: str },
      { export: "reviewApproval", description: "Show the action as it is now and ask; shown again if it changed.", input: obj({ id: str }, ["id"]), code: [code("host", "The host.", "CliHost"), code("approvals", "The approvals.", "Approvals")], output: obj({ decision: oneOf("approved", "declined", "unanswered", "not_asked"), result: obj(), reason: oneOf("unknown", "claimed", "cannot_be_checked") }, ["decision"]), returns: "ReviewOutcome" }
    ],
    ports: [port("host", "CliHost", "The terminal.")],
    effects: effects("irreversible", ["terminal output; whatever an approved action changes"]),
    approval: "built_in",
    failure: reports("No is rejected; no answer leaves the action pending and does nothing; a changed action is shown and asked again (at most three times).", ["approved", "declined", "unanswered", "not_asked"]),
    outsideText: [{ field: "(value)", wrapped: false }],
    docs: { ...NODE_NOTE, heading: "Command-line base" }
  })
];
const outcome = obj({ toolName: str, ok: bool, negative: bool, callKey: str, summary: str }, ["toolName", "ok", "summary"]);
const toolParts = [
  part({
    id: "parts.tool_control_plane",
    description: "Keeps one turn's tool outcomes and resolves a live control state from them, so the tool gate refuses a retry loop: eight counted failures deny, the ninth call is refused. A call that found nothing is free twice, then counts.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["createTurnControlPlaneState", "recordToolOutcome", "moreRestrictiveControlState", "toolAvailabilityManifest", "toolManifestFromDesign", "toolDefinitionFromDesign", "declaredToolDefinition", "declaredToolNames"], types: ["TurnControlPlaneState", "ToolOutcome", "DesignedTool", "DeclaredToolData", "ControlState"] },
    operations: [
      { export: "createTurnControlPlaneState", description: "A fresh state for one turn, over the names of the tools the turn may use.", input: obj({ toolNames: list(str), pinNormal: bool }, ["toolNames"]), code: [], returns: "TurnControlPlaneState" },
      { export: "recordToolOutcome", description: "Record one call's outcome and resolve the control state again.", input: obj({ outcome }, ["outcome"]), code: [code("state", "The turn's state.", "TurnControlPlaneState")], output: obj({ permission: oneOf("ALLOW", "DENY"), execution_mode: str, escalation: str }), returns: "ControlState" },
      { export: "moreRestrictiveControlState", description: "Whichever of two control states restricts tool use more; a tie keeps the first.", input: obj({ a: obj(), b: obj() }, ["a", "b"]), code: [], returns: "ControlState" },
      { export: "toolManifestFromDesign", description: "The tool manifest the tool gate reads, from the `tools` section of a design: each tool with its effect and its effect class.", input: obj({ tools: obj() }, ["tools"]), code: [], output: obj() },
      { export: "toolDefinitionFromDesign", description: "What the model is told about one tool, from a design tool: its name, its description and its input schema (no input means no arguments; strict_input false leaves additionalProperties false out). Throws for a tool with no description.", input: obj({ name: str, tool: obj() }, ["name", "tool"]), code: [], output: obj({ name: str, description: str, input_schema: obj() }, ["name", "description", "input_schema"]) },
      { export: "declaredToolDefinition", description: "The definition of one named tool of a design's `tools` section; throws for a name the design does not have.", input: obj({ tools: obj(), name: str }, ["tools", "name"]), code: [], output: obj({ name: str, description: str, input_schema: obj() }, ["name", "description", "input_schema"]) },
      { export: "declaredToolNames", description: "The names of the tools of a design that carry a description, in the design's order.", input: obj({ tools: obj() }, ["tools"]), code: [], output: list(str) },
      { export: "toolAvailabilityManifest", description: "Every named tool as available.", input: obj({ toolNames: list(str) }, ["toolNames"]), code: [], output: obj() }
    ],
    effects: effects("none"),
    failure: reports("Never throws for a tool outcome. With pinNormal the state records but stays at allow.", []),
    limits: "In memory and for one turn: a resumed turn starts again. It does not decide; the tool gate does.",
    docs: note("Tool control plane")
  }),
  part({
    id: "parts.tool_loop",
    description: "The generic half of a tool-using turn: ask the model, gate each proposed call, run it, record the outcome, feed it back, and stop with a final answer, a pause for approval or an escalation. Nudges once on an empty reply, never shows leaked tool-call syntax, streams the final answer, and makes one tool-less summary call when the steps run out.",
    kind: "code",
    role: "step",
    implementation: { import: RUNTIME, exports: ["stepToolLoop", "runToolIterations", "withFallbackReply", "summarizeWhenOutOfSteps", "persistPausedLoop", "looksLikeUnparsedToolCall", "withUserMessage", "fallbackFinalReply", "EMPTY_REPLY_NUDGE", "OUT_OF_STEPS_NUDGE", "UNPARSED_TOOL_CALL_PATTERN", "trimmedAverage", "nextItemBudget", "buildBatchBudgetTrace", "batchItemPrompt", "deadEndStopRule", "resolutionFromSubLoop", "batchProbeCount", "projectBatch", "batchConfirmationReason", "resolveRemainingBatchItems", "synthesizeBatchReply", "runInvestigation", "BATCH_PROBE_ITEM_CAP", "BATCH_PER_ITEM_FLOOR", "BATCH_SLACK_FACTOR", "BATCH_LARGE_PROJECTION_THRESHOLD", "BATCH_ABSOLUTE_TURN_CEILING", "BATCH_DEAD_END_WINDOW", "INVESTIGATION_WALK_CAP", "INVESTIGATION_WALK_MAX_DEPTH", "toolsFromGroups", "startLoopMessages", "resumeLoopMessages", "remainingIterations", "recoveryIterationBudget", "runFlatToolLoop", "resumeFlatToolLoop", "toolOutcomeRecord", "resolveBatchItemLoop", "runBatchLoop"], types: ["PausedLoopSnapshot", "FlatLoopOutcome", "BatchLoopResult", "ToolLoopStepPorts", "ToolLoopStep", "ToolLoopRunOptions", "ToolLoopHooks", "ToolLoopOutcome", "ToolLoopGateDecision", "StageOutcome", "PausedResult", "PauseStore", "BatchBudgetState", "BatchItemStatus", "GenericBatchItemResolution", "BatchBudgetTrace", "BatchSubLoopResult", "InvestigationPorts"] },
    operations: [
      { export: "stepToolLoop", description: "One iteration: one model call and what follows from it. Not done means another iteration is needed.", input: obj({ dispatchedAnyToolCall: bool }), code: [code("messages", "The conversation so far (a list of chat messages); changed in place."), code("ports", "The model (llm), tools, gate, execution, staging (approvals) and hooks.", "ToolLoopStepPorts")], output: obj({ done: bool, result: obj({ kind: oneOf("final", "needs_approval", "escalated") }), deadEndStopped: bool }), returns: "ToolLoopStep" },
      { export: "runToolIterations", description: "The bounded loop over steps, with the fallback reply for an empty answer and the last summary call when the steps run out.", input: obj({ maxIterations: num, initialDispatched: bool, summarizeWhenOutOfSteps: bool }, ["maxIterations"]), code: [code("messages", "The conversation (a list of chat messages)."), code("step", "One iteration, usually stepToolLoop with the app ports."), code("sources", "The sources collected so far; kept in place."), optional("onToken", "Receives the answer as it is shown."), optional("actions", "Approved actions already carried out this turn, for the fallback reply.")], output: obj({ result: obj({ kind: oneOf("final", "needs_approval", "escalated") }), iterationsUsed: num }) },
      { export: "persistPausedLoop", description: "When the loop paused on a staged call it dispatched itself, save what is needed to continue and strip the resume handle from the result.", input: obj(), code: [code("result", "The loop result."), code("save", "{ store: PauseStore, key(id), state(resume) }: where a paused loop is kept (the pause store port).")], output: obj({ kind: oneOf("final", "needs_approval", "escalated") }) },
      { export: "looksLikeUnparsedToolCall", description: "Whether a reply holds tool-call syntax the client could not turn into a call.", input: obj({ content: str }, ["content"]), code: [], output: bool },
      { export: "fallbackFinalReply", description: "The reply for a model that returned nothing twice, built from what is on record.", input: obj({ actions: list(str) }), code: [], output: str },
      { export: "trimmedAverage", description: "The average of per-item call counts, one lowest and one highest dropped once there are three, so one odd item cannot swing the projection.", input: obj({ counts: list(num) }, ["counts"]), code: [], output: num },
      { export: "nextItemBudget", description: "The allowance of the next batch item: the calibrated average, floored, with slack on top.", input: obj({ callsPerItemHistory: list(num), perItemFloor: num, slackFactor: num, absoluteTurnCeiling: num }, ["callsPerItemHistory", "perItemFloor", "slackFactor", "absoluteTurnCeiling"]), code: [], output: num },
      { export: "buildBatchBudgetTrace", description: "The measurement of a batch turn (calls per item, projected and used totals, each item's outcome), for tuning the ceiling, floor and slack.", input: obj({ itemCount: num, projectedTotal: num, resolutions: anything }, ["itemCount", "projectedTotal", "resolutions"]), code: [], output: obj(), returns: "BatchBudgetTrace" },
      { export: "batchItemPrompt", description: "The prompt that scopes a sub-loop to one item of a batch.", input: obj({ item: str, totalItems: num }, ["item", "totalItems"]), code: [], output: str },
      { export: "deadEndStopRule", description: "The stop rule of one item's sub-loop: after each tool result, stop once the last window results of the tracked tools were all dead ends. Its state is its own.", input: obj({ window: num }), code: [code("isTracked", "Whether a tool's results count."), code("isDeadEnd", "Whether a result is a dead end.")], output: anything },
      { export: "resolutionFromSubLoop", description: "A sub-loop's result as the item's resolution: found, not found (dead end, or a call that needs approval), or truncated while still productive.", input: obj({ item: str, outcome: anything, window: num }, ["item", "outcome"]), code: [], output: obj(), returns: "GenericBatchItemResolution" },
      { export: "batchProbeCount", description: "How many items a batch probes first: one of three, otherwise two.", input: obj({ itemCount: num }, ["itemCount"]), code: [], output: num },
      { export: "projectBatch", description: "The projection of the remaining items from the probes' real cost, and whether it is large enough to need confirmation first.", input: obj({ probes: anything, remainingCount: num }, ["probes", "remainingCount"]), code: [], output: obj({ projectedTotal: num, needsConfirmation: bool }, ["projectedTotal", "needsConfirmation"]) },
      { export: "batchConfirmationReason", description: "The confirmation question for a large projection.", input: obj({ projectedTotal: num, remainingCount: num }, ["projectedTotal", "remainingCount"]), code: [], output: str },
      { export: "resolveRemainingBatchItems", description: "Every remaining item in its own sub-loop, one at a time, each allowance recalibrated on the ones before, stopping once the turn-wide ceiling is spent. Gives every resolution and the items never attempted.", input: obj({ probedResults: anything, remainingItems: list(str) }, ["probedResults", "remainingItems"]), code: [code("resolveItem", "Resolves one item within a budget: (item, budget, allItems) -> resolution.")], output: obj({ resolutions: anything, notAttempted: list(str) }, ["resolutions", "notAttempted"]) },
      { export: "synthesizeBatchReply", description: "One final reply from every item's findings; items never attempted are appended as a plain list so none is dropped.", input: obj({ userMessage: str, systemPrompt: str, resolutions: anything, notAttempted: list(str), options: obj() }, ["userMessage", "systemPrompt", "resolutions", "notAttempted", "options"]), code: [code("llm", "The model (callChat)."), optional("onToken", "Receives the reply as it is written.")], output: str },
      { export: "runInvestigation", description: "A bounded, strictly read-only investigation: one web search and one reminder listing from the question alone, then a bounded breadth-first read of the workspace. A throwing or empty call is skipped.", input: obj({ req: anything }, ["req"]), code: [code("ports", "call, has, allowed and an optional onError.", "InvestigationPorts")], output: anything },
      { export: "toolsFromGroups", description: "The tools offered to the model, in order: each group counts only when its tool context is configured.", input: obj(), code: [code("groups", "Pairs of [enabled, tools].")], output: anything },
      { export: "startLoopMessages", description: "The conversation a turn starts with: the system prompt, the transcript so far, the user's message.", input: obj({ systemPrompt: str, transcript: anything, userMessage: str }, ["systemPrompt", "transcript", "userMessage"]), code: [], output: anything },
      { export: "resumeLoopMessages", description: "The conversation a paused loop continues with: the paused one, the assistant message that held the staged call, and the call's result.", input: obj({ state: anything, toolResultText: str }, ["state", "toolResultText"]), code: [], output: anything },
      { export: "remainingIterations", description: "The iteration budget left after an approval: never less than one.", input: obj({ maxSteps: num, iterationsUsed: num }, ["maxSteps", "iterationsUsed"]), code: [], output: num },
      { export: "recoveryIterationBudget", description: "The per-attempt budget of a harness-driven loop: a fixed headroom below the app's ceiling (so the gate's same-turn deny fires first), never below the floor.", input: obj({ maxSteps: num, headroom: num, floor: num }, ["maxSteps", "headroom"]), code: [], output: num },
      { export: "runFlatToolLoop", description: "A new flat loop: build the conversation, run the iterations under the step ceiling, and keep a pause.", input: obj({ systemPrompt: str, transcript: anything, userMessage: str, maxSteps: num }, ["systemPrompt", "transcript", "userMessage", "maxSteps"]), code: [code("ports", "Also iterate(messages, maxIterations) and persist(outcome).")], output: anything },
      { export: "resumeFlatToolLoop", description: "A flat loop that paused on a staged call, continued after the approval within the budget it had left; iterations add up.", input: obj({ state: anything, toolResultText: str, maxSteps: num }, ["state", "toolResultText", "maxSteps"]), code: [code("ports", "Also iterate(messages, maxIterations) and persist(outcome).")], output: anything },
      { export: "toolOutcomeRecord", description: "One finished call as the control plane records it: the call key, and a summary that never carries the whole text.", input: obj({ call: obj({ name: str, input: obj() }, ["name", "input"]), result: obj({ ok: bool, negative: bool, text: str }, ["ok", "text"]), quoteChars: num }, ["call", "result"]), code: [], output: obj({ toolName: str, ok: bool, negative: bool, callKey: str, summary: str }) },
      { export: "resolveBatchItemLoop", description: "One batch item in its own bounded sub-loop: the single-item prompt, a fresh dead-end window, the sub-loop under the item's budget, and its result as the item's resolution.", input: obj(), code: [code("ports", "item, budget, allItems, systemPrompt, deadEnd (isTracked, isDeadEnd) and run(messages, budget, itemPrompt, stopRule).")], output: obj(), returns: "GenericBatchItemResolution" },
      { export: "runBatchLoop", description: "The gated batch entry point: probe, calibrate, then pause for confirmation on a large projection or resolve the rest and write the one reply.", input: obj({ items: list(str) }, ["items"]), code: [code("ports", "Also resolveItem, resolveRemaining, synthesize and storeConfirmation.")], output: obj({ kind: oneOf("final", "needs_approval") }), returns: "BatchLoopResult" }
    ],
    ports: [
      port("ports", "ToolLoopStepPorts", "What the loop needs from the app, as one object: `llm` (the model; its callChatStructured may take backend gate hooks), `tools` (the definitions offered), `gate` (allow, deny or require_approval, usually the tool gate over the control plane), `execute`, `stage` (the approvals: calls that pause for a person, or that a backend already staged; the loop never approves) and `hooks`."),
      port("save", void 0, "Where a paused loop is kept (`pauseStore`: any `{ set(key, value) }`, a SettingsStore or memory adapter fits).", { required: false })
    ],
    modelCalls: "1+",
    effects: effects("reversible", ["the pause record, through the pause store"]),
    approval: "caller",
    failure: reports("A tool that throws is a result the model sees, not an error of the loop. A model call that throws is thrown. A reply that is empty twice becomes the fallback reply; steps used up end in a summary, or an escalation when the summary is empty.", ["final", "needs_approval", "escalated"], ["Error"]),
    limits: "What a tool is, how it runs, which calls stage and the pending-state format are the app's. One model call per iteration, plus one for the summary. Exports to a framework do not carry the loop yet (support is missing).",
    docs: note("Tool loop")
  }),
  part({
    id: "parts.tool_registry",
    description: "A table of tool handlers by name: find the handler, run it, and report an unknown name as `Unknown tool: <name>`. One handler may serve several names and is told which was called.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["createToolRegistry"], types: ["ToolHandler", "ToolHandlerRegistry"] },
    operations: [
      { export: "createToolRegistry", description: "A registry over pairs of tool names and a handler.", input: obj(), code: [code("entries", "Pairs of [names, handler(input, ctx, name)].")], returns: "ToolHandlerRegistry" }
    ],
    effects: effects("none"),
    failure: reports("An unregistered name throws `Unknown tool: <name>`. A handler's own error passes through unchanged.", []),
    limits: "It only finds the handler. What a tool does, its configuration check and its error texts are the app's.",
    docs: note("Tool registry")
  }),
  part({
    id: "parts.tool_staging",
    description: "Finds the calls of a model reply that must be staged for approval instead of run: a table of staging tools in lookup order (the first one proposed wins and the rest of the reply is not run), refusals before staging, rejections the model can correct, and adoption of a call a backend already staged.",
    kind: "code",
    role: "step",
    implementation: { import: RUNTIME, exports: ["stageProposedCalls", "shellApprovalReason", "unreadWriteRefusal", "adoptStagedCall", "describeStagedResult"], types: ["StagedProposal", "StagingTool", "StageCallsPorts", "StagedReasons"] },
    operations: [
      { export: "stageProposedCalls", description: "Stage the first staging call in the reply. Gives paused, rejected or nothing.", input: obj(), code: [code("response", "The model reply: its text and tool calls."), code("ports", "Staging tools in order (configured, preflight, execute, describe), the paused-result builder, the step reporter and the adoption of backend-staged calls.", "StageCallsPorts")], output: obj({ kind: oneOf("paused", "rejected") }), returns: "StageOutcome" },
      { export: "shellApprovalReason", description: "The approval prompt for a proposed shell command; a command that names a path outside its working directory carries the extra warning.", input: obj({ command: str, cwd: str, mayLeaveWorkspace: bool }, ["command", "cwd", "mayLeaveWorkspace"]), code: [], output: str },
      { export: "unreadWriteRefusal", description: "The tool error for a write over an existing file this conversation has not read, or nothing when the write may go ahead.", input: obj({ input: obj() }, ["input"]), code: [code("ports", "exists(path), relative(path), readThisTurn(path), knownToSession(path).")], output: str },
      { export: "adoptStagedCall", description: "Reads a call a backend already staged ({ id, kind, ...payload }) into the paused result; a kind the table does not know becomes the fallback kind.", input: obj({ fallbackKind: str }, ["fallbackKind"]), code: [code("call", "The staged call: its input carries id, kind and the payload."), code("reasons", "One reason per kind of pending action, read from the payload.", "StagedReasons")], output: obj({ kind: oneOf("needs_approval"), reason: str, pendingActionId: str, pendingActionKind: str }) },
      { export: "describeStagedResult", description: "The proposal (id, kind, reason) of a staged result of one kind, with the reason read from the same table as adoptStagedCall.", input: obj({ kind: str }, ["kind"]), code: [code("staged", "The staged result: its id and the fields the reason reads."), code("reasons", "One reason per kind of pending action.", "StagedReasons")], output: obj({ id: str, kind: str, reason: str }), returns: "StagedProposal" }
    ],
    ports: [port("ports", "StageCallsPorts", "What the app stages and how a staged call reads: its tools and its pending-action words.")],
    effects: effects("reversible", ["whatever the app's staging tools record as a pending action"]),
    approval: "caller",
    failure: reports("A tool that is proposed but not configured, and a failing `describe`, throw. A refusal or a throw from `execute` is a rejection the model sees.", ["paused", "rejected"]),
    limits: "What a staging tool is, how it stages and how its reason is worded are the app's.",
    docs: note("Tool staging")
  }),
  part({
    id: "parts.env_flags",
    description: "Reads an on/off setting from an environment variable the way every AUDIT_* switch does: on unless switched off (0, false, off, no, disabled), or off unless switched on (1, true, on, yes, enabled). A typo keeps the default.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["flagDefaultOn", "flagDefaultOff", "flagEnv"], types: ["FlagEnv"] },
    operations: [
      { export: "flagDefaultOn", description: "A switch that is on unless switched off.", input: obj({ name: str }, ["name"]), code: [code("env", "The environment to read; the process's own when left out.", "FlagEnv")], output: bool },
      { export: "flagDefaultOff", description: "A switch that is off unless switched on.", input: obj({ name: str }, ["name"]), code: [code("env", "The environment to read; the process's own when left out.", "FlagEnv")], output: bool }
    ],
    effects: effects("none"),
    failure: reports("Never throws.", []),
    limits: "Reads one variable. Settings that a person can change, with sources and cautions, are the features part.",
    docs: note("Environment flags")
  }),
  part({
    id: "parts.harness_proposer",
    description: "The tool executor a one-loop harness run drives: once per main-loop iteration it runs one step of the tool loop and answers the harness with continue, complete (the answer) or failed (the iteration budget, kind exhausted); a pause for approval is a thrown error the app builds, which the harness rethrows unexamined, so it is never taken for a tool failure. The flat proposer holds the per-attempt iteration budget (reset per plan step), the one answer decomposed subtasks share, step instructions sent once per task, supervisor findings and mid-turn notes put in front of the model, the fold of the harness's control state into the turn's (the more restrictive wins), and one re-answer after a source-weighing note. The batch proposer runs probe, calibrate, confirm, resolve and synthesize, one phase per iteration. Also the traced tool policy: the policy and one trace event per decision.",
    kind: "code",
    role: "step",
    implementation: { import: RUNTIME, exports: ["createFlatProposer", "createBatchProposer", "tracedToolPolicy"], types: ["FlatProposerPorts", "BatchProposerPorts", "ProposerStep", "ProposerControlPlane", "ProposerNotes", "NoteKind", "ToolPolicyDecision"] },
    operations: [
      { export: "createFlatProposer", description: "The proposer of one turn from its ports: the tool step, the fallback reply, the wording of each note, source weighing, and how a pause is stored and thrown.", input: obj({}), code: [code("ports", "Everything as one object.", "FlatProposerPorts")] },
      { export: "createBatchProposer", description: "The batch proposer: the proposer, the sources found and the budget trace.", input: obj({}), code: [code("ports", "The sub-loops, the reply, and how a confirmation is stored and thrown.", "BatchProposerPorts")] },
      { export: "tracedToolPolicy", description: "The app's policy with one trace event per decision.", input: obj({}), code: [code("evaluate", "The policy."), optional("trace", "The app's event channel."), code("event", "The event for a decision.")] }
    ],
    ports: [
      port("ports", "FlatProposerPorts", "The tool step, wording of the notes, source weighing and the pause error: all the app's.")
    ],
    modelCalls: "0",
    effects: effects("none"),
    failure: reports("A pause is thrown as the error the app builds; an exhausted iteration budget is a failed result of kind exhausted.", ["continue", "complete", "failed"], ["Error"]),
    limits: "It adds no model call: the step, the notes and the weighing are the app's. What a tool is and how a call is gated or staged stays in the tool loop's ports. Exports to a framework do not carry it (support is missing).",
    docs: note("Harness proposer")
  }),
  part({
    id: "parts.tool_effect_classes",
    description: "The harness's view of an app's tools: each tool's effect class read from the one tool table, for the derivation of which tools are consequential. A tool missing from the table counts as consequential.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["effectClassesOf"] },
    operations: [
      { export: "effectClassesOf", description: "Every tool's effect class by name, in the manifest's order.", input: obj({ manifest: anything }, ["manifest"]), code: [], output: obj() }
    ],
    effects: effects("none"),
    failure: reports("Never throws.", [], []),
    limits: "Which class a tool has is in the app's tool table. Exports to a framework do not carry it (support is missing).",
    docs: note("Tool effect classes")
  }),
  part({
    id: "parts.tool_gate_client",
    description: "The tool server's side of the tool-proposal gate: asks the parent process over one persistent connection whether a read-only call may run, reports what it returned, and asks the parent to run a network tool itself. Fails open: no port, a connection error, an unparseable answer or silence past the timeout allow the call.",
    kind: "code",
    role: "helper",
    implementation: { import: "@buildaharness/runtime/tool-server", exports: ["createToolGateClient"], types: ["GateSocket", "ToolGatePorts", "GateDecision", "ToolGateClient"] },
    operations: [
      { export: "createToolGateClient", description: "The client from its ports: the gate port, the socket and the timeouts.", input: obj({}), code: [code("ports", "The gate port (read at every call), how a loopback connection opens, optional timeouts.", "ToolGatePorts")], returns: "ToolGateClient" }
    ],
    ports: [port("ports", "ToolGatePorts", "The parent's gate port and a net.Socket-shaped connection: the host's.")],
    modelCalls: "0",
    effects: effects("none", [], ["a loopback port to the parent"]),
    failure: reports("Never throws for a gate or a report; an execution throws only the parent's own error message. Every transport fault resolves to allow (execution: not handled).", ["allow", "deny"]),
    limits: "One round trip in flight; the wire protocol has no request ids. The gate is defence in depth, not the boundary.",
    docs: note("Tool gate client")
  }),
  part({
    id: "parts.tool_server_staging",
    description: "Stages a proposal from a tool server in its own process as a pending-action file in Chat's record shape, for the parent to approve or decline. It never applies the action. Proposals of one process are chained so none is dropped; staging is serialized.",
    kind: "code",
    role: "helper",
    implementation: { import: "@buildaharness/runtime/tool-server", exports: ["createToolServerStager"], types: ["ToolServerStagerPorts", "StageablePayload", "ToolServerStager"] },
    operations: [
      { export: "createToolServerStager", description: "The stager from its ports: the file system and the record format version.", input: obj({}), code: [code("ports", "The file system, optional directory name and version switch.", "ToolServerStagerPorts")], returns: "ToolServerStager" }
    ],
    ports: [port("ports", "ToolServerStagerPorts", "The file system: the host's.")],
    modelCalls: "0",
    effects: effects("reversible", ["a pending-action file under the workspace; one key of the earlier record is rewritten"]),
    failure: reports("A write error is thrown to the caller; a missing earlier record only means the new one starts its own chain.", []),
    limits: "Kinds and wording of the proposals are the app's. The parent applies or discards the record.",
    docs: note("Tool server staging")
  }),
  part({
    id: "parts.tool_server_reminders",
    description: "Reminders in one file that a tool server and its parent process both read and write, in the entry shape of the runtime's file memory adapter; creates are serialized and the write is the host's atomic one.",
    kind: "code",
    role: "helper",
    implementation: { import: "@buildaharness/runtime/tool-server", exports: ["createReminderFile", "REMINDERS_FILE_KEY"], types: ["ReminderFilePorts", "ReminderFileRecord", "ReminderFile"] },
    operations: [
      { export: "createReminderFile", description: "The reminder file store from its ports: reading and the atomic write.", input: obj({}), code: [code("ports", "readTextFile and writeFileAtomic.", "ReminderFilePorts")], returns: "ReminderFile" }
    ],
    ports: [port("ports", "ReminderFilePorts", "Reading, and an atomic write with owner-only permissions: the host's.")],
    modelCalls: "0",
    effects: effects("reversible", ["the shared reminders file"]),
    failure: reports("An unreadable file or a write error is thrown to the caller.", []),
    limits: "Stores the raw text only; due dates are not parsed here.",
    docs: note("Tool server reminders")
  }),
  part({
    id: "parts.tool_server_skeleton",
    description: "The shape every read-only tool of a stdio tool server shares: ask the gate, refuse on a deny, run, report the outcome, and report and return an error on a throw; the MCP result shape; and the eval harness's injected failures.",
    kind: "code",
    role: "helper",
    implementation: { import: "@buildaharness/runtime/tool-server", exports: ["runGatedTool", "toolText", "toolError", "errorMessage", "createToolFailureInjector", "DEFAULT_INJECTED_FAILURE_SYMPTOM"], types: ["ToolServerResult", "GatedToolPorts", "GatedOutcome", "ToolFailureInjector"] },
    operations: [
      { export: "runGatedTool", description: "Run one read-only tool call behind the gate.", input: obj({ tool: str, input: anything }, ["tool"]), code: [code("ports", "The gate and the result report.", "GatedToolPorts"), code("run", "The tool body (an async function that resolves to a GatedOutcome): returns text, whether it is an error and what to report.", "GatedOutcome")], returns: "ToolServerResult" },
      { export: "createToolFailureInjector", description: "Injected tool failures for the eval harness, from BENCHMARK_TOOL_FAILURE; inert when unset.", input: obj({}), code: [], returns: "ToolFailureInjector" }
    ],
    modelCalls: "0",
    effects: effects("none"),
    failure: reports("A throw in the tool body is reported to the parent as a failed call and returned as an error result.", []),
    limits: "The tool table, descriptions and wording are the server's; the MCP SDK does the JSON-RPC framing.",
    docs: note("Tool server skeleton")
  }),
  part({
    id: "parts.tool_server_handlers",
    description: "The bodies of a stdio tool server's tools over ports: read a file, list a directory, stage a write, shell command or email for approval (never apply; an email still carrying a marked gap or an unverified mark is refused), fetch a page and search the web (the parent's finished answer when it gives one, else the host's fetch with the page reported raw and returned tagged as untrusted), recall memory through the parent, and create and list reminders with the fact-versus-to-do guard.",
    kind: "code",
    role: "helper",
    implementation: { import: "@buildaharness/runtime/tool-server", exports: ["createToolHandlers"], types: ["ToolHandlerPorts", "ToolHandlers"] },
    operations: [
      { export: "createToolHandlers", description: "The tool bodies from their ports: the gate, path check, file reads, staging, parent delegation, fetch and search, tagging and the reminder file.", input: obj({}), code: [code("ports", "The gate and the host's file, staging, web and reminder functions.", "ToolHandlerPorts")], returns: "ToolHandlers" }
    ],
    ports: [port("ports", "ToolHandlerPorts", "Path check, file reads and listing, staging, delegation to the parent, page fetch, untrusted tagging, search, email check and the reminder guard: the host's.")],
    modelCalls: "0",
    effects: effects("reversible", ["pending-action files staged for approval", "the shared reminders file"]),
    failure: reports("A throw in a read-only tool is reported to the parent as a failed call and returned as an error; a staging tool returns the error without staging.", []),
    limits: "The tool table, descriptions and schemas, everything platform stay in the server.",
    docs: note("Tool server handlers")
  }),
  part({
    id: "parts.source_weighing",
    description: "Which tool results of a turn count as sources and how each is quoted (a rule per group of tools: the key, a bounded excerpt), and the once-per-turn weighing of those sources against the finished answer: the judgment is recorded in the stores that carry it and an answer that did not weigh the sources comes back as the note to answer again with.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["createSourceExcerpts", "createSourceWeigher"], types: ["SourceExcerptRule", "SourceExcerpts", "SourceWeighing"] },
    operations: [
      { export: "createSourceExcerpts", description: "The excerpt rules of an app: the first rule naming a tool applies; the source is built from the tool, the key and the first characters of the result.", input: obj(), code: [code("config", "rules (tools and key(input)), excerptChars and make(tool, key, excerpt).")], returns: "SourceExcerpts" },
      { export: "createSourceWeigher", description: "The turn's weigher: judges the finished answer once, records the assessments, and gives the note to answer again with when the answer did not weigh the sources.", input: obj(), code: [code("ports", "assess(answer), record(store, assessments), turnStore, harnessStore(ctx) and render(weighing).")], output: str }
    ],
    ports: [port("ports", void 0, "What judges a source (a model call), where the judgment is recorded and how the note reads.")],
    modelCalls: "0-1",
    effects: effects("reversible", ["the assessments recorded in the evidence stores"]),
    failure: reports("A weighing that could not be made does nothing and is tried again on the next answer; the second weighing of a turn does nothing.", []),
    limits: "What a source is, which model judges it and the wording of the note are the app's. One weigher per turn.",
    docs: note("Source weighing")
  }),
  part({
    id: "parts.batch_confirmation",
    description: "The stored confirmation of a batch turn: when the projection is large, the probed results wait under a key while the person decides, so approving resumes without probing again and declining can still show what was found. Stored unversioned as it always was, or through a versioned format when one is given.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["createBatchConfirmation", "BATCH_CONFIRMATION_PREFIX"], types: ["BatchConfirmation", "BatchConfirmationState", "BatchConfirmationStore"] },
    operations: [
      { export: "createBatchConfirmation", description: "A confirmation store over a key-value store: save (gives the pending id), load, discard.", input: obj(), code: [code("config", "store, and optionally prefix, newId and a versioned format.")], returns: "BatchConfirmation" }
    ],
    ports: [port("config", void 0, "Where the state is kept (any `{ get, set, delete }`, a memory adapter fits) and, optionally, the versioned format of the stored value.")],
    effects: effects("reversible", ["the pending confirmation record, through the store"]),
    failure: reports("A stored value a given format cannot read completely loads as nothing; without a format the stored value is returned as it is.", []),
    limits: "It keeps the state; the decision, the resume and the decline are the app's.",
    docs: note("Batch confirmation")
  }),
  part({
    id: "parts.loop_notes",
    description: "The wording of the notes put in front of the model during a tool turn (a pre-check conflict, a failed attempt, a message the user sent mid-turn, investigation findings) as a table of headers, and the one rule that lays the items under a header.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["renderLoopNote", "createLoopNoteMessages"], types: ["LoopNoteWording", "LoopNoteTable"] },
    operations: [
      { export: "renderLoopNote", description: "The header, a newline, then the items as bullet lines or as paragraphs.", input: obj({ items: list(str) }, ["items"]), code: [code("wording", "The header and the layout (bullets or paragraphs).", "LoopNoteWording")], output: str },
      { export: "createLoopNoteMessages", description: "The four message builders of a wording table (review, recovery, steering, investigation).", input: obj(), code: [code("table", "The wording of each note.", "LoopNoteTable")], output: obj() }
    ],
    effects: effects("none"),
    failure: reports("No failure of its own.", []),
    limits: "The words are the app's. When a note is shown and how it is recognised are the proposer's (parts.harness_proposer).",
    docs: note("Loop notes")
  }),
  part({
    id: "parts.harness_run_assembly",
    description: "The options of one harness run in one table: the app's model-backed checks by name with the gates that decide which are wired, its switches, the supervisor's decider and question channel (each decision reported as one event), the layer policy and the hook that asks which plan a layer reads, and the hooks it wants told. A switch or check that is off leaves its key present with undefined; the keys come in a fixed order.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["assembleHarnessRunOptions"], types: ["HarnessRunAssemblyPorts", "HookLayer"] },
    operations: [
      { export: "assembleHarnessRunOptions", description: "The harness run options from the app's checks, gates, switches, supervisor and hooks.", input: obj(), code: [code("ports", "The app's table.", "HarnessRunAssemblyPorts")], output: obj() }
    ],
    effects: effects("none"),
    failure: reports("No failure of its own.", []),
    limits: "What each check asks the model, the flags and plans behind the gates and the event shape are the app's.",
    docs: note("Harness run assembly")
  }),
  part({
    id: "parts.tool_step_wiring",
    description: "What a tool step reports while it runs: the step line before a call and a second line when the gate refused it, a trace and debug-log entry per call (the result cut at a limit), the call kept as a source, the outcome folded into the turn's live state; and the chat options for a backend that runs its own tool loop (its steps shown live, the gate before each read-only call, the calls answered on this side, each result reported back, a missing file a negative outcome rather than a fault).",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["createToolStepWiring", "createBackendToolOptions"], types: ["ToolStepWiring", "ToolStepWiringPorts", "ReportedToolStep", "ToolCallTrace", "ToolStepDebugEntry", "ServedTools", "BackendToolOptionsPorts", "BackendToolOutcome"] },
    operations: [
      { export: "createToolStepWiring", description: "The step reports and the hooks of the tool loop, from the app's summary, trace, log, source and outcome ports.", input: obj(), code: [code("ports", "The app's ports.", "ToolStepWiringPorts")], output: obj() },
      { export: "createBackendToolOptions", description: "The chat options for a backend with its own tool loop: gate, served tools, result report.", input: obj(), code: [code("ports", "The app's ports.", "BackendToolOptionsPorts")], output: obj() }
    ],
    effects: effects("none"),
    failure: reports("No failure of its own; a failing call is logged to the console and traced as failed.", []),
    limits: "The gate, how a tool runs and what a source is are the app's. Which calls stage for approval is the app's staging step.",
    docs: note("Tool step wiring")
  }),
  part({
    id: "parts.tool_step_summaries",
    description: "One readable line per tool call from a table the app supplies (tool name to summariser), the same on every surface and backend; a tool not in the table reads `Calling <tool>`. A second table says how a line reads once the turn is over. Also strips a tool-server prefix from a qualified tool name.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["createToolStepSummaries", "stripToolServerPrefix"], types: ["ToolStepSummariser", "ToolStepSummaries"] },
    operations: [
      { export: "createToolStepSummaries", description: "The two line functions (under way, settled) over the app's tables.", input: obj(), code: [code("config", "inProgress, optional settled and optional fallback(tool).")], returns: "ToolStepSummaries" },
      { export: "stripToolServerPrefix", description: "The bare tool name of a qualified one (`mcp__<server>__<tool>`); an unqualified name unchanged.", input: obj({ name: str, prefix: str, separator: str }, ["name"]), code: [], output: str }
    ],
    effects: effects("none"),
    failure: reports("No failure of its own.", []),
    limits: "The words of each line are the app's table.",
    docs: note("Tool step summaries")
  }),
  part({
    id: "parts.chat_staged_actions",
    description: "Actions a model proposes (write a file, run a command, send an email, undo) kept as files in Chat's record format until the person says yes in the conversation, then applied by id through the shared approve: stage, load, discard, sweep the abandoned (older than 24 hours), and apply, which leaves the record in place when the work throws and refuses an unknown id, another kind, an overlapping apply or a payload edited since staging. New records are version 1 bytes or the version 2 superset while the app's switch says so; both are always read.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["createChatStagedActions", "PENDING_ACTION_MAX_AGE_MS"], types: ["StagedActionPayload", "StagedActionRecord", "ChatStagedActions", "ChatStagedActionsOptions"] },
    operations: [
      { export: "createChatStagedActions", description: "The staged-action store from its options.", input: obj({}), code: [optional("options", "Folder name, the version 2 switch, the age cap, id and clock.", "ChatStagedActionsOptions")], returns: "ChatStagedActions" },
      { export: "createChatStagedActions", method: "stage", description: "Stage an action; returns its id.", input: obj({ workspaceRoot: str, payload: anything }, ["workspaceRoot", "payload"]), code: [code("backend", "Files.", "FsBackend")], output: obj({ id: str }, ["id"]) },
      { export: "createChatStagedActions", method: "apply", description: "Approve by id and carry the record out with the given function.", input: obj({ workspaceRoot: str, id: str }, ["workspaceRoot", "id"]), code: [code("backend", "Files.", "FsBackend"), code("run", "Carries the merged record out.")], output: anything }
    ],
    ports: [port("backend", "FsBackend", "Where the records live.", { nodePort: "files" })],
    modelCalls: "0",
    effects: effects("reversible", ["files under the workspace's pending-actions folder"]),
    failure: closed("Throws on an unsafe id, an unknown id, a record of another kind, an overlapping apply or an edited payload; what the apply function throws reaches the caller and the record stays.", ["Error"]),
    limits: "What a record does is the app's function. The claim is in this process only: two processes can both claim a record.",
    docs: note("Chat staged actions")
  }),
  part({
    id: "parts.chat_staged_apply",
    description: "Carries out one staged action after a yes: a write (path checked again, what was there recorded for undo, then written), a command (cwd checked, workspace snapshots before and after, an undo entry from the difference), an undo (restore and remove; never itself logged) and an email (the outgoing-text check repeated, then the injected transport). A failure to record the undo entry after the action landed is logged and never fails the action, so a second approval cannot repeat it.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["applyStagedRecord"], types: ["StagedApplyResult", "StagedApplyOptions", "StagedApplyPorts"] },
    operations: [
      { export: "applyStagedRecord", description: "Apply one staged record; gives the record with what the action produced.", input: obj({ workspaceRoot: str, id: str, record: anything }, ["workspaceRoot", "id", "record"]), code: [code("ports", "The undo log, the outgoing-text check and where failures are logged.", "StagedApplyPorts"), code("backend", "Files.", "FsBackend"), optional("options", "The command runner and the mail transport.", "StagedApplyOptions")], output: anything }
    ],
    ports: [port("ports", "StagedApplyPorts", "The undo log and the outgoing-text check: the app's."), port("backend", "FsBackend", "The workspace files.", { nodePort: "files" })],
    modelCalls: "0",
    effects: effects("irreversible", ["workspace files", "the undo log", "the command run and the email sent through the injected ports"]),
    failure: closed("Throws on a path outside the workspace, a missing runner or transport, a malformed record, a failed outgoing-text check, or what the runner or transport throws.", ["Error", "PathOutsideWorkspaceError"]),
    limits: "Running a command and delivering mail are the injected ports; the part has no Node import.",
    docs: note("Chat staged apply")
  }),
  part({
    id: "parts.chat_undo_log",
    description: "The undo log of an app that applies writes and commands after a yes: one flat entry per applied action in Chat's `.undo-log` shape (newest 20 kept across kinds), what a write target holds before it is overwritten (a binary file is not undoable), the entry of a command from its before and after workspace snapshots (only a truncated walk makes it not undoable), and the revert plan of an entry.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["createChatUndoLog", "undoWorkspaceDiff", "UNDO_LOG_MAX_ENTRIES"], types: ["UndoLogEntry", "SnapshotBeforeWriteResult", "UndoWorkspaceDiff", "ChatUndoLog", "ChatUndoLogOptions"] },
    operations: [
      { export: "createChatUndoLog", description: "The log from its options.", input: obj({}), code: [optional("options", "Folder name, cap, the version 2 switch, id and clock.", "ChatUndoLogOptions")], returns: "ChatUndoLog" },
      { export: "createChatUndoLog", method: "list", description: "The entries, newest first; a corrupt one is skipped.", input: obj({ workspaceRoot: str }, ["workspaceRoot"]), code: [code("backend", "Files.", "FsBackend")], output: list(obj()) },
      { export: "undoWorkspaceDiff", description: "What changed between two snapshots, as an undo entry stores it.", input: obj({ before: anything, after: anything }, ["before", "after"]), code: [], output: anything }
    ],
    ports: [port("backend", "FsBackend", "Where the entries live.", { nodePort: "files" })],
    modelCalls: "0",
    effects: effects("reversible", ["files under the workspace's undo-log folder"]),
    failure: closed("Throws on an unsafe entry id and on a read error other than a missing file; a corrupt stored entry is skipped.", ["Error"]),
    limits: 'Entries hold no after-state, so there is no "changed since" check; the shared change log has one.',
    docs: note("Chat undo log")
  }),
  part({
    id: "parts.chat_action_tools",
    description: "The executors of a workspace assistant's tools: read_file, list_directory, write_file (only staged; the file's final newline is kept), run_shell_command (cwd resolved and checked; only staged) and send_email (arguments checked; only staged). Every check runs on the call's own concrete arguments, whatever the person's message said. A read that finds nothing is a typed not-found answer, not a tool fault.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["executeFileTool", "executeShellTool", "executeEmailTool", "readCurrentFileContent", "resolveAndVerify", "ToolNotFoundError"], types: ["WorkspaceToolsContext", "StageAction", "FileToolResult", "ShellToolResult", "EmailToolResult", "EmailToolPorts"] },
    operations: [
      { export: "executeFileTool", description: "Run one of the three file tools by name.", input: obj({ toolName: str, input: obj() }, ["toolName", "input"]), code: [code("ctx", "The files and the workspace root.", "WorkspaceToolsContext"), code("stage", "Stages an action for approval.", "StageAction")], output: anything },
      { export: "executeShellTool", description: "Stage a command after checking its working folder.", input: obj({ toolName: str, input: obj() }, ["toolName", "input"]), code: [code("ctx", "The files and the workspace root.", "WorkspaceToolsContext"), code("stage", "Stages an action for approval.", "StageAction")], output: anything },
      { export: "executeEmailTool", description: "Stage an email after checking its arguments.", input: obj({ toolName: str, input: obj() }, ["toolName", "input"]), code: [code("ctx", "The files and the workspace root.", "WorkspaceToolsContext"), code("stage", "Stages an action for approval.", "StageAction"), code("ports", "The error class, the address check and the outgoing-text check.", "EmailToolPorts")], output: anything }
    ],
    ports: [port("ctx", "WorkspaceToolsContext", "The workspace files.", { nodePort: "files" })],
    modelCalls: "0",
    effects: effects("reversible", ["reads workspace files; writes nothing but the staged record through `stage`"]),
    failure: closed("Throws on a path outside the workspace, a bad argument, an unknown tool name; a missing file is a ToolNotFoundError.", ["Error", "ToolNotFoundError", "PathOutsideWorkspaceError"]),
    limits: "What is staged and how it is applied are the staged-action store and the apply part.",
    docs: note("Chat action tools")
  }),
  part({
    id: "parts.shell_output_reply",
    description: "A command's output as the reply and the transcript carry it: the output is injection-checked as untrusted external content; a request-looking command under a deny-all network allowlist gets the containment note; the boundary tags go into the saved transcript only; and, unless a paused tool loop continues, one synthesis call answers from the output, falling back to the raw output when it fails, is blank or leaks a tool call. Also the conversation history that call sees (the message being answered dropped, the last 20 turns).",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["explainShellOutput", "recentTranscriptHistory", "SYNTHESIS_HISTORY_MESSAGES"], types: ["ShellReplyPorts", "ShellReplyContext"] },
    operations: [
      { export: "explainShellOutput", description: "The reply, the transcript text and the raw result for an applied command.", input: obj({ applied: anything, ctx: anything }, ["applied", "ctx"]), code: [code("ports", "The injection check, the history, the model call, the system prompt and the network predicates.", "ShellReplyPorts")], output: obj({ reply: str, transcriptContent: str, rawResult: str }, ["reply", "transcriptContent", "rawResult"]) },
      { export: "recentTranscriptHistory", description: "The earlier conversation for the synthesis call.", input: obj({ userMessage: str, limit: num }, ["userMessage"]), code: [code("transcript", "The stored messages.")], output: list(obj()) }
    ],
    ports: [port("ports", "ShellReplyPorts", "The app's injection check, history, model call and system prompt.")],
    modelCalls: "0-2",
    effects: effects("none"),
    failure: reports("A failed synthesis call falls back to the raw output; the injection check's own failure is the port's.", []),
    limits: "The synthesis wording of the user turn is fixed; the system prompt is the app's.",
    docs: note("Shell output reply")
  }),
  part({
    id: "parts.tool_server_support",
    description: "Small checks a stdio tool server runs in its own process: whether a recipient looks like an address, a feature switch read from the environment variables a parent hands down (first set wins; `1`, `true`, `on`, `yes` are on, any other value is off). Plain functions with no imports, so the tool-server entry stays light.",
    kind: "code",
    role: "helper",
    implementation: { import: "@buildaharness/runtime/tool-server", exports: ["isLikelyEmailAddress", "switchFromEnv"] },
    operations: [
      { export: "isLikelyEmailAddress", description: "Whether a text looks like an address.", input: obj({ value: str }, ["value"]), code: [], output: bool },
      { export: "switchFromEnv", description: "A switch from the first variable that is set.", input: obj({ env: obj(), names: list(str), whenUnset: bool }, ["env", "names", "whenUnset"]), code: [], output: bool }
    ],
    modelCalls: "0",
    effects: effects("none"),
    failure: reports("No failure of its own.", []),
    limits: "The names of the variables are the app's.",
    docs: note("Tool server support")
  })
];
const usage = obj({ inputTokens: num, outputTokens: num, costUsd: num, cachedInputTokens: num }, ["inputTokens", "outputTokens"]);
const turnParts = [
  part({
    id: "parts.intent_classifier",
    description: "Reads what a user message asks for with one model call whose answer has many fields. The app gives the prompt, the answer schema, how its fields are read and the safe answer; the part makes the call and, when anything goes wrong (the call, the reply, the shape), gives the safe answer, which names the risk as unknown and asks for approval, never one that looks safe. It also holds the risk vocabulary (an unknown risk counts as high for a task graph) and the readers every such classifier needs: index lists, enums, trimmed strings, and a task list made safe for a task graph. A design can also declare the other judgements of the answer as data (flags, choices, string lists, index lists, a name from a list, a task list, each with the conditions under which it counts) and the notes that tell the classifier what the session already holds (a plan is active, constraints in force, keys of stored facts); the part builds the schema, reads the answer by one set of rules and gives the careful answer on failure.",
    kind: "code",
    role: "step",
    implementation: { import: RUNTIME, exports: ["classifyIntent", "failSafeRisk", "buildIntentPrompt", "toTaskRiskLevel", "readIndexList", "readTrimmedStrings", "readOneOf", "hasDependencyCycle", "sanitizeTaskDependencies", "judgementSchema", "failSafeJudgements", "readJudgements", "intentContextCounts", "renderIntentContext", "buildIntentPromptFromNotes", "mergeStandingConstraints", "applyConstraintJudgements", "MAX_STANDING_CONSTRAINTS"], types: ["IntentRequest", "IntentRiskLevel", "TaskRiskLevel", "JudgementSpec", "JudgementWhen", "JudgementContext", "IntentContextNote", "IntentContextState"] },
    operations: [
      { export: "classifyIntent", description: "One model call: the classification, or the safe answer.", input: obj({ message: str, model: str }, ["message"]), code: [code("client", "The model.", "ILLMClient"), code("system", "The prompt, or a function that builds it."), code("schema", "The JSON schema of the answer."), code("read", "Turns the parsed answer into the classification; null means not usable."), code("failSafe", "The classification to use when nothing usable came back."), optional("onUsage", "Receives the model usage."), optional("signal", "Aborting throws instead of answering.")] },
      { export: "failSafeRisk", description: "The risk fields of a failed classification: unknown, approval required.", input: obj({ reason: str }, ["reason"]), code: [optional("cause", "The error, added to the reason."), optional("explain", "Words for the error.")], output: obj({ riskLevel: oneOf("UNKNOWN"), riskReason: str, requiresApproval: bool }) },
      { export: "buildIntentPrompt", description: "The system prompt followed by the notes that depend on this message.", input: obj({ system: str, context: str }, ["system", "context"]), code: [], output: str },
      { export: "toTaskRiskLevel", description: "The risk level a task graph knows: unknown becomes high.", input: obj({ riskLevel: oneOf("LOW", "MEDIUM", "HIGH", "UNKNOWN") }, ["riskLevel"]), code: [], output: oneOf("LOW", "MEDIUM", "HIGH") },
      { export: "readIndexList", description: "Each whole number from 1 to max once; anything else dropped.", input: obj({ value: obj(), max: num }, ["value", "max"]), code: [], output: list(num) },
      { export: "readTrimmedStrings", description: "Non-blank strings, trimmed, at most limit.", input: obj({ value: obj(), limit: num }, ["value", "limit"]), code: [], output: list(str) },
      { export: "readOneOf", description: "The value when it is one of the allowed ones, else the fallback.", input: obj({ value: str, fallback: str }, ["value", "fallback"]), code: [code("allowed", "The allowed values.")], output: str },
      { export: "hasDependencyCycle", description: "Whether following dependencies from some task comes back to it.", input: obj({ tasks: list(obj({ id: str, depends_on: list(str) })) }, ["tasks"]), code: [], output: bool },
      { export: "sanitizeTaskDependencies", description: "A model task list made safe for a task graph: first of a repeated id, no dangling or self dependency, listed order on a cycle.", input: obj({ tasks: list(obj({ id: str, depends_on: list(str) })) }, ["tasks"]), code: [], output: list(obj({ id: str, depends_on: list(str) })) }
    ],
    ports: [port("client", "ILLMClient", "The model; its callChatStructured gets the schema.")],
    modelCalls: "1",
    effects: effects("none"),
    failure: reports("Never throws for a model or reading failure: the app's safe answer is returned. A stop (an aborted signal) throws TurnAbortedError.", [], ["TurnAbortedError"]),
    limits: "The prompt, the fields, what a failed classification looks like beyond its risk, and what each field means to the app are the app's. A stalled call is retried by the client's own policy, not here. Exports to a framework do not carry it yet (support is missing).",
    docs: note("Intent classifier")
  }),
  part({
    id: "parts.reply_audit",
    description: "Checks a finished reply against what the system recorded: it claims only recorded work, does not promise work not done, states no outside facts it did not read, matches the command output it quotes, does not deny recorded work, does not think aloud, and answers the message. Two model calls at once and a third on a disagreement, a category stands on two votes, and a failed check never flags a reply. Words the user notice and the one automatic retry. It refuses to run without the record of applied actions. The action-record format (the block the system appends to a stored reply, and its removal from model text) comes with it.",
    kind: "code",
    role: "step",
    implementation: { import: RUNTIME, exports: ["auditReply", "replyAuditNotice", "auditRetryNudge", "createActionRecordFormat", "ReplyAuditError", "CLEAN_AUDIT", "NON_ANSWER_CHECK_MAX_CHARS", "AUDIT_NUDGE_PREFIX", "sourceTarget", "describeSourcesRead"], types: ["ReplyAudit", "ReplyAuditInput", "ReplyAuditPrompts", "ActionRecordFormat"] },
    operations: [
      { export: "auditReply", description: "The audit of one reply.", input: obj({ input: obj({ userMessage: str, reply: str, actions: list(str), sourcesRead: list(str), lookupUnavailable: bool }, ["userMessage", "reply", "actions", "sourcesRead", "lookupUnavailable"]) }, ["input"]), code: [code("llmClient", "The model.", "ILLMClient"), code("prompts", "The app's two prompts: audit and responds.", "ReplyAuditPrompts"), optional("options", "model, onUsage, checkNonAnswer.")], returns: "ReplyAudit", output: obj({ claimsUnrecordedWork: bool, promisesWorkNotDone: bool, unverifiedOutsideFacts: bool, contradictsCommandOutput: bool, contradictsRecordedWork: bool, leaksSelfCorrection: bool, nonAnswer: bool }) },
      { export: "replyAuditNotice", description: "The user-facing lines for what the audit found; nothing when it found nothing.", input: obj({ audit: obj(), actions: list(str) }, ["audit", "actions"]), code: [], output: str },
      { export: "auditRetryNudge", description: "The message for the one automatic retry, or nothing when the reply needs none.", input: obj({ audit: obj(), recorded: list(str), userMessage: str }, ["audit", "recorded"]), code: [], output: str },
      { export: "createActionRecordFormat", description: "The write, find and strip functions for the app's action-record marker.", input: obj({ marker: str }, ["marker"]), code: [], returns: "ActionRecordFormat" }
    ],
    ports: [port("llmClient", "ILLMClient", "The model."), port("prompts", "ReplyAuditPrompts", "The two prompts, the app's wording of what a good reply is.")],
    modelCalls: "2-3",
    effects: effects("none"),
    failure: reports("A model or reading failure counts as no vote; fewer than two usable audit answers give a clean audit. Without the `actions` list it throws.", [], ["ReplyAuditError"]),
    limits: "It reports; showing the notice and running the retry turn are the app's. The prompts, the marker and the wording of the notice are fixed by the app's stored format and tests. Exports to a framework do not carry it yet (support is missing).",
    docs: note("Reply audit")
  }),
  part({
    id: "parts.reply_grounding",
    description: "Compares a finished reply with the raw text the tools returned: one bounded model call, never a harness layer. It recomputes any arithmetic itself instead of trusting a figure a source states about itself, treats the tool text as untrusted data, and answers grounded or ungrounded (with one sentence on the discrepancy). With nothing to compare (no raw tool text, an empty reply) or a failed or unreadable call it answers not checked, never a guessed grounded: a check that could not run must not upgrade a reply to verified.",
    kind: "code",
    role: "step",
    implementation: { import: RUNTIME, exports: ["checkReplyGrounding", "GROUNDING_SYSTEM_PROMPT"], types: ["GroundingResult", "GroundingSource", "GroundingVerdict"] },
    operations: [
      { export: "checkReplyGrounding", description: "The check of one reply against what the tools returned.", input: obj({ input: obj({ question: str, reply: str, sources: list(obj({ tool: str, target: str, excerpt: str }, ["tool"])) }, ["question", "reply"]) }, ["input"]), code: [code("llmClient", "The model.", "ILLMClient"), optional("model", "The model id."), optional("onUsage", "Receives the usage of the call.")], returns: "GroundingResult", output: obj({ verdict: str, discrepancy: str }, ["verdict"]) }
    ],
    ports: [port("llmClient", "ILLMClient", "The model.")],
    modelCalls: "0-1",
    effects: effects("none"),
    failure: reports("Nothing to compare, a failed call or an unreadable answer gives not_checked.", [], []),
    limits: "It reports; what a verdict changes (a note, a downgrade of a claim) and whether the check is on are the app's. The prompt is fixed by the app's tests. Exports to a framework do not carry it yet (support is missing).",
    docs: note("Reply grounding")
  }),
  part({
    id: "parts.turn_sequencer",
    description: "The order of one turn as data: a list of stages that run in order, each a function of the turn's working state that lets the next stage run or finishes the turn with its result (the early returns of a long turn function), with the statuses where a stage may stop to wait for a person. The design is checked first (every stage has a function and the reverse, ids are unique). An error goes out unchanged; a turn no stage finishes is an error. Also adds the usage of every model call of a turn, and puts together the system text of a turn from the app's instructions and short blocks that depend on the moment (a heading with one line per item, a block that follows a state, nothing when a block has nothing to say), and folds a long conversation (the oldest messages into one summary, the latest few kept whole, by the app's own summarizer or by a free preview of each).",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["runTurnStages", "checkTurn", "turnPauses", "proceedTurn", "finishTurn", "addUsage", "createUsageAccumulator", "TurnSequencerError", "listBlock", "flagBlock", "composeSystemText", "DEFAULT_COMPACTION", "SUMMARY_HEADER", "compactTranscript", "compactTranscriptSemantic", "messagesAboutToBeCompacted"], types: ["CompactionLimits", "CompactionResult", "TurnDesign", "TurnStageSpec", "TurnStageOutcome", "TurnStageHandlers", "TurnRun", "UsageAccumulator"] },
    operations: [
      { export: "runTurnStages", description: "Run the stages in order until one finishes the turn.", input: obj({ design: obj({ stages: list(obj({ id: str, pauses: list(str) }, ["id"])) }, ["stages"]) }, ["design"]), code: [code("handlers", "The stage functions by stage id.", "TurnStageHandlers"), code("state", "The working state handed from stage to stage.")], output: obj({ result: obj(), stage: str, ran: list(str) }), returns: "TurnRun" },
      { export: "checkTurn", description: "What is wrong with a design and its functions.", input: obj({ design: obj() }, ["design"]), code: [code("handlers", "The stage functions.")], output: list(str) },
      { export: "turnPauses", description: "The statuses at which a turn may stop to wait.", input: obj({ design: obj() }, ["design"]), code: [], output: list(str) },
      { export: "proceedTurn", description: "A stage's answer: go on to the next stage.", input: obj(), code: [] },
      { export: "finishTurn", description: "A stage's answer: finish the turn with this result.", input: obj(), code: [code("result", "The turn's result.")] },
      { export: "addUsage", description: "A usage total plus one call's usage.", input: obj({ usage }, ["usage"]), code: [optional("base", "The total so far.")], output: usage },
      { export: "createUsageAccumulator", description: "A running usage total for one turn.", input: obj(), code: [optional("initial", "The starting total.")], returns: "UsageAccumulator" }
    ],
    effects: effects("none"),
    failure: reports("A design that does not match its functions, or a turn no stage finishes, throws TurnSequencerError before or after the stages; an error of a stage is rethrown unchanged.", [], ["TurnSequencerError"]),
    limits: "The stages and their working state are the app's; the part runs them in order and does nothing else (no tracing, no abort check between stages, no retry). Clean-up that must run on an error belongs inside the stage. Exports to a framework do not carry it (support is missing).",
    docs: note("Turn sequencer")
  }),
  part({
    id: "parts.turn_guard",
    description: `What surrounds one turn, whatever the turn does inside. Before the turn: the spend ceiling is asked, except for a turn that only continues one that already passed (a resume after an approval, a correction of a reply already given), and a refusal is a result with its reason, no model call made. Around the turn: a stop that ends it at once (the work is raced against the signal, a stopped turn's later model calls are refused by a gate that stays armed until its work ends, and the next turn waits for that work for a grace period before arming the gate again). After the turn: a bounded correction retry (a budget of tries, which findings earn one, and an attempt that may not replace what was already delivered: a throw or an unfinished result is reported and swallowed). Also adds up the usage of every call of a turn. Before the turn runs, the gate on a message: an unknown or high risk, or a request for several reminders at once, waits for a person; "don't ask again" covers only that exact message at that risk and is kept in memory only; an unclear request is asked about first (one bounded model call that fails open).`,
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["admitTurn", "TurnGuard", "createTurnGuard", "createRetryBudget", "mayRetry", "attemptCorrection", "sumUsage", "STOPPED_TURN_GRACE_MS", "evaluateMessageGate", "canRememberApproval", "scopeOfMessage", "ApprovalMemory", "checkAmbiguity", "AMBIGUITY_CONTEXT_TURNS", "classifyTurnEntry", "appendNotice", "cacheNote", "replyLogLine", "foldUsage"], types: ["MessageGateDecision", "ApprovalScope", "AmbiguityCheck", "TurnAdmission", "TurnGuardHandlers", "StartTurnWork", "RetryBudget", "CorrectionHooks", "TurnEntryFields", "TurnEntry"] },
    operations: [
      { export: "admitTurn", description: "Whether a turn may start: an exempt turn always may; otherwise the check decides.", input: obj({ exempt: bool }, ["exempt"]), code: [code("check", "The ceiling check: resolves to { allowed, reason }.")], output: obj({ allowed: bool, reason: str }, ["allowed"]), returns: "TurnAdmission" },
      { export: "createTurnGuard", description: "A guard for one app's turns (one at a time). `run(signal, body, { onStopped, onError })` runs the body with a function that starts the turn's work; its `gate` is handed to the model client wrapper.", input: obj({ graceMs: num }), code: [], returns: "TurnGuard" },
      { export: "createRetryBudget", description: "The tries left for correcting one message's reply: reset, remaining, take.", input: obj({ max: num, initial: num }, ["max"]), code: [], returns: "RetryBudget" },
      { export: "mayRetry", description: "Whether a finding earns a correction try: a first reply for any finding, a correction only when the finding asks for another try, never past the budget.", input: obj({ isCorrection: bool, retryAgain: bool, remaining: num }, ["isCorrection", "retryAgain", "remaining"]), code: [], output: bool },
      { export: "attemptCorrection", description: "One correction attempt that may not replace what was delivered: the accepted result, or nothing (a throw or an unaccepted result goes to the hooks).", input: obj({}), code: [code("attempt", "Runs the correction."), code("accept", "Whether a result is a finished correction."), code("hooks", "onThrew and onUnfinished.", "CorrectionHooks")] },
      { export: "sumUsage", description: "Usage records added together; nothing when none carried any.", input: obj({ parts: list(obj()) }, ["parts"]), code: [], output: obj({ inputTokens: num, outputTokens: num, costUsd: num, cachedInputTokens: num }) },
      { export: "classifyTurnEntry", description: "What kind of entry a call into a turn is, from its own fields: a gate retry (the same message run again after a message-level approval), a new message (not logged or counted before), and whether it starts a fresh message for the correction budget.", input: obj({ pendingActionId: str, pendingClarificationId: str, planApprovalId: str, approved: bool, auditRetry: bool }), code: [], output: obj({ isGateRetry: bool, isNewMessage: bool, startsMessage: bool }, ["isGateRetry", "isNewMessage", "startsMessage"]), returns: "TurnEntry" },
      { export: "appendNotice", description: "A notice added to one already there, on a separate line, or just the new one.", input: obj({ existing: str, notice: str }, ["notice"]), code: [], output: str },
      { export: "cacheNote", description: "The note on a log line that shows whether the backend reports prompt-cache hits; empty until a call reports cached tokens.", input: obj({ usage: obj() }), code: [], output: str },
      { export: "replyLogLine", description: "The log line of a delivered turn: status, risk, cache note, text.", input: obj({ status: str, riskLevel: str, usage: obj(), text: str }, ["status", "text"]), code: [], output: str },
      { export: "foldUsage", description: "The usage of extra calls added to a turn's own usage; absent stays absent until some call reports.", input: obj({ base: obj(), extra: list(obj()) }, ["extra"]), code: [], output: obj({ inputTokens: num, outputTokens: num, costUsd: num, cachedInputTokens: num }) }
    ],
    effects: effects("none"),
    failure: reports("A stop ends the turn with the app's stopped result; any other error of the turn is reported to the app's hook and rethrown unchanged. A failed correction never replaces the delivered answer.", [], ["TurnAbortedError"]),
    limits: "The ceiling's figures, what the turn does, what a correction says, which findings ask for another try, and what is logged or traced for a stop or an error are the app's; the part orders the waiting, racing and counting only. One turn at a time per guard. Exports to a framework do not carry it (support is missing).",
    docs: note("Turn guard")
  }),
  part({
    id: "parts.turn_ports",
    description: "The three ports a turn's stages talk to, and the stage logic that needs only them. PlanPort (load, save, create a draft, abandon), GoalPort (load, empty, save) and SessionPort (append a message, plan-mode state, the rules the user stated for the session). Four helpers: choose the active goal thread and save the tree only when the choice switched; apply the rules a message lifts and states (lifted first so a rule restated in the same message survives; only the lasting ones are kept, all when the classifier did not say which) and return the rules in force; route a message to plan drafting while drafting is the exclusive mode; enter plan drafting on a plan-shaped message when plan mode is on and no plan is active. A helper returns the turn's result, or nothing when the ordinary pipeline carries on.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["selectGoalScope", "applyStandingConstraints", "routeActivePlanMode", "routePlanAutoEntry"], types: ["PlanPort", "GoalPort", "SessionPort", "SessionMessage", "ConstraintClassification", "DraftingAnswer"] },
    operations: [
      { export: "selectGoalScope", description: "The active goal thread of a session; the tree is saved only when the selection switched.", input: obj({ sessionId: str }, ["sessionId"]), code: [code("goals", "The goal tree store.", "GoalPort"), code("select", "The app's scheduler pass.")], output: str },
      { export: "applyStandingConstraints", description: "Records what a message lifts and states and returns the rules now in force.", input: obj({ sessionId: str, classification: obj({ statedConstraints: list(str), lastingConstraints: list(num), liftedConstraints: list(num) }) }, ["sessionId", "classification"]), code: [code("session", "The session state.", "SessionPort")], output: list(str) },
      { export: "routeActivePlanMode", description: "The plan-mode stage: the drafting call takes every message while drafting is exclusive.", input: obj({ sessionId: str, threadId: str }, ["sessionId"]), code: [code("params", "session and the drafting call.")] },
      { export: "routePlanAutoEntry", description: "The plan-gate stage: enter drafting on a plan-shaped message.", input: obj({ enabled: bool, planActive: bool, planShaped: bool, sessionId: str, threadId: str }, ["enabled", "planActive", "planShaped", "sessionId"]), code: [code("params", "session, the trace hook and the drafting call.")] }
    ],
    ports: [port("goals", "GoalPort", "The session's goal tree."), port("session", "SessionPort", "The conversation and per-session state.")],
    modelCalls: "0",
    effects: effects("reversible", ["the goal tree and the standing rules, through the ports"]),
    failure: reports("A failing port call propagates to the app's turn guard; nothing is swallowed here.", [], []),
    limits: "The adapters over the app's stores, the order of its stages and what each result looks like are the app's. Exports to a framework do not carry it (support is missing).",
    docs: note("Turn ports")
  }),
  part({
    id: "parts.plan_drafting_loop",
    description: "Plan mode's drafting loop over ports. Each message revises the running draft with one model call (a seed applies only to a fresh draft; a from-scratch draft can be grounded in real repo state); a draft that is ready is verified (a dependency-graph problem is reported and nothing is staged; a failed review gives no notes) and handed to the approval step; a question the model cannot settle is staged under `plan-ask-pending:<id>` and `plan-ask-session:<session>` and its answer, if it fits, becomes the next draft message (another session cannot answer it; a bad answer keeps it staged); a cancel phrase abandons a drafting or awaiting-approval plan, drops a staged question and leaves plan mode; a plan awaiting approval is not drafting input. A fresh seeded draft whose first call fails leaves plan mode and falls through to the ordinary pipeline.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["createPlanDraftingLoop"], types: ["PlanDraftingPorts", "PlanDraftingLoop", "PlanDraftResults", "PlanDraftTexts", "PlanDraftSeed", "AskStageStore", "DraftablePlan", "DraftPlanStatus", "DraftOutcome"] },
    operations: [
      { export: "createPlanDraftingLoop", description: "The loop: draftTurn, isPendingAsk and resolvePendingAsk.", input: obj(), code: [code("ports", "The plan, session and question stores, the model calls, the result builders and the words.", "PlanDraftingPorts")], returns: "PlanDraftingLoop" }
    ],
    ports: [port("ports", "PlanDraftingPorts", "PlanPort, SessionPort, the question store, result builders, words, and the draft, verify, ground and approval calls.")],
    modelCalls: "1 per revision, plus the review when a draft is ready",
    effects: effects("reversible", ["the plan record, `plan-ask-pending:<id>` and `plan-ask-session:<session>`, through the ports"]),
    failure: reports("A draft call that gives nothing usable asks the user to rephrase (or falls through on a fresh seeded entry); a failed review gives no notes; port failures propagate.", [], []),
    limits: "The result shapes and wording, the cancel phrase, template seeds, the prompts and the approval step are the app's. Exports to a framework do not carry it (support is missing).",
    docs: note("Plan drafting loop")
  }),
  part({
    id: "parts.reply_audit_stage",
    description: "The reply-audit-and-retry step of a turn, over ports. It audits the delivered reply, appends the audit notice to the result, and when the finding earns it runs one automatic correction turn under a bounded retry budget: a first reply may be corrected for any finding, the reply to a correction only when it is itself an announcement or a non-answer, nothing once the budget is used. A model that wrote a forged action record into a turn that recorded no action counts as claiming unrecorded work. The flagged turn and its audit are billed before the retry runs. A correction that throws or comes back unfinished never replaces the delivered reply: the notice is added and the flagged reply stands. It answers retried, kept or continue.",
    kind: "code",
    role: "step",
    implementation: { import: RUNTIME, exports: ["runReplyAuditStage"], types: ["AuditStageResult", "ReplyAuditStagePorts", "ReplyAuditStageOutcome"] },
    operations: [
      { export: "runReplyAuditStage", description: "The audit and the one bounded correction of one delivered reply.", input: obj({ result: obj({ status: str, reply: str }, ["status"]) }, ["result"]), code: [code("ports", "The app's recorded actions, audit call, retry budget, correction turn, spend, log and stream marker.", "ReplyAuditStagePorts")], returns: "ReplyAuditStageOutcome", output: obj({ kind: str }, ["kind"]) }
    ],
    ports: [port("ports", "ReplyAuditStagePorts", "What the app owns: recorded actions, the audit call, the retry budget, the correction turn, spend, log and stream marker.")],
    modelCalls: "2-3 per audit, plus the correction turn",
    effects: effects("none"),
    failure: reports("A throwing or unfinished correction is reported through the note port and the flagged reply stands; the audit never throws for a model failure.", [], []),
    limits: "What was recorded, the audit prompts, how a correction turn runs, the log wording around it and closing the turn are the app's. Exports to a framework do not carry it (support is missing).",
    docs: note("Reply audit stage")
  }),
  part({
    id: "parts.transcript_index",
    description: "A conversation that can be searched, and a summary of its older part. Every message added to `transcript:<session>` is also written as its own record `transcript-msg:<session>:<n>` (n from a persisted per-session counter, so a fold that shortens the transcript never makes a new index collide with an old one); a failed index write is reported and never loses the message. Search scores every key of the store once and keeps the message entries, across all sessions, so a small number of results is cut after the ranking. A backfill indexes conversations kept before the index existed, once per store. The summariser is the port a fold calls (`older messages -> text or null`) with one model-written implementation: one bounded call that is given the older messages as JSON (each long message shortened in the middle), keeps what a later question could depend on, and answers null on any failure so the fold cuts each message to a preview instead.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["appendIndexedMessage", "searchIndexedMessages", "backfillMessageIndex", "transcriptKey", "transcriptMessageKey", "transcriptCountKey", "TRANSCRIPT_MESSAGE_PREFIX", "TRANSCRIPT_PREFIX", "MESSAGE_INDEX_BACKFILL_VERSION", "MESSAGE_INDEX_BACKFILL_VERSION_KEY", "summarizeOlderMessages", "createSemanticSummarizer", "shortenMiddle", "SUMMARY_SYSTEM_PROMPT", "SUMMARY_SCHEMA"], types: ["IndexedMessage", "TranscriptHit", "TranscriptIndexOptions", "Summarizer", "SummarizerOptions"] },
    operations: [
      { export: "appendIndexedMessage", description: "Add a message to the conversation and index it.", input: obj({ sessionId: str, message: obj({ role: str, content: str }, ["role", "content"]) }, ["sessionId", "message"]), code: [code("memory", "The store.")] },
      { export: "searchIndexedMessages", description: "Ranked search over the indexed messages of every session.", input: obj({ query: str, topK: num }, ["query"]), code: [code("memory", "The store.")], output: list(obj({ sessionId: str, role: str, content: str, at: str, score: num })) },
      { export: "backfillMessageIndex", description: "Index the conversations kept before the index existed (once per store).", input: obj(), code: [code("memory", "The store.")] },
      { export: "summarizeOlderMessages", description: "One bounded model call that condenses the older messages of a long conversation; null on any failure.", input: obj({ older: list(obj({ role: str, content: str })) }, ["older"]), code: [code("llm", "The model.")], output: str },
      { export: "createSemanticSummarizer", description: "The summariser as the port a fold takes.", input: obj(), code: [code("llm", "The model.")], returns: "Summarizer" }
    ],
    ports: [port("memory", "MemoryAdapter", "Where the conversation and its index are kept."), port("llm", "ILLMClient", "The model that writes a summary.")],
    modelCalls: "0-1",
    effects: effects("reversible", ["`transcript:<session>`, `transcript-msg:<session>:<n>`, `transcript-msg-count:<session>` and `message-index-backfill-version`, through the store"]),
    failure: reports("An index write that fails is reported to the app's hook and swallowed; a search or backfill that fails gives no results or does nothing; a summary that cannot be written is null.", [], []),
    limits: "The key layout is fixed (the app's stored data uses it). Which messages are older, when to fold, the wording of the summary heading, and whether a message is stored at all (an automatic nudge is not a user turn) are the app's or the fold's. Search is the store's own scoring. Exports to a framework do not carry it (support is missing).",
    docs: note("Transcript index")
  }),
  part({
    id: "parts.session_store",
    description: "The bookkeeping of a conversation besides its model calls, kept in the memory store under keys by session id (Aielia's layout): the transcript (every message also gets its search entry; a steering note the person sent mid-turn is held and written just before the next assistant message; a message the app names, such as an automatic retry nudge, is not stored; a refused request is written as a settled pair), a fold before a turn (the older messages are told to a flush first; a failing flush never blocks), the rules the person set for the rest of the session (record, lift by position, apply the classifier's judgement), notices already shown (once per session, kept across a restart; a content-free generic notice is held back once any was shown), the session spend against a ceiling (always recorded, serialised so two writers do not drop each other's cost, checked only when a ceiling is set), plan drafting as the exclusive mode of a session or thread, the last-exchange undo, and the leftovers of a run that died (the checkpoint, how many resumes failed, whether any session is still worth resuming). Ending a conversation is two halves around the app's own records.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["SessionStore", "createSessionStore", "planModeKey", "standingConstraintsKey", "notifiedNoticesKey", "spendKey", "indexMessage"], types: ["PlanModeState", "CheckpointLookup", "SessionStoreOptions"] },
    operations: [
      { export: "createSessionStore", description: "The store of one app's sessions, built over the memory store with the app's hooks; its methods append a message (appendMessage), read and fold the transcript (loadAndFoldTranscript), record and lift standing rules, show a notice once (firstUnseenNotice), record and check spend (recordSpend, checkSpendForTurn), enter and exit plan mode, undo the last exchange and report or clear a left-behind checkpoint (getCheckpointStatus, clearCheckpoint).", input: obj(), code: [code("memory", "The store."), optional("options", "The app's hooks: model, spend ceiling and its wording, which user messages are not stored, how an assistant message is stored, the fold, the error report, the checkpoint lookup.", "SessionStoreOptions")], returns: "SessionStore" },
      { export: "planModeKey", description: "The key of the plan-mode record of a session or a thread.", input: obj({ sessionId: str, threadId: str }, ["sessionId"]), code: [], output: str }
    ],
    ports: [port("memory", "MemoryAdapter", "Where all of it is kept.")],
    modelCalls: "0",
    effects: effects("reversible", ["`transcript:<session>`, `transcript-msg:<session>:<n>`, `standing-constraints:<session>`, `notified-contradictions:<session>`, `spend:<session>`, `plan-mode:<session>`, `resume-attempts:<session>`, through the store"]),
    failure: reports("An index write that fails goes to the app's hook and is swallowed; a flush that throws never blocks a fold; a store that fails to read or write throws as the store does.", [], []),
    limits: "The key layout is fixed (the app's stored data uses it). What a stored assistant message looks like, which messages are not stored, how a transcript is folded, the wording of a reached ceiling, and the app's own per-session records (facts, plans, goal tree, staged files, undo log) are the app's. Exports to a framework do not carry it (support is missing).",
    docs: note("Session store")
  }),
  part({
    id: "parts.execution_mode",
    description: "The mode a turn runs at, named and decided from four facts: a plan cancel handled in place (PLAN), a batch research list (RESEARCH), an approval gate (CONSEQUENTIAL), a trivial turn (FAST), anything else (TOOL), in that order. Each mode has a one-line statement of what it guarantees. A tracing form also reports the mode.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["EXECUTION_MODE_GUARANTEES", "classifyExecutionMode", "classifyAndTraceExecutionMode"], types: ["ExecutionMode", "ExecutionModeInput"] },
    operations: [
      { export: "classifyExecutionMode", description: "The mode for a turn's facts.", input: obj(), code: [] }
    ],
    modelCalls: "0",
    effects: effects("none"),
    failure: reports("Nothing is swallowed here: an error of a port goes out unchanged, except where the description says a failure gives a safe answer.", [], []),
    limits: "Pure; what each fact means to the app (what counts as trivial, when approval is needed) is the app's. Exports to a framework do not carry it (support is missing).",
    docs: note("Execution mode")
  }),
  part({
    id: "parts.layer_policy",
    description: "Routes the harness's optional layers through its layer policy: the five semantic escalations, the opt-in layers and the model's injection check. An explicit environment value for a layer always wins, then the policy's decision (adaptive mode only), then the default (on). A plan only restricts: it never switches a layer on, and the injection check can be skipped only on a proof that no untrusted content or no tool-capable next step exists. Any error gives the static behaviour.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["SEMANTIC_ESCALATIONS", "ESCALATION_ENV", "explicitEnvOverride", "optInLayerEnabled", "turnPolicyBudget", "resolveEscalationPlan", "resolveOptInPlanFrom", "escalationEnabled", "escalationHookWired", "harnessGatePolicy", "injectionDetectionEnabled", "decisionNote"], types: ["SemanticEscalation", "EscalationPlan"] },
    operations: [
      { export: "resolveEscalationPlan", description: "The policy that executes for a turn's signals.", input: obj(), code: [] },
      { export: "escalationEnabled", description: "Whether a layer's model form runs this turn.", input: obj(), code: [] }
    ],
    modelCalls: "0",
    effects: effects("none"),
    failure: reports("Nothing is swallowed here: an error of a port goes out unchanged, except where the description says a failure gives a safe answer.", [], []),
    limits: "Which opt-in layers are switched on, the signals read off the app's classification and the names of the environment values are the app's. Exports to a framework do not carry it (support is missing).",
    docs: note("Layer policy")
  }),
  part({
    id: "parts.ask_clarification",
    description: "Staged structured questions, resolved by id. The questions and what is needed to carry on are stored under one id; the answer must validate against exactly the staged questions (none or a bad one leaves the turn waiting, never coerced), is folded into the paused run through a one-shot channel, and the run resumes; a follow-up question raised while resuming is staged the same way. Only the session that staged a batch can resolve it. The answer can instead be handed to the ordinary turn and the paused run dropped.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["AskClarification", "createAskClarification", "OneShotAnswerChannel"], types: ["AskPendingState", "AskPendingStore", "AskHandOff", "AskClarificationPorts"] },
    operations: [
      { export: "createAskClarification", description: "A staging object over the ports: `stageAndRespond` stores the questions and returns the waiting result; `resolvePending` validates the answer, then resumes or hands off.", input: obj(), code: [code("store", "Where staged batches are kept.", "AskPendingStore")] }
    ],
    ports: [port("store", "AskPendingStore", "Where staged batches are kept.")],
    modelCalls: "0",
    effects: effects("reversible", ["`ask-pending:<id>`, through the store"]),
    failure: reports("Nothing is swallowed here: an error of a port goes out unchanged, except where the description says a failure gives a safe answer.", [], []),
    limits: "The classification, plan and fact types kept with a batch, the harness resume and the shape of every result are the app's (ports). Exports to a framework do not carry it (support is missing).",
    docs: note("Ask clarification")
  }),
  part({
    id: "parts.process_plan_templates",
    description: `A process concept (ordered steps with dependencies, risk and success criteria) as the plan template a drafting call is seeded from. The concept is read by its fields, so any app's concept type fits. Each step's criteria are added to its text as "Done when", the concept's tools and strategy hint are dropped.`,
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["conceptToPlanTemplate", "conceptPlanTemplates"], types: ["ProcessConceptLike", "ProcessStepLike", "ProcessPlanTask", "ProcessPlanTemplate", "ProcessConceptSource"] },
    operations: [
      { export: "conceptToPlanTemplate", description: "One concept as a template.", input: obj(), code: [] },
      { export: "conceptPlanTemplates", description: "All concepts of a source, keyed by id.", input: obj(), code: [] }
    ],
    modelCalls: "0",
    effects: effects("none"),
    failure: reports("Nothing is swallowed here: an error of a port goes out unchanged, except where the description says a failure gives a safe answer.", [], []),
    limits: "Whether concept templates are offered at all is the app's flag; the result is not cached here. Exports to a framework do not carry it (support is missing).",
    docs: note("Process plan templates")
  }),
  part({
    id: "parts.turn_stages",
    description: "The stage bodies of a chat turn that need only ports. Classify: a plan cancel or a clarifying question is recorded as an ordinary exchange, an approval waits, each way traces its execution mode. Trivial fast path. Draft: a batch list or a flat tool loop, run to completion or handed to the harness as a proposer (not for a trivial turn), or one streamed answer after optional competing explanations; a loop that stopped becomes the result. Tasks: goal thread, decomposition or the active plan, step descriptions, shared answer. Harness: one run and the result for paused, finished, escalated with questions, escalated, or the tool loop stopping for approval (the cleanup runs last). Notes the harness hands back are collected and drained by a proposer; unconsumed steering goes back to the caller's channel. A tool loop that stopped is approved at once under the skip switch or for the running step of a trust-approved plan, never for a batch confirmation. Resume stages for a staged action, clarification and plan approval. Delivery: sources recorded and stripped, a forged action record removed, the reply logged, an audit that may correct it once, next steps, spend and the closing trace.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["routeInterpretation", "runTrivialStage", "runDraftStage", "TurnNotes", "takeSteeringNotes", "returnUnconsumedSteering", "runTasksStage", "runHarnessStage", "deliverTurnResult", "resolveLoopStop", "runResumeActionStage", "runResumeClarificationStage", "runResumePlanApprovalStage"], types: ["TurnProposerKind", "TurnStageTraceEvent", "TurnPlainStageTraceEvent", "TurnStageLog", "TurnInterpretation", "TurnInterpretationPorts", "TurnClassifyOutcome", "TurnLoopOutcome", "DraftLoopPort", "DraftPlainPort", "DraftStageInputs", "DraftState", "TurnNoteWording", "LiveMessageChannel", "SteeringPort", "TasksStageInputs", "TasksStageResult", "HarnessStageInputs", "DeliverableResult", "DeliveryAuditOutcome", "DeliveryPorts", "LoopStop", "LoopStopPorts"] },
    operations: [
      { export: "runDraftStage", description: "The first draft of a turn.", input: obj(), code: [] },
      { export: "runHarnessStage", description: "One harness run and its result.", input: obj(), code: [] },
      { export: "deliverTurnResult", description: "What happens to a finished result.", input: obj(), code: [] }
    ],
    modelCalls: "0",
    effects: effects("reversible", ["the transcript, goal tree and spend, through the ports"]),
    failure: reports("Nothing is swallowed here: an error of a port goes out unchanged, except where the description says a failure gives a safe answer.", [], []),
    limits: "The tool loop, the harness, the model, the result builders, the wording of notes and what is logged are the app's, reached through ports; the part holds order and conditions only. One turn at a time. Exports to a framework do not carry it (support is missing).",
    docs: note("Turn stages")
  }),
  part({
    id: "parts.turn_entry",
    description: "The start of a chat turn in its fixed order: reset, trace, the bookkeeping of a new message, the log lines, then the spend ceiling check; a turn that only continues one that already passed (a resume by id, the correction of a delivered reply) is not checked again, and a turn over the ceiling is a result of the app with its reason and no model call made. Also the stop signal of a fresh turn (a resume by id is not stopped by the call's signal), the options of the one automatic correction (every resume id cleared) and which results of a correction may replace the reply (finished, or paused for a person).",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["startTurn", "turnSignal", "correctionOptions", "isAcceptedCorrection"], types: ["StartTurnPorts", "StartTurn"] },
    operations: [
      { export: "startTurn", description: "The start of a turn: admitted, or the refusal result.", input: obj({ options: obj() }, ["options"]), code: [code("ports", "The resets, traces, log lines, spend check and refusal result.", "StartTurnPorts")], output: obj({ admitted: bool }, ["admitted"]), returns: "StartTurn" },
      { export: "isAcceptedCorrection", description: "Whether a correction's result replaces the reply.", input: obj({ status: str }, ["status"]), code: [], output: bool }
    ],
    effects: effects("none"),
    failure: reports("An error of a port goes out unchanged.", [], []),
    limits: "The trace events, log lines, the spend figures and the refusal result are the app's, reached through ports. Exports to a framework do not carry it (support is missing).",
    docs: note("Turn start and correction")
  }),
  part({
    id: "parts.turn_entry_stages",
    description: "The stage functions of a turn that decide before anything is read or drafted: the goal scope (only for a call that carries a steering channel), the resume of a staged action (the goal thread is finished once an approved action ended ok), of a staged clarification (one raised while drafting a plan, or an ordinary one whose validated answer may become the turn's message) and of a staged plan approval (a result, or a fall-through to the ordinary turn), plan drafting taking the turn while it is the session's exclusive mode, and the automatic entry into it for a plan-shaped message when the rollout switch is on and no plan is active.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["createEntryStages"], types: ["EntryStageOptions", "EntryStageState", "EntryStagePorts"] },
    operations: [
      { export: "createEntryStages", description: "The six stage functions for the sequencer.", input: obj(), code: [code("ports", "The stores, drafting calls and resumes of the app.", "EntryStagePorts")] }
    ],
    modelCalls: "0",
    effects: effects("reversible", ["the plan, goal tree and transcript, through the ports"]),
    failure: reports("An error of a port goes out unchanged.", [], []),
    limits: "The stores, the drafting calls and the wording are the app's. One turn at a time. Exports to a framework do not carry it (support is missing).",
    docs: note("Turn entry stages")
  }),
  part({
    id: "parts.turn_prepare_stage",
    description: "What a turn gathers before the prompt is built, in a fixed order (the chat-held state of a writing app, the transcript, the facts, the reminders, the recall pointer, whether memory is off), then the system prompt from those blocks by the app's own composition. Also the stage that follows classification: the opt-in layers for the message (handed on first), the rules the user stated or lifted told to the model (this message's included), a message that only asks about the plan answered from its recorded state with the plan kept out of the run, and a stuck plan set aside unless the message carries it on (a plan question takes precedence).",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["runPrepareStage", "runStandingRulesStage"], types: ["PrepareStagePorts", "PrepareStageResult", "StandingRulesPorts", "StandingRulesResult"] },
    operations: [
      { export: "runPrepareStage", description: "The transcript, facts and system prompt of a turn.", input: obj(), code: [code("ports", "The reads and the composition.", "PrepareStagePorts")] },
      { export: "runStandingRulesStage", description: "The text to append to the prompt and the plans kept out of the run.", input: obj(), code: [code("ports", "The classification, the plan and the app's rules.", "StandingRulesPorts")], output: obj({ promptAddition: str }, ["promptAddition"]), returns: "StandingRulesResult" }
    ],
    modelCalls: "0",
    effects: effects("reversible", ["the session's standing rules, through the ports"]),
    failure: reports("An error of a port goes out unchanged.", [], []),
    limits: "Which rules a message states, the wording of every block and the plan record are the app's. Exports to a framework do not carry it (support is missing).",
    docs: note("Turn prepare and standing rules")
  }),
  part({
    id: "parts.loop_pause",
    description: "What a tool loop that stopped becomes, and how a loop resumed after an approval hands a further pause back: a staged action waits for approval, or is applied at once under the skip switch or for the running step of a trust-approved plan (never for a batch confirmation), or the loop gave up and the turn escalates; a pause reached while resuming is read under a high-risk classification and its user message was already recorded.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["createLoopPause"], types: ["LoopPausePorts", "LoopPause", "LiveCallbacks"] },
    operations: [
      { export: "createLoopPause", description: "The pause result builder and the resume options builder.", input: obj(), code: [code("ports", "The approval service, result shapes and log lines of the app.", "LoopPausePorts")], returns: "LoopPause" }
    ],
    modelCalls: "0",
    effects: effects("reversible", ["the transcript and staged actions, through the ports"]),
    failure: reports("An error of a port goes out unchanged.", [], []),
    limits: "The approval service, the result shapes and the log lines are the app's. Exports to a framework do not carry it (support is missing).",
    docs: note("Loop pause")
  }),
  part({
    id: "parts.session_clear_sequence",
    description: "What a session's turns have read (the tool and target, oldest first, the newest entry not repeated, only the newest ones kept, in memory only) for the check of a later reply, and the order in which a conversation ends: forget what it read, write its digest (the digest conversation closes even when that fails), one last awaited review, reset of the review trigger, deletion of the conversation, then a consolidation of what it left behind that is not awaited and whose failure is swallowed. Each switch is read when its step is reached.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["createSourcesReadRecord", "clearSessionSequence"], types: ["ReadSource", "SourcesReadRecord", "SessionClearPorts"] },
    operations: [
      { export: "createSourcesReadRecord", description: "A record of what each session read.", input: obj({ limit: num }), code: [], returns: "SourcesReadRecord" },
      { export: "clearSessionSequence", description: "End a conversation in the fixed order.", input: obj(), code: [code("ports", "The steps and their switches.", "SessionClearPorts")] }
    ],
    modelCalls: "0",
    effects: effects("irreversible", ["the conversation is deleted, through the ports"]),
    failure: reports("An error of a step goes out unchanged (the digest conversation is closed first); the consolidation's failure is swallowed.", [], []),
    limits: "The stores, the digest, the review and the consolidation are the app's. Exports to a framework do not carry it (support is missing).",
    docs: note("Sources read and session clear")
  }),
  part({
    id: "parts.turn_delivery",
    description: "What happens to a finished turn result with the reply audit and its correction wired over the call: the sources it read join the session record, a forged action record is removed, the reply is logged, the audit may correct it once under a bounded budget (the correction runs under the same options marked as a correction, with a marker on the stream, and never replaces the reply unless it finished or paused for the person), next steps are proposed and folded into the usage, the spend is recorded, the post-turn hook runs unless the call resumed something by id, and the turn is closed in the trace. Also the best-effort bigger picture the next-step proposers get (earlier conversation, steps this turn, every goal thread).",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["createTurnDelivery", "readNextStepContext"], types: ["TurnDelivery", "DeliveryCall", "DeliveryOptions", "DeliveryLogKind", "DeliveryAuditInput", "TurnDeliveryPorts", "NextStepContextPorts"] },
    operations: [
      { export: "createTurnDelivery", description: "The function that delivers a finished result for a call.", input: obj(), code: [code("ports", "The sources record, audit, log, next steps, spend and hooks of the app.", "TurnDeliveryPorts")], returns: "TurnDelivery" },
      { export: "readNextStepContext", description: "The bigger picture for the next-step proposers; empty when a read fails.", input: obj({ sessionId: str }, ["sessionId"]), code: [code("ports", "The transcript and goal graph reads.", "NextStepContextPorts")], returns: "NextStepContext" }
    ],
    modelCalls: "0 (the audit and the next-step call are the app's ports)",
    effects: effects("reversible", ["the session's source record, the debug log and the spend, through the ports"]),
    failure: reports("An error of a port goes out unchanged; a correction that throws or does not finish keeps the delivered reply with the audit notice; a failed context read gives an empty picture.", [], []),
    limits: "What the audit reads, the wording of the log line, the next-step call and the post-turn hook are the app's. Exports to a framework do not carry it (support is missing).",
    docs: note("Turn delivery")
  }),
  part({
    id: "parts.harness_stage_ports",
    description: "The inputs of the harness stage of a turn over its reads and ports: what a harness-driven proposer gathered (its sources, its batch budget) is read back after the run, each result builder (paused, finished) is given those reads, the usage so far and the usage sink, the review notice is added only when a note was never drained, an escalation with questions is staged only when asking is on, the tool loop stopping for approval does its first step and then builds its result, and the cleanup runs last in every case.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["harnessStageInputs", "runHarnessStageWithPorts"], types: ["HarnessStageReads", "HarnessBuildBase", "HarnessStagePorts"] },
    operations: [
      { export: "harnessStageInputs", description: "The inputs of the shared harness stage.", input: obj(), code: [code("ports", "The run, builders and stop handling of the app.", "HarnessStagePorts")], returns: "HarnessStageInputs" },
      { export: "runHarnessStageWithPorts", description: "Runs the harness stage over the ports.", input: obj(), code: [code("ports", "The run, builders and stop handling of the app.", "HarnessStagePorts")] }
    ],
    modelCalls: "0",
    effects: effects("reversible", ["whatever the run and the builders do, through the ports"]),
    failure: reports("An error that is not an escalation or a tool loop stop goes out unchanged after the cleanup.", [], []),
    limits: "The harness options, the result shapes and the tool loop's stop are the app's, generic over the outcome, result, source, budget and stop types. Exports to a framework do not carry it (support is missing).",
    docs: note("Harness stage ports")
  }),
  part({
    id: "parts.turn_interpretation",
    description: "How a turn reads its message and picks its tasks. Reading: the classification is made once (an audit retry inherits it), a medium-risk reminder request stores a record at once only when no tool loop will offer the reminder tool, a consequential request that names no specific action gets a question before anything is staged (the message-level gate is always checked, the tool-loop case only when the guard is on, never for an unknown risk or an explicit go-ahead), then the approval wait, else go on. Tasks: the message as one task, the decomposition when it is on, the active plan's steps (a question about the plan keeps the plan but runs one task; an abandon request drops it). Nothing is written to the transcript or traced here.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["interpretIntentWithPorts", "resolveTasksWithPorts"], types: ["InterpretedClassification", "TurnInterpretationOf", "InterpretParams", "InterpretPorts", "ResolvedTasksOf", "ResolveTaskItem", "ResolveTasksPorts"] },
    operations: [
      { export: "interpretIntentWithPorts", description: "The decision for a message: question, approval or proceed.", input: obj({ params: obj() }, ["params"]), code: [code("ports", "The plan store, the classification, the reminder store, the ambiguity check and the result shapes.", "InterpretPorts")] },
      { export: "resolveTasksWithPorts", description: "The tasks a non-trivial turn runs.", input: obj({ params: obj() }, ["params"]), code: [code("ports", "Task building and the plan.", "ResolveTasksPorts")] }
    ],
    modelCalls: "0 (the classification and the ambiguity check are the app's ports)",
    effects: effects("reversible", ["a plan abandon and a reminder record, through the ports"]),
    failure: reports("An error of a port goes out unchanged.", [], []),
    limits: "The classification, its fields beyond the few read here, the result shapes are the app's. Exports to a framework do not carry it (support is missing).",
    docs: note("Turn interpretation")
  }),
  part({
    id: "parts.turn_presentation",
    description: "What every surface shows for a finished turn, decided once: a reply with its hints (sources, plan completion, notices, next steps) as data, an approval card for a staged action with its labels or for the message-level gate, a clarification (an escalation when it has no questions or id), a plan approval (an escalation when its id is missing), an escalation or a cancel, each with the reason there is no harness trace.",
    kind: "code",
    role: "step",
    implementation: { import: RUNTIME, exports: ["presentResult"], types: ["PresentableResult", "TurnHintsOf", "PresentationOf", "PresentationWording"] },
    operations: [
      { export: "presentResult", description: "The presentation of a turn result.", input: obj({ result: obj() }, ["result"]), code: [code("wording", "The default reasons, the approval labels and the no-trace sentences.", "PresentationWording")] }
    ],
    modelCalls: "0",
    effects: effects("none"),
    failure: reports("Never throws.", [], []),
    limits: "The wording and the shapes of questions, plan approvals and next steps are the app's (type parameters). Exports to a framework do not carry it (support is missing).",
    docs: note("Turn presentation")
  }),
  part({
    id: "parts.turn_results",
    description: "The steps every result of a turn shares, in their fixed order. The user message and the reply are written to the transcript, the session is told the reply is ready, then the message's facts are checked and the contradiction notice is built from what that found, so no path that returns a result can drop the signal. A plan's progress is saved and traced only when the turn ends or pauses. A plan-pacing pause keeps the reply already shown and adds the question of whether to go on. An escalation shows the supervisor's question with its choices, else the missing information, else the reason. A run's task evidence lands on the goal thread looked up by id (next steps proposed once, when the sync carries the thread to done; a failed proposal means none); the approval-pause entries never fail the turn.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["recordExchange", "savePlanProgress", "pacingReply", "escalationReason", "syncGoalThreadEvidence", "syncGoalThreadSafely", "completeGoalThread"], types: ["ExchangePorts", "PlanProgressPorts", "GoalSyncPorts"] },
    operations: [
      { export: "recordExchange", description: "Write the exchange, check the facts, return the contradiction notice.", input: obj({ input: obj() }, ["input"]), code: [code("ports", "The transcript, the facts check and the notice.", "ExchangePorts")] },
      { export: "syncGoalThreadEvidence", description: "Land a run's tasks on the goal thread.", input: obj({ sessionId: str }, ["sessionId"]), code: [code("ports", "The goal store and the next-step proposer.", "GoalSyncPorts")] }
    ],
    modelCalls: "0 (the next-step call is the app's port)",
    effects: effects("reversible", ["the transcript, plan and goal tree, through the ports"]),
    failure: reports("An error of a port goes out unchanged, except in `syncGoalThreadSafely` and `completeGoalThread`, which report it and return.", [], []),
    limits: "The result shapes, the stores and the wording of a notice are the app's. Exports to a framework do not carry it (support is missing).",
    docs: note("Turn results")
  }),
  part({
    id: "parts.turn_result_assembly",
    description: "The result of a turn that ends ok, assembled in one fixed order for each way it can end. A trivial turn writes the exchange, checks its facts and returns an empty but present trace, so the Why view still renders. A plan-pacing pause saves the plan's statuses first, lands the run's evidence on the goal thread, keeps the model's answer in the reply with the pacing question after it, and grounds the answer without the note. A finished run adds the stop note of a plan that stopped on a rejected step (unless the reply already says the task was not accomplished) and the unresolved-constraint note, writes the exchange, saves the plan only on this path so an aborted turn leaves it as it was, and grounds the full reply. An escalation records only the user message and shows the supervisor's question with its choices. The run's checkpoint or result is reduced to a view by the app; the stores, wording and claim shape are the app's ports.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["assembleTrivialResult", "assemblePausedResult", "assembleSuccessResult", "assembleEscalatedResult"], types: ["RunView", "ResultAssemblyPorts", "AssembleBase"] },
    operations: [
      { export: "assembleSuccessResult", description: "The result of a finished run.", input: obj({ p: obj(), run: obj() }, ["p", "run"]), code: [code("ports", "The exchange, the plan, the goal thread, the claim and the notes.", "ResultAssemblyPorts")] },
      { export: "assemblePausedResult", description: "The result of a plan-pacing pause.", input: obj({ p: obj(), run: obj() }, ["p", "run"]), code: [code("ports", "The same ports.", "ResultAssemblyPorts")] }
    ],
    modelCalls: "0 (the grounding call is the app's port)",
    effects: effects("reversible", ["the transcript, plan and goal tree, through the ports"]),
    failure: reports("An error of a port goes out unchanged.", [], []),
    limits: "The result shapes, the stores and the wording of a note are the app's (type parameters). Exports to a framework do not carry it (support is missing).",
    docs: note("Turn result assembly")
  }),
  part({
    id: "parts.assistant_assembly_support",
    description: "Two decisions the assistant's wiring needs that carry no model call. A write over an existing file is allowed only when the session read the file or wrote it itself, matched by workspace-relative path against entries like `read_file: <path>` and `wrote <path>`; a file that was only listed or run does not count. A memory consolidation run that did not happen (disabled, no audit log, failed) says why and changes nothing without counting; a run that finished is counted, and says either that nothing was proposed or how many proposals wait for the user.",
    kind: "code",
    role: "step",
    implementation: { import: RUNTIME, exports: ["sessionKnowsFile", "consolidationOutcome"], types: ["ConsolidationRunStatus", "ConsolidationWording"] },
    operations: [
      { export: "sessionKnowsFile", description: "Whether the session read or wrote the file.", input: obj({ input: obj() }, ["input"]), code: [] },
      { export: "consolidationOutcome", description: "The outcome of a consolidation run.", input: obj({ status: str }, ["status"]), code: [code("wording", "The sentences.", "ConsolidationWording")] }
    ],
    modelCalls: "0",
    effects: effects("none"),
    failure: reports("Never throws; an error of the count goes out unchanged.", [], []),
    limits: "The path rules and the wording are the app's. Exports to a framework do not carry it (support is missing).",
    docs: note("Assistant assembly support")
  }),
  part({
    id: "parts.session_commands",
    description: "The session-level commands behind /memory and /plan. A selector is read as a 1-based number (or a category name) and the store is called with a 0-based index; each outcome has its sentence (usage, not found, restored, dismissed). Confirm and reject take a number or a category; forget and archive-forget take a number. A plan sketch is spend-checked before its model call and its usage is recorded, but it classifies, stages and executes nothing. The plan graph view reads the goal graph when it has threads, else the plan, else nothing, and never throws.",
    kind: "code",
    role: "step",
    implementation: { import: RUNTIME, exports: ["parseListIndex", "asCategory", "confirmPendingFact", "rejectPendingFact", "forgetListedFact", "forgetArchivedFact", "acceptMemoryProposal", "dismissMemoryProposal", "restoreArchivedMemory", "undoMemoryChange", "sketchWithSpend", "readPlanGraph"], types: ["PendingOutcome", "MessageOutcome", "PendingFactPorts", "MemoryChangePorts", "SketchPorts", "PlanGraphPorts"] },
    operations: [
      { export: "confirmPendingFact", description: "Confirm pending facts by number or category.", input: obj({ selector: str }, ["selector"]), code: [code("ports", "The pending-fact store.", "PendingFactPorts")] },
      { export: "sketchWithSpend", description: "A spend-checked plan sketch.", input: obj({ sessionId: str, request: str }, ["sessionId", "request"]), code: [code("ports", "The spend check, the sketch call and the spend record.", "SketchPorts")] }
    ],
    modelCalls: "0 (the sketch call is the app's port)",
    effects: effects("reversible", ["the memory stores and spend record, through the ports"]),
    failure: reports("An error of a port goes out unchanged, except `readPlanGraph`, which gives null.", [], []),
    limits: "The stores and the model call are the app's. Exports to a framework do not carry it (support is missing).",
    docs: note("Session commands")
  })
];
const check = obj({ ok: bool, reason: str }, ["ok"]);
const release = anything;
const updateParts = [
  part({
    id: "parts.self_update",
    description: "Self-update of a standalone binary over ports. Finds the latest release (the product manifest first, a tag-filtered release list as fallback, ETag-cached), compares versions, downloads, verifies the hash and replaces the binary, and runs the passive check that is throttled by a cache. Every URL must be https and a redirect must not end on http; the binary is checked against the manifest's hash (a different origin), the sidecar file is a cross-check, the file is hashed again from disk before install, no checksum means no install, and a failed run removes the temporary file and leaves the old binary.",
    kind: "code",
    role: "wiring",
    implementation: {
      import: RUNTIME,
      exports: ["runUpdate", "checkForUpdate", "fetchLatestRelease", "verifyDownloadHashes", "parseSidecarHash", "parseManifest", "parseGithubReleases", "assetKeyFromName", "parseUpdateCache", "compareVersions", "assertHttps", "shouldRunPassiveUpdateCheck", "updateAvailableNotice", "DEFAULT_CHECK_INTERVAL_MS", "UPDATE_REQUEST_TIMEOUT_MS", "UPDATE_DOWNLOAD_TIMEOUT_MS"],
      types: ["ReleaseAsset", "ReleaseInfo", "UpdateCheckCache", "ReleaseSource", "FetchOptions", "GithubRelease", "UpdateCheckResult", "UpdateCacheStore", "UpdateWording", "UpdateFiles", "RunUpdateInput"]
    },
    operations: [
      { export: "runUpdate", description: "The `update [--dry-run]` command: fresh check, compare, download, verify, replace. Returns the exit code (0 up to date, updated or dry run; 1 refused or failed) and reports through `log`.", input: obj({ dryRun: bool }), code: [code("files", "Download, hash, remove, make directory, replace (UpdateFiles).", "UpdateFiles"), code("cache", "The throttle cache (UpdateCacheStore).", "UpdateCacheStore"), code("manifestUrl", "The product manifest URL."), code("releasesApiUrl", "The release list URL."), code("tagPrefix", "Release tags start with this."), code("assetPrefix", "Asset files start with this."), code("currentVersion", "The running version."), code("isSea", "Whether this copy is a standalone binary."), code("platformKey", "`<platform>-<arch>`."), code("platform", "The platform."), code("execPath", "Path of the running binary."), code("log", "Receives each line to show."), optional("fetchFn", "The fetch to use."), optional("wording", "App name and npm hint (UpdateWording).", "UpdateWording")], output: num },
      { export: "checkForUpdate", description: "The passive check: served from the cache inside the interval, otherwise one lookup. Never throws; any failure is nothing.", input: obj(), code: [code("cache", "The throttle cache.", "UpdateCacheStore"), code("currentVersion", "The running version."), code("manifestUrl", "The product manifest URL."), code("releasesApiUrl", "The release list URL."), code("tagPrefix", "Tag prefix."), code("assetPrefix", "Asset prefix."), optional("fetchFn", "The fetch to use."), optional("now", "The clock."), optional("intervalMs", "The throttle, default 24 hours.")], output: obj({ latestVersion: str, latestTag: str, updateAvailable: bool }, ["latestVersion", "updateAvailable"]), returns: "UpdateCheckResult" },
      { export: "fetchLatestRelease", description: "The latest release: manifest first, release list as fallback; a 304 to the cached ETag means unchanged.", input: obj({ etag: str }), code: [code("options", "Sources, prefixes and fetch (ReleaseSource and FetchOptions).", "ReleaseSource")], output: release },
      { export: "verifyDownloadHashes", description: "The hash decision: no checksum, a file changed on disk, a mismatch or a sidecar that disagrees each throws; otherwise returns.", input: obj({ asset: str, sidecar: str, actual: str, onDisk: str }, ["sidecar", "actual", "onDisk"]), code: [], output: obj() },
      { export: "compareVersions", description: "Numeric major.minor.patch order; a prerelease sorts below its release.", input: obj({ a: str, b: str }, ["a", "b"]), code: [], output: num },
      { export: "assertHttps", description: "Throws unless the URL is https (http only with the test override).", input: obj({ url: str, allowInsecureHttp: bool }, ["url"]), code: [], output: obj() },
      { export: "shouldRunPassiveUpdateCheck", description: "Whether the unsolicited check may run: not opted out, a terminal, not a scripted run.", input: obj({ updateCheck: oneOf("enabled", "disabled"), env: obj(), stdinIsTty: bool }, ["env", "stdinIsTty"]), code: [], output: bool },
      { export: "updateAvailableNotice", description: "One line telling the user to run the update command or the npm command, by how this copy was installed.", input: obj({ latestVersion: str, currentVersion: str, isSea: bool }, ["latestVersion", "currentVersion", "isSea"]), code: [optional("wording", "App name and npm hint.", "UpdateWording")], output: str }
    ],
    ports: [port("files", "UpdateFiles", "The machine: streamed download with a hash, hash of the file on disk, remove, make a directory, atomic replace with rollback."), port("cache", "UpdateCacheStore", "The throttle cache."), port("fetchFn", "fetch", "The network.", { required: false })],
    effects: effects("irreversible", ["the binary at execPath, replaced after verification", "the temporary file next to it, removed on failure", "the throttle cache"], ["one GET of the manifest (a second of the release list on fallback)", "one GET of the binary and one of its sidecar hash, in runUpdate"]),
    approval: "caller",
    failure: reports("runUpdate and checkForUpdate report failure as a result (exit code 1, or nothing) and never throw. fetchLatestRelease, verifyDownloadHashes and assertHttps throw with the reason.", [], ["Error"]),
    limits: "The URLs, tag and asset naming, wording and data directory are the app's. The signed hash comes from the manifest; this part does not sign anything. Whether the running copy is a standalone binary is the caller's answer.",
    docs: note("Self-update")
  }),
  part({
    id: "parts.advisor_surfaces",
    description: "The checks that keep an advisor suggestion inside the surface it names: a change may use only the scopes the surface declares, a value must fit the surface's schema (boolean, bounded number, enum, string), a path on the kernel list is never a surface (directory prefix, suffix or exact path; no regular expressions), and only listed keys of a core file are open. The registry, the kernel list and the allowed keys are the app's data.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["checkCapabilityGrant", "checkSurfaceValue", "isCoreKeyAllowed", "isKernelPathIn", "kernelOverlapsIn", "findSurfaceIn"], types: ["SurfaceValueSchema", "SurfaceLike", "GrantCheck"] },
    operations: [
      { export: "checkCapabilityGrant", description: "Ok when every needed scope is declared by the surface; otherwise the reason names the extra ones.", input: obj({ needed: list(str) }, ["needed"]), code: [code("surface", "The surface (id and scope).", "SurfaceLike")], output: check, returns: "GrantCheck" },
      { export: "checkSurfaceValue", description: "Ok when the value fits the surface's schema.", input: obj({ value: anything }, ["value"]), code: [code("surface", "The surface (value schema).", "SurfaceLike")], output: check, returns: "GrantCheck" },
      { export: "isCoreKeyAllowed", description: "Whether a key of a core file is one of the open ones.", input: obj({ key: str }, ["key"]), code: [code("allowlist", "The open keys.")], output: bool },
      { export: "isKernelPathIn", description: "Whether a repository path is on the kernel list, optionally extended by a private list.", input: obj({ path: str, extra: list(str) }, ["path"]), code: [code("kernelPaths", "The kernel patterns.")], output: bool },
      { export: "kernelOverlapsIn", description: "The registry entries whose path is a kernel path; a sound registry has none.", input: obj({}), code: [code("registry", "The surfaces."), code("kernelPaths", "The kernel patterns."), optional("extra", "A private list.")], output: list(anything) },
      { export: "findSurfaceIn", description: "The surface with an id, or nothing.", input: obj({ id: str }, ["id"]), code: [code("registry", "The surfaces.")], output: anything }
    ],
    effects: effects("none"),
    failure: never("Every check answers ok or a reason; none throws."),
    limits: "No sending, collecting or storing: consent for sharing statistics, what is collected, its redaction and the send are other parts of an app and stay off until the user turns them on. The layer-flag registry and the kernel list are the app's data; a change to either is a kernel change.",
    docs: note("Advisor surfaces")
  }),
  part({
    id: "parts.node_self_update",
    description: "The Node side of self-update: a streamed download that refuses to write through anything already at the path and hashes exactly the bytes written, the hash of the file on disk, an atomic replace of the running binary (rename on Unix; on Windows rename aside to `.old` and roll back if the second rename fails), the throttle cache file, and the clean-up of leftovers from an earlier update.",
    kind: "code",
    role: "wiring",
    implementation: { import: APP_NODE, exports: ["createNodeUpdateFiles", "createFileUpdateCache", "replaceBinary", "cleanupStaleUpdateFiles"] },
    operations: [
      { export: "createNodeUpdateFiles", description: "The file port for `runUpdate`.", input: obj(), code: [], output: anything },
      { export: "createFileUpdateCache", description: "The throttle cache as `<dataDir>/update-check.json`; an unreadable file is no cache, an unwritable directory is ignored.", input: obj({ dataDir: str, fileName: str }, ["dataDir"]), code: [], output: anything },
      { export: "replaceBinary", description: "Install the verified file over the binary; rolls back on Windows when the second rename fails.", input: obj({ execPath: str, newFile: str, platform: str }, ["execPath", "newFile"]), code: [], output: obj() },
      { export: "cleanupStaleUpdateFiles", description: "Remove a previous update's leftovers; never throws.", input: obj({ execPath: str }), code: [], output: obj() }
    ],
    effects: effects("irreversible", ["the running binary, replaced", "the temporary download and the `.old` copy", "the cache file"], ["the download in createNodeUpdateFiles().download"]),
    approval: "caller",
    failure: closed("A failed download, hash read or rename throws; `runUpdate` turns that into a failed result and removes the temporary file. cleanupStaleUpdateFiles and the cache never throw.", ["Error"]),
    limits: "Which file to install and whether it was verified are `runUpdate`'s decisions; this part trusts its caller to have verified.",
    docs: NODE_NOTE
  })
];
const searchResult = obj({ title: str, url: str, snippet: str }, ["title", "url", "snippet"]);
const url = obj({ url: str }, ["url"]);
const html = obj({ html: str }, ["html"]);
const webParts = [
  part({
    id: "parts.web_tools",
    description: "Web search and page fetch as two tools, with the address check on every redirect and size and type limits.",
    kind: "code",
    role: "step",
    implementation: {
      import: WEB,
      exports: ["createWebTools", "braveSearch", "fetchTextSafely", "formatSearchResults", "WEB_SEARCH_TOOL", "FETCH_URL_TOOL", "WEB_TOOLS", "MAX_FETCH_CHARS", "MAX_REDIRECTS", "UnsupportedContentTypeError", "UpstreamServerError"],
      types: ["WebSearchResult", "WebToolsOptions", "BraveSearchOptions", "FetchTextSafelyOptions", "FetchTextSafelyResult"]
    },
    operations: [
      { export: "createWebTools", description: "The tools web_search and fetch_url.", input: obj({ userAgent: str }), code: [code("search", "The search, e.g. braveSearch with a key."), code("resolve", "DNS.", "DnsResolver"), optional("fetch", "Transport."), optional("allowUrl", "A further limit on URLs.")] },
      { export: "createWebTools", method: "execute", description: "Run one tool; the input holds `query` or `url`.", input: obj({ name: str, input: obj({ query: str, url: str }) }, ["name", "input"]), code: [], output: str },
      { export: "braveSearch", description: "Search through the Brave API.", input: obj({ query: str, apiKey: str, maxResults: num }, ["query", "apiKey"]), code: [optional("fetchImpl", "Transport.")], output: list(searchResult) },
      {
        export: "fetchTextSafely",
        description: "Fetch one page as text.",
        input: obj({ url: str, userAgent: str, maxBytes: num, maxChars: num, maxRedirects: num, allowedContentTypes: list(str), timeoutMs: num }, ["url"]),
        code: [code("resolve", "DNS.", "DnsResolver"), optional("fetch", "Transport."), optional("signal", "Stop.")],
        output: obj({ text: str, finalUrl: str, status: num, truncated: bool }),
        returns: "FetchTextSafelyResult"
      }
    ],
    ports: [
      port("resolve", "DnsResolver", "DNS; nodes have no port for it."),
      port("fetch", "fetch", "Transport; a Node host passes the pinned one.", { required: false, nodePort: "http" })
    ],
    effects: effects("read", [], ["public http and https addresses on ports 80 and 443", "api.search.brave.com for braveSearch"]),
    failure: closed("A private or refused target, a wrong content type, an HTTP 5xx, a timeout and too many redirects all throw. A 4xx page is content.", ["PrivateNetworkTargetError", "UnsupportedContentTypeError", "UpstreamServerError", "Error"]),
    outsideText: [{ field: "(value)", wrapped: false }],
    limits: "Results are raw outside text: wrap before a model reads them. A query or URL sends data off the machine, which `read` does not say."
  }),
  part({
    id: "parts.web_address",
    description: "Checks that a URL points to a public address.",
    kind: "code",
    role: "helper",
    implementation: { import: WEB, exports: ["assertPublicHttpUrl", "isPrivateAddress", "isLiteralIpAddress", "isLoopbackName", "stripBrackets", "PrivateNetworkTargetError"] },
    operations: [
      { export: "assertPublicHttpUrl", description: "Throw unless public.", input: url, code: [code("resolve", "DNS.", "DnsResolver")] },
      { export: "isPrivateAddress", description: "Is an IP address private?", input: obj({ ip: str }, ["ip"]), code: [], output: bool }
    ],
    ports: [port("resolve", "DnsResolver", "DNS.")],
    effects: effects("read", [], ["DNS"]),
    failure: closed("Throws for a refused target.", ["PrivateNetworkTargetError"])
  }),
  part({
    id: "parts.web_html",
    description: "HTML as markdown, and the title of a page.",
    kind: "code",
    role: "helper",
    implementation: { import: WEB, exports: ["htmlToMarkdown", "htmlTitle", "looksLikeHtml"] },
    operations: [
      { export: "htmlToMarkdown", description: "Convert.", input: html, code: [], output: str },
      { export: "htmlTitle", description: "The title.", input: html, code: [], output: str },
      { export: "looksLikeHtml", description: "Is it HTML?", input: obj({ text: str }, ["text"]), code: [], output: bool }
    ],
    failure: never(),
    outsideText: [{ field: "(value)", wrapped: false }]
  }),
  part({
    id: "parts.pinned_fetch",
    description: "A fetch for Node that connects only to the address that passed the check.",
    kind: "code",
    role: "wiring",
    implementation: { import: WEB, exports: ["createPinnedFetch"], types: ["PinnedFetchOptions", "PinnedFetchPlatform"] },
    operations: [{ export: "createPinnedFetch", description: "The fetch.", input: obj(), code: [code("platform", "Node's http, https, zlib and stream, or a loader of them.", "PinnedFetchPlatform"), code("resolve", "DNS.", "DnsResolver"), optional("isBlocked", "Which addresses to refuse.")] }],
    ports: [
      port("platform", "PinnedFetchPlatform", "Node modules."),
      port("resolve", "DnsResolver", "DNS.")
    ],
    effects: effects("read", [], ["whatever it is asked to fetch that passes the check"]),
    failure: closed("A refused address or a network error rejects. Redirects are not followed.", ["PrivateNetworkTargetError"]),
    limits: "The returned fetch sends any method: used on its own it can change things at the other end."
  }),
  part({
    id: "parts.url_provenance",
    description: "Remembers which URLs the user typed, for a host that lets only those be fetched.",
    kind: "code",
    role: "helper",
    implementation: { import: WEB, exports: ["createUrlProvenance"] },
    operations: [
      { export: "createUrlProvenance", description: "The memory.", input: obj(), code: [] },
      { export: "createUrlProvenance", method: "rememberFrom", description: "Note the URLs of the user's text.", input: obj({ userText: str }, ["userText"]), code: [] },
      { export: "createUrlProvenance", method: "isUserAuthored", description: "Did the user type it?", input: url, code: [], output: bool }
    ],
    failure: never()
  })
];
const segment = obj({ text: str, match: bool }, ["text", "match"]);
const swipeRecord = obj({ messageId: str, action: oneOf("archive", "later") }, ["messageId", "action"]);
const swipeLog = obj({ done: list(swipeRecord), undone: list(swipeRecord) }, ["done", "undone"]);
const todoFlow = obj({ queue: list(obj({ id: str, title: str }, ["id", "title"])), approved: list(str), skipped: list(str), editing: str }, ["queue", "approved", "skipped"]);
const draftRow = obj({ text: str, start: num, end: num, wraps: bool }, ["text", "start", "end", "wraps"]);
const windowRange = obj({ start: num, end: num }, ["start", "end"]);
const viewParts = [
  part({
    id: "parts.view_text",
    description: 'Text a screen draws: a local timestamp ("today 09:35", "yesterday", "6 Oct 2026"), markdown stripped from a snippet, a clip at a word boundary, a search snippet around the first query word, query words marked as segments, the liveness label ("Thinking…", "Working… 42s") and a file name with a safe timestamp.',
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["formatTimestamp", "stripMarkdown", "clipAtWord", "highlightSegments", "searchSnippet", "formatLivenessLabel", "timestampedFileName", "LIVENESS_COUNTER_AFTER_S"], types: ["TextSegment"] },
    operations: [
      { export: "formatTimestamp", description: "A local timestamp for a list row; a value that is not a date comes back unchanged.", input: obj({ iso: str }, ["iso"]), code: [optional("now", "The current time (Date).")], output: str },
      { export: "stripMarkdown", description: "Plain text from markdown: table pipes, emphasis markers, backticks and heading hashes dropped, white space collapsed.", input: obj({ text: str }, ["text"]), code: [], output: str },
      { export: "clipAtWord", description: "The text cut at a word boundary within `max` characters, with an ellipsis when cut.", input: obj({ text: str, max: num }, ["text", "max"]), code: [], output: str },
      { export: "highlightSegments", description: "The content split into segments, those that equal a query word (lowercase letters and digits) marked.", input: obj({ content: str, query: str }, ["content", "query"]), code: [], output: list(segment), returns: "TextSegment" },
      { export: "searchSnippet", description: "A one-line snippet around the first query word of a long text.", input: obj({ content: str, query: str, maxLen: num }, ["content", "query"]), code: [], output: str },
      { export: "formatLivenessLabel", description: 'The label of a running turn: "Thinking…" or "Working…" at first, "Working… 42s" once the wait passes three seconds.', input: obj({ elapsedMs: num, hasProgress: bool }, ["elapsedMs", "hasProgress"]), code: [], output: str },
      { export: "timestampedFileName", description: "A file name `<prefix>-<time>.<extension>` with colons and dots of the time written as dashes.", input: obj({ prefix: str, extension: str }, ["prefix", "extension"]), code: [optional("now", "The current time (Date).")], output: str }
    ],
    effects: effects("none"),
    failure: never("Total on typed input; a bad date is returned unchanged."),
    limits: "Strings in, strings out; the wording of a surface (labels, names of roles) is its own. `formatTimestamp` uses the local time zone.",
    docs: note("View text")
  }),
  part({
    id: "parts.view_state",
    description: "State a screen subscribes to: a store with `subscribe` and `getSnapshot` (the shape React and Ink take) that tells its listeners on every `set`, and the classing of a block of captured output as error, plan, assistant, tool or system from the prefixes the app gives.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["SettableViewStore", "createViewStore", "classifyLogBlock", "stripLeadingLabel", "createThrottledSink"], types: ["ViewStore", "LineKind", "LineClassRules"] },
    operations: [
      { export: "createViewStore", description: "A store holding one value.", input: obj(), code: [code("initial", "The first value.")], returns: "SettableViewStore" },
      { export: "createViewStore", method: "set", description: "Replace the value and tell every listener.", input: obj(), code: [code("value", "The new value.")] },
      { export: "classifyLogBlock", description: "The kind of a merged output block: standard error is `error`; a plan marker `plan`; an open stream or the assistant label `assistant`; a tool prefix `tool`; else `system`.", input: obj({ mergedText: str, streamedReplyWasOpen: bool, stream: oneOf("stdout", "stderr") }, ["mergedText", "streamedReplyWasOpen", "stream"]), code: [code("rules", "The three prefixes (LineClassRules).", "LineClassRules")], output: oneOf("user", "assistant", "tool", "error", "system", "margin", "plan", "approval") },
      { export: "stripLeadingLabel", description: 'The text without a leading label, the blank line before it and the white space after it (one space only with `spaceAfter: "one"`).', input: obj({ text: str, label: str, spaceAfter: oneOf("one", "all") }, ["text", "label"]), code: [], output: str },
      { export: "createThrottledSink", description: "Shows the newest value of something that arrives faster than a screen should redraw (the words of a streaming answer, a draft as it grows) at most once per interval (default 80 ms): the first value starts a timer, later ones replace it (or, with `merge`, are added to it), and `show` gets the value as it is when the timer fires. `end` drops a pending show. Gives `push` and `end`.", input: obj(), code: [code("show", "Takes the value to draw."), optional("options", "The interval, a start value and how a pushed value is merged into the current one.")], output: anything }
    ],
    effects: effects("none"),
    failure: never("Cannot fail on typed input; a listener that throws throws from `set`."),
    limits: "The app's own state (which lines exist, when a turn starts) is its own; this is the store and the class rule.",
    docs: note("View state")
  }),
  part({
    id: "parts.list_view",
    description: "A list a screen draws, over any item type: rows with group headers, the window of rows to draw for a scroll position, the scroll that keeps a row in view, keyboard movement that skips headers, and the keys of a shift-selected range.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["groupListRows", "dayKey", "todayOrEarlier", "windowRange", "scrollToRow", "itemIndices", "nextActive", "rangeKeys"], types: ["ListRow", "WindowRange", "NavKey"] },
    operations: [
      { export: "groupListRows", description: "Rows for the items in order, with a header row before each new group.", input: obj(), code: [code("items", "The items."), code("groupOf", "The group name of an item."), code("keyOf", "The row key of an item.")], output: list(anything), returns: "ListRow" },
      { export: "todayOrEarlier", description: '"Today" for a date on or after the day of `now`, else "Earlier".', input: obj({ iso: str }, ["iso"]), code: [code("now", "The current time (Date).")], output: oneOf("Today", "Earlier") },
      { export: "windowRange", description: "The rows to draw for a scroll position: the visible ones plus an overscan.", input: obj({ scrollTop: num, viewport: num, rowHeight: num, total: num, overscan: num }, ["scrollTop", "viewport", "rowHeight", "total"]), code: [], output: windowRange, returns: "WindowRange" },
      { export: "scrollToRow", description: "The scroll position that shows a row with the least movement.", input: obj({ scrollTop: num, viewport: num, rowHeight: num, index: num }, ["scrollTop", "viewport", "rowHeight", "index"]), code: [], output: num },
      { export: "itemIndices", description: "The indexes of the item rows.", input: obj(), code: [code("rows", "The rows.", "ListRow")], output: list(num) },
      { export: "nextActive", description: "The next active row for ArrowDown, ArrowUp, Home or End, skipping headers.", input: obj({ active: num, key: oneOf("ArrowDown", "ArrowUp", "Home", "End") }, ["key"]), code: [code("rows", "The rows.", "ListRow")], output: num },
      { export: "rangeKeys", description: "The keys of the item rows between two row indexes, in either order.", input: obj({ a: num, b: num }, ["a", "b"]), code: [code("rows", "The rows.", "ListRow"), optional("keyOf", "The key of an item; the row key by default.")], output: list(str) }
    ],
    effects: effects("none"),
    failure: never("Cannot fail on typed input; an empty list gives no active row."),
    limits: "Sorting, threading and what a row shows are the app's; this is the row list and how it moves.",
    docs: note("List view")
  }),
  part({
    id: "parts.gesture_log",
    description: "State for a touch layout, as plain values: where a dragged sheet settles (closed, half, full), what a horizontal swipe does (archive, later, or nothing under a threshold), a swipe log that undoes the latest swipe, and an approve, edit and skip queue that holds the current item while it is edited.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["settleSheet", "swipeOutcome", "emptySwipeLog", "applySwipe", "undoSwipe", "startTodoFlow", "currentTodo", "stepTodoFlow", "SWIPE_THRESHOLD"], types: ["SheetState", "SwipeAction", "SwipeRecord", "SwipeLog", "TodoFlowItem", "TodoFlow", "TodoFlowStep"] },
    operations: [
      { export: "settleSheet", description: "Where a sheet settles, from the covered fraction (0 to 1) and the release velocity (positive upward).", input: obj({ fraction: num, velocity: num }, ["fraction"]), code: [], output: oneOf("closed", "half", "full") },
      { export: "swipeOutcome", description: "The action of a horizontal drag: right archives, left sets aside, a short drag nothing.", input: obj({ dx: num, threshold: num }, ["dx"]), code: [], output: oneOf("archive", "later") },
      { export: "applySwipe", description: "The log with a swipe added; the undone list is cleared.", input: obj({ log: swipeLog, rec: swipeRecord }, ["log", "rec"]), code: [], output: swipeLog, returns: "SwipeLog" },
      { export: "undoSwipe", description: "The log without the latest swipe, and that swipe for the caller to reverse.", input: obj({ log: swipeLog }, ["log"]), code: [], output: obj({ log: swipeLog, undone: swipeRecord }, ["log"]) },
      { export: "startTodoFlow", description: "A queue of items to approve, edit or skip.", input: obj({ queue: list(obj({ id: str, title: str }, ["id", "title"])) }, ["queue"]), code: [], output: todoFlow, returns: "TodoFlow" },
      { export: "stepTodoFlow", description: "The queue after approve, edit, skip or done-edit; approve and skip move on, edit holds the current item.", input: obj({ f: todoFlow, step: oneOf("approve", "edit", "skip", "done-edit") }, ["f", "step"]), code: [], output: todoFlow, returns: "TodoFlow" }
    ],
    effects: effects("none"),
    failure: never("Cannot fail on typed input; a step on an empty queue changes nothing."),
    limits: "Reversing a swipe at the provider is the caller's; the log only says what to reverse. Touch handling itself is the screen's.",
    docs: note("Gesture log")
  }),
  part({
    id: "parts.responsive_layout",
    description: "Which layout a width gets (phone, tablet, desktop) from breakpoints the app can set, the same from a media-query test, the width of a resizable side column kept within its limits and the room there is, and whether a reader sits beside the list, below it or replaces it.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["layoutFor", "layoutFromMedia", "clampSide", "readerPlacement", "DEFAULT_LAYOUT_METRICS"], types: ["LayoutMode", "LayoutMetrics"] },
    operations: [
      { export: "layoutFor", description: "The layout of a width.", input: obj({ width: num }, ["width"]), code: [optional("m", "Breakpoints and sizes (LayoutMetrics).", "LayoutMetrics")], output: oneOf("phone", "tablet", "desktop") },
      { export: "layoutFromMedia", description: "The layout from a media-query test; no test reads as a phone.", input: obj(), code: [optional("matches", "A function from a media query to whether it matches."), optional("m", "LayoutMetrics.", "LayoutMetrics")], output: oneOf("phone", "tablet", "desktop") },
      { export: "clampSide", description: "The side column width within its minimum, its maximum and the room there is.", input: obj({ px: num, room: num }, ["px"]), code: [optional("m", "LayoutMetrics.", "LayoutMetrics")], output: num },
      { export: "readerPlacement", description: "Beside, below or replacing the list.", input: obj({ mode: oneOf("phone", "tablet", "desktop"), viewportWidth: num, sideWidth: num, railPinned: bool }, ["mode", "viewportWidth", "sideWidth", "railPinned"]), code: [optional("m", "LayoutMetrics.", "LayoutMetrics")], output: oneOf("beside", "below", "replace") }
    ],
    effects: effects("none"),
    failure: never("Cannot fail on typed input."),
    limits: "Reading the real window width or media query is the screen's (it supplies `matches`).",
    docs: note("Responsive layout")
  }),
  part({
    id: "parts.input_editor",
    description: "The state and key handling of a multi-line input box with history: one state value (draft, cursor, sent lines, recall position, the draft kept while recalling), and `applyKey` giving the next state and, when Enter sent the draft, the line to send. Enter after a backslash makes a newline; Up and Down move between wrapped rows first and recall earlier lines only at the first or last row; while a question is asked there is no recall and the answer is not kept. Typing, paste (line ends normalised) and dropping the draft when a question appears or goes away.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["emptyInputEditor", "clearDraft", "insertEditorText", "pasteText", "applyEditorKey"], types: ["InputEditorState", "EditorKey", "EditorSubmit", "EditorStep"] },
    operations: [
      { export: "emptyInputEditor", description: "An empty draft with no history.", input: obj(), code: [], output: anything, returns: "InputEditorState" },
      { export: "clearDraft", description: "The draft dropped with the history kept.", input: obj(), code: [code("state", "The editor state.", "InputEditorState")], output: anything, returns: "InputEditorState" },
      { export: "insertEditorText", description: "Text inserted at the cursor.", input: obj({ text: str }, ["text"]), code: [code("state", "The editor state.", "InputEditorState")], output: anything, returns: "InputEditorState" },
      { export: "pasteText", description: "Pasted text inserted at the cursor, line ends normalised to a newline.", input: obj({ text: str }, ["text"]), code: [code("state", "The editor state.", "InputEditorState")], output: anything, returns: "InputEditorState" },
      { export: "applyEditorKey", description: "One key press: the next state and the line sent, if Enter sent one.", input: obj({ input: str, wrapWidth: num, promptActive: bool }, ["input", "wrapWidth", "promptActive"]), code: [code("state", "The editor state.", "InputEditorState"), code("key", "The key (arrows, home, end, backspace, delete, return, modifiers).", "EditorKey")], output: anything, returns: "EditorStep" }
    ],
    effects: effects("none"),
    failure: never("Every key gives a next state; an ignored key gives the same state."),
    limits: "The surface keeps the state value, draws the box and calls its send callbacks. Layout is `text_edit_buffer`.",
    docs: note("Input editor")
  }),
  part({
    id: "parts.text_edit_buffer",
    description: "How a draft is laid out for a fixed-width text box and how the cursor moves in it: character wrapping into rows, offset to row and column and back, Home and End of the logical line, and the scroll window that keeps the cursor row in view.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["wrapDraftIntoRows", "offsetToRowCol", "rowColToOffset", "homeOffset", "endOffset", "computeViewportStart"], types: ["DraftRow"] },
    operations: [
      { export: "wrapDraftIntoRows", description: "The visual rows of a draft at a column width; a row says whether the next continues its line.", input: obj({ value: str, columns: num }, ["value", "columns"]), code: [], output: list(draftRow), returns: "DraftRow" },
      { export: "offsetToRowCol", description: "The row and column of a cursor offset; a wrap boundary snaps to the next row, a line end stays.", input: obj({ cursor: num }, ["cursor"]), code: [code("rows", "The rows.", "DraftRow")], output: obj({ row: num, col: num }, ["row", "col"]) },
      { export: "rowColToOffset", description: "The offset of a row and column, clamped into range (for moving a row up or down).", input: obj({ row: num, col: num }, ["row", "col"]), code: [code("rows", "The rows.", "DraftRow")], output: num },
      { export: "homeOffset", description: "The start of the cursor's logical line.", input: obj({ value: str, cursor: num }, ["value", "cursor"]), code: [], output: num },
      { export: "endOffset", description: "The end of the cursor's logical line.", input: obj({ value: str, cursor: num }, ["value", "cursor"]), code: [], output: num },
      { export: "computeViewportStart", description: "The first visible row of a window of `maxRows`, scrolled the least needed to show the cursor row.", input: obj({ prevStart: num, cursorRow: num, totalRows: num, maxRows: num }, ["prevStart", "cursorRow", "totalRows", "maxRows"]), code: [], output: num }
    ],
    effects: effects("none"),
    failure: never("Cannot fail on typed input; a width below one counts as one."),
    limits: "Key handling, history and drawing the cursor are the surface's. Wrapping is by character, not by word.",
    docs: note("Text edit buffer")
  }),
  part({
    id: "parts.plan_viewer",
    description: "The plan viewer core: a plan or goal graph turned into the nodes and the web snapshot a surface draws, a layered layout and character-grid drawing of it, keyboard navigation over the boxes, scroll-follow and scroll hints, edge highlight and the detail text of one task. Pure and total; malformed plans are repaired, a plan too large to draw is reported, never thrown on.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["createPlanViewer", "planToSnapshot", "normalizePlanNodes", "renderPlanWith", "layoutPlanWith", "toLines", "navModelFrom", "planNavigator", "followSelection", "scrollIndicators", "incidentEdges", "highlightCells", "planDetailLines", "displayWidth", "sanitizeLabel", "fitLabel", "cellWidth", "toCells", "toGrid", "WIDE_TAIL", "VIZ_STATUSES", "MAX_PLAN_NODES", "MAX_PLAN_EDGES", "BOX_HEIGHT", "LABEL_FLOOR", "GLYPHS", "ASCII_GLYPHS"], types: ["VizNode", "VizStatus", "PlanRender", "PlanRenderOptions", "PlanSnapshot", "PlanSnapshotResult", "GraphLayoutEngine", "NavModel", "NavState", "Viewport", "PlanSource", "GoalGraphSource"] },
    operations: [
      { export: "planToSnapshot", description: "The snapshot for the web viewer and the normalized nodes for the terminal, from a plan or a goal graph and the live task statuses.", input: obj(), code: [code("source", "A plan (success criteria, rationale, tasks) or a goal graph (threads, active thread).", "PlanSource"), optional("live", "Statuses from a running turn."), optional("opts", "The running task and token counts.")], output: anything, returns: "PlanSnapshotResult" },
      { export: "normalizePlanNodes", description: "Nodes made safe to draw: duplicate ids, unknown and self dependencies and cycles removed, each repair named.", input: obj(), code: [code("input", "The nodes (id, label, status, deps).", "VizNode")], output: anything },
      { export: "renderPlanWith", description: "The plan drawn on a character grid within a width: lines, boxes, edges and the cells of each edge; or a reason it cannot be drawn.", input: obj(), code: [code("engine", "The layered-graph engine (the dagre default export).", "GraphLayoutEngine"), code("nodes", "The nodes.", "VizNode"), optional("opts", "Width, ASCII glyphs, colour, selected task.", "PlanRenderOptions")], output: anything, returns: "PlanRender" },
      { export: "navModelFrom", description: "The keyboard model of the drawn boxes.", input: obj(), code: [code("nodes", "The nodes.", "VizNode"), code("boxes", "The boxes of the render.")], output: anything, returns: "NavModel" },
      { export: "followSelection", description: "The viewport that keeps the selected box visible, scrolled the least needed.", input: obj(), code: [code("prev", "The previous viewport.", "Viewport"), code("box", "The selected box."), code("grid", "The drawing size."), code("term", "The terminal size.")], output: anything, returns: "Viewport" },
      { export: "planDetailLines", description: "The drawer text of one task: label, status, what it depends on and what needs it.", input: obj({ id: str, width: num }, ["width"]), code: [code("nodes", "The nodes.", "VizNode")], output: list(str) }
    ],
    effects: effects("none"),
    failure: never("Total: a plan that cannot be drawn comes back as a reason (empty, too large, cannot draw), never an exception."),
    limits: "At most 150 tasks and 600 dependencies are drawn. The graph engine is passed in (the app depends on @dagrejs/dagre). The Ink pane, the React drawer and the web page only draw what this returns. Test kit: @buildaharness/runtime/plan-viewer/testkit.",
    docs: note("Plan viewer")
  }),
  part({
    id: "parts.session_formatters",
    description: "Session text for a chat surface: the status block, the memory views (facts with their chips, pending confirmation grouped by category, history, archive, status and its doctor checks, what was put in the prompt), search results, goal threads, the undo listing, a transcript as markdown, export file names and the cost summary.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["formatStatus", "formatMemorySummary", "formatMemoryPendingOutcome", "formatMemoryHistory", "formatMemoryArchive", "formatMemoryInjection", "formatMemoryStatus", "memoryStatusChecks", "formatMemoryExport", "formatTranscriptSearchResults", "formatNextSteps", "formatGoalGraphState", "formatUndoLogListing", "formatTranscriptMarkdown", "defaultExportFilename", "defaultMemoryExportFilename", "formatCostSummary"], types: ["StatusInfo", "CostSummaryInfo", "FactView", "PendingFactView", "MemorySummaryView", "MemoryStatusView", "SearchHitView", "UndoLogEntryView"] },
    operations: [
      { export: "formatMemorySummary", description: "The /memory view: facts known, reminders, pending confirmation, strategy weights, learned decompositions and recovery sequences.", input: obj(), code: [code("summary", "The memory summary (structural).", "MemorySummaryView")], output: str },
      { export: "formatMemoryStatus", description: "The memory status block: writes on or off, mode, store size against the budget, pending, history, last consolidation.", input: obj(), code: [code("status", "The status (structural).", "MemoryStatusView")], output: str },
      { export: "formatTranscriptSearchResults", description: "One line per hit (short session id, time, role, snippet) or an explicit no-results line.", input: obj({ query: str }, ["query"]), code: [code("hits", "The hits.", "SearchHitView")], output: str },
      { export: "formatCostSummary", description: 'Last turn and session tokens with the cost and the note that fits the backend; "No usage yet" when there is none.', input: obj(), code: [code("info", "Usage, backend and the spend line.", "CostSummaryInfo")], output: str },
      { export: "formatTranscriptMarkdown", description: "A transcript as markdown, oldest first, with the AI provenance comment first; empty stays empty.", input: obj({ provenanceComment: str }, ["provenanceComment"]), code: [code("transcript", "The messages.")], output: str }
    ],
    effects: effects("none"),
    failure: never("Total on typed input."),
    limits: "Reading the state and writing files are the surface's. The configuration listing and the provenance comment are the app's wording and are passed in.",
    docs: note("Session formatters")
  }),
  part({
    id: "parts.turn_explain",
    description: "What a user is told about a finished turn: /why (confidence, whether the reply was checked against what was read, the layers that fired in order, memory in the prompt), /layers (all 11), /sources, /steps and /plan, plus the plain-language names of the harness's nodes and layers. One function of the turn's data, so every surface reads the same.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["createTurnExplainer", "nodeDisplayName", "nodeToLayer", "buildWhyChain", "verificationHealthLabel", "answerClaimLabel", "batchBudgetSummaryLine", "LAYER_ORDER", "LAYER_DISPLAY_NAME", "LAYER_SHORT_CODE", "EXPLAIN_COMMANDS", "FAST_PATH_REASON", "GENERIC_NO_TRACE_REASON", "NO_DRAFTED_PLAN_BUT_GOAL_TASKS_TEXT", "NO_PLAN_TEXT", "NO_SOURCES_TEXT", "NO_STEPS_TEXT"], types: ["TurnExplainPorts", "TraceLike", "AnswerClaimLike", "LayerSlug"] },
    operations: [
      { export: "createTurnExplainer", description: "The five explainers and the bare-command dispatcher, bound to the app's tool-step wording and source-reliability rule.", input: obj(), code: [code("ports", "summarizeSettledToolStep and lowerConfidenceSourceLines.", "TurnExplainPorts")], output: anything },
      { export: "nodeDisplayName", description: "Short wording for a harness node id; an unknown id is returned as written.", input: obj({ node: str }), code: [], output: str },
      { export: "verificationHealthLabel", description: "High confidence, Reasonably confident or Worth double-checking, from the lower of strength and feasibility.", input: obj({ strength: num, feasibility: num }, ["strength", "feasibility"]), code: [], output: str }
    ],
    effects: effects("none"),
    failure: never("Total on typed input."),
    limits: "The tool-step wording and the source-reliability rule are the app's (two ports). A fast-path turn has no trace and the text says so.",
    docs: note("Turn explain")
  }),
  part({
    id: "parts.terminal_view",
    description: "The state a terminal screen subscribes to: a log of committed lines with the transient progress and streamed-reply regions (classified by the prefixes the app's writers use), a pending prompt the screen answers, a turn-activity tracker that keeps the liveness indicator honest, and the full-screen plan pane's open, close and throttled update.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["LogViewBridge", "TurnActivityTracker", "PromptViewBridge", "PlanPaneBridge"], types: ["LogViewEvent", "LogViewConfig", "LogViewLine", "LogViewState", "PendingPrompt", "PlanPaneView"] },
    operations: [],
    effects: effects("none"),
    failure: never("Total on typed input."),
    limits: "Ink, React and capturing process output are the surface's. The stores have the subscribe / getSnapshot shape.",
    docs: note("Terminal view")
  }),
  part({
    id: "parts.settings_view",
    description: "The settings screen's view model: the connection options and how they read, whether a field is pinned by the environment, the patch a save sends (only what changed), a layer choice stored only when it differs from the default, the usage table, the health rows and the on/off state of a group of layers.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["prepareSettingsSave", "LLM_BACKEND_LABEL", "LLM_MODEL_PLACEHOLDER", "DIRECT_API_BACKENDS", "DEFAULT_SHELL_TIMEOUT_MS", "isSettingPinned", "settingsPatch", "withLayerChoice", "layerIsOn", "layerGroupState", "usageTableView", "healthRowsView"], types: ["LlmBackendId", "UsageTableView", "UsageTableRow", "HealthRowView"] },
    operations: [
      { export: "settingsPatch", description: "Only the keys of the form that differ from the saved configuration.", input: obj(), code: [code("form", "The form values."), code("config", "The saved configuration."), code("keys", "The keys to compare.")], output: anything },
      { export: "prepareSettingsSave", description: "What a Save click does: the patch of changed keys, then the app's own validation; the patch to send or the message to show.", input: obj({ fallbackMessage: str }, ["fallbackMessage"]), code: [code("form", "The form values."), code("config", "The saved configuration."), code("keys", "The keys to compare."), code("touchesFields", "Fields whose rule needs the whole saved configuration checked."), code("validate", "Returns the message for an invalid patch, else null.")], output: anything },
      { export: "withLayerChoice", description: "The layer choices with one change applied; a choice equal to the default is removed.", input: obj({ id: str, on: bool, defaultOn: bool }, ["id", "on", "defaultOn"]), code: [optional("layers", "The current choices.")], output: anything },
      { export: "usageTableView", description: "The usage rows (last turn, this session) with tokens and cost, a footnote that fits the backend, or the empty-state text.", input: obj({ backend: str }, ["backend"]), code: [optional("lastTurn", "Usage of the last turn.", "TokenUsage"), code("session", "Usage of the session.", "TokenUsage")], output: anything, returns: "UsageTableView" }
    ],
    effects: effects("none"),
    failure: never("Total on typed input."),
    limits: "The form, the inputs and the validation rules of the app's configuration are the app's.",
    docs: note("Settings view")
  }),
  part({
    id: "parts.search_panel_state",
    description: "The state of a search panel as a reducer: the typed query, the hits of the last search (none until one ran), whether a search is running and which hit is expanded. A blank query clears the results instead of searching; a failed search keeps the old results. Generic over the hit type.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["initialSearchState", "searchPanelReducer", "searchQueryToRun", "canSubmitSearch"], types: ["SearchPanelState", "SearchPanelAction"] },
    operations: [
      { export: "searchQueryToRun", description: "The trimmed query to search for, or null when it is blank.", input: obj({ query: str }, ["query"]), code: [], output: anything },
      { export: "canSubmitSearch", description: "Whether the submit button is usable: not searching and the query is not blank.", input: obj({ state: obj({ query: str, searching: bool }, ["query", "searching"]) }, ["state"]), code: [], output: bool },
      { export: "searchPanelReducer", description: "The next state for one action (query, clear, start, done, failed, toggle).", input: obj(), code: [code("state", "The current state.", "SearchPanelState"), code("action", "The action.", "SearchPanelAction")], output: anything, returns: "SearchPanelState" }
    ],
    effects: effects("none"),
    failure: never("Total on typed input."),
    limits: "The search call, the match highlighting and the markup are the surface's.",
    docs: note("Search panel state")
  }),
  part({
    id: "parts.write_view",
    description: "The Write screens' view logic: a fingerprint of a text, the usage line, the tool-step line, the failure line, the saved section under the cursor, claim status wording, sources grouped by file with the claims they back, the lines of a code source, how a version change reads, and comments written as free text.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["textFingerprint", "usageText", "stepText", "failureTextWith", "CLAIM_STATUS_LABEL", "NOTE_STATUS_LABEL", "sectionUnderCursor", "describeVersionChange", "clipWithEllipsis", "SOURCE_KIND_LABEL", "SOURCE_FRESHNESS_LABEL", "sourceName", "splitAddress", "groupSources", "codeLinesOf", "commentsToText", "commentChanges"], types: ["CommentChanges", "SourceView", "ClaimView", "LinkView", "SourceMapping", "SourceGroup"] },
    operations: [
      { export: "describeVersionChange", description: "The one-line wording of a Write change: first version, or how many lines were added and removed.", input: obj({ change: obj({ first: bool, added: num, removed: num }, ["added", "removed"]) }), code: [], output: str },
      { export: "textFingerprint", description: "A short value to tell later whether a text changed (not for security).", input: obj({ text: str }, ["text"]), code: [], output: str },
      { export: "splitAddress", description: "An address split into its name and the path before it.", input: obj({ address: str }, ["address"]), code: [], output: obj({ name: str, dir: str }, ["name", "dir"]) },
      { export: "commentChanges", description: "What changed between the open comments and the text the writer left: reworded, new, taken out.", input: obj({ value: str }, ["value"]), code: [code("open", "The open comments (id and text).")], output: anything, returns: "CommentChanges" }
    ],
    effects: effects("none"),
    failure: never("Total on typed input."),
    limits: "The panels are the surface's. The advice for a failed model call is the app's (`failureTextWith` takes it).",
    docs: note("Write view")
  }),
  part({
    id: "parts.chat_app_state",
    description: "The state decisions of a chat screen: the live turn as a reducer (start, progress, token, tool step, end), which entries an undo removes, how an approval or plan card is marked resolved, what a typed message does (ignore, ask for setup, steer a running turn, send), whether a saved setting waits for the running turn, what a declined request does, what to release when a turn ends, the entry a finished turn leaves (reply, stop marker, cards, escalation), the usage total and the order of the health checks.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["accumulateUsage", "initialLiveTurn", "liveTurnReducer", "resolveEntry", "removeUndoneEntries", "restoredEntries", "decideSubmit", "splitCommand", "settingsSaveTiming", "mergeQueuedSettings", "declineHandling", "enqueueMessage", "planTurnEnd", "retryFields", "turnEntryFor", "isReplyEntry", "gatherHealthChecks"], types: ["LiveTurnState", "LiveTurnAction", "SubmitDecision", "TurnEndPlan", "ShownTurnLike", "ReplyResultFields", "TurnEntryDraft"] },
    operations: [
      { export: "decideSubmit", description: "What a typed message does once it is known not to be a command: need_setup, ignore, queue (steering a running turn) or send.", input: obj({ message: str, keyMissing: bool, busy: bool, steeringEnabled: bool }, ["message", "keyMissing", "busy", "steeringEnabled"]), code: [], output: str },
      { export: "splitCommand", description: "The command word and the arguments of a message that starts with a slash word.", input: obj({ message: str }, ["message"]), code: [], output: obj({ command: str, args: list(str) }, ["command", "args"]) },
      { export: "declineHandling", description: "What a declined request does: resume (a staged action must be discarded), defer_record (a message gate, a turn is running) or record.", input: obj({ pendingActionId: str, turnRunning: bool }, ["turnRunning"]), code: [], output: str },
      { export: "liveTurnReducer", description: "The next live-turn state for one action.", input: obj(), code: [code("state", "The current state.", "LiveTurnState"), code("action", "The action.", "LiveTurnAction")], output: anything, returns: "LiveTurnState" }
    ],
    effects: effects("none"),
    failure: never("Total on typed input."),
    limits: "The entry and card types, the composer and the timers are the surface's; `turnEntryFor` returns the fields of an entry without its id.",
    docs: note("Chat app state")
  }),
  part({
    id: "parts.memory_panel_actions",
    description: "The sequencing behind a memory panel and a diagnostics section: the reads that load together (status, summary, history, archive, proposals, digests, writers), what each panel action calls and the line it says (confirm, reject, forget, undo, restore, export, consolidate, switch saving or mode), and the diagnostics reads. Reached through a port, so any store with these methods works.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["factOutcomeMessage", "memoryEnabledMessage", "forgotDigestsMessage", "memoryModeMessage", "loadMemoryPanelData", "memoryPanelActions", "loadDiagnosticsData"], types: ["FactOutcome", "MemoryPanelReadPort", "MemoryPanelDataOf", "MemoryActionPort", "DiagnosticsPort"] },
    operations: [
      { export: "forgotDigestsMessage", description: "The line after forgetting session digests.", input: obj({ removed: num }, ["removed"]), code: [], output: str },
      { export: "memoryModeMessage", description: "The line after switching the write mode.", input: obj({ mode: str }, ["mode"]), code: [], output: str },
      { export: "memoryEnabledMessage", description: "The line after switching memory writes on or off.", input: obj({ enabled: bool }, ["enabled"]), code: [], output: str }
    ],
    effects: effects("none"),
    failure: never("Failures of the port's calls pass through to the caller."),
    limits: "The panel, the busy flag and where an export goes are the surface's.",
    docs: note("Memory panel actions")
  }),
  part({
    id: "parts.write_job_wording",
    description: "What the Write chat says and decides around a job: the lines after a job ends (done, stopped, failed), what a request used, the conversation handed to the model, the kind of work a message becomes, and the wording of a draft, an edit, a suggestion, a style and link summary, a verification, a check, a publish, a dropped file, a folder file and a read page.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["jobEndLines", "spendDelta", "attachUsageToLastReply", "shouldShowHeldLines", "modelConversation", "lastOwnMessageIndex", "chatWorkKind", "chatWorkLabel", "needsDraft", "unreadPagesNote", "NO_BEARING_MESSAGE", "draftResultText", "editResultText", "suggestResultText", "NOT_RECORDED_TAIL", "prepareSummary", "verifyReportText", "stoppedEarlyNote", "checkResultText", "publishNotice", "offeredFileLine", "unreadableFileLine", "emptyFileLine", "unsupportedFileLine", "filesAddedText", "folderFileNotice", "sourceReadNotice", "sourcePlacedNotice", "articleNameFromFile", "exportFileName", "titleBase", "busyTitle", "doneTitle"], types: ["JobEndInput", "JobSpendSnapshot", "ChatHow", "ChatScope", "EditPart"] },
    operations: [
      { export: "suggestResultText", description: "What Aielia says after turning a request into suggestions.", input: obj({ failed: bool, added: num }, ["failed", "added"]), code: [], output: str },
      { export: "stoppedEarlyNote", description: "The line before the report of a check that was stopped early.", input: obj({ checked: num, leftOver: num }, ["checked", "leftOver"]), code: [], output: str },
      { export: "articleNameFromFile", description: "The name of a new article made from a dropped file: the file name without its extension.", input: obj({ fileName: str }, ["fileName"]), code: [], output: str },
      { export: "chatWorkLabel", description: "The status label of a chat job: Editing, Asking for edits or Thinking.", input: obj({ how: str }, ["how"]), code: [], output: str }
    ],
    effects: effects("none"),
    failure: never("Total on typed input."),
    limits: "The jobs, the chat pane and the services behind them are the surface's; the app's wording of a section change is passed in.",
    docs: note("Write job wording")
  }),
  part({
    id: "parts.write_chat_turn",
    description: "The effect sequencing behind the Write screen's chat and file actions, over ports for setters, refs and services: a job's life (announce, start, progress, held lines, usage line, end), one chat message (read what it asks for, read pages it points to, then edit, draft, suggest or answer, each with its undo), resending the last message (undoing its change first), checking claims against a repository or a folder, dropped files (an article is made first when none is open) and importing an article or a web page.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["runWriteJob", "sendChatTurn", "resendLastTurn", "verifyInRepoFlow", "pickRepoFolderFlow", "dropFilesFlow", "importArticleWork", "openPageWork"], types: ["JobTrace", "RunJobPorts", "TurnStep", "TurnLine", "TurnBundle", "ChatDraftOutcome", "EditOutcome", "ChatHistory", "WriterReading", "ChatTurnService", "ChatTurnModels", "ChatTurnPorts", "ChatTurnState", "ChatTurnInput", "ResendLine", "ResendPorts", "RepoCheckPorts", "DropPorts", "ImportPorts"] },
    operations: [],
    effects: effects("reversible", ["whatever the ports write: the article, its versions, the chat and the activity record"]),
    failure: never("A port's failure in a chat turn is said in the chat as a model failure; a stop passes through as TurnAbortedError; a failed job is said by `runWriteJob`."),
    limits: "The React state, the refs, the timers' display, the dialogs and the JSX are the screen's; the services behind the ports (article service, models, repository readers) are the app's.",
    docs: note("Write chat turn")
  }),
  part({
    id: "parts.command_outcome",
    description: "What a chat screen does with a typed slash command and with its first mount, over ports: /why and its siblings, /project, /email and /undo-action are answered on the screen from shared text and never sent to the model (each says whether the message was one, the first that takes it ends it; /plan asks for the goal graph only when no plan is drafted; /project shows its answer, then saves the choice; /undo-action lists or stages a revert for the ordinary approval card), and the mount sequence loads the saved settings, reads the host environment, shows a configuration problem or builds the assistant, brings the stored conversation and a saved plan back, stopping when the screen has gone.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["explanationCommand", "projectCommand", "emailCommand", "undoActionCommand", "answerChatCommand", "mountChatApp"], types: ["CommandAnswer", "CommandPorts", "MountPorts"] },
    operations: [],
    effects: effects("reversible", ["whatever the ports write: the settings store, the chat entries and the assistant"]),
    failure: never("A port's failure in the mount sequence is warned and the sequence goes on where the screen can work without it; an unreadable host environment or transcript never stops the mount."),
    limits: "The state, the composer, the entries' shape and the parsing and wording of each command (the shared command modules) are the screen's and the app's; ports carry them in.",
    docs: note("Command outcome")
  }),
  part({
    id: "parts.chat_turn_run",
    description: "What a chat screen does around one model turn, over ports: say there is no assistant (with the fields Retry needs), start the live turn, call the assistant with callbacks that feed the live state, the tool steps and the plan tasks, show what the shared presentation made of the result, refresh the plan views, turn a failure into a retryable error entry, and at the end release what was held back while it ran (messages sent mid-turn, declined approvals, settings saved mid-turn, the steering queue), in that order.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["runChatTurn", "STARTING_UP_LINE"], types: ["RunTurnRequest", "RunTurnPorts", "ChatEntryDraft", "TurnCapable"] },
    operations: [],
    effects: effects("reversible", ["whatever the ports write: the chat entries, the live state and the held-back queues"]),
    failure: never("A failed turn is shown as an error entry the person can retry, and the end-of-turn release runs either way."),
    limits: "The state, the JSX, the presentation of a result, the wording of an error and the assistant are the screen's and the app's; ports carry them in.",
    docs: note("Chat turn run")
  }),
  part({
    id: "parts.settings_save",
    description: "A Save click on a chat screen over ports: while a turn runs the patch waits, merged with earlier ones; otherwise it is stored, read back, resolved against what the build pins, shown, checked for a saved limit that cannot be used (shown as a problem, no assistant), and the assistant is rebuilt on it. And what the screen does when the desktop host allows less than the settings ask for: the shell setting is switched off so it is not asked again.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["saveChatSettings", "applyHostAnswer"], types: ["SettingsStoreLike", "SaveSettingsPorts"] },
    operations: [],
    effects: effects("reversible", ["the settings store and whatever the ports write"]),
    failure: never("A failing store or build rejects the call and the screen decides how to show it; a queued patch is never lost."),
    limits: "The store, the resolution of the settings, the assistant builder and the screen are the app's.",
    docs: note("Settings save")
  }),
  part({
    id: "parts.chat_session_actions",
    description: "The header and panel actions of a chat screen around the assistant, over ports: undo the last exchange (the notice clears itself after five seconds; the lines that go are the screen's), clear the conversation and reset what was derived from it, export the transcript when it has something in it, delete everything the browser keeps after a yes, open a panel as loading and then with data, and run one memory-panel action with a busy flag and a reload; what Send does with the composer's text (a command the screen answers, the setup prompt, a steering message while a turn runs, or a turn); and what a declined approval does (resume a staged action, or record the decline now or when the running turn ends). None does anything while the assistant is still starting.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["undoLastTurnFlow", "clearConversationFlow", "exportTranscriptFlow", "deleteAllDataFlow", "openPanelFlow", "memoryPanelActionFlow", "submitChatMessage", "declineApprovalFlow", "UNDO_NOTICE_PENDING", "UNDO_NOTICE_EXCHANGE", "UNDO_NOTICE_MS"], types: ["SessionAssistant", "SessionPorts", "SubmitPorts"] },
    operations: [],
    effects: effects("irreversible", ["clearing and deleting erase the conversation or everything the browser keeps, after the screen's yes"]),
    failure: never("A failed memory action still clears the busy flag; deleting goes on when the session cannot be cleared."),
    limits: "The dialogs, the file download, the state and the panels are the screen's.",
    docs: note("Chat session actions")
  }),
  part({
    id: "parts.settings_form",
    description: "The state of a settings form as a reducer (the edited copy, the message above Save, whether a save is running, the folder just picked), how a number field reads its text, the Save button label, the sequencing of a Save click (prepare the patch, show the message or send it while saving), and the layer groups as rows (on, pinned, needs, cost, what else a layer controls).",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["initialSettingsForm", "settingsFormReducer", "positiveNumberOrUndefined", "positiveIntegerOrUndefined", "saveButtonLabel", "sessionMessagesLine", "timeoutView", "submitSettingsForm", "layerGroupViews"], types: ["SettingsFormState", "SettingsFormAction", "LayerRowView", "LayerGroupView", "LayerLike"] },
    operations: [
      { export: "positiveNumberOrUndefined", description: "A number field's text as a setting: a positive number, or nothing (no limit).", input: obj({ text: str }, ["text"]), code: [], output: anything },
      { export: "positiveIntegerOrUndefined", description: "A whole-number field's text as a setting: a positive whole number, or nothing.", input: obj({ text: str }, ["text"]), code: [], output: anything },
      { export: "saveButtonLabel", description: "The Save button label: Saving…, Save after reply or Save.", input: obj({ saving: bool, busy: bool }, ["saving", "busy"]), code: [], output: str },
      { export: "sessionMessagesLine", description: "The diagnostics line with the number of messages this session.", input: obj({ count: num }, ["count"]), code: [], output: str }
    ],
    effects: effects("none"),
    failure: never("Total on typed input; the validation rule is the app's and its failure is shown as the message."),
    limits: "The fields, the validation rule and the screen are the app's.",
    docs: note("Settings form")
  }),
  part({
    id: "parts.panel_views",
    description: "The view models of the small full-screen panels: the memory panel (write-mode options, the saving button label, pending-fact notes, proposal and history rows with whether each can be undone, digest lines, which archived facts can be restored), the goals panel (visibility label, task summary, status badge, sibling label, loading or empty), search hits (role label, accessible name, no-results line) and the plan graph export (goal, time stamp, the viewer handshake); and what a panel still decided for itself: the 1-based number a list button passes, the memory lists with their defaults, how one search hit reads (plain text, who, when, accessible name, clipped snippet), what a submitted search does (blank clears, a failure is reported and passed on) and the labels of one goal thread row.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["MEMORY_MODE_OPTIONS", "memorySavingLabel", "showTidyButton", "pendingFactRow", "proposalLine", "historyRows", "canRestoreArchived", "digestLine", "goalVisibilityLabel", "taskSummaryText", "threadBadge", "siblingsLabel", "goalsPanelState", "roleLabel", "hitAriaLabel", "noResultsText", "planExportMeta", "isViewerReady", "viewerLoadErrorText", "listSelector", "memoryPanelLists", "searchHitView", "runSearchFlow", "goalThreadRow"], types: ["SearchHitRow", "GoalThreadRowView"] },
    operations: [
      { export: "taskSummaryText", description: "The words about a goal thread's tasks: none yet, or how many are complete, failed and pending.", input: obj({ total: num, complete: num, failed: num, pending: num }, ["total", "complete", "failed", "pending"]), code: [], output: str },
      { export: "roleLabel", description: "A transcript role by name: the assistant by its product name, the user as You.", input: obj({ role: str }, ["role"]), code: [], output: str },
      { export: "noResultsText", description: "The empty-results line of a search.", input: obj({ query: str }, ["query"]), code: [], output: str },
      { export: "digestLine", description: "A session digest's line: its date and one-line summary.", input: obj({ createdAt: str, oneLine: str }, ["createdAt", "oneLine"]), code: [], output: str }
    ],
    effects: effects("none"),
    failure: never("Total on typed input."),
    limits: "The markup, the buttons and the data loading are the panel's.",
    docs: note("Panel views")
  }),
  part({
    id: "parts.write_article_jobs",
    description: "The article jobs the Write chat starts, over ports for the screen's setters and the article service: verify the claims (web or only the attached repositories) with the chat's model, check the claims against their sources, fill in the style sheet and links from the text, publish a frozen snapshot (reading sources and the folder again when the writer allows it) and export the article (the host's save, else a download). Each says what came of it in the chat, tells a stop from a failure, and asks for an open article first.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["verifyFromChatFlow", "checkFromChatFlow", "prepareFromText", "prepareFromChatFlow", "publishFlow", "exportArticleFlow"], types: ["ArticleJobStep", "ArticleJobScreen", "VerifyChatPorts", "VerifyReportShape", "CheckChatPorts", "CheckOutcomeShape", "PrepareTextPorts", "PrepareChatPorts", "PrepareMetaShape", "PublishPorts", "ExportPorts"] },
    operations: [],
    effects: effects("reversible", ["whatever the ports write: the article, its versions, the sources and the chat"]),
    failure: never("A failure inside a chat job is said in the chat; a stop passes through as TurnAbortedError."),
    limits: "The React state, the dialogs, the download link and the JSX are the screen's; the article service behind the ports, the report wording that names this app's claim types and the failure hints are the app's.",
    docs: note("Write article jobs")
  }),
  part({
    id: "parts.write_connection",
    description: "What a writing page holds about its connection to a model: the model for the chat and the one for automatic checks (saved, with defaults and the way back to them), the GitHub token when the page keeps it itself, the spend meter and cap that every model call goes through (a new cap applies at once), the model's last error and the wiping of all of it. Also the sentence a chat turn says when it did not finish: the model's own error, else the turn's reason, else that none was given, then the hint for the backend.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["createWriteConnection", "unansweredReply", "writeChatTurn", "writeRecordTurn"], types: ["WriteConnection", "WriteConnectionOptions", "WriteTurnPorts"] },
    operations: [
      { export: "createWriteConnection", description: "The connection state over the settings store and the model client.", input: obj({ backend: str, defaults: obj({ chat: str, auto: str }), suggestions: list(str), githubToken: str, keepGithubToken: bool }, ["backend", "defaults", "suggestions"]), code: [code("store", "Where settings are kept (getSetting, setSetting)."), code("llm", "The model client as the host made it.", "ILLMClient"), code("keys", "The setting keys of the chat model, the automatic-checks model and the token."), code("loadPermissions", "Reads the writer's permissions (the spend cap is spendCapUsd)."), code("savePermissions", "Saves them.")], returns: "WriteConnection" },
      { export: "unansweredReply", description: "What a turn that did not finish says.", input: obj({ modelError: str, reason: str, hint: str }, ["hint"]), code: [], output: str },
      { export: "writeChatTurn", description: "One chat turn about the open article: the reply and the model, Stopped for a cancelled turn, the reason for one that did not finish.", input: obj({ message: str, activeArticleId: str }, ["message"]), code: [code("ports", "setActive, chatModel, clearModelError, modelError, turn, hint.")], output: obj({ reply: str, model: str, stopped: bool }, ["reply", "model"]) },
      { export: "writeRecordTurn", description: "Only the recording half of a chat turn (what the writer says is kept, no reply is written); a stop is honoured at once.", input: obj({ message: str, activeArticleId: str }, ["message"]), code: [code("ports", "setActive, chatModel, record, race.")], output: obj({ model: str, recorded: bool, stopped: bool }, ["model", "recorded"]) }
    ],
    ports: [],
    effects: effects("reversible", ["the saved models and token, and the spend record"]),
    approval: "none",
    failure: reports("A model call over the cap fails with the cap message; a store that fails throws.", [], ["Error"]),
    limits: "The article service, the chat and the assistant built over this state are the app's; so is what a permission record holds beyond the cap.",
    docs: note("Write connection")
  }),
  part({
    id: "parts.terminal_turn",
    description: "The two small sequences a full-screen terminal runs around a typed chat line, over ports: echo the line into the log as a turn of its own (blank margins on both sides, the turn begun), and read the status line again after the work, with the plan graph too when it is open and has nodes.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["echoChatTurn", "refreshStatusAndPlan"], types: ["TurnEchoLog", "StatusRefreshPorts"] },
    operations: [
      { export: "echoChatTurn", description: "Margin, the echoed line, margin, begin the turn.", input: obj({ line: str }, ["line"]), code: [code("log", "The log: pushTurnMargin, pushEchoLine, beginTurn.")] },
      { export: "refreshStatusAndPlan", description: "Set the status indicators; update the plan graph when open.", input: obj({}), code: [code("ports", "indicators, setStatus, planOpen, planNodes, updatePlan.")] }
    ],
    effects: effects("reversible", ["whatever the ports write: the log, the status line, the plan view"]),
    failure: never("A port that fails passes its failure on."),
    limits: "The Ink components, the key handling and the process wiring are the screen's.",
    docs: note("Terminal turn")
  }),
  part({
    id: "parts.write_article_actions",
    description: "The small actions of the Write screen that are a sequence over ports: make an article with a heading of its own name and open it, rename it with the current name offered, choose a folder and say how many files it holds, add one of its files as a source and place it, detach a repository, add a comment or a source (a link, or the passage itself) to the selected text, add a source (reading a web page) and place it (tied to the selected text, else the claims it may bear on are proposed), open a saved version to view or compare, read the style from the text and say what was filled, and grow, shrink and double-click the selection by text units (pure steps over the stack of earlier selections).",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["createArticleNamed", "createArticleFlow", "renameArticleFlow", "pickFolderFlow", "useFolderFileFlow", "removeRepoFlow", "addNoteFlow", "placeSourceFlow", "addSourceAndPlaceFlow", "openVersionFlow", "deriveStyleFlow", "growSelectionStep", "shrinkSelectionStep", "doubleClickSelectionStep"], types: ["PlaceSourcePorts", "CreateArticlePorts", "FolderPick", "ArticleNoteKind", "GrowthEntry", "ExpandSelection"] },
    operations: [],
    effects: effects("reversible", ["whatever the ports write: the article, its sources and versions, the chat and the banner"]),
    failure: never("A port that fails passes its failure on; each action that needs an open article says so in the chat."),
    limits: "The React state, the dialogs, the text box and the JSX are the screen's; the article service behind the ports is the app's.",
    docs: note("Write article actions")
  }),
  part({
    id: "parts.sample_plan",
    description: "A nine-task plan with every task status (complete, running, pending, waiting for a person, blocked, failed, cancelled), as plain data, for demos and the plan viewer's tests. The viewer snapshot is made from it by the app.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["sampleNineTaskPlan"], types: ["SamplePlan", "SamplePlanTask"] },
    operations: [
      { export: "sampleNineTaskPlan", description: "The plan: success criteria, rationale and nine tasks.", input: obj({}), code: [], output: anything }
    ],
    effects: effects("none", []),
    failure: never("Pure data."),
    limits: "Demo data only; turning it into the viewer snapshot is the app's (bound to its plan types).",
    docs: note("Sample plan")
  })
];
const range = obj({ start: num, end: num }, ["start", "end"]);
const anchor = obj({ quote: str, start: num, before: str, after: str }, ["quote", "start"]);
const found = obj({ found: bool, start: num, end: num, how: oneOf("exact", "tolerant", "context") }, ["found"]);
const span = obj({ start: num, end: num, quote: str }, ["start", "end", "quote"]);
const proposal = obj({ id: str, span, replacement: str, state: oneOf("pending", "accepted", "rejected", "edited_accepted", "stale") }, ["id", "span", "replacement", "state"]);
const writeParts = [
  part({
    id: "parts.text_anchor",
    description: "Finding a quoted passage again in text that changes: the occurrence nearest where it was, a match that allows white space to differ, a choice between equal passages by the words around them, and a result that says not found instead of failing. Also the sentence or selection under a cursor.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["findNearest", "findTolerant", "findWithContext", "contextAround", "locateAnchor", "refreshAnchors", "sentenceAround", "textUnitAt"], types: ["TextRange", "TextUnit", "Anchor", "AnchorHow", "AnchorFound"] },
    operations: [
      { export: "findNearest", description: "The occurrence of a quote nearest the hint, or -1.", input: obj({ text: str, quote: str, hint: num }, ["text", "quote"]), code: [], output: num },
      { export: "findTolerant", description: "The occurrence nearest the hint where any run of white space equals any other, as a range, or nothing.", input: obj({ text: str, quote: str, hint: num }, ["text", "quote"]), code: [], output: range, returns: "TextRange" },
      { export: "findWithContext", description: "Among equal passages, the one whose surroundings agree most with the remembered words before and after.", input: obj({ text: str, anchor }, ["text", "anchor"]), code: [], output: num },
      { export: "contextAround", description: "The words before and after a range, to remember with an anchor.", input: obj({ text: str, range, size: num }, ["text", "range"]), code: [], output: obj({ before: str, after: str }, ["before", "after"]) },
      { export: "locateAnchor", description: "Where an anchor is in the text now, by the exact, context and tolerant rules, or not found.", input: obj({ text: str, anchor, rules: list(oneOf("exact", "tolerant", "context")) }, ["text", "anchor"]), code: [], output: found, returns: "AnchorFound" },
      { export: "refreshAnchors", description: "Follow every item's anchor through an edit; the app decides what a moved or gone item becomes. Nothing is dropped.", input: obj({ text: str }, ["text"]), code: [code("items", "The items."), code("anchorOf", "The anchor of an item, or nothing."), code("settle", "The item as kept, given where its anchor is now."), optional("rules", "Which rules may be used.")], output: list(anything) },
      { export: "sentenceAround", description: "The sentence around a range.", input: obj({ text: str, start: num, end: num }, ["text", "start", "end"]), code: [], output: range, returns: "TextRange" },
      { export: "textUnitAt", description: "The selection, or the sentence around the cursor, never across a blank line.", input: obj({ text: str, start: num, end: num }, ["text", "start"]), code: [], output: obj({ start: num, end: num, quote: str }, ["start", "end", "quote"]), returns: "TextUnit" }
    ],
    approval: "none",
    failure: never("Pure: a passage that is not found is a result."),
    limits: "Text only, no formats: the offsets are characters of the string given. Context is as long as the app remembered.",
    docs: note("Text anchor")
  }),
  part({
    id: "parts.anchored_proposals",
    description: "Proposed replacements of quoted text. Nothing changes the text until a proposal is accepted; one whose quoted text is no longer where it was cannot be accepted as it stands. Accept (with the person's own wording when given), reject, edit and accept as the two steps, refresh, expire, and a fingerprint of what the person was shown.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["proposeReplacement", "refreshProposals", "acceptProposal", "rejectProposal", "editProposal", "expireProposals", "proposalFingerprint", "nextProposalId", "DEFAULT_PROPOSAL_MESSAGES"], types: ["Proposal", "ProposalState", "ProposalStatus", "ProposalMessages", "ProposeResult", "AcceptResult", "ProposalChangeResult"] },
    operations: [
      { export: "proposeReplacement", description: "Record a pending proposal for a quote found in the text; the text is not changed.", input: obj({ text: str, quote: str, replacement: str, from: num, idPrefix: str }, ["text", "quote", "replacement", "idPrefix"]), code: [code("list", "The proposals so far.", "Proposal"), code("make", "Builds the app's own proposal from the base one."), optional("messages", "The words of a refusal.")], output: obj({ ok: bool, list: list(proposal), proposal, status: str, reason: str }, ["ok"]), returns: "ProposeResult" },
      { export: "refreshProposals", description: "Pending proposals whose text is gone become stale; moved ones get the new span.", input: obj({ text: str }, ["text"]), code: [code("list", "The proposals.", "Proposal")], output: list(proposal) },
      { export: "acceptProposal", description: "Apply a pending proposal (or the person's own wording) if its quote is still there; later ones shift, overlapping ones go stale.", input: obj({ text: str, id: str, edited: str }, ["text", "id"]), code: [code("list", "The proposals.", "Proposal"), optional("messages", "The words of a refusal.")], output: obj({ ok: bool, text: str, list: list(proposal), accepted: proposal, at: num, status: oneOf("unknown", "not_pending", "stale"), reason: str }, ["ok"]), returns: "AcceptResult" },
      { export: "rejectProposal", description: "Mark a pending proposal rejected.", input: obj({ id: str }, ["id"]), code: [code("list", "The proposals.", "Proposal")], output: obj({ ok: bool, list: list(proposal), status: str, reason: str }, ["ok"]), returns: "ProposalChangeResult" },
      { export: "editProposal", description: "Change a pending proposal's replacement: step one of an edited accept.", input: obj({ id: str, replacement: str }, ["id", "replacement"]), code: [code("list", "The proposals.", "Proposal")], output: obj({ ok: bool, list: list(proposal), status: str, reason: str }, ["ok"]), returns: "ProposalChangeResult" },
      { export: "expireProposals", description: "Pending proposals older than a time become stale, never dropped.", input: obj({ now: num, ttlMs: num }, ["now", "ttlMs"]), code: [code("list", "The proposals.", "Proposal"), code("createdOf", "The creation time of a proposal.")], output: list(proposal) },
      { export: "proposalFingerprint", description: "A hash of the quote, the replacement and the text at the span, for a decision.", input: obj({ p: proposal, text: str }, ["p", "text"]), code: [], output: str },
      { export: "nextProposalId", description: "The next unused id with a prefix.", input: obj({ prefix: str }, ["prefix"]), code: [code("list", "The proposals.")], output: str }
    ],
    approval: "none",
    failure: reports("A refusal is a result with a status and a reason; nothing throws.", ["invalid", "unknown", "not_pending", "stale"]),
    limits: "Pure: the list and the text go in and come out; the app stores them, and does its own follow-up of an accept. The approval of an accept is the app's, bound to proposalFingerprint.",
    docs: note("Anchored proposals")
  }),
  part({
    id: "parts.versions",
    description: "Saved versions of a text (snapshots): add one under retention rules (a kind of snapshot and how many of the newest to keep; published ones are kept for ever), restore an older one after saving the present state first, rename, and the line, word and display diffs between texts. Restoring may wait for an approval (a feature, off by default) that shows the version and is bound to the text it will replace.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["addSnapshot", "restoreVersion", "relabelSnapshot", "freezeDeep", "frozenCopy", "stageRestore", "restoreApproved", "RESTORE_NEEDS_APPROVAL", "diffLines", "isLargeChange", "inlineDiff", "diffForDisplay"], types: ["RetentionRule", "RestoreResult", "StagedRestore", "DiffLine", "InlinePart", "DisplayLine"] },
    operations: [
      { export: "addSnapshot", description: "Add a snapshot, then drop for each rule the oldest matching ones beyond its maximum; a snapshot no rule matches is kept.", input: obj({}, []), code: [code("snapshots", "The saved versions."), code("snapshot", "The new one."), code("rules", "Retention rules: which snapshots one counts and how many to keep.", "RetentionRule")], output: list(anything) },
      { export: "restoreVersion", description: "Make an older snapshot the working state; the present state is added first as a snapshot the app made, under the same retention.", input: obj({ index: num }, ["index"]), code: [code("snapshots", "The saved versions."), code("present", "The present state as a snapshot."), code("rules", "Retention rules.", "RetentionRule"), code("restore", "Builds the working state from the old snapshot: what carries over is the app's.")], output: obj({ ok: bool, working: anything, list: list(anything), from: anything, reason: str }, ["ok"]), returns: "RestoreResult" },
      { export: "relabelSnapshot", description: "Change a snapshot's label; empty removes it.", input: obj({ index: num, label: str }, ["index", "label"]), code: [code("snapshots", "The saved versions.")], output: obj({ ok: bool, list: list(anything), reason: str }, ["ok"]) },
      { export: "stageRestore", description: "What an approval of a restore shows and signs: the version and a fingerprint bound to it and to the present text.", input: obj({ index: num, presentText: str }, ["index", "presentText"]), code: [code("snapshots", "The saved versions.")], output: obj({ ok: bool, staged: obj({ index: num, kind: str, label: str, at: str, fingerprint: str }, ["index", "kind", "at", "fingerprint"]), reason: str }, ["ok"]) },
      { export: "restoreApproved", description: "True only when the fingerprint is the one staged for this version and this present text.", input: obj({ index: num, presentText: str, fingerprint: str }, ["index", "presentText"]), code: [code("snapshots", "The saved versions.")], output: bool },
      { export: "diffLines", description: "Line diff of two texts by longest common subsequence.", input: obj({ before: str, after: str }, ["before", "after"]), code: [], output: list(obj({ type: oneOf("same", "add", "del"), text: str }, ["type", "text"])) },
      { export: "isLargeChange", description: "True when at least 5 lines changed and 40% of the longer text.", input: obj({ before: str, after: str }, ["before", "after"]), code: [], output: bool },
      { export: "inlineDiff", description: "The words of a line changed into the words of another, or nothing when they have too little in common.", input: obj({ before: str, after: str }, ["before", "after"]), code: [], output: list(obj({ type: oneOf("same", "del", "add"), text: str }, ["type", "text"])) }
    ],
    approval: "none",
    failure: reports("A version that does not exist is a result with a reason; nothing throws.", []),
    limits: "Pure: lists go in and come out; the app stores them and decides what a snapshot holds and what carries over on a restore. The approval of a restore is the app's, bound to the staged fingerprint; the feature RESTORE_NEEDS_APPROVAL is off unless the person turns it on.",
    docs: note("Versions")
  }),
  part({
    id: "parts.keyed_queue",
    description: "Runs operations one after another per key and together across keys, so two steps on one record (read, wait for a model, save) cannot save over each other. A wrapper queues every method of an object by a key taken from the call; reads can be left out; the number of waiting operations can be asked.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["createKeyedQueue", "serializeByKey"], types: ["KeyedQueue", "SerializeOptions"] },
    operations: [
      { export: "createKeyedQueue", description: "A queue: run(key, task), pending(key?) and idle(key?).", input: obj({}, []), code: [], output: anything, returns: "KeyedQueue" },
      { export: "serializeByKey", description: "The object with every method call queued by key; a method returns a promise either way, a call with no key runs at once, and the object's own calls on itself are not queued again.", input: obj({}, []), code: [code("service", "The object to wrap."), optional("keyOf", "The key of a call from the method name and arguments; default the first argument when it is a string."), optional("readOnly", "Methods that never wait: a set, a list or a test."), optional("queue", "A queue to share.", "KeyedQueue")], output: anything }
    ],
    approval: "none",
    failure: never("A task that fails rejects its own promise; the next task of the key still runs."),
    limits: "In memory, one process: the queue lives as long as the object. It does not queue across tabs or processes.",
    docs: note("Keyed queue")
  }),
  part({
    id: "parts.source_passages",
    description: "Stored source passages: a passage as read with its address, date and a change fingerprint (white space does not count), the lines of a file a source keeps, a repository file link, reading a source again (current, changed, unreachable) without moving a stored passage until accepted, and the sources as text for a model with every outside passage wrapped as untrusted.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["fingerprintPassage", "parseLineRange", "sliceLines", "excerptFor", "parseRepoFileLink", "withPassage", "recheckPassage", "acceptNewPassage", "renderSources", "documentFormatForFile", "sourceKindForFile", "DEFAULT_SOURCES_BUDGET_CHARS"], types: ["LineRange", "PassageSource", "Freshness"] },
    operations: [
      { export: "fingerprintPassage", description: "A short stable hash of a passage that detects change; runs of white space are equal.", input: obj({ passage: str }, ["passage"]), code: [], output: str },
      { export: "parseLineRange", description: 'A line range from typed text like "40-60", "L40-L60" or "lines 40 to 60"; the numbers only.', input: obj({ text: str }, ["text"]), code: [], output: obj({ from: num, to: num }, ["from", "to"]), returns: "LineRange" },
      { export: "sliceLines", description: "Only the given lines (1-based, inclusive) of a text.", input: obj({ text: str, range: obj({ from: num, to: num }, ["from", "to"]) }, ["text", "range"]), code: [], output: str },
      { export: "parseRepoFileLink", description: "A GitHub file link as the raw address, the path and the line range of an #L fragment, or nothing.", input: obj({ address: str }, ["address"]), code: [], output: obj({ rawUrl: str, path: str, lines: obj({ from: num, to: num }, ["from", "to"]) }, ["rawUrl", "path"]) },
      { export: "withPassage", description: "The source with a newly read text stored (cut to the lines it keeps), fingerprinted and current.", input: obj({ text: str, now: str }, ["text", "now"]), code: [code("source", "The source.")], output: anything },
      { export: "recheckPassage", description: "The result of reading again: same fingerprint is current, different is changed (the stored passage stays), unreadable is unreachable.", input: obj({ now: str }, ["now"]), code: [code("source", "The source."), code("result", "The new passage or that it is unreachable.")], output: anything },
      { export: "acceptNewPassage", description: "The person accepts the newly read text: it replaces the stored passage and the fingerprint.", input: obj({ passage: str, now: str }, ["passage", "now"]), code: [code("source", "The source.")], output: anything },
      { export: "renderSources", description: "The sources as text for a model, each cut to its share of a budget, every passage wrapped as untrusted except the kinds that are the person's own words; empty when none has text.", input: obj({ budget: num }, []), code: [code("sources", "The sources."), optional("ownKinds", "Kinds that are not wrapped; default say_so.")], output: str }
    ],
    approval: "none",
    failure: never("Pure: a range or link that does not read is a result of nothing."),
    limits: "The app fetches pages and files and stores the sources; this part only holds the rules. The fingerprint algorithm is part of the stored data and does not change.",
    docs: note("Source passages")
  }),
  part({
    id: "parts.claim_check",
    description: "Checking a claim against the passages stored for it: one bounded model question, a verdict (supported, partly supported, not supported, contradicted) with a reason, and what the verdict ran on (the claim text and each passage's fingerprint) so a later reader can refuse a verdict that no longer applies. A check that could not run is never a pass, and a claim backed only by the person's own say-so is never fully supported. Passages are shown to the model wrapped as untrusted.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["checkSupport", "claimCheckInput", "checkCurrency", "effectiveClaimStatus", "claimReadiness", "SUPPORT_VERDICTS"], types: ["SupportVerdict", "CheckSource", "ClaimCheckResult"] },
    operations: [
      { export: "checkSupport", description: "Ask the model whether the passages back the claim, and read its answer without trusting it: an unusable one is not checked.", input: obj({ claim: str, context: str }, ["claim", "context"]), code: [code("sources", "The sources with their passages and fingerprints.", "CheckSource"), code("ask", "Asks the model with the question's input and returns the parsed answer: the app's prompt, model and call type."), optional("ownKinds", "Kinds that are the person's own say-so; default say_so.")], output: obj({ status: oneOf("checked", "not_checked", "no_sources"), verdict: oneOf("supported", "partly_supported", "not_supported", "contradicted"), reason: str, fingerprints: anything }, ["status"]), returns: "ClaimCheckResult" },
      { export: "claimCheckInput", description: "What the model is shown: the claim, its context and each source with the passage wrapped as untrusted.", input: obj({ claim: str, context: str }, ["claim", "context"]), code: [code("sources", "The sources.", "CheckSource")], output: anything },
      { export: "checkCurrency", description: "Whether a stored check still applies: current, not checked (no record or the claim changed) or stale (a source changed or went).", input: obj({ claim: obj({ quote: str }, ["quote"]) }, ["claim"]), code: [optional("check", "The stored check: claim text and source fingerprints."), code("sources", "The sources now.")], output: oneOf("current", "not_checked", "stale") },
      { export: "effectiveClaimStatus", description: "What a claim's source status may be shown as: a stored verdict counts only while its check is current; otherwise it reads as not checked or stale.", input: obj({ claim: obj({ quote: str, sourceStatus: str }, ["quote", "sourceStatus"]) }, ["claim"]), code: [code("sources", "The sources now.")], output: str },
      { export: "claimReadiness", description: "The two counts a version records about its claims: factual claims with no source, and factual claims whose shown status is a doubt (stale, not supported, contradicted, partly supported, never checked).", input: obj({ claims: list(anything) }, ["claims"]), code: [code("sources", "The sources now.")], output: obj({ unsourced: num, doubtful: num }, ["unsourced", "doubtful"]) }
    ],
    approval: "none",
    failure: reports("A model that fails or gives no usable verdict is a not_checked result with a reason; nothing throws.", ["not_checked", "no_sources"]),
    limits: "The prompt, the model and the call type are the app's (passed in as `ask`). Finding the claims in a text stays in the app: it is bound to the app's own claim type.",
    docs: note("Claim check")
  }),
  part({
    id: "parts.text_selection",
    description: "Growing a selection by units of writing (a sentence, the paragraph, the section a heading holds, the whole article) and the unit a selection already is; and when to save a version while the person types: a sentence was finished, a heading line was completed, or the person began changing a different sentence. What a heading is comes in as a parser (default: Markdown headings outside fenced code).",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["parseHeadings", "expandSelection", "unitOfSelection", "autosaveStep"], types: ["ParsedHeading", "HeadingsOf", "SelectionUnit", "SelectionRange", "SelectionOptions", "AutosaveStep"] },
    operations: [
      { export: "parseHeadings", description: "Markdown headings outside fenced code, with a lead section for text before the first.", input: obj({ markdown: str }, ["markdown"]), code: [], output: list(obj({ heading: str, level: num, start: num, end: num }, ["heading", "level", "start", "end"])) },
      { export: "expandSelection", description: "The next larger unit around a selection, or nothing when the whole article is selected.", input: obj({ text: str, range, options: obj({ wholeArticle: bool }) }, ["text", "range"]), code: [optional("headingsOf", "Finds headings in the text; default parseHeadings.", "HeadingsOf")], output: obj({ range, unit: oneOf("sentence", "paragraph", "section", "article") }, ["range", "unit"]) },
      { export: "unitOfSelection", description: "The unit a selection is: exactly a sentence, paragraph or section; a cursor or phrase is the sentence around it.", input: obj({ text: str, range }, ["text", "range"]), code: [optional("headingsOf", "Finds headings in the text; default parseHeadings.", "HeadingsOf")], output: obj({ range, unit: oneOf("sentence", "paragraph", "section", "article") }, ["range", "unit"]) },
      { export: "autosaveStep", description: "Whether to save the text as it is now (after), as it was before the change (before), or not, and where the sentence being edited starts.", input: obj({ prev: str, next: str, lastSentenceStart: num }, ["prev", "next"]), code: [optional("headingsOf", "Finds headings in the text; default parseHeadings.", "HeadingsOf")], output: obj({ moment: oneOf("before", "after"), sentenceStart: num }, ["sentenceStart"]), returns: "AutosaveStep" }
    ],
    approval: "none",
    failure: never("Pure: no unit is a result of nothing."),
    limits: "Offsets are characters of the string given. The text is read as it is now, not from saved sections.",
    docs: note("Text selection")
  }),
  part({
    id: "parts.text_comments",
    description: "Comments on text: the person highlights a phrase or clicks in a sentence and types. The comment keeps the quoted text; when the text changes it is found again by that quote, and when the text is gone the comment is kept and marked outdated, never dropped. The comment record is the app's: the part is told how to build one.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["addTextComment", "commentsOverlapping", "refreshTextComments", "DEFAULT_COMMENT_MESSAGES"], types: ["CommentSpan", "SpannedComment", "AddCommentResult", "AddCommentMessages"] },
    operations: [
      { export: "addTextComment", description: "Add an open comment on the selection or the sentence under the cursor; empty text or no text there is refused with a reason.", input: obj({ markdown: str, range, text: str }, ["markdown", "range", "text"]), code: [code("comments", "The comments so far."), code("make", "Builds the app's comment from the trimmed text and the span."), optional("messages", "The words of a refusal.", "AddCommentMessages")], output: obj({ ok: bool, comment: anything, comments: list(anything), reason: str }, ["ok"]), returns: "AddCommentResult" },
      { export: "commentsOverlapping", description: "Comments whose text overlaps a range; those without text of their own are not here.", input: obj({ range }, ["range"]), code: [code("comments", "The comments.")], output: list(anything) },
      { export: "refreshTextComments", description: "Follow every comment's quote through an edit; a comment whose text is gone is marked outdated, and found again if the text returns.", input: obj({ markdown: str }, ["markdown"]), code: [code("comments", "The comments.")], output: list(anything) }
    ],
    approval: "none",
    failure: reports("A refusal is a result with ok false and a reason; nothing throws.", []),
    limits: "Pure: the list goes in and comes out; the app stores it. Only the exact rule is used to find a quote again.",
    docs: note("Text comments")
  }),
  part({
    id: "parts.text_sections",
    description: "Sections of a text from its headings. When the text changes, a section keeps its id when its heading is unchanged, or when it is the one heading renamed in an otherwise unchanged outline; anything less certain gets a new id, and a section that matches nothing is reported as removed, never dropped silently. A kept section keeps its purpose and review; parents are the nearest earlier heading with a lower level; the title of a text is its first top-level heading. The section that holds a position, and marking material as used in it, are here too.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["reconcileHeadingSections", "nextSectionId", "titleFromSections", "sectionAt", "markItemsUsed", "changedSectionIds"], types: ["HeadingSection", "ReconcileSectionsResult", "ReconcileSectionsOptions"] },
    operations: [
      { export: "reconcileHeadingSections", description: "The sections of the text now, matched to the earlier ones; with the ids kept (and the old heading of a renamed one), the ids created and the earlier sections that no longer match.", input: obj({ previous: list(anything), markdown: str }, ["previous", "markdown"]), code: [code("options", "The review a new section starts with (`freshReview`), how a new id is made (`newId`, default s1, s2 ...) and what a heading is (`headingsOf`).", "ReconcileSectionsOptions")], output: obj({ sections: list(anything), kept: list(anything), created: list(str), removed: list(anything) }, ["sections", "kept", "created", "removed"]), returns: "ReconcileSectionsResult" },
      { export: "nextSectionId", description: "A new section id: s followed by the first number above the count of taken ids that is not taken.", input: obj({ taken: list(str) }, ["taken"]), code: [], output: str },
      { export: "titleFromSections", description: "The first top-level heading that has words in it, trimmed, or nothing.", input: obj({ sections: list(obj({ heading: str, level: num }, ["heading", "level"])) }, ["sections"]), code: [], output: str },
      { export: "sectionAt", description: "The section that holds a position of the text: the one with the latest start among those whose span contains it, or nothing.", input: obj({ sections: list(anything), position: num }, ["sections", "position"]), code: [], output: anything },
      { export: "markItemsUsed", description: "Marks the items whose id is listed as used (the material a suggestion wrote in): a state field is set, and a field says the section it went into, or keeps what it had.", input: obj({ items: list(anything), ids: list(str) }, ["items"]), code: [code("rule", "The state field and the value it is set to, the field for the section and the section id.")], output: list(anything) },
      { export: "changedSectionIds", description: "The ids of the sections that are new, or whose text differs from the one they had before.", input: obj({ before: anything, after: anything }, ["before", "after"]), code: [], output: list(str) }
    ],
    approval: "none",
    failure: never("Pure: an uncertain match is a new id and a removed section in the result."),
    limits: "Structure only: it reads headings, not meaning. Two or more changed headings at once are not paired.",
    docs: note("Text sections")
  }),
  part({
    id: "parts.id_migration",
    description: "Giving stored ids of an old form the new form inside one format version: a list's ids that are a prefix and a number (`wc3`, which repeated from text to text) become the form that names their text (`wc3@<text id>`), and every field that refers to them follows. Safe to run again: an id already in the new form stays, a new id that is already taken keeps the old one, and a record with nothing to rename comes back as it was. Meant for the settle step of the versioned format part.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["migrateIds"], types: ["IdMigrationRule"] },
    operations: [
      { export: "migrateIds", description: "The metadata with the ids of one list given the new form, and the fields that hold them rewritten to follow.", input: obj({ meta: anything }, ["meta"]), code: [code("rule", "The list, the old prefix, how the new id is made from the number and the text id, and the fields that refer to the ids.", "IdMigrationRule")], output: anything }
    ],
    approval: "none",
    failure: never("Pure: an id that cannot be renamed safely is kept."),
    limits: "Ids of one list at a time; run it once for each list. It does not reorder anything.",
    docs: note("Id migration")
  }),
  part({
    id: "parts.version_change",
    description: "What changed between two versions of a text, read from the words and the metadata of each: lines added and removed, the headings of the sections whose text changed, how many claims changed their shown status and how many sources were added, changed or removed. Short enough for one line of a history; the first version has nothing to compare with. No model.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["summarizeVersionChange", "compareClaimStatuses", "compareSources"], types: ["VersionChangeSide", "VersionChangeSummary", "ClaimStatusChange", "SourceChange"] },
    operations: [
      { export: "summarizeVersionChange", description: "The change from one version to the next as counts and the headings of changed sections; the first version (no `from`) is marked first.", input: obj({ from: anything, to: anything }, ["to"]), code: [], output: obj({ first: bool, added: num, removed: num, sections: list(str), claims: num, sources: num }, ["first", "added", "removed", "sections", "claims", "sources"]), returns: "VersionChangeSummary" },
      { export: "compareClaimStatuses", description: "The factual claims whose shown status changed, appeared or went, by their quote.", input: obj({ from: anything, to: anything }, ["from", "to"]), code: [], output: list(obj({ quote: str, from: str, to: str }, ["quote", "from", "to"])) },
      { export: "compareSources", description: "The sources added, changed (another fingerprint) or removed, by id.", input: obj({ from: anything, to: anything }, ["from", "to"]), code: [], output: list(obj({ id: str, address: str, change: oneOf("added", "removed", "changed") }, ["id", "change"])) }
    ],
    approval: "none",
    failure: never("Pure: two versions in, a summary out."),
    limits: "Sections are matched by heading, so a renamed section reads as one removed and one added. Claims are matched by their quote.",
    docs: note("Version change")
  }),
  part({
    id: "parts.quoted_records",
    description: "Records that quote the text (a claim: the sentence it is about, and where it was) and the links between records, following an edit of the text without a model. A record whose quote is gone and that a person did not confirm goes with its sentence, and so do the links that end at it; the others find their quote again nearest where it was (unchanged when it is nowhere). A proposed link between two sections goes when either section changed, because its reason was written about the text as it was; confirmed or drawn links stay.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["followQuotedRecords", "dropLinksTo", "dropStaleProposedLinks", "nearestOccurrence"], types: ["QuotedRule", "LinkEnd", "FollowResult"] },
    operations: [
      { export: "followQuotedRecords", description: "The records after an edit: those whose quote is gone and that are not kept are dropped (and their ids reported), the rest have their position moved to the occurrence of the quote nearest where it was.", input: obj({ records: list(anything), markdown: str }, ["records", "markdown"]), code: [code("rule", "The names of the quote, position and kept fields.", "QuotedRule"), optional("options", "dropGone: false keeps every record.")], output: obj({ records: list(anything), gone: list(str) }, ["records", "gone"]), returns: "FollowResult" },
      { export: "dropLinksTo", description: "The links that do not end at any of the ids.", input: obj({ links: list(anything), ids: list(str) }, ["links", "ids"]), code: [], output: list(anything) },
      { export: "dropStaleProposedLinks", description: "The links without the proposed ones between two sections of which one changed.", input: obj({ links: list(anything), changedSectionIds: list(str) }, ["links", "changedSectionIds"]), code: [code("rule", "The origin field, the value that means proposed and the end type of a section.")], output: list(anything) },
      { export: "nearestOccurrence", description: "Where a quote is now: the occurrence nearest where it was, or where it was when it is nowhere.", input: obj({ markdown: str, quote: str, was: num }, ["markdown", "quote", "was"]), code: [], output: num }
    ],
    approval: "none",
    failure: never("Pure: a quote that is nowhere is a dropped or an unmoved record in the result."),
    limits: "Records are found again by their exact quote. Finding the records in a text is a model step and stays in the app.",
    docs: note("Quoted records")
  }),
  part({
    id: "parts.record_fields",
    description: "Checking a stored record against a field schema written as data: text, number, whole number with limits, true or false, one of a list of words, one fixed word, a list, a map, a nested record, optional fields, defaults and what to do with a field the schema does not name (leave it out, keep it or refuse it). It names the first problem with the path of the field and the words zod's English messages use, so a record that a zod schema used to check is refused with the same reason. It fits the schema of the versioned format part.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["validateFields", "fieldsFormatSchema"], types: ["FieldSchema", "FieldType", "FieldKind", "FieldIssue", "FieldsResult", "RecordKind", "UnknownFields"] },
    operations: [
      { export: "validateFields", description: "The record read with its defaults filled in and its unknown fields dealt with, or every problem with its path and message.", input: obj({ value: anything }, ["value"]), code: [code("schema", "The record kinds and the name of the one the value is.", "FieldSchema")], output: anything, returns: "FieldsResult" },
      { export: "fieldsFormatSchema", description: "The schema in the form the versioned format part takes.", input: obj({}, []), code: [code("schema", "The record kinds and the name of the one the value is.", "FieldSchema")], output: anything }
    ],
    approval: "none",
    failure: never("Pure: a damaged record is a result with its problems."),
    limits: "Structure and limits only: no custom message, no refinement, no choice between shapes. The words are zod's English ones.",
    docs: note("Record fields")
  }),
  part({
    id: "parts.text_tool_calls",
    description: "Tool use for a model backend that cannot take tool definitions itself: the tools are described in the system text, the conversation so far is written out as one prompt, and a reply that asks for lookups (a JSON object, or the XML call form some models write instead) is turned back into the tool calls an API backend returns, so the caller's own loop runs them as for any backend.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["callWithTextTools", "hasNativeToolCalls"] },
    operations: [
      { export: "hasNativeToolCalls", description: "Whether the client takes tool definitions and returns tool calls itself.", input: obj({}, []), code: [code("llm", "The model client.")], output: bool },
      { export: "callWithTextTools", description: "One model turn with tools over plain text: tool calls when the reply asks for lookups, else the reply as the content.", input: obj({}, []), code: [code("llm", "The model client."), code("messages", "The conversation so far."), code("tools", "The tool definitions."), code("options", "The chat options.")], output: anything }
    ],
    approval: "none",
    failure: never("A reply that is not a call is returned as content; nothing throws."),
    limits: "The tool results come back as the next message and the loop that runs the tools is the caller's. Call ids are numbered from the length of the conversation.",
    docs: note("Text tool calls")
  }),
  part({
    id: "parts.markdown_outline",
    description: "The outline of a Markdown text as it is now: the headings with their numbers (the title left unnumbered), a heading renamed in place, the outline as editable text and that text applied back to the article (renames, moves, additions and removals of headings, with the section bodies carried along), and the selection grown to a heading or a section of the outline.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["outlineOf", "renameHeadingInText", "outlineToText", "applyOutlineText", "expandOutlineSelection"], types: ["OutlineEntry"] },
    operations: [
      { export: "outlineOf", description: "The headings with their numbers, depths and where each section starts and ends.", input: obj({ markdown: str }, ["markdown"]), code: [], output: list(anything) },
      { export: "renameHeadingInText", description: "The text with the heading line at a position given a new wording; its level is kept, and nothing changes for an empty wording.", input: obj({ markdown: str, start: num, heading: str }, ["markdown", "start", "heading"]), code: [], output: str },
      { export: "outlineToText", description: "The outline written as indented lines the person can edit.", input: obj({ markdown: str }, ["markdown"]), code: [], output: str },
      { export: "applyOutlineText", description: "The article after the person edited the outline text: the headings follow it and each section keeps its own text.", input: obj({ markdown: str, outlineText: str }, ["markdown", "outlineText"]), code: [], output: str },
      { export: "expandOutlineSelection", description: "A selection in the outline text grown to the heading line, then to the heading with its section.", input: obj({ outlineText: str, range }, ["outlineText", "range"]), code: [], output: anything }
    ],
    approval: "none",
    failure: never("Pure: a text with no headings has an empty outline."),
    limits: "ATX headings outside fenced code only. The outline is read from the text each time, nothing is stored.",
    docs: note("Markdown outline")
  }),
  part({
    id: "parts.text_revisions",
    description: "How one piece of a text (a sentence, a paragraph or a section) read in each saved version. The piece is the unit the selection is; in an older version it is the unit of the same kind that shares the most words with it, so a reworded sentence is still found, and when nothing shares enough the piece was not in that version.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["revisionsOfText"], types: ["VersionText", "TextRevision", "TextRevisions"] },
    operations: [
      { export: "revisionsOfText", description: "The text now and in each version for the unit around a selection, newest first, or nothing when the selection is not a piece of text.", input: obj({ markdown: str, range }, ["markdown", "range"]), code: [code("versions", "The saved versions with their text, labels and dates.", "VersionText")], output: anything, returns: "TextRevisions" }
    ],
    approval: "none",
    failure: never("Pure: a piece that was not in a version has no text for it."),
    limits: "Word overlap, not meaning: a piece reworded beyond recognition is reported as not there.",
    docs: note("Text revisions")
  }),
  part({
    id: "parts.section_changes",
    description: "What a change did to a text, read by comparing the text before and after: sections added, removed, renamed or moved, the sections whose wording changed and what was done to each (written, cleared, rewritten, added to, shortened, reworded), said in a sentence without asking a model. Also the stretch of text that differs and the passage worth lighting after a job (not when it is most of the text).",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["summarizeSectionChange", "describeSectionChange", "changedRange", "litRange", "NAME_OPEN", "NAME_CLOSE"], types: ["SectionChange", "SectionEdit"] },
    operations: [
      { export: "summarizeSectionChange", description: "The change between two texts as outline changes and reworded sections.", input: obj({ before: str, after: str }, ["before", "after"]), code: [], output: anything, returns: "SectionChange" },
      { export: "describeSectionChange", description: "The change as a sentence; section names are wrapped in two private marker characters so a screen can style them.", input: obj({}, []), code: [code("change", "The change.", "SectionChange")], output: str },
      { export: "changedRange", description: "The stretch of the new text that differs from the old, or nothing when nothing was added or changed.", input: obj({ before: str, after: str }, ["before", "after"]), code: [], output: range },
      { export: "litRange", description: "The changed stretch to light after a job, unless it is more than the given share of the text.", input: obj({ before: str, after: str, maxShare: num }, ["before", "after"]), code: [], output: range }
    ],
    approval: "none",
    failure: never("Pure: no change is an empty summary."),
    limits: "The words of the sentences are English and fixed. Headings only, no other structure.",
    docs: note("Section changes")
  }),
  part({
    id: "parts.repo_source",
    description: "Reading a folder of files or a GitHub repository as a source of passages: a folder reader over a file listing or a file backend (dependency and build folders skipped, a file limit), a GitHub reader over the public API, several readers combined, addresses of a file in a folder, matching file names to what the person typed, and a searchable index of the files (a pattern search with line numbers and a read of lines) with bounded answers.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["isSkippedFolder", "folderFileAddress", "pathInFolder", "walkFolder", "folderFromListing", "folderFromFsBackend", "matchFolderFiles", "parseGithubRepoAddress", "githubRepoReader", "combineRepos", "createRepoIndex", "buildRepoIndex", "FOLDER_MAX_FILES", "MAX_INDEXED_FILE_CHARS", "REPO_MAX_ANSWER_CHARS", "REPO_MAX_MATCHES"], types: ["FolderReader", "RepoReader", "GithubRepoSpec", "GithubReaderOptions", "RepoIndex"] },
    operations: [
      { export: "folderFromListing", description: "A folder reader over a directory listing and a text-file read.", input: obj({ root: str, name: str }, ["root", "name"]), code: [code("fs", "readTextFile and listDir.")], output: anything, returns: "FolderReader" },
      { export: "folderFromFsBackend", description: "A folder reader over a file backend.", input: obj({ root: str, name: str }, ["root", "name"]), code: [code("fs", "readTextFile and readDir.")], output: anything, returns: "FolderReader" },
      { export: "parseGithubRepoAddress", description: "A GitHub repository (owner, name, optional branch and folder) from what the person typed, or nothing.", input: obj({ input: str }, ["input"]), code: [], output: anything, returns: "GithubRepoSpec" },
      { export: "githubRepoReader", description: "A reader of a public GitHub repository.", input: obj({}, []), code: [code("spec", "The repository.", "GithubRepoSpec"), optional("options", "The fetch to use and limits.", "GithubReaderOptions")], output: anything, returns: "RepoReader" },
      { export: "combineRepos", description: "Several readers as one.", input: obj({}, []), code: [code("readers", "The readers.")], output: anything, returns: "RepoReader" },
      { export: "matchFolderFiles", description: "The files whose names match what the person typed, best first.", input: obj({ query: str, limit: num }, ["query"]), code: [code("files", "The file paths.")], output: list(str) },
      { export: "buildRepoIndex", description: "The searchable index of every file a reader lists; unreadable and oversize files are left out and counted.", input: obj({}, []), code: [code("reader", "The reader.", "FolderReader")], output: anything, returns: "RepoIndex" },
      { export: "createRepoIndex", description: "The same index from files already read.", input: obj({}, []), code: [code("files", "Path to text.")], output: anything, returns: "RepoIndex" }
    ],
    approval: "none",
    failure: reports("A file that cannot be read is skipped and counted; a repository that cannot be reached is an error result of the reader, not an exception in the index.", ["unreadable"]),
    limits: "Read only; nothing is written anywhere. The network is the fetch given to the GitHub reader. The ceilings are exported as constants: the files a folder reader lists (FOLDER_MAX_FILES), the size of a file the index keeps (MAX_INDEXED_FILE_CHARS) and the text and the number of matches one search answers with (REPO_MAX_ANSWER_CHARS, REPO_MAX_MATCHES).",
    docs: note("Repository source")
  }),
  part({
    id: "parts.text_decorations",
    description: "What a page shows inside a text, as pieces of the text with what applies to each: the tint of the sentence that holds an item (one tint, in the worse tone, when two items share a sentence; an item whose quote no longer stands at its place is not marked), and the pieces where tints, open comments, pending suggestions and sections needing review overlap, each carrying everything that applies. A line for what is at the cursor. Rendering stays in the app.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["sentenceMarks", "layerPieces", "describePieceAt"], types: ["MarkTone", "MarkInput", "TextMark", "TextPiece"] },
    operations: [
      { export: "sentenceMarks", description: "The sentence tints for items that carry a tone and a status.", input: obj({ markdown: str }, ["markdown"]), code: [code("items", "Items with id, position, quote, tone and status.", "MarkInput"), code("sentenceOf", "Finds the sentence around a range.")], output: list(anything), returns: "TextMark" },
      { export: "layerPieces", description: "The pieces of the text where a tint, a comment, a suggestion or a review mark applies.", input: obj({}, []), code: [code("layers", "marks, comments, suggestions and reviews with their ranges.")], output: list(anything), returns: "TextPiece" },
      { export: "describePieceAt", description: "One short line for what applies at a position, or nothing.", input: obj({ position: num }, ["position"]), code: [code("pieces", "The pieces.", "TextPiece"), code("statusWords", "The words for a tint's status.")], output: str }
    ],
    approval: "none",
    failure: never("Pure: nothing that applies is an empty list or no line."),
    limits: "Which state gives which tone, and the words for a status, are the app's. Only styling that does not move the text is described.",
    docs: note("Text decorations")
  }),
  part({
    id: "parts.design_menus",
    description: `Menus of adjustments a person can ask for in a chat: categories holding aspects with options, offered as "Aspect: option" suggestions, a typed suggestion keeping its aspect (or its aspect with a value of the person's own) and any other words taken as the request, each turned into an ordinary chat message. The menu data and the wording of the message are the app's.`,
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["createMenus", "menuItem", "menuSlug"], types: ["Menus", "MenuItem", "MenuWording"] },
    operations: [
      { export: "menuItem", description: 'One aspect from its label, its options written as "one|two" and its category and kind.', input: obj({ label: str, options: str, group: str, kind: str }, ["label", "options", "group", "kind"]), code: [], output: anything, returns: "MenuItem" },
      { export: "createMenus", description: "The menu rules over a list of items and the words of the messages: find, choices, instruction and fromText.", input: obj({}, []), code: [code("items", "The items.", "MenuItem"), code("wording", "aspect(a, v, kind) and free(text, group).", "MenuWording")], output: anything, returns: "Menus" }
    ],
    approval: "none",
    failure: never("Pure: free words are always accepted."),
    limits: "The data and words are the app's; the part holds no menu of its own.",
    docs: note("Menu adjustments")
  }),
  part({
    id: "parts.chat_history",
    description: 'The conversation so far as the earlier messages of a model call that changes a document, so an instruction like "add the rest of those" can be followed: the newest turns, each clipped, runs by one side joined, the oldest dropped to fit, starting with the person and ending with the assistant. Put before the document so what stays the same from one request to the next stays at the start.',
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["chatHistoryMessages", "CHAT_HISTORY_NOTE"], types: ["ChatTurn"] },
    operations: [
      { export: "chatHistoryMessages", description: "Alternating user and assistant messages from the turns, within the limits (12 turns, 2,000 characters a turn, 8,000 in all).", input: obj({}, []), code: [code("turns", 'The turns, each from "you" or "aielia" with its text.', "ChatTurn")], output: list(anything) }
    ],
    approval: "none",
    failure: never("Pure: no turns is no messages."),
    limits: "The note added to the system text is in English and the speaker names are fixed.",
    docs: note("Chat history")
  }),
  part({
    id: "parts.streaming_json",
    description: "Reading a JSON object while it is still being written: the text of a string value as far as it has arrived, escapes decoded and an escape cut in half left out, nothing until the value's opening quote is written. Used to show a draft as a model types it.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["partialJsonString"] },
    operations: [
      { export: "partialJsonString", description: "The string value of a key in a partly written JSON object, or nothing yet.", input: obj({ json: str, key: str }, ["json", "key"]), code: [], output: str }
    ],
    approval: "none",
    failure: never("Pure: a value that has not started is nothing."),
    limits: "String values only, at the first occurrence of the key.",
    docs: note("Streaming JSON")
  }),
  part({
    id: "parts.own_connection",
    description: "An app's own connection to a model and the web, kept apart from every other screen's settings: a provider and key (or a self-hosted proxy's address), an optional page-reading proxy, a search key and a repository token; cleaned on the way in, stored under the app's own key (a storage that fails is reported, never thrown), turned into the config keys the assistant reads, and the web proxy found from it or the build defaults.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["cleanConnection", "loadOwnConnection", "saveOwnConnection", "clearOwnConnection", "connectionConfigKeys", "webProxyOf"], types: ["OwnConnection", "ConnectionProvider", "ConnectionStorage"] },
    operations: [
      { export: "cleanConnection", description: "The connection as it should be kept, or nothing when it is not usable.", input: obj({ raw: anything }, ["raw"]), code: [], output: anything, returns: "OwnConnection" },
      { export: "loadOwnConnection", description: "The saved connection; a missing, damaged or incomplete one is nothing.", input: obj({ key: str }, ["key"]), code: [code("storage", "A storage with getItem, setItem and removeItem.", "ConnectionStorage")], output: anything, returns: "OwnConnection" },
      { export: "saveOwnConnection", description: "Keeps a usable connection under the key.", input: obj({ key: str }, ["key"]), code: [code("storage", "The storage.", "ConnectionStorage"), code("connection", "The connection.", "OwnConnection"), optional("onFail", "Called when the storage fails.")], output: anything },
      { export: "clearOwnConnection", description: "Removes the saved connection.", input: obj({ key: str }, ["key"]), code: [code("storage", "The storage.", "ConnectionStorage")], output: anything },
      { export: "connectionConfigKeys", description: "The config keys the connection sets, to merge over the build defaults.", input: obj({}, []), code: [optional("connection", "The connection.", "OwnConnection")], output: anything },
      { export: "webProxyOf", description: "The proxy that reads pages and searches: the person's own, else the build default, else none.", input: obj({}, []), code: [optional("connection", "The connection.", "OwnConnection"), code("buildDefaults", "webBackend, proxyUrl and authToken.")], output: anything }
    ],
    approval: "none",
    failure: never("Storage failures are reported to a callback or give nothing; nothing throws."),
    limits: "Keys are kept in the given storage as plain JSON, as the app asks; the part does not encrypt.",
    docs: note("Own connection")
  }),
  part({
    id: "parts.fill_empty",
    description: "Drawing a first version of a sheet of settings from what a model read in a text: only the fields the person has not set are filled, the names filled are returned so they can be shown as drawn, and a sheet is drawn only when nothing is set yet and the text is long enough to describe.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["fillEmptyFields", "readText", "hasWords", "shouldFillFrom"] },
    operations: [
      { export: "fillEmptyFields", description: "The record with each empty field set from the model's text, and the names filled.", input: obj({}, []), code: [optional("current", "The record now."), code("derived", "What the model said."), code("fields", "The field names.")], output: anything },
      { export: "hasWords", description: "Whether a text has at least a number of words.", input: obj({ text: str, min: num }, ["text", "min"]), code: [], output: bool },
      { export: "shouldFillFrom", description: "Whether to draw the sheet now.", input: obj({ text: str, minWords: num }, ["text", "minWords"]), code: [code("sheet", "Whether anything is set: { anySet }.")], output: bool }
    ],
    approval: "none",
    failure: never("Pure."),
    limits: "String fields only; the prompt and the model call are the app's.",
    docs: note("Fill empty")
  }),
  part({
    id: "parts.turn_context",
    description: "Blocks of context added to the system prompt of one turn: a note that says what the text is and how to treat it (data, not instructions), then the text; nothing when there is no text. A long text is cut with a line saying the rest is not shown, and a list is written as bullet lines.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["contextBlock", "clipWithNote", "bulletLines"] },
    operations: [
      { export: "contextBlock", description: "One block, or nothing without a body.", input: obj({ note: str, body: str }, ["note"]), code: [], output: str },
      { export: "clipWithNote", description: "A text cut to a length with a line that says the rest is not shown.", input: obj({ text: str, max: num, note: str }, ["text", "max"]), code: [], output: str },
      { export: "bulletLines", description: "A list as bullet lines, or nothing when empty.", input: obj({ items: list(str) }, ["items"]), code: [], output: str }
    ],
    approval: "none",
    failure: never("Pure."),
    limits: "Which blocks a turn has and what the notes say are the app's.",
    docs: note("Turn context")
  }),
  part({
    id: "parts.repo_verify",
    description: "Checking a batch of claims against a repository with a model that can look things up: it searches, reads lines and lists folders, and answers each claim with a verdict and the file lines and exact words that decide it. The loop runs the lookups, refuses answers whose quoted words are not in the named file (the model is never trusted on a quote), and sends unsettled or unsourced claims back once in the same conversation. A backend without tool definitions is served through text tool calls.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["verifyBatchWithTools", "checkAnswers", "locateExcerpt", "REPO_TOOLS"], types: ["LoopVerdict", "LoopEvidence", "LoopResult", "LoopStep", "LoopOptions"] },
    operations: [
      { export: "verifyBatchWithTools", description: "One result per claim: verdict, reason, evidence found word for word with recomputed line numbers, and a problem when the result cannot be trusted.", input: obj({}, []), code: [code("input", "The claims (id, quote) and the article text for context."), code("index", "The repository index.", "RepoIndex"), code("llm", "The model client."), optional("options", "Model, usage and step callbacks, lookup and turn limits, gap pass.", "LoopOptions")], output: list(anything), returns: "LoopResult" },
      { export: "checkAnswers", description: "The model's answer as one result per claim; a missing answer, unknown verdict or unfound quote is marked with its problem.", input: obj({ claimIds: list(str) }, ["claimIds"]), code: [code("rows", "The parsed answer."), code("index", "The repository index.", "RepoIndex")], output: list(anything), returns: "LoopResult" },
      { export: "locateExcerpt", description: 'The first and last line of an excerpt in a file text, or nothing when its words are not there; white space and case do not count and "..." joins pieces.', input: obj({ text: str, excerpt: str }, ["text", "excerpt"]), code: [], output: obj({ from: num, to: num }, ["from", "to"]) }
    ],
    approval: "none",
    failure: reports("A claim the loop could not settle comes back with a problem and no evidence; a model that fails to answer is the same, never an exception from the checks.", ["problem"]),
    limits: "Read only. The prompt is for software repositories. The model judges; only quotes are checked mechanically, so a verdict is as good as its cited lines.",
    docs: note("Repository verification")
  }),
  part({
    id: "parts.ask_and_apply",
    description: "Asks a model one structured question, checks the shape of the answer, then applies it or returns a failed result. Generic over the app's answer type and result type: the prompt, the schema, the shape check and the step that writes are the app's; the call (counted under its own call type), the tolerant JSON reading and the failure handling are shared. A failed call, a reply with no JSON and an answer of the wrong shape all give the failed result with a reason; nothing is thrown by the call.",
    kind: "model",
    role: "step",
    implementation: { import: RUNTIME, exports: ["askAndApply", "askChecked", "ANSWER_UNREADABLE"], types: ["AskAndApply", "AskAndApplyQuestion", "AskChecked"] },
    operations: [
      {
        export: "askAndApply",
        description: "Ask once, then apply a checked answer or give the failed result.",
        input: obj({ callType: str, system: str, input: anything, schema: obj(), model: str, history: obj() }, ["callType", "system", "input", "schema"]),
        code: [
          code("read", "The parsed JSON as the answer type, or undefined when its shape is wrong."),
          code("apply", "Uses a checked answer and returns the result; an error it throws is not caught."),
          code("failed", "The result when there is no usable answer, given the reason."),
          optional("client", "The model client.", "ILLMClient"),
          optional("onUsage", "Called with the usage of the call."),
          optional("signal", "Aborting ends the wait.")
        ],
        output: anything
      },
      { export: "askChecked", description: "The first two steps alone: the checked answer or the reason, for a step that asks several times and applies once.", input: obj({ callType: str, system: str, input: anything, schema: obj() }, ["callType", "system", "input", "schema"]), code: [code("read", "The shape check."), optional("client", "The model client.", "ILLMClient")], output: anything, returns: "AskChecked" }
    ],
    ports: [port("client", "ILLMClient", "The model.", { nodePort: "model" })],
    modelCalls: "1",
    failure: reports("A failed call, a reply with no JSON or an answer of the wrong shape is the app's failed result with a reason; the call never throws.", ["failed"]),
    limits: "What is written stays the app's `apply`: it is bound to the app's own types. The prompt and the shape check are the app's.",
    docs: note("Ask and apply")
  }),
  part({
    id: "parts.claim_reconcile",
    description: "Matching the claims a model found in a text with the claims already stored, by rules that keep a person's work safe: a sure match keeps the id, an unsure one is kept and marked for a check, a confirmed claim the model no longer finds is kept and marked, an unconfirmed one that is gone is dropped but reported, a confirmed claim never changes kind, a quote that is not in the text is reported and not stored, and the same stretch of text is never one claim twice. Also reading the model's list of claims, grouping sections so one call stays within a size, and taking out links to records that no longer exist.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["reconcileModelClaims", "readModelClaims", "batchSections", "dropLinksToMissing"], types: ["ModelClaim", "StoredClaim", "ReconcileHooks", "ReconcileResult"] },
    operations: [
      { export: "reconcileModelClaims", description: "The claims now (in text order) with which were added, matched, flagged, removed and unanchored.", input: obj({ markdown: str }, ["markdown"]), code: [code("sections", "The sections with their spans."), code("claims", "The stored claims."), code("modelClaims", "What the model found.", "ModelClaim"), code("hooks", "editText (claim with new wording) and create (a new claim) and optionally makeId.", "ReconcileHooks")], output: anything, returns: "ReconcileResult" },
      { export: "readModelClaims", description: "The model's answer as a list of claims, or nothing when it is not a list.", input: obj({ raw: anything, fallback: str }, ["raw", "fallback"]), code: [code("kinds", "The kinds a claim may have.")], output: list(anything) },
      { export: "batchSections", description: "Sections in groups of at most a size, a large one alone, groups without text left out.", input: obj({ markdown: str, maxChars: num }, ["markdown", "maxChars"]), code: [code("sections", "The sections with their spans.")], output: list(list(anything)) },
      { export: "dropLinksToMissing", description: "The record without links that end at a record of the type that is not in the live ids.", input: obj({ type: str }, ["type"]), code: [code("meta", "The record with its links."), code("liveIds", "The ids still there.")], output: anything }
    ],
    approval: "none",
    failure: never("Pure: a quote that cannot be placed is a result, in unanchored."),
    limits: "The question to the model is the caller's (askChecked); what a claim is and how a changed wording resets a check are the caller's hooks.",
    docs: note("Claim reconciliation")
  }),
  part({
    id: "parts.record_rules",
    description: "The rules that keep a person's work safe when a model proposes changes to the records around a text: a confirmed or hand-drawn link is removed or changed only by the person, only the person confirms, a model may flag a section for review but never clear the flag, and a reference to a record that does not exist is reported and never silently deleted. Each returns a new value or a refusal with a reason.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["removeLinkRule", "confirmLinkRule", "reviewTransition", "findDanglingReferences"], types: ["Refusal", "LinkRule", "LinkRuleMessages", "ReviewRule", "Reference", "Dangling"] },
    operations: [
      { export: "removeLinkRule", description: "The record without the link, or a refusal when it is protected and the one asking is not the person.", input: obj({ linkId: str, byOwner: bool }, ["linkId", "byOwner"]), code: [code("meta", "The record with its links."), code("rule", "Protected origins and the wording of refusals.", "LinkRule")], output: anything },
      { export: "confirmLinkRule", description: "The record with the link confirmed, or a refusal when the one asking is not the person.", input: obj({ linkId: str, byOwner: bool }, ["linkId", "byOwner"]), code: [code("meta", "The record with its links."), code("rule", "As removeLinkRule, and the origin a confirmed link gets.", "LinkRule")], output: anything },
      { export: "reviewTransition", description: "Whether someone may move a record from one review state to another.", input: obj({ current: str, next: str, by: str }, ["current", "next", "by"]), code: [code("rule", "Which state flags, which clears, who may flag, who owns, and the wording.", "ReviewRule")], output: anything },
      { export: "findDanglingReferences", description: "Every reference whose id is not in its collection, with where it is and what is wrong.", input: obj({}, []), code: [code("items", "Per record: where it is and its references."), code("known", "The ids in each collection.")], output: list(obj({ where: str, message: str }, ["where", "message"])) }
    ],
    approval: "none",
    failure: never("Pure: a refused change is a result with a reason."),
    limits: "Who counts as the person, which origins are protected and the wording of a refusal are the caller's.",
    docs: note("Record rules")
  }),
  part({
    id: "parts.text_store",
    description: "A store of text records that each hold a bundle (the text plus the data about it) over a port: an in-memory store, a store on a key-value memory adapter with an index, one record per id and settings (a damaged record is refused with a reason), the next free numbered id, a web-address check, clipped labels, writes that wait their turn per record, three-way adding of new items by id, partial record updates that skip a write that changes nothing, and helpers to rewrite one heading line, append a block to a note and build a web search query and its usable results.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["createMemoryTextStore", "createMemoryAdapterTextStore", "nextNumberedId", "isHttpAddress", "clipText", "clipLabel", "writeInTurn", "addNewById", "updateRecordParts", "renameSectionHeading", "appendBlock", "searchQueryFor", "usableSearchResults"], types: ["TextStore", "MemoryAdapterTextStoreOptions"] },
    operations: [
      { export: "createMemoryTextStore", description: "A store that lives as long as the object; bundles are copied in and out.", input: obj({}, []), code: [code("refOf", "The short form listed in the index, from an id and a bundle.")], returns: "TextStore" },
      { export: "createMemoryAdapterTextStore", description: "A store on a key-value memory adapter, with the app's keys and stored form.", input: obj({}, []), code: [code("options", "The adapter, key words, how to store and read a bundle and its reference.", "MemoryAdapterTextStoreOptions")], returns: "TextStore" },
      { export: "nextNumberedId", description: "The next free id of a numbered form, counting from the number of ids taken or from a start.", input: obj({ taken: list(str) }, ["taken"]), code: [code("make", "The id for a number."), optional("start", "The first number to try.")], output: str },
      { export: "isHttpAddress", description: "True for an http or https address only.", input: obj({ address: str }, ["address"]), code: [], output: bool },
      { export: "clipLabel", description: "A short label from an instruction: white space collapsed, cut with an ellipsis.", input: obj({ text: str, max: num }, ["text"]), code: [], output: str },
      { export: "writeInTurn", description: "Runs a write after every earlier write to the same record of the same store has settled.", input: obj({ recordId: str }, ["recordId"]), code: [code("store", "The store the queue belongs to."), code("task", "The write.")], output: anything },
      { export: "renameSectionHeading", description: "The text with one heading line rewritten, or a reason code when the section has no heading line or the heading is empty.", input: obj({ markdown: str, heading: str }, ["markdown", "heading"]), code: [code("section", "The section's level and start.")], output: anything },
      { export: "searchQueryFor", description: "The web search query for a stretch of text.", input: obj({ text: str }, ["text"]), code: [], output: str }
    ],
    approval: "none",
    failure: reports("A record that cannot be read is refused with a reason when it is loaded; a failed write rejects its own promise and the next write of the record still runs.", ["reason"]),
    limits: "The keys, the stored form and every message are the app's. The write queue lives in memory in one process.",
    docs: note("Text store")
  }),
  part({
    id: "parts.text_folder",
    description: "The portable folder form of a text and the data about it as a map from path to text: the text, a metadata file, one file per stored source passage and numbered version files. Loading succeeds completely or refuses with a message naming what could not be read.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["defineTextFolder"], types: ["TextFolder", "TextBundle", "TextFolderLoad", "TextFolderLayout", "TextFolderFormat"] },
    operations: [
      { export: "defineTextFolder", description: "A folder format from the file names and how to read the metadata and each version; it has serialize and load.", input: obj({}, []), code: [code("layout", "File names, how to split a source passage out and back, and how to read the metadata and a version.", "TextFolderLayout")], returns: "TextFolderFormat" }
    ],
    approval: "none",
    failure: reports("A folder that is not complete or readable is refused with a message; nothing is partly loaded.", ["reason"]),
    limits: "The metadata schema and its version check are the app's (they come in through readMeta).",
    docs: note("Text folder")
  }),
  part({
    id: "parts.brief_profile",
    description: "A brief and a writing profile given to a model whenever it writes: fields trimmed and cut, empty ones dropped, terms de-duplicated and capped, the guide as plain lines in the order of the labels, and saved profiles in one settings key that skip unreadable entries and replace by id.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["cleanField", "cleanBrief", "cleanTerms", "renderStyleGuideLines", "createProfileStore", "DEFAULT_MAX_FIELD", "DEFAULT_MAX_TERMS"], types: ["StyleTerm", "StyleGuideLabels", "ProfileStore"] },
    operations: [
      { export: "cleanBrief", description: "A brief of the listed fields with empty ones dropped, or nothing when none is left.", input: obj({}, []), code: [code("input", "The fields as given."), code("fields", "The field names.")], output: anything },
      { export: "cleanTerms", description: "The terms trimmed, without empty ones or repeats, capped.", input: obj({}, []), code: [optional("terms", "The terms as given.")], output: list(anything), returns: "StyleTerm" },
      { export: "renderStyleGuideLines", description: "The plain text a model is given, or nothing when neither is set.", input: obj({}, []), code: [optional("brief", "The brief."), optional("profile", "The profile."), code("labels", "The labels in order.", "StyleGuideLabels")], output: str },
      { export: "createProfileStore", description: "Saved profiles in one settings key: load, save (replaces by id) and remove.", input: obj({ key: str }, ["key"]), code: [code("parse", "Reads one stored entry, or nothing when it is unreadable.")], returns: "ProfileStore" }
    ],
    approval: "none",
    failure: never("Pure apart from the settings store; an unreadable saved entry is skipped."),
    limits: "The field names, labels, wording and the profile schema are the app's.",
    docs: note("Style profile")
  }),
  part({
    id: "parts.call_support",
    description: "Small mechanics around the model calls and page reads of a service: a model client that remembers the message of the last error it raised, a wait that ends at once when a stop is signalled, reading the pages a message pointed to with each failure kept with its reason, and a saved text setting with a fallback.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["rememberErrors", "raceStop", "readReferencePages", "savedText"], types: ["ReferencePages"] },
    operations: [
      { export: "rememberErrors", description: "The client with every error of a call noted before it is thrown again.", input: obj({}, []), code: [code("inner", "The model client.", "ILLMClient"), code("remember", "Receives the message of the error.")], returns: "ILLMClient" },
      { export: "raceStop", description: "The work's result, or 'stopped' as soon as the signal aborts; the work itself finishes in the background.", input: obj({}, []), code: [code("work", "The pending work."), optional("signal", "The stop signal.")], output: anything },
      { export: "readReferencePages", description: "The pages read, each cut to a length, and the ones that could not be read with why.", input: obj({ urls: list(str) }, ["urls"]), code: [code("options", "The page reader, the length and the wording for no reader and no text.")], returns: "ReferencePages" },
      { export: "savedText", description: "A saved text setting, or the fallback when it is missing or blank.", input: obj({ key: str, fallback: str }, ["key", "fallback"]), code: [code("store", "The settings store.")], output: str }
    ],
    approval: "none",
    failure: reports("A page that cannot be read is listed with its reason; a model error is rethrown after it is noted.", ["reason"]),
    limits: "A stop does not cancel the work, it only stops waiting for it.",
    docs: note("Call support")
  }),
  part({
    id: "parts.page_to_article",
    description: "The text of a fetched page or opened file made ready to edit: HTML turned into Markdown, line endings normalised, blank-line runs cut to one, trailing spaces dropped; the title is the first top-level heading, or the HTML title, or the first short line, or the address's host.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["pageToArticle"] },
    operations: [
      { export: "pageToArticle", description: "The title and the Markdown (ending in one newline, or empty when there is no text).", input: obj({ text: str, address: str }, ["text", "address"]), code: [], output: anything }
    ],
    approval: "none",
    failure: never("Pure: a page with no text gives an empty Markdown and the host as the title."),
    limits: "Cutting the text to a size and refusing an empty page are the caller's.",
    docs: note("Page to article")
  }),
  part({
    id: "parts.source_intake",
    description: "Bringing a source's text in: deciding whether a source can be read, reading its address, making the text readable and cutting it, and saying why when it cannot; then applying the text: the first text becomes the passage, the same text keeps it current, a different text is held aside (the stored passage and every check stay) while the caller judges what it touches, and the writer can accept the held text.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["fetchSourceText", "receiveSourceText", "acceptHeldText"], types: ["HeldSource", "FetchSourceOptions", "FetchedSource", "ReceiveSourcePorts"] },
    operations: [
      { export: "fetchSourceText", description: "The text read, or the reason it could not be (not readable, no reader, unreachable).", input: obj({ maxChars: num }, ["maxChars"]), code: [code("source", "The source with its address."), code("options", "The page reader, what is readable, the address mapping, the text conversion and the wording.", "FetchSourceOptions")], output: anything, returns: "FetchedSource" },
      { export: "receiveSourceText", description: "read, unchanged or changed (with the impacts the judgement returned).", input: obj({ text: str }, ["text"]), code: [code("source", "The source.", "HeldSource"), code("ports", "now, save and assess.", "ReceiveSourcePorts")], output: anything },
      { export: "acceptHeldText", description: "The source with the held text as its passage, or a refusal when none is waiting.", input: obj({ now: str }, ["now"]), code: [optional("source", "The source.", "HeldSource")], output: anything }
    ],
    ports: [port("options", "FetchSourceOptions", "The page reader (fetchWeb) and the rest of the options.")],
    approval: "none",
    failure: reports("A source that cannot be read is reported with a reason and a status; nothing throws.", ["reason"]),
    limits: "Which sources are readable, the wording, and the judgement of what a changed text touches (a model call) are the app's.",
    docs: note("Source intake")
  }),
  part({
    id: "parts.record_list_ops",
    description: "Edits of a record's keyed lists, generic over the app's types: change one item by id; edit an item with one required and one optional text field (an empty required one is refused, an empty optional one is dropped); remove an item and every reference to it; confirm a claim; add and remove a support link with the claim's status following (none, attached); and drop the sources a run added with the links to them, resetting a claim left with no backing.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["updateById", "editTextItem", "removeItemAndRefs", "confirmItem", "hasSupportLink", "withSupportLink", "claimsAfterDetach", "withoutFoundSources"], types: ["ListRefusal", "SupportLink", "SupportStatuses"] },
    operations: [
      { export: "updateById", description: "The list with the item changed.", input: obj({ id: str }, ["id"]), code: [code("items", "The list."), code("change", "Returns the new item.")], output: list(anything) },
      { export: "editTextItem", description: "The list with the item edited, or the reason it was refused.", input: obj({ id: str }, ["id"]), code: [code("items", "The list."), code("patch", "The fields given."), code("rule", "The two fields and the two refusals.")], output: anything, returns: "ListRefusal" },
      { export: "removeItemAndRefs", description: "The list without the item and without references to it.", input: obj({ id: str, refsField: str }, ["id", "refsField"]), code: [code("items", "The list.")], output: list(anything) },
      { export: "confirmItem", description: "The claims with one confirmed, optionally of another kind.", input: obj({ id: str }, ["id"]), code: [code("claims", "The claims."), optional("kind", "The new kind.")], output: list(anything) },
      { export: "hasSupportLink", description: "Whether the claim already has that link to the source.", input: obj({ linkKind: str, claimId: str, sourceId: str }, ["linkKind", "claimId", "sourceId"]), code: [code("links", "The links.")], output: bool },
      { export: "withSupportLink", description: "The claims and links with the link added.", input: obj({ claimId: str }, ["claimId"]), code: [code("lists", "The claims and links."), code("link", "The link.", "SupportLink"), code("statuses", "The status names.", "SupportStatuses")], output: anything },
      { export: "claimsAfterDetach", description: "The claims with one reset to no source when nothing backs it any more.", input: obj({ linkKind: str, claimId: str }, ["linkKind", "claimId"]), code: [code("claims", "The claims."), code("linksNow", "The links left."), code("statuses", "The status names.", "SupportStatuses")], output: list(anything) },
      { export: "withoutFoundSources", description: "The claims, sources and links without the sources a run added.", input: obj({ claimId: str, sourceType: str }, ["claimId", "sourceType"]), code: [code("lists", "The three lists."), code("sourceIds", "The sources to drop."), code("remaining", "Counts what still backs the claim."), code("reset", "The fields a claim left unbacked is given.")], output: anything }
    ],
    approval: "none",
    failure: reports("A missing item or an empty required text is a refusal with the caller's reason.", ["reason"]),
    limits: "Pure functions of the lists: reading and saving the record, the id of a new link and the wording are the app's.",
    docs: note("Record list operations")
  }),
  part({
    id: "parts.claim_verify_flow",
    description: "The order of work when claims are verified, over the app's own steps as ports: a repository is searched first and a claim it does not settle goes on to the web (unless only the repository was asked for, no web is available or a stop was signalled); otherwise claim by claim with a stop honoured between claims and progress reported. A claim with a stored passage is checked against it; one without is searched for, the first pages are read and kept as proposed sources, one check says whether they back it, and if none does they are dropped and the lookup recorded.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["runVerification", "verifyClaimOnWeb"], types: ["VerifyFlowEntry", "VerifyFlowReport", "VerifyRunPorts", "VerifyRunOptions", "LookupOutcome", "VerifyCheckResult", "VerifyOnePorts"] },
    operations: [
      { export: "runVerification", description: "The entries, how many claims are left over and whether the run was stopped.", input: obj({ ids: list(str), leftOver: num }, ["ids", "leftOver"]), code: [code("options", "repoOnly, shouldStop, onProgress and onEntry.", "VerifyRunOptions"), code("ports", "The repository search and the one-claim step.", "VerifyRunPorts")], output: anything, returns: "VerifyFlowReport" },
      { export: "verifyClaimOnWeb", description: "One claim's entry: the verdict, the pages kept, or why it could not be checked.", input: obj({ claimId: str, pages: num, repoOnly: bool }, ["claimId", "pages", "repoOnly"]), code: [code("ports", "The claim, the search, the reads and the check.", "VerifyOnePorts"), code("messages", "The app's two wordings.")], output: anything }
    ],
    approval: "none",
    failure: reports("A claim that cannot be checked is an entry with an outcome and a reason; the run itself does not throw for it.", ["reason"]),
    limits: "How a claim is checked (a model call), where sources are kept and the repository search are the app's ports.",
    docs: note("Claim verification flow")
  }),
  part({
    id: "parts.text_update_flow",
    description: "What happens after a writer's text changed, as a flow over ports: one line per changed section (heading, how it read before or that it is new, how it reads now) for the model that judges the effect of the edit, and the pass that extracts claims, checks each added or matched claim that needs it and then checks the whole text for consistency. A failed extraction leaves the metadata as it was and skips the consistency check.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["editSummary", "extractAndCheckFlow"], types: ["ExtractionLike", "ExtractCheckPorts", "ExtractCheckResult"] },
    operations: [
      { export: "editSummary", description: "One line per changed section: heading, before, after.", input: obj({ changedIds: list(str) }, ["changedIds"]), code: [code("oldById", "The earlier sections by id."), code("newSections", "The sections now."), code("beforeText", "The text of an earlier section."), code("afterText", "The text of a section now.")], output: str },
      { export: "extractAndCheckFlow", description: "Extract claims, check each added or matched claim that needs it, then check consistency.", input: obj(), code: [code("start", "The metadata to start from."), code("ports", "The extraction, the claim lookup, the check and the consistency calls.", "ExtractCheckPorts")], output: anything, returns: "ExtractCheckResult" }
    ],
    effects: effects("none"),
    approval: "none",
    failure: reports("A step that fails is its port's to report; the flow keeps the metadata it had.", []),
    limits: "The model calls, the metadata and claim types and what counts as needing a check are the app's ports.",
    docs: note("Text update flow")
  }),
  part({
    id: "parts.repo_search_record",
    description: 'Recording what a repository search found for one claim: no result or a problem (noted on the claim, entry could not check or no source found, with "Not about this repository" for a claim that is not about code), or a verdict with the lines it rests on (three lines before and two after, cut to a limit) kept as code sources attached to the claim as proposed, and the claim settled with the verdict. Over ports: the app stores the sources and the claim.',
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["recordSearchResult", "evidencePassage"], types: ["SearchEvidence", "SearchResultLike", "SearchEntry", "RecordSearchPorts"] },
    operations: [
      { export: "evidencePassage", description: "The lines kept for a piece of evidence: three before, two after, cut to the limit.", input: obj({ from: num, to: num, maxChars: num }, ["from", "to", "maxChars"]), code: [optional("text", "The file text.")], output: str },
      { export: "recordSearchResult", description: "Records one claim's search result through the ports and returns its entry for the report.", input: obj({ quote: str }, ["quote"]), code: [code("r", "The search result for the claim.", "SearchResultLike"), code("ports", "File text, addresses, the source and claim stores.", "RecordSearchPorts")], output: anything, returns: "SearchEntry" }
    ],
    effects: effects("reversible", ["the sources and claims the ports write"]),
    approval: "none",
    failure: reports("A port that throws throws through; nothing is retried.", []),
    limits: "The search itself, the stores and the claim types are the app's ports.",
    docs: note("Repository search record")
  }),
  part({
    id: "parts.resolve_flow",
    description: "Resolving the issues of a text one category at a time: the wanted categories in a fixed order, a stop honoured between categories (the ones already worked on keep what they did), the acceptance of prepared suggestions last when asked, and the wording each action reports (suggested changes added and where to accept them, accepted and no longer fitting, checked of total, dismissed or confirmed).",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["resolveAllFlow", "resolveCategoryFlow", "suggestionReport", "acceptedReport", "checkedReport", "countReport"], types: ["ResolveReportOf", "ResolveAllOptions", "IssueRule", "IssueRules", "CategoryPorts"] },
    operations: [
      { export: "suggestionReport", description: "What a run that prepared suggested changes reports.", input: obj({ category: str, added: num, none: str, model: str }, ["category", "added", "none"]), code: [], output: anything, returns: "ResolveReportOf" },
      { export: "acceptedReport", description: "What accepting all suggestions reports.", input: obj({ category: str, accepted: num, skipped: num }, ["category", "accepted", "skipped"]), code: [], output: anything, returns: "ResolveReportOf" },
      { export: "checkedReport", description: "What a batch of checks reports.", input: obj({ category: str, checked: num, total: num, model: str }, ["category", "checked", "total"]), code: [], output: anything, returns: "ResolveReportOf" },
      { export: "countReport", description: "What dismissing or confirming a count of items reports.", input: obj({ category: str, n: num, verb: str }, ["category", "n", "verb"]), code: [], output: anything, returns: "ResolveReportOf" },
      { export: "resolveCategoryFlow", description: "One category resolved by its rule in a table of data: accept all suggestions, change the record and count it, run a capped batch of support checks, or ask for suggestions about the items found (the instruction wording has {lines} where the items go).", input: obj({ model: str }), code: [code("rules", "The table: per category, kind accept_all, update, check or suggest, with its wording.", "IssueRules"), code("ports", "Reading and saving the record, the suggestion call, the acceptance, one check.", "CategoryPorts"), code("bundle", "The loaded record.")], output: anything, returns: "ResolveReportOf" },
      { export: "resolveAllFlow", description: "Every wanted category in order, one action each, honouring a stop between categories; the acceptance action last when asked.", input: obj({ order: list(str), acceptCategory: str }, ["order", "acceptCategory"]), code: [code("options", "categories, accept, onProgress, shouldStop.", "ResolveAllOptions"), code("resolveOne", "The action for one category.")], output: list(anything) }
    ],
    effects: effects("none"),
    approval: "none",
    failure: reports("A failing action throws through; the categories already done keep what they did.", []),
    limits: "The model calls, the category names and the rules table (the wording given to the model) are the app's, as data.",
    docs: note("Resolve flow")
  }),
  part({
    id: "parts.text_update_order",
    description: "The order of what happens when a writer's text changed, over ports: reconcile the sections, refresh the structure (title, suggestions, comments, links gone stale), follow the claims to their sentences (a claim whose sentence is gone is dropped only when no extraction follows), keep a checkpoint of a large rewrite and save; then, unless analysis is off or no section changed, extract and check, resolve what the edit means for the other sections, and save again.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["runTextUpdate"], types: ["TextUpdatePorts"] },
    operations: [
      { export: "runTextUpdate", description: "Runs the update and returns the outcome the ports built.", input: obj({ markdown: str, analyze: bool }, ["markdown"]), code: [code("before", "The stored article."), code("ports", "Reconcile, refresh, follow claims, snapshots, build, save, extract and check, resolve, finish the outcome (TextUpdatePorts).", "TextUpdatePorts")], output: anything }
    ],
    ports: [port("ports", "TextUpdatePorts", "The article's own steps as typed functions.")],
    effects: effects("reversible", ["the article the save port writes: once for the structure, once more after the model judgements"]),
    approval: "none",
    failure: reports("A model step that fails is its port's to report in the outcome; a port that throws throws, and the structural save has already happened.", []),
    limits: "How a section is matched, what a suggestion or a link is and what a model is asked are the app's ports.",
    docs: note("Text update order")
  }),
  part({
    id: "parts.repo_search_verify",
    description: "Verifying claims against an attached repository, over ports: the index is built once per reader and dropped when it failed or was only partly readable (a repository with more than 5 files and 5% unreadable is refused, with the reason), the claims go in batches, a stop is honoured between batches, progress is reported before each batch, a batch whose search throws marks its claims could not check with the reason, and each result is recorded.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["runRepoSearch"], types: ["RepoSearchPorts", "RepoSearchOptions", "RepoIndexLike", "SearchEntryLike"] },
    operations: [
      { export: "runRepoSearch", description: "One entry per claim searched, in order.", input: obj({ ids: list(str), batchSize: num }, ["ids"]), code: [code("ports", "The reader, the index cache, the claims of a batch, the search and the recording (RepoSearchPorts).", "RepoSearchPorts")], output: list(anything) }
    ],
    ports: [port("ports", "RepoSearchPorts", "The reader, its index, the model's search and where results are recorded.")],
    effects: effects("reversible", ["whatever the record port writes for each result"]),
    approval: "none",
    failure: reports("A batch whose search throws becomes could-not-check entries; an unreadable repository or an index that failed throws.", ["reason"]),
    limits: "The reader, the index, the search loop (a model) and the storage are the app's.",
    docs: note("Repository search verify")
  }),
  part({
    id: "parts.failure_hint",
    description: "What to try after a model call failed, chosen by the backend and never by the wording of the error: the backend that fails when the person is not signed in gets the sign-in hint, every other backend the check-your-key hint. The words are the app's.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["failureHint"], types: ["FailureHints"] },
    operations: [
      { export: "failureHint", description: "The hint for the backend.", input: obj({ backend: str, signInBackend: str }), code: [code("hints", "The two hints.", "FailureHints")], output: str }
    ],
    approval: "none",
    failure: never("Pure: a refusal is a result."),
    limits: "The words are the app's.",
    docs: note("Failure hint")
  }),
  part({
    id: "parts.answer_reading",
    description: "Reading a model's JSON answer into the list a step works on: the array at one key, or the whole object when that array is there; anything else is not usable. Also a model's string, trimmed, or a fallback when blank.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["listAnswer", "objectWithList", "textOr"], types: [] },
    operations: [
      { export: "listAnswer", description: "A reader for the array at a key.", input: obj({ key: str }, ["key"]), code: [], output: anything },
      { export: "objectWithList", description: "A reader that keeps the whole answer when the array is there.", input: obj({ key: str }, ["key"]), code: [], output: anything },
      { export: "textOr", description: "The trimmed text, or the fallback.", input: obj({ fallback: str }, ["fallback"]), code: [code("value", "The model's value.")], output: str }
    ],
    approval: "none",
    failure: never("Pure: a refusal is a result."),
    limits: "The shape check only; what the answer means is the step's.",
    docs: note("Answer reading")
  }),
  part({
    id: "parts.link_graph",
    description: "Typed links between the items of a record, generic over the app's link type: drawing a link by hand (origin drawn, never changed by a model; drawing a proposed one confirms it; a duplicate and a circle over the kind named acyclic are refused), the circle check, the next link id, a confidence clamped to 0..1, and the one place a model's proposed link is built.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["clampConfidence", "nextLinkId", "wouldCycle", "drawLink", "proposedLink"], types: ["GraphLinkEnd", "GraphLink", "DrawMessages", "DrawResult"] },
    operations: [
      { export: "clampConfidence", description: "A confidence between 0 and 1, or nothing.", input: obj(), code: [code("value", "The model's value.")], output: anything },
      { export: "nextLinkId", description: "The next free link id.", input: obj({ prefix: str }), code: [code("links", "The links.")], output: str },
      { export: "wouldCycle", description: "Whether the link would close a circle.", input: obj({ kind: str, type: str, from: str, to: str }, ["kind", "type", "from", "to"]), code: [code("links", "The links.")], output: bool },
      { export: "drawLink", description: "The links with the drawn link, or the reason it was refused.", input: obj({ from: str, to: str, kind: str, type: str, now: str }, ["from", "to", "kind", "type", "now"]), code: [code("links", "The links."), code("rules", "exists, acyclic, messages and make.")], output: anything, returns: "DrawResult" },
      { export: "proposedLink", description: "A link a model proposed.", input: obj(), code: [code("links", "The links."), code("input", "The ends, kind, confidence, reason and make.")], output: anything }
    ],
    approval: "none",
    failure: never("Pure: a refusal is a result."),
    limits: "What a link is and its wording are the app's.",
    docs: note("Link graph")
  }),
  part({
    id: "parts.impact_resolution",
    description: "What else a change touches, around the model's judgement: where to look first (the items linked to a changed one), how much of each section is shown, and applying the answer: invented ids are skipped and reported, an item is flagged for review but never cleared, a changed item is never flagged itself, a proposed link is added only when both ends exist and it is new; a changed source's per-claim judgement marks a claim for a re-check and flags its section when likely wrong.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["openingOf", "linkedItemIds", "applyImpact", "applySourceImpacts"], types: ["ImpactPorts", "ImpactResult", "SourceImpactEntry", "SourceImpactPorts"] },
    operations: [
      { export: "openingOf", description: "The start of a text with how much was left out.", input: obj({ text: str, max: num }, ["text", "max"]), code: [], output: str },
      { export: "linkedItemIds", description: "The ids linked to the changed ones.", input: obj({ kinds: list(str), type: str, changed: list(str) }, ["kinds", "type", "changed"]), code: [code("links", "The links.")], output: anything },
      { export: "applyImpact", description: "The record with the flags and links, and what was skipped.", input: obj({ changed: list(str) }, ["changed"]), code: [code("meta", "The record."), code("answer", "The model's affected and newLinks."), code("ports", "The rules (ImpactPorts).", "ImpactPorts")], output: anything, returns: "ImpactResult" },
      { export: "applySourceImpacts", description: "The record with the claims marked and the impacts.", input: obj(), code: [code("meta", "The record."), code("impacts", "The model's impacts."), code("ports", "The rules (SourceImpactPorts).", "SourceImpactPorts")], output: anything }
    ],
    ports: [port("ports", "ImpactPorts", "The record's own rules as typed functions.")],
    approval: "none",
    failure: never("Pure: a refusal is a result."),
    limits: "The prompt, the record and every rule of what flagging means are the app's.",
    docs: note("Impact resolution")
  }),
  part({
    id: "parts.idea_list",
    description: "A record's list of ideas: an idea needs text, may be tied to a known section, may not repeat one that is not dropped; setting the state to open forgets where it was used; an edit may clear the section. Generic over the idea type; words and state names are passed in.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["nextIdeaId", "addIdeaToList", "setIdeaStateIn", "editIdeaIn"], types: ["IdeaLike", "IdeaWords", "IdeaListResult"] },
    operations: [
      { export: "nextIdeaId", description: "The next free idea id.", input: obj(), code: [code("ideas", "The ideas.")], output: str },
      { export: "addIdeaToList", description: "The list with the idea, or the reason it was refused.", input: obj(), code: [code("ideas", "The ideas."), code("input", "The text, section, origin and model."), code("rule", "The rules and words.")], output: anything, returns: "IdeaListResult" },
      { export: "setIdeaStateIn", description: "The list with the idea's new state.", input: obj({ id: str, state: str }, ["id", "state"]), code: [code("ideas", "The ideas."), code("rule", "The open state and words.")], output: anything, returns: "IdeaListResult" },
      { export: "editIdeaIn", description: "The list with the idea edited.", input: obj({ id: str }, ["id"]), code: [code("ideas", "The ideas."), code("patch", "The text and section."), code("rule", "The rules and words.")], output: anything, returns: "IdeaListResult" }
    ],
    approval: "none",
    failure: never("Pure: a refusal is a result."),
    limits: "What an idea is and its wording are the app's.",
    docs: note("Idea list")
  }),
  part({
    id: "parts.issue_batches",
    description: "What needs the person's attention in batches: count them, say them as plain lines for the answering model (a few per group, how many more are open, then those that need the person's choice), test whether a span touches a stretch of text, shorten a label, and pick the next claims to check (factual ones no check backs yet in text order up to a limit; named ones even when backed).",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["clipItemLabel", "issueCount", "spanTouches", "renderIssueLines", "pickCheckTargets"], types: ["IssueItemLike", "IssueBatchLike"] },
    operations: [
      { export: "clipItemLabel", description: "A label cut with an ellipsis.", input: obj({ text: str, max: num }, ["text"]), code: [], output: str },
      { export: "issueCount", description: "The items in all batches.", input: obj(), code: [code("batches", "The batches.")], output: num },
      { export: "spanTouches", description: "Whether the span touches the range.", input: obj(), code: [code("range", "The range."), code("span", "The span.")], output: bool },
      { export: "renderIssueLines", description: "The batches as plain lines.", input: obj({ choiceLabel: str, perGroup: num }, ["choiceLabel"]), code: [code("batches", "The batches.")], output: str },
      { export: "pickCheckTargets", description: "The ids to check and how many were left over.", input: obj({ limit: num }, ["limit"]), code: [code("claims", "The claims."), optional("claimIds", "Named claims."), code("backed", "Whether a check backs the claim.")], output: anything }
    ],
    approval: "none",
    failure: never("Pure: a refusal is a result."),
    limits: "Which item belongs to which batch is the app's.",
    docs: note("Issue batches")
  }),
  part({
    id: "parts.text_source_attach",
    description: "Attaching a source to the text under the cursor: to the claims whose text overlaps it, or to a new claim made for it in the section it lies in; the links are hand-drawn, a drawn link replaces a proposal, and a claim with no source is marked as having one.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["attachSourceToRange"], types: ["AttachRecord", "AttachPorts", "AttachOutcome"] },
    operations: [
      { export: "attachSourceToRange", description: "The record with the source attached and the claims it went to, or the reason.", input: obj(), code: [code("record", "The record."), code("unit", "The stretch of text."), code("ports", "The claim, link and words (AttachPorts).", "AttachPorts")], output: anything, returns: "AttachOutcome" }
    ],
    ports: [port("ports", "AttachPorts", "The record's own claim and link rules as typed functions.")],
    approval: "none",
    failure: never("Pure: a refusal is a result."),
    limits: "What a claim and a link are, and the words, are the ports'.",
    docs: note("Text source attach")
  }),
  part({
    id: "parts.capture_turn",
    description: "One turn of chat-held state: what a message adds (comments, decisions, corrections) is read by the app's own step and stored per text; a message that cannot be placed is held until the person says which text; the system prompt gets the record, the text (clipped, wrapped as outside content when asked), the ideas, the style, the sources and what is still open, in a fixed order. A failure of any kind gives the not-captured note, so an assistant cannot claim something was saved that was not. Also a port backed by a key-value memory.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["captureAndStore", "recordMessage", "buildCaptureContext", "createMemoryCapturePort"], types: ["CapturePort", "CaptureTurnStatus", "CaptureOutcome", "CaptureSteps", "CaptureWords", "CapturedMessage", "KeyValueMemory"] },
    operations: [
      { export: "captureAndStore", description: "The state, active text and note after storing what the message adds.", input: obj({ message: str, now: str }, ["message"]), code: [code("port", "The host port.", "CapturePort"), code("steps", "The app's steps.", "CaptureSteps"), code("words", "The notes.", "CaptureWords")], output: anything, returns: "CapturedMessage" },
      { export: "recordMessage", description: "Only the recording half; never throws.", input: obj({ message: str, now: str }, ["message"]), code: [code("port", "The host port.", "CapturePort"), code("steps", "The app's steps.", "CaptureSteps"), code("words", "The notes.", "CaptureWords")], output: anything },
      { export: "buildCaptureContext", description: "The text to append to the system prompt; never throws.", input: obj({ message: str, now: str }, ["message"]), code: [code("port", "The host port.", "CapturePort"), code("steps", "The app's steps.", "CaptureSteps"), code("words", "The notes.", "CaptureWords")], output: str },
      { export: "createMemoryCapturePort", description: "A port over a key-value memory.", input: obj(), code: [code("memory", "The memory.", "KeyValueMemory"), code("articles", "The list of texts."), code("rule", "Keys, parse and empty.")], output: anything, returns: "CapturePort" }
    ],
    ports: [port("port", "CapturePort", "Storage for the state, the active text, the held changes and the texts shown to the model.")],
    approval: "none",
    failure: reports("A failed capture is a not-captured status and note; only a failure of the port itself throws from captureAndStore.", ["not_captured"]),
    limits: "The reading of a message (a model call), the state and the words are the app's.",
    docs: note("Capture turn")
  }),
  part({
    id: "parts.store_capture_port",
    description: "The capture port backed by a record store: each text's comments and corrections live in its own record, the active text and held changes in the settings; loading gathers every record; saving writes only the texts the message changed, each in its own turn.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["createStoreCapturePort"], types: ["StoreCaptureRule"] },
    operations: [
      { export: "createStoreCapturePort", description: "A capture port over the store.", input: obj(), code: [code("store", "The record store."), code("rule", "The state rules (StoreCaptureRule).", "StoreCaptureRule")], output: anything, returns: "CapturePort" }
    ],
    approval: "none",
    failure: never("Pure: a refusal is a result."),
    limits: "What a record holds and how a write is queued are the app's.",
    docs: note("Store capture port")
  }),
  part({
    id: "parts.comment_ops",
    description: "The comments, decisions and corrections a person states in chat, per text: a comment is found by id or by the person's label (the latest wins); a decision ends the conflicts its comment was in on both sides; a conflict is always mutual; an op that cannot be applied is reported, never dropped. The merge keeps a change made to the same text in between.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["findComment", "applyCommentOps", "mergeCommentRecords"], types: ["CommentLike", "CorrectionLike", "CommentOp", "CommentOpsRules", "CommentOpsResult", "MergeRecords"] },
    operations: [
      { export: "findComment", description: "The comment named by id or label.", input: obj({ articleId: str, ref: str }, ["articleId", "ref"]), code: [code("comments", "The comments.")], output: anything },
      { export: "applyCommentOps", description: "The new state with a line per change and per skipped op.", input: obj({ articleId: str, now: str }, ["articleId", "now"]), code: [code("state", "The state."), code("ops", "The ops.", "CommentOp"), code("rules", "Ids and stored shapes (CommentOpsRules).", "CommentOpsRules")], output: anything, returns: "CommentOpsResult" },
      { export: "mergeCommentRecords", description: "What is to be saved put onto what is stored now.", input: obj(), code: [code("current", "Stored now."), code("base", "Read before."), code("next", "To be saved."), code("ids", "The id rules.")], output: anything, returns: "MergeRecords" }
    ],
    approval: "none",
    failure: never("Pure: a refusal is a result."),
    limits: "Ids and the stored shapes are the app's.",
    docs: note("Comment ops")
  }),
  part({
    id: "parts.proposal_batch",
    description: "Accepting several proposed replacements in one go, from the end of the text to the start so an earlier one keeps its place; one that no longer fits is skipped and counted. The single accept is the app's.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["acceptFromEnd"], types: ["AcceptStep", "BatchAccepted"] },
    operations: [
      { export: "acceptFromEnd", description: "The record and text after the batch, the proposals applied in text order and how many were skipped.", input: obj(), code: [code("record", "The record."), code("text", "The text."), code("proposals", "The proposals."), code("accept", "The single accept.")], output: anything, returns: "BatchAccepted" }
    ],
    approval: "none",
    failure: never("Pure: a refusal is a result."),
    limits: "What accepting one proposal also changes is the app's.",
    docs: note("Proposal batch")
  }),
  part({
    id: "parts.chat_edit_flow",
    description: "The skeleton of a chat edit: the present text is saved as a version first, the model is asked (the listener hears asking), the answer is dropped when the person stopped the run, a failed answer ends with the app's failed result, else it is applied (applying, with a short note).",
    kind: "model",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["runChatEdit"], types: ["ChatStage", "ChatStageHear", "ChatEditPorts"] },
    operations: [
      { export: "runChatEdit", description: "The app's result.", input: obj({ savedAs: str }, ["savedAs"]), code: [code("ports", "Save, ask, failed, apply and the listener (ChatEditPorts).", "ChatEditPorts")], output: anything }
    ],
    ports: [port("ports", "ChatEditPorts", "The version save, the model question and the apply step.")],
    approval: "none",
    failure: reports("A failed answer is the app's failed result; a stop throws what afterAsk throws.", []),
    limits: "The question, the apply step and every result shape are the app's.",
    docs: note("Chat edit flow")
  }),
  part({
    id: "parts.source_upkeep",
    description: "Looking after a text's sources over ports: opening a page or a file as a new text, keeping only some lines of a source (a dropped file can be narrowed, not widened), reading the web sources again (at most 30, one after another) or the files of a folder, and looking for pages that might back a claim (a web search on the claim's own words, pages already stored left out).",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["importPageAsText", "importFileAsText", "keepSourceLines", "recheckSources", "recheckFolderSources", "findCandidates"], types: ["ImportWords", "ImportPagePorts", "ImportFilePorts", "ImportResult", "LinesWords", "SourceLinesPorts", "SourceRecheckTally", "CandidateWords", "CandidateResult"] },
    operations: [
      { export: "importPageAsText", description: "A new text from a page, or the reason.", input: obj({ address: str }, ["address"]), code: [code("ports", "The reader and the store (ImportPagePorts).", "ImportPagePorts")], output: anything, returns: "ImportResult" },
      { export: "importFileAsText", description: "A new text from a file, or the reason.", input: obj({ name: str, text: str }, ["name", "text"]), code: [code("ports", "The converter and the store (ImportFilePorts).", "ImportFilePorts")], output: anything, returns: "ImportResult" },
      { export: "keepSourceLines", description: "ok, or the reason the lines could not be kept.", input: obj(), code: [code("source", "The source."), optional("range", "The lines to keep."), code("ports", "The reader and the save (SourceLinesPorts).", "SourceLinesPorts")], output: anything },
      { export: "recheckSources", description: "What was read, unchanged, changed, unreachable and skipped.", input: obj(), code: [code("sources", "The sources."), code("ports", "The reader.")], output: anything, returns: "SourceRecheckTally" },
      { export: "recheckFolderSources", description: "What is unchanged, changed or gone.", input: obj(), code: [code("sources", "The sources."), code("ports", "The folder.")], output: anything },
      { export: "findCandidates", description: "The pages found, or why none.", input: obj({ claimId: str }, ["claimId"]), code: [optional("claim", "The claim."), code("ports", "The search and the words.")], output: anything, returns: "CandidateResult" }
    ],
    ports: [port("ports", void 0, "The page reader, the web search, the folder and the store, as typed functions.")],
    approval: "none",
    failure: reports("A page that cannot be read, a source that cannot be narrowed and a search that fails are reported with a reason; nothing throws.", ["reason"]),
    limits: "What a source is, how a page becomes text and every refusal's wording are the app's. A source's text is outside text.",
    docs: note("Source upkeep")
  }),
  part({
    id: "parts.article_ops",
    description: "Operations that load a record by id, compute a change from it and (usually) save it, declared as a table and turned into methods: the loading, the saving and the order (load, compute, save only when the operation says so, give the result) are written once, and each entry says only what it computes.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["createRecordOps", "saves", "gives", "declaredOp", "moduleOp", "checkedChange"], types: ["OpOutcome", "RecordOpsPort", "RecordOp", "RecordOps", "DeclaredRecordOp", "FieldSource", "RecordPath", "OpOf"] },
    operations: [
      { export: "createRecordOps", description: "The methods of a table of operations over a record store; each takes the id first, then the entry's own arguments, and gives its result.", input: obj(), code: [code("port", "get(id) (throws when there is none) and save(id, record).", "RecordOpsPort"), code("table", "Each entry: (record, ...args) gives saves(newRecord, result) or gives(result); may be async.")], output: anything },
      { export: "saves", description: "An outcome that saves a record and gives a result.", input: obj({ record: anything, result: anything }, ["record", "result"]), code: [], output: anything },
      { export: "gives", description: "An outcome that saves nothing and gives a result.", input: obj({ result: anything }, ["result"]), code: [], output: anything },
      { export: "declaredOp", description: "An operation written as data, for the same table: set_field puts an argument at a path of the record; patch_item finds the item whose id is the first argument in the list at a path, sets the named fields (from an argument, trimmed to undefined when blank, or a fixed value) and throws the declared missing text when there is no such item. remove_item takes the item with that id out of the list (and, with refs, out of the id lists the others keep); pick_index gives the entry at an index, saving nothing. The first three save and give no result. A design names it as the `fn` of a `record_ops` entry, with the declared operation as `config`.", input: obj({ spec: anything }, ["spec"]), code: [], output: anything, returns: "DeclaredRecordOp" },
      { export: "moduleOp", description: "Puts a hand-written function that is generic in the record in a table over a record type: `moduleOp<B>()(fn)` (a function (record, ...args) that gives an outcome, generic in the record: `<B extends Article>(record: B, ...) => OpOutcome<B, X>`) is `fn` typed as an entry of that table, with the function's own arguments and result (read from the function, so nothing is declared twice). Changes nothing at run time. A design names such a function as the `fn` of a `record_ops` entry of an app module that declares no `args`.", input: obj(), code: [], output: anything, returns: "OpOf" },
      { export: "checkedChange", description: "The outcome of a change that checks itself: a refusal (not ok) is given as the result and nothing is saved; an ok result saves the record with the value at a path replaced (by default the field of the result named like the last key of the path, or what `value` says) and gives `{ ok: true }` (or what `result` says).", input: obj(), code: [code("record", "The loaded record."), code("path", "Where the changed part lives, from the record down (`['meta']`).", "RecordPath"), code("r", "The result of the check: ok with the changed part, or a refusal with a reason."), optional("take", "Where the new value and the result come from, when not the defaults.")], output: anything, returns: "OpOutcome" }
    ],
    ports: [port("port", void 0, "Where the records are kept: a load that throws on a missing record, and a save.")],
    approval: "none",
    failure: reports("A missing record or an entry that throws rejects the method; nothing is saved then.", []),
    limits: "What each entry computes (and which result shape it gives) is the app's. Entries run one at a time per call; ordering between calls on one record is the keyed queue's.",
    docs: note("Article ops")
  }),
  part({
    id: "parts.article_judges",
    description: "The model-judged steps over an article record and the issue batches: proposing dependencies between sections (each checked for existence, self reference, duplicates and circles), proposing which claims a stored source bears on, judging which sections a change affects, judging whether a changed source matters to the claims that cite it, suggesting new ideas, and grouping everything that needs the writer into batches. Each model step builds the question from the record, asks once, checks the shape and applies every item with the record's own rules; the prompts and the record rules come in as parameters.",
    kind: "code",
    role: "helper",
    implementation: { import: RUNTIME, exports: ["proposeSectionDependencies", "proposeSourceClaimLinks", "resolveSectionImpact", "assessSourceImpact", "suggestNewIdeas", "collectIssueBatches", "recordInRange", "linkedSections"], types: ["ArticleJudgeCall", "DependencyProposalOf", "DependencyJudgeConfig", "SourceLinkProposalOf", "ChangeKind", "ResolveResultOf", "ResolveConfig", "SourceChangeResultOf", "IdeaSuggestionOf", "IssueItemOf", "IssueBatchOf", "IssueMeta", "IssueGroupingRules"] },
    operations: [
      { export: "proposeSectionDependencies", description: "Proposed dependency links between sections, or a failed result with the reason; proposals that name a missing section, a section itself, an existing link or a circle are skipped with a note.", input: obj(), code: [code("input", "The record, the article text and the time."), code("call", "The client, model and usage listener (ArticleJudgeCall).", "ArticleJudgeCall"), code("config", "Call type, system prompt, the two kinds, the section text limit (DependencyJudgeConfig).", "DependencyJudgeConfig")], output: anything, returns: "DependencyProposalOf" },
      { export: "proposeSourceClaimLinks", description: "Proposed supported_by links from one stored source to the factual claims it bears on; nothing is asked when the source has no passage or there are no factual claims.", input: obj(), code: [code("input", "The record, the source id and the time."), code("call", "The client, model and usage listener.", "ArticleJudgeCall"), code("config", "Call type and system prompt.")], output: anything, returns: "SourceLinkProposalOf" },
      { export: "resolveSectionImpact", description: "After a change: the sections flagged, the links proposed and what was skipped; ids the model names that do not exist are reported, and the record's own rule marks a section.", input: obj(), code: [code("input", "The record, the article text, the change and the time."), code("call", "The client, model and usage listener.", "ArticleJudgeCall"), code("config", "Call type, prompt, linked kinds, limits and the flag rule (ResolveConfig).", "ResolveConfig")], output: anything, returns: "ResolveResultOf" },
      { export: "assessSourceImpact", description: "For each claim citing a changed source: none, recheck or likely wrong, applied with the record's own marks.", input: obj(), code: [code("input", "The record, the source id and the text before and after."), code("call", "The client, model and usage listener.", "ArticleJudgeCall"), code("config", "Call type, prompt and the two mark rules.")], output: anything, returns: "SourceChangeResultOf" },
      { export: "suggestNewIdeas", description: "Up to a maximum of new ideas for the article, each added by the record's own add rule.", input: obj(), code: [code("input", "The record, the article text, the request and the time."), code("call", "The client, model and usage listener.", "ArticleJudgeCall"), code("config", "Call type, prompt, maximum, style guide and add rule.")], output: anything, returns: "IdeaSuggestionOf" },
      { export: "collectIssueBatches", description: "Everything that needs the writer, grouped (suggestions, comments, checkable and unsupported claims, sections, links, stale suggestions); empty groups are left out.", input: obj(), code: [code("meta", "The record."), code("rules", "Which claims are checkable or unsupported, why, and the group titles (IssueGroupingRules).", "IssueGroupingRules")], output: anything, returns: "IssueBatchOf" },
      { export: "recordInRange", description: "The record cut down to what bears on one piece of text.", input: obj(), code: [code("meta", "The record."), code("range", "The text range.")], output: anything },
      { export: "linkedSections", description: "Section ids connected to the changed ones by a link of the given kinds, in either direction.", input: obj(), code: [code("links", "The links."), code("kinds", "The kinds."), code("changed", "The changed ids.")], output: anything }
    ],
    ports: [port("call", void 0, "The model client, the model name and the usage listener.")],
    approval: "none",
    failure: reports("A model that fails or answers with something unusable gives the step's failed result and leaves the record as it was.", ["reason"]),
    limits: "The prompts, the record types and the rules that mark a section, add an idea or decide what is checkable are the app's. The article text is outside text and is wrapped as such.",
    docs: note("Article judges")
  }),
  part({
    id: "parts.article_flow_ports",
    description: "The ports objects of the verification flows of an article service, built over its accessors: the repositories attached per article and the index kept per reader (one reader gives itself, several are searched as one), and the ports of the repository search, of recording one search result and of verifying one claim on the web, with the article id bound once.",
    kind: "code",
    role: "wiring",
    implementation: { import: RUNTIME, exports: ["createRepoSessions", "repoSearchPorts", "repoRecordPorts", "webVerifyPorts", "bindId"], types: ["WithoutId", "RepoSessions"] },
    operations: [
      { export: "createRepoSessions", description: "Repositories attached per article and the index kept per reader: attach, detach, names, count, reader, cachedIndex, startIndex, dropIndex.", input: obj(), code: [code("config", "combine(readers) and buildIndex(reader).")], output: anything },
      { export: "repoSearchPorts", description: "The ports of the repository search for one article.", input: obj({ id: str }, ["id"]), code: [code("sessions", "The repo sessions.", "RepoSessions"), code("accessors", "claimQuotes, search and record.")], output: anything },
      { export: "repoRecordPorts", description: "The ports of recording one search result against the article.", input: obj({ id: str, maxPassageChars: num }, ["id", "maxPassageChars"]), code: [code("reader", "The repository reader."), code("index", "Its index."), code("accessors", "setLookup, addCodeSource, attachProposed, settle (id first).")], output: anything },
      { export: "webVerifyPorts", description: "The ports of verifying one claim on the web, with the article id bound.", input: obj({ id: str }, ["id"]), code: [code("accessors", "The accessors (id first).")], output: anything },
      { export: "bindId", description: "A table of functions with the id given as the first argument already.", input: obj({ id: str }, ["id"]), code: [code("methods", "The table.")], output: anything }
    ],
    ports: [port("accessors", void 0, "The service's own functions that read or change one article by id, and the repository reader and index builders.")],
    approval: "none",
    failure: reports("Throws nothing of its own; a reader or an accessor that throws throws through.", []),
    limits: "What a claim, a source and a repository reader are, and the order of the flows (their own parts), are not here. The repositories live in process and are never stored.",
    docs: note("Article flow ports")
  })
];
const parts = [...assemblyParts, ...modelParts, ...changeParts, ...chatParts, ...cliParts, ...commandParts, ...featureParts, ...filesParts, ...gateParts, ...harnessParts, ...goalParts, ...judgeParts, ...keyedParts, ...formatParts, ...runningParts, ...webParts, ...nodePortParts, ...plansParts, ...mailParts, ...memoryParts, ...screenParts, ...toolParts, ...turnParts, ...updateParts, ...viewParts, ...writeParts].sort((a, b) => a.id < b.id ? -1 : 1);
const buildPartsManifest = () => ({ manifestVersion: 1, parts });
const manifestVersion = 1;
const capabilities = [
  {
    id: "filesystem_read",
    name: "Read files",
    because: "it reads your files",
    description: "Lists and reads files or folders on the computer the app runs on."
  },
  {
    id: "filesystem_write",
    name: "Write files",
    because: "it changes files on your computer",
    description: "Creates, moves, renames or overwrites files and folders."
  },
  {
    id: "shell",
    name: "Run commands",
    because: "it runs commands on your computer",
    description: "Starts other programs (a shell command, the claude command, Apple Mail's scripting)."
  },
  {
    id: "mail_transport",
    name: "Mail connection",
    because: "it connects to a mail account",
    description: "Talks to a mail server over IMAP or SMTP, or to a mail provider's API, with the account's sign-in."
  },
  {
    id: "local_network",
    name: "Local network",
    because: "it opens or uses a connection on this computer",
    description: "Listens on a loopback port or reaches a service on the local machine or network."
  },
  {
    id: "background",
    name: "Long-running work",
    because: "it keeps working after you stop watching and can be resumed after a crash",
    description: "A run that outlives one screen: a checkpoint to resume from, work that continues while nobody is looking."
  },
  {
    id: "node_service",
    name: "Node service",
    because: "it runs code steps in the node service",
    description: "The separate service (packages/node-service) that runs registered code nodes for exported flows."
  },
  {
    id: "model_call",
    name: "Model call",
    because: "it asks an AI model",
    description: "Sends text to a model provider with the user's key and pays per call."
  },
  {
    id: "web_access",
    name: "Web access",
    because: "it reads web pages or searches the web",
    description: "Fetches addresses the app does not control: web pages, search, other servers."
  },
  {
    id: "secret_store",
    name: "Secret store",
    because: "it keeps a secret such as an API key",
    description: "Holds keys and tokens outside the project (a project never contains a secret)."
  },
  {
    id: "notifications",
    name: "Notifications",
    because: "it tells you things when you are not looking",
    description: "Shows a notice outside the app's own screen. No shared part sends one today."
  },
  {
    id: "node_host",
    name: "Node program",
    because: "it uses code that only runs as a program on a computer",
    description: "A part of the app-node package: written for Node, not for a web page."
  }
];
const environments = [
  {
    id: "browser",
    name: "Browser",
    planned: false,
    summary: "The Studio and the chat-ui web build: a web page with IndexedDB, fetch and no operating system access.",
    evidence: "packages/runtime README (IndexedDBAdapter), packages/chat-ui README (plain browser tab), docs/threat-model.md (keys in localStorage, direct provider calls), scripts/eslint-layers.mjs (shared packages import no node:*)",
    provides: {
      filesystem_read: {
        level: "limited",
        reason: "A page cannot open a folder; it can read documents you upload and keep them in IndexedDB."
      },
      filesystem_write: {
        level: "limited",
        reason: "A page cannot write to your folders: an approved change is made to the copy of the files kept in the tab (IndexedDB), and the files can be downloaded."
      },
      shell: {
        level: "no",
        reason: "A page cannot start other programs."
      },
      mail_transport: {
        level: "no",
        reason: "A page has no raw sockets for IMAP or SMTP, and no safe place for a mail account's sign-in."
      },
      local_network: {
        level: "no",
        reason: "A page cannot listen on a port or open raw sockets."
      },
      background: {
        level: "no",
        reason: "A page stops when its tab closes; IndexedDB can hold a checkpoint, but nothing wakes the page to continue it."
      },
      node_service: {
        level: "no",
        reason: "The node service is a separate local or hosted process; a page does not start it."
      },
      model_call: {
        level: "limited",
        reason: "A page calls the provider directly with the user's key (the browser build sets the Anthropic direct-access header), or through a proxy the user controls; providers with no browser access need the proxy."
      },
      web_access: {
        level: "limited",
        reason: "A page's fetch is limited by CORS and cannot check where a name resolves; web search and page reading need a proxy (webBackend 'proxy')."
      },
      secret_store: {
        level: "limited",
        reason: "The key lives for the session, or in localStorage if the user opts in, in plain text (docs/threat-model.md); a proxy keeps it off the page."
      },
      notifications: {
        level: "no",
        reason: "No shared part sends a notification, and a page can only notify while it is open."
      },
      node_host: {
        level: "no",
        reason: "Parts of app-node import Node built-ins, which a web page does not have."
      }
    }
  },
  {
    id: "local",
    name: "Local runtime (command line or desktop)",
    planned: false,
    summary: "The installable package like Aielia: a Node program, as the aielia command line or the Tauri desktop app.",
    evidence: "packages/app-node (fs-backend, shell, resolver, network-containment, claude-cli-node), packages/desktop, packages/aielia/src/cli.ts, packages/node-service README, docs/threat-model.md (OS keychain on desktop)",
    provides: {
      filesystem_read: {
        level: "yes",
        reason: "Reads any folder the user names, through the Node file backend."
      },
      filesystem_write: {
        level: "yes",
        reason: "Writes files atomically, with a change log and undo where the app asks for one."
      },
      shell: {
        level: "yes",
        reason: "Starts allowlisted programs with limits; a command the model proposes waits for approval."
      },
      mail_transport: {
        level: "yes",
        reason: "Opens IMAP and SMTP connections or calls the provider API; account tokens go to the keychain."
      },
      local_network: {
        level: "yes",
        reason: "Listens on loopback (the tool gate, the node service) and reaches local services."
      },
      background: {
        level: "limited",
        reason: "A long run continues and checkpoints while the program is open and can resume after a crash; nothing starts it again by itself, and it stops when the program closes."
      },
      node_service: {
        level: "yes",
        reason: "The package starts the node service on loopback beside the app (node-service 'run')."
      },
      model_call: {
        level: "yes",
        reason: "Calls the provider directly, with no CORS limit; or runs the claude command."
      },
      web_access: {
        level: "yes",
        reason: "Fetches directly with a pinned address and a DNS check, with no CORS limit."
      },
      secret_store: {
        level: "yes",
        reason: "The OS keychain on the desktop; a private file (owner only) on the command line."
      },
      notifications: {
        level: "no",
        reason: "Nothing shows system notifications yet; the command line only prints."
      },
      node_host: {
        level: "yes",
        reason: "It is a Node program."
      }
    }
  },
  {
    id: "remote",
    name: "Remote runtime (later)",
    planned: true,
    summary: "The hosted runtime of the plan (decision 11): always on, with managed secrets. Not built; the cells are what it is meant to provide.",
    evidence: "plans/buildaharness_platform_plan.md sections 5.2 and 7 (Phase 6), packages/proxy, packages/memory-service, packages/node-service, docs/deployment.md",
    provides: {
      filesystem_read: {
        level: "limited",
        reason: "A server has its own storage and what you upload, not your computer's folders."
      },
      filesystem_write: {
        level: "limited",
        reason: "A server writes to its own managed storage, not to your computer's folders."
      },
      shell: {
        level: "no",
        reason: "A hosted runtime does not run shell commands for users."
      },
      mail_transport: {
        level: "yes",
        reason: "A server can open IMAP and SMTP connections or call the provider API, with managed tokens."
      },
      local_network: {
        level: "no",
        reason: "A hosted runtime cannot reach a service on your computer or your home network."
      },
      background: {
        level: "yes",
        reason: "Always on: scheduling and resuming runs is the point of the hosted runtime."
      },
      node_service: {
        level: "yes",
        reason: "The node service runs beside the runtime on a private network (docs/deployment.md)."
      },
      model_call: {
        level: "yes",
        reason: "Calls the provider with the user's key, held as a managed secret."
      },
      web_access: {
        level: "yes",
        reason: "Fetches directly, with the pinned address and DNS check."
      },
      secret_store: {
        level: "yes",
        reason: "Managed server-side secrets."
      },
      notifications: {
        level: "no",
        reason: "Not designed yet."
      },
      node_host: {
        level: "yes",
        reason: "It runs Node programs."
      }
    }
  }
];
const derivation = {
  portTypes: [
    {
      type: "FsBackend",
      adds: [
        "filesystem_read"
      ],
      reason: "takes a file backend (FsBackend)"
    },
    {
      type: "JsonlLogFiles",
      adds: [
        "filesystem_write"
      ],
      reason: "appends to log files"
    },
    {
      type: "UpdateFiles",
      adds: [
        "filesystem_write"
      ],
      reason: "replaces the running program's file"
    },
    {
      type: "ProcessRunner",
      adds: [
        "shell"
      ],
      reason: "takes a process runner (ProcessRunner)"
    },
    {
      type: "ClaudeHost",
      adds: [
        "shell"
      ],
      reason: "runs the claude command (ClaudeHost)"
    },
    {
      type: "ToolGateHost",
      adds: [
        "local_network"
      ],
      reason: "listens on a loopback port (ToolGateHost)"
    },
    {
      type: "ILLMClient",
      adds: [
        "model_call"
      ],
      reason: "takes a model client (ILLMClient)"
    },
    {
      type: "TextModel",
      adds: [
        "model_call"
      ],
      reason: "takes a model function (TextModel)"
    },
    {
      type: "VoiceModel",
      adds: [
        "model_call"
      ],
      reason: "takes a model function (VoiceModel)"
    },
    {
      type: "DnsResolver",
      adds: [
        "web_access"
      ],
      reason: "resolves addresses of web servers (DnsResolver)"
    },
    {
      type: "fetch",
      adds: [
        "web_access"
      ],
      reason: "takes fetch"
    },
    {
      type: "EmailProvider",
      adds: [
        "mail_transport"
      ],
      reason: "takes a mail provider (EmailProvider)"
    },
    {
      type: "ImapTransport",
      adds: [
        "mail_transport"
      ],
      reason: "takes an IMAP connection (ImapTransport)"
    },
    {
      type: "NetworkPort",
      adds: [
        "mail_transport"
      ],
      reason: "takes the mail network port (NetworkPort)"
    },
    {
      type: "TokenSource",
      adds: [
        "mail_transport"
      ],
      reason: "takes a mail sign-in token source (TokenSource)"
    },
    {
      type: "SsoBroker",
      adds: [
        "mail_transport"
      ],
      reason: "signs in to a mail provider (SsoBroker)"
    }
  ],
  writeLevels: {
    levels: [
      "reversible",
      "irreversible"
    ],
    ifPortType: "FsBackend",
    adds: [
      "filesystem_write"
    ],
    reason: "takes a file backend and its effect level says it changes things"
  },
  networkDefault: {
    adds: [
      "web_access"
    ],
    reason: "declares outbound network use"
  },
  imports: [
    {
      "import": "@buildaharness/app-node",
      adds: [
        "node_host"
      ],
      reason: "is a part of app-node, which is written for Node"
    }
  ]
};
const overrides = [
  {
    part: "parts.model_client",
    add: [
      "model_call"
    ],
    remove: [
      "web_access"
    ],
    reason: "its one network use is the model provider; a model call is its own capability, not web browsing"
  },
  {
    part: "parts.claude_cli_client",
    add: [
      "model_call"
    ],
    remove: [
      "web_access"
    ],
    reason: "talks to the model through the claude command, counted as shell and local network by its ports"
  },
  {
    part: "parts.claude_cli_host_client",
    add: [
      "model_call"
    ],
    remove: [
      "web_access"
    ],
    reason: "talks to the model through the claude command"
  },
  {
    part: "parts.claude_cli_node",
    add: [
      "shell",
      "local_network",
      "model_call"
    ],
    remove: [
      "web_access"
    ],
    reason: "starts the claude command and opens its loopback tool gate"
  },
  {
    part: "parts.network_containment",
    add: [
      "local_network"
    ],
    remove: [
      "web_access"
    ],
    reason: "listens on 127.0.0.1 and relays; it limits the network, it does not browse"
  },
  {
    part: "parts.approval_kinds",
    remove: [
      "web_access",
      "filesystem_read"
    ],
    reason: "the file, command and message approvals are separate operations; a design's decisions name what each one needs (write, shell, email, rename), so the part alone claims neither the web nor a read"
  },
  {
    part: "parts.doctor",
    remove: [
      "web_access"
    ],
    reason: "its one GET goes to the address being checked, normally a local service; the check is a convenience, not web access"
  },
  {
    part: "parts.first_run",
    remove: [
      "web_access"
    ],
    add: [
      "model_call"
    ],
    reason: "its optional key test is a request to the model provider"
  },
  {
    part: "parts.provider_setup",
    remove: [
      "web_access"
    ],
    add: [
      "model_call"
    ],
    reason: "its GET goes to the model provider to test a key"
  },
  {
    part: "parts.tool_gate_client",
    add: [
      "local_network"
    ],
    remove: [
      "web_access"
    ],
    reason: "connects to a loopback port of the parent process, not to the web"
  },
  {
    part: "parts.claim_check",
    add: [
      "model_call"
    ],
    reason: "checks claims with a judge, so it asks a model"
  },
  {
    part: "parts.mail_local",
    add: [
      "shell",
      "mail_transport"
    ],
    remove: [
      "web_access"
    ],
    reason: "drives Apple Mail on this computer through the system's scripting, so it needs a local program rather than a server connection"
  },
  {
    part: "parts.resend_transport",
    add: [
      "mail_transport"
    ],
    remove: [
      "web_access"
    ],
    reason: "sends mail through the Resend API: a mail provider, not browsing"
  },
  {
    part: "parts.mail_source",
    add: [
      "mail_transport"
    ],
    remove: [
      "web_access"
    ],
    reason: "reads mail through the provider's connection"
  },
  {
    part: "parts.mail_change",
    add: [
      "mail_transport"
    ],
    remove: [
      "web_access"
    ],
    reason: "changes mail on the server through the provider"
  },
  {
    part: "parts.mail_send",
    add: [
      "mail_transport"
    ],
    remove: [
      "web_access"
    ],
    reason: "sends through the provider"
  },
  {
    part: "parts.mail_writer",
    add: [
      "mail_transport"
    ],
    remove: [
      "web_access"
    ],
    reason: "writes drafts and messages through the provider"
  },
  {
    part: "parts.mail_sync",
    add: [
      "mail_transport",
      "background"
    ],
    remove: [
      "web_access"
    ],
    reason: "syncs the mailbox over the provider's connection, resumable and meant to keep going while nobody is looking"
  },
  {
    part: "parts.mail_organise",
    add: [
      "mail_transport"
    ],
    remove: [
      "web_access"
    ],
    reason: "moves and marks mail on the server"
  },
  {
    part: "parts.mail_rules_apply",
    add: [
      "mail_transport"
    ],
    remove: [
      "web_access"
    ],
    reason: "applies rules to mail on the server"
  },
  {
    part: "parts.mail_credentials",
    add: [
      "mail_transport",
      "secret_store"
    ],
    remove: [
      "web_access"
    ],
    reason: "keeps mail tokens in the secret store and refreshes them at the provider"
  },
  {
    part: "parts.mail_imap_sign_in",
    add: [
      "mail_transport",
      "secret_store"
    ],
    remove: [
      "web_access"
    ],
    reason: "signs in over IMAP and keeps the password in the keychain"
  },
  {
    part: "parts.mail_data",
    add: [
      "secret_store"
    ],
    reason: "keeps account tokens in the secret store"
  },
  {
    part: "parts.mail_providers",
    remove: [
      "web_access"
    ],
    reason: "the providers' servers are mail transport, not browsing"
  },
  {
    part: "parts.mail_app",
    add: [
      "mail_transport"
    ],
    remove: [
      "web_access"
    ],
    reason: "assembles the mail app over a provider connection"
  },
  {
    part: "parts.mail_workbench",
    add: [
      "mail_transport",
      "model_call"
    ],
    remove: [
      "web_access"
    ],
    reason: "mail through a provider plus model calls for summaries and rules"
  },
  {
    part: "parts.mail_draft",
    add: [
      "model_call"
    ],
    remove: [
      "web_access"
    ],
    reason: "its network use is the model that writes the draft"
  },
  {
    part: "parts.mail_junk",
    add: [
      "model_call"
    ],
    remove: [
      "web_access"
    ],
    reason: "its network use is the model that judges junk"
  },
  {
    part: "parts.mail_rules",
    add: [
      "model_call"
    ],
    remove: [
      "web_access"
    ],
    reason: "its network use is the model that matches rules"
  },
  {
    part: "parts.mail_triage",
    add: [
      "model_call"
    ],
    remove: [
      "web_access"
    ],
    reason: "its network use is the model that triages"
  },
  {
    part: "parts.mail_read_tools",
    add: [
      "model_call"
    ],
    remove: [
      "web_access"
    ],
    reason: "its network use is the model that summarises"
  },
  {
    part: "parts.mail_rule_gate",
    remove: [
      "web_access"
    ],
    reason: "reads the mail cache it is given, no connection of its own"
  },
  {
    part: "parts.style_profile",
    add: [
      "model_call"
    ],
    remove: [
      "web_access"
    ],
    reason: "its network use is the model that learns the voice"
  },
  {
    part: "parts.file_settings_store",
    add: [
      "filesystem_read",
      "filesystem_write",
      "secret_store"
    ],
    reason: "keeps the settings, secrets included, in a file only its owner can read"
  },
  {
    part: "parts.json_config_store",
    add: [
      "filesystem_read",
      "filesystem_write"
    ],
    reason: "keeps the config in a file"
  },
  {
    part: "parts.file_consent_store",
    add: [
      "filesystem_read",
      "filesystem_write"
    ],
    reason: "keeps the consent record in a file"
  },
  {
    part: "parts.file_app_stores",
    add: [
      "filesystem_read",
      "filesystem_write"
    ],
    reason: "keeps the app's records in files under the data folder"
  },
  {
    part: "parts.git_exclude",
    add: [
      "filesystem_read",
      "filesystem_write"
    ],
    reason: "edits the repository's exclude file"
  },
  {
    part: "parts.node_fs",
    add: [
      "filesystem_read",
      "filesystem_write"
    ],
    reason: "is the file backend: any path the caller gives"
  },
  {
    part: "parts.shell_command",
    add: [
      "shell",
      "filesystem_read",
      "filesystem_write"
    ],
    remove: [
      "web_access"
    ],
    reason: "runs a command and whatever the command changes; the hosts it may reach are limited by containment, not browsing"
  },
  {
    part: "parts.tool_server_staging",
    add: [
      "filesystem_write"
    ],
    reason: "writes pending-action files"
  },
  {
    part: "parts.tool_server_reminders",
    add: [
      "filesystem_read",
      "filesystem_write"
    ],
    reason: "reads and writes the shared reminders file"
  },
  {
    part: "parts.tool_server_handlers",
    add: [
      "filesystem_read",
      "filesystem_write"
    ],
    reason: "stages actions and reads reminders as files"
  }
];
const capabilityFile = {
  manifestVersion,
  capabilities,
  environments,
  derivation,
  overrides
};
const capabilityData = capabilityFile;
const byPart = new Map(capabilityData.overrides.map((o) => [o.part, o]));
function partCapabilityReasons(part2) {
  const found2 = /* @__PURE__ */ new Map();
  const note2 = (capability, reason, source) => {
    if (!found2.has(capability)) found2.set(capability, { capability, reason, source });
  };
  const d = capabilityData.derivation;
  const types = new Set(part2.ports.map((p) => p.type).filter((t) => typeof t === "string"));
  for (const rule of d.portTypes) if (types.has(rule.type)) for (const c of rule.adds) note2(c, `${part2.id} ${rule.reason}`, "metadata");
  if (types.has(d.writeLevels.ifPortType) && d.writeLevels.levels.includes(part2.effects.level)) {
    for (const c of d.writeLevels.adds) note2(c, `${part2.id} ${d.writeLevels.reason}`, "metadata");
  }
  if (part2.effects.network.length > 0) for (const c of d.networkDefault.adds) note2(c, `${part2.id} ${d.networkDefault.reason}`, "metadata");
  for (const rule of d.imports) if (part2.implementation.import === rule.import) for (const c of rule.adds) note2(c, `${part2.id} ${rule.reason}`, "metadata");
  const override = byPart.get(part2.id);
  if (override) {
    for (const c of override.remove ?? []) found2.delete(c);
    for (const c of override.add ?? []) found2.set(c, { capability: c, reason: override.reason, source: "override" });
  }
  return [...found2.values()];
}
const partCapabilities = (part2) => partCapabilityReasons(part2).map((r) => r.capability);
const isRec = (x) => typeof x === "object" && x !== null && !Array.isArray(x);
const rec = (x) => isRec(x) ? x : {};
const entries = (x) => Array.isArray(x) ? x.map((v, i) => [String(i), rec(v)]) : Object.entries(rec(x)).map(([k, v]) => [k, rec(v)]);
const nonEmpty = (x) => Array.isArray(x) ? x.length > 0 : isRec(x) && Object.keys(x).length > 0;
const partId = (ref) => ref.replace(/@.*$/, "");
function requiredCapabilities(design, catalogue) {
  const d = rec(design);
  const catalogueById = new Map(catalogue.map((p) => [p.id, p]));
  const wants = /* @__PURE__ */ new Map();
  const usedParts = /* @__PURE__ */ new Set();
  const unchecked = [];
  const want = (capability, because) => {
    const list2 = wants.get(capability) ?? [];
    if (!list2.includes(because)) list2.push(because);
    wants.set(capability, list2);
  };
  const takePart = (id, because) => {
    const part2 = catalogueById.get(id);
    if (!part2) return;
    usedParts.add(id);
    for (const r of partCapabilityReasons(part2)) want(r.capability, `${because} (${id})`);
  };
  const takePartsFor = (section, because) => {
    for (const id of USES[section] ?? []) takePart(id, because);
  };
  const model = rec(d.model);
  const backends = Array.isArray(model.backends) ? model.backends : [];
  const callsModel = nonEmpty(d.model) || nonEmpty(d.judgements) || nonEmpty(d.judges) || nonEmpty(d.loops);
  if (callsModel) {
    takePartsFor("model", "it calls a model");
    if (backends.length > 0 && backends.every((b) => b === "claude-cli")) takePart("parts.claude_cli_node", "its only model backend is the claude command");
  }
  for (const [name, setting] of entries(d.settings)) if (setting.secret === true) want("secret_store", `setting "${name}" is a secret`);
  for (const [name, port2] of entries(d.ports)) {
    if (port2.kind === "folder") {
      takePartsFor("ports.folder", `port "${name}" reads a folder`);
      want("filesystem_read", `port "${name}" reads a folder`);
    } else if (port2.kind === "extractor") {
      want("filesystem_read", `port "${name}" reads ${String(port2.format)} files`);
    } else if (port2.kind === "mailbox") {
      takePartsFor("ports.mailbox", `port "${name}" reads a mailbox`);
      if (port2.route === "apple_mail") takePart("parts.mail_local", `port "${name}" reads Apple Mail`);
    }
  }
  for (const [name, decision] of entries(d.decisions)) {
    if (typeof decision.part === "string") takePart(partId(decision.part), `decision "${name}"`);
    const needs = DECISION_NEEDS[String(decision.operation)];
    if (needs) for (const c of needs) want(c, `decision "${name}" (${String(decision.operation)})`);
    if (MAIL_DECISIONS.has(String(decision.operation))) takePartsFor("decisions.mail", `decision "${name}" changes mail`);
  }
  for (const [name, tool] of entries(d.tools)) {
    if (tool.harness_class === "network") want("web_access", `tool "${name}" reaches the network`);
    if (nonEmpty(tool.folder)) want("filesystem_read", `tool "${name}" reads a folder`);
    if (isRec(tool.use)) unchecked.push(`tool "${name}" runs hand-written code`);
    if (isRec(rec(tool.stage)) && typeof rec(tool.stage).app === "string") unchecked.push(`tool "${name}" is held by an approval the app writes itself`);
  }
  for (const section of ["loops", "memory", "transcript", "plans", "goals", "harness", "texts", "claims", "ask_and_apply"]) {
    if (nonEmpty(d[section])) takePartsFor(section, `the design has ${section}`);
  }
  if (isRec(d.chat_app) && typeof d.chat_app.workspace_setting === "string") want("filesystem_read", `the chat works in the folder of setting "${d.chat_app.workspace_setting}"`);
  let registeredNodes = false;
  for (const [action, def] of entries(d.actions)) {
    for (const [, node] of entries(rec(def.flow).nodes)) {
      if (node.type !== "registered_node") continue;
      registeredNodes = true;
      const operation = rec(node.config).operation;
      if (typeof operation !== "string") continue;
      for (const part2 of catalogue) if (part2.operations.some((o) => {
        var _a;
        return o.export === operation && ((_a = part2.codegen) == null ? void 0 : _a.some((c) => c.operation === operation));
      })) takePart(part2.id, `action "${action}" step ${operation}`);
    }
  }
  if (nonEmpty(d.judgements)) takePartsFor("judgements", "it judges items with a model");
  if (nonEmpty(d.judges)) takePartsFor("judges", "it asks fixed questions of a model");
  const exportNeeds = Array.isArray(d.exports) && d.exports.length > 0 && registeredNodes ? [{ capability: "node_service", because: ["its exported flows call the node service from their code steps"] }] : [];
  for (const [name] of entries(d.custom_actions)) unchecked.push(`action "${name}" is written by hand`);
  if (nonEmpty(d.app_modules)) unchecked.push("app modules are written by hand");
  if (nonEmpty(d.app_steps)) unchecked.push("app steps are written by hand");
  const order = capabilityData.capabilities.map((c) => c.id);
  const capabilities2 = order.filter((c) => wants.has(c));
  return { capabilities: capabilities2, details: capabilities2.map((capability) => ({ capability, because: wants.get(capability) ?? [] })), parts: [...usedParts].sort(), unchecked, exportNeeds };
}
const USES = {
  model: ["parts.model_client", "parts.capped_client"],
  "ports.folder": ["parts.documents"],
  "ports.mailbox": ["parts.mail_source", "parts.mail_sync"],
  "decisions.mail": ["parts.mail_change"],
  loops: ["parts.tool_loop"],
  memory: ["parts.fact_memory"],
  transcript: ["parts.session_store"],
  plans: ["parts.plans", "parts.plan_approval"],
  goals: ["parts.goal_tree"],
  harness: ["parts.harness_turn"],
  texts: ["parts.text_folder"],
  claims: ["parts.claim_check"],
  ask_and_apply: ["parts.ask_and_apply"],
  judgements: ["parts.judge_batch"],
  judges: ["parts.judge"]
};
const DECISION_NEEDS = {
  move: ["filesystem_read", "filesystem_write"],
  undo: ["filesystem_read", "filesystem_write"],
  rename: ["filesystem_read", "filesystem_write"],
  write: ["filesystem_read", "filesystem_write"],
  shell: ["shell"],
  email: ["mail_transport"]
};
const MAIL_DECISIONS = /* @__PURE__ */ new Set(["send", "organise", "junk_move", "restore"]);
function environmentsFor(capabilities2) {
  var _a, _b;
  const info = new Map(capabilityData.capabilities.map((c) => [c.id, c]));
  const out = {};
  for (const env of capabilityData.environments) {
    const missing = [];
    const notes = [];
    for (const capability of capabilities2) {
      const cell = env.provides[capability];
      const name = ((_a = info.get(capability)) == null ? void 0 : _a.name) ?? capability;
      const because = ((_b = info.get(capability)) == null ? void 0 : _b.because) ?? capability;
      if (!cell || cell.level === "no") missing.push({ capability, because, reason: (cell == null ? void 0 : cell.reason) ?? "Not provided.", message: `Cannot run in ${env.name} because ${because}: ${(cell == null ? void 0 : cell.reason) ?? "not provided."}` });
      else if (cell.level === "limited") notes.push(`${name}: ${cell.reason}`);
    }
    out[env.id] = missing.length > 0 ? { environment: env.id, planned: env.planned, status: "needs", missing } : { environment: env.id, planned: env.planned, status: "runs", notes };
  }
  return out;
}
function whereItRuns(verdicts, report) {
  const unchecked = report && report.unchecked.length > 0 ? " (the design has hand-written code that was not checked)" : "";
  const browser = verdicts.browser;
  if (browser.status === "runs") return `Runs in your browser${unchecked}`;
  const local = verdicts.local;
  if (local.status === "needs") return "Needs more than the desktop or command-line runtime offers";
  const reasons = browser.missing.map((m) => m.because);
  const list2 = reasons.length > 1 ? `${reasons.slice(0, -1).join(", ")} and ${reasons[reasons.length - 1]}` : reasons[0];
  const needsService = browser.missing.some((m) => m.capability === "node_service");
  return `Needs the desktop or command-line runtime${needsService ? " and the node service" : ""} because ${list2}${unchecked}`;
}
const registry = createRegistry([greet]);
export {
  DECISION_NEEDS as CAPABILITY_DECISION_NEEDS,
  USES as CAPABILITY_USES,
  FlowBuilder,
  NodeError,
  buildManifest,
  buildPartsManifest,
  capabilityData,
  createNodeHost,
  createRegistry,
  defineNode,
  environmentsFor,
  flowBuilder,
  greet,
  partCapabilities,
  partCapabilityReasons,
  parts,
  registry,
  renderPrompt,
  requiredCapabilities,
  resolveSettings,
  runTraced,
  validateFlow,
  whereItRuns
};
//# sourceMappingURL=index.js.map
