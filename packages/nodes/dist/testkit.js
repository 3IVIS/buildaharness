import { InMemoryAdapter } from "@buildaharness/runtime";
const textOf = (reply) => typeof reply === "string" ? reply : reply.content;
function scriptedModel(replies) {
  const calls = [];
  const next = (messages, tools) => {
    calls.push(structuredClone({ messages, ...tools ? { tools } : {} }));
    const reply = replies[calls.length - 1];
    if (reply === void 0) throw new Error(`scripted model: no reply left for call ${calls.length}`);
    return reply;
  };
  return {
    calls,
    async *callChat(messages) {
      yield textOf(next(messages));
    },
    callChatSync: async (messages) => textOf(next(messages)),
    callChatStructured: async (messages, tools) => {
      const reply = next(messages, tools);
      return typeof reply === "string" ? { content: reply } : reply;
    }
  };
}
function fakePorts(overrides = {}) {
  const files = /* @__PURE__ */ new Map();
  return {
    model: scriptedModel([]),
    storage: new InMemoryAdapter({ scope: "thread", namespace: "test" }),
    files: {
      readTextFile: async (path) => files.get(path),
      writeTextFile: async (path, contents) => void files.set(path, contents),
      removeFile: async (path) => void files.delete(path),
      mkdir: async () => {
      },
      readDir: async (path) => [...files.keys()].filter((f) => f.startsWith(`${path}/`) && !f.slice(path.length + 1).includes("/")).map((f) => f.slice(path.length + 1))
    },
    http: async (url) => {
      throw new Error(`fake http port: no network in a test (${String(url)})`);
    },
    clock: { now: () => 0 },
    ...overrides
  };
}
async function runNode(node, input, env = {}) {
  const events = [];
  const output = await node(input, {
    ...env,
    emit: (event) => {
      var _a;
      events.push(event);
      (_a = env.emit) == null ? void 0 : _a.call(env, event);
    }
  });
  return { output, events };
}
async function record(node, input, env = {}) {
  var _a;
  const modelCalls = [];
  const model = (_a = env.ports) == null ? void 0 : _a.model;
  const keep = (messages, tools) => {
    const call = structuredClone({ messages, ...tools ? { tools } : {} });
    return (reply) => {
      modelCalls.push({ ...call, reply: structuredClone(reply) });
      return reply;
    };
  };
  const recording = model && {
    nativeToolCalls: model.nativeToolCalls,
    async *callChat(messages, options) {
      const done = keep(messages, void 0);
      let text = "";
      for await (const token of model.callChat(messages, options)) {
        text += token;
        yield token;
      }
      done(text);
    },
    callChatSync: async (messages, options) => {
      const done = keep(messages, void 0);
      return done(await model.callChatSync(messages, options));
    },
    callChatStructured: async (messages, tools, options) => {
      const done = keep(messages, tools);
      return done(await model.callChatStructured(messages, tools, options));
    }
  };
  const { output, events } = await runNode(node, input, { ...env, ports: { ...env.ports, ...recording ? { model: recording } : {} } });
  return structuredClone({ node: node.ref, input, config: env.config, settings: env.settings, fragments: env.fragments, modelCalls, output, events });
}
async function replay(node, recording, env = {}) {
  if (node.ref !== recording.node) throw new Error(`replay: the recording is of ${recording.node}, not ${node.ref}`);
  const scripted = scriptedModel(recording.modelCalls.map((c) => c.reply));
  const check = () => {
    const made = scripted.calls.length - 1;
    const { reply: _, ...expected } = recording.modelCalls[made];
    if (JSON.stringify(scripted.calls[made]) !== JSON.stringify(expected)) {
      throw new Error(`replay: model call ${made + 1} differs from the recording`);
    }
  };
  let differs;
  const verified = (result2) => {
    try {
      check();
    } catch (error) {
      differs = error;
      throw error;
    }
    return result2;
  };
  const model = {
    async *callChat(messages) {
      for await (const token of scripted.callChat(messages)) yield verified(token);
    },
    callChatSync: async (messages) => verified(await scripted.callChatSync(messages)),
    callChatStructured: async (messages, tools) => verified(await scripted.callChatStructured(messages, tools))
  };
  const result = await runNode(node, recording.input, {
    config: recording.config,
    settings: recording.settings,
    fragments: recording.fragments,
    ...env,
    ports: { ...fakePorts(), ...env.ports, model }
  });
  if (differs) throw differs;
  return result;
}
export {
  fakePorts,
  record,
  replay,
  runNode,
  scriptedModel
};
//# sourceMappingURL=testkit.js.map
