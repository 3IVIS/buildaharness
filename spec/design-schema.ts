/**
 * The app design file (`<id>.app.json`): what an app is, as data. It contains flows (FlowSpec, unchanged) for what happens
 * in one run, and says what a flow cannot: the actions a person can ask for, settings, platform ports, kept records,
 * the judgements a model makes, and the decisions that need a person's yes.
 *
 * Every object here is strict: an unknown key is an error, because the flow format silently drops them and a misspelt key
 * would otherwise do nothing. Names that are a library option (`maxMoves`, `maxFileBytes`, `fingerprint`, `protectedFolders`
 * ...) keep the library's spelling so a design reads like the code it becomes; the rest are snake_case.
 *
 * Checks that need more than one field, or the part descriptions, are in design-validate.ts. Design: plans/buildaharness_generator_design.md.
 */
import { z } from 'zod'
import { defineSchemas } from './define.js'

const { FlowSpec: PublishedFlowSpec, AdapterName } = defineSchemas({ strict: true })

/** The same flow format as every other flow. Keys inside nested objects that the format does not know are caught by the validator. */
const Flow = PublishedFlowSpec.strict()

/** A name the generator turns into an identifier and a file name. */
const Ident = z.string().regex(/^[a-z][a-zA-Z0-9_]*$/, 'must start with a lower-case letter and use only letters, digits and _')
const Kebab = z.string().regex(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/, 'must be lower-case words joined by hyphens')
const Extension = z.string().regex(/^\.[a-z0-9]+$/, 'must be a dot and lower-case letters or digits, such as ".txt"')

// ---------------------------------------------------------------------------
// Types that cross the screen and the exports: a deliberately small subset
// ---------------------------------------------------------------------------

/** Scalar types only: every export's answer checker can check these. */
const ScalarType = z.enum(['string', 'boolean', 'number', 'integer'])

const SchemaProperty = z
  .object({
    type: ScalarType,
    enum: z.array(z.string()).min(1).optional(),
    description: z.string().optional(),
  })
  .strict()

/** An object of scalar properties. No bounds, no `anyOf`, no open objects: what the four exports can check. */
const ObjectSchema = z
  .object({
    type: z.literal('object'),
    properties: z.record(Ident, SchemaProperty),
    required: z.array(Ident).optional(),
    additionalProperties: z.literal(false).optional(),
  })
  .strict()

/** One scalar of a judgement's answer entry: a scalar property that may also be limited in length. */
const EntryScalar = SchemaProperty.extend({
  maxLength: z.number().int().positive().optional().describe('The most characters a string may have. A longer one makes the whole entry unusable: it is dropped like any bad entry, not cut.'),
}).strict()

/** A flat object of scalar properties: one element of a list in an answer entry. */
const EntryItem = z
  .object({
    type: z.literal('object'),
    properties: z.record(Ident, EntryScalar),
    required: z.array(Ident).optional(),
    additionalProperties: z.literal(false).optional(),
  })
  .strict()

/** A list of flat objects in an answer entry, such as `items: [{what, owner, due?}]`. One level only: no list inside an element. */
const EntryList = z
  .object({
    type: z.literal('array'),
    items: EntryItem,
    maxItems: z.number().int().positive().optional().describe('The most elements. More makes the whole entry unusable: it is dropped, not cut.'),
    description: z.string().optional(),
  })
  .strict()

/** What a judgement's answer entry holds: scalars (with a length limit if wanted) and lists of flat objects. */
const EntryObject = z
  .object({
    type: z.literal('object'),
    properties: z.record(Ident, z.union([EntryScalar, EntryList])),
    required: z.array(Ident).optional(),
    additionalProperties: z.literal(false).optional(),
  })
  .strict()

// ---------------------------------------------------------------------------
// Identity, model, settings
// ---------------------------------------------------------------------------

const Identity = z
  .object({
    id: Kebab.describe('Folder name of the generated project and of its data folder.'),
    name: z.string().min(1),
    version: z.string().regex(/^\d+\.\d+\.\d+$/, 'must be a version such as 0.1.0'),
    envPrefix: z.string().regex(/^[A-Z][A-Z0-9]*$/, 'must be upper case letters and digits, such as DOCTRIAGE').describe('Prefix of the app\'s environment variables, without the underscore.'),
  })
  .strict()

const Backend = z.enum(['anthropic', 'openai', 'openrouter', 'deepseek', 'proxy', 'claude-cli'])

const Model = z
  .object({
    backends: z.array(Backend).min(1),
    backend_setting: Ident.describe('The enum setting that chooses the backend; its choices are `backends`.'),
    key_setting: Ident.describe('The secret setting that holds the API key.'),
    cap_setting: Ident.describe('The positive setting that is the spending cap in dollars. Every app that calls a model has one.'),
    export_model: z.string().min(1).describe('Compiled into exports as `model_defaults.model`. Not used by the app, which takes its backend\'s default.'),
  })
  .strict()

const Setting = z
  .object({
    type: z.enum(['string', 'number', 'positive', 'boolean', 'enum', 'list']),
    default: z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]).optional(),
    choices: z.array(z.string()).min(1).optional(),
    integer: z.boolean().optional(),
    secret: z.boolean().optional().describe('Never shown, never given a default, never written to the design.'),
    env: z.string().regex(/^[A-Z][A-Z0-9_]*$/).optional().describe('The environment variable that can pin it; starts with the identity\'s envPrefix.'),
    help: z.string().optional(),
  })
  .strict()

// ---------------------------------------------------------------------------
// Feature switches
// ---------------------------------------------------------------------------

/** A feature id: lower-case words joined by hyphens (`plan-mode`), or an identifier (`planMode`). */
const FeatureId = z.string().regex(/^[a-z][a-zA-Z0-9_]*$|^[a-z][a-z0-9]*(-[a-z0-9]+)*$/, 'must be lower-case words joined by hyphens, or an identifier such as planMode')

/**
 * A feature the app has and a person may switch: an on/off switch, a mode with named choices, or a number between limits. Which fields
 * go with which kind, and the rest of the checks, are in design-validate.ts.
 */
const Feature = z
  .object({
    id: FeatureId,
    description: z.string().min(1),
    kind: z.enum(['switch', 'mode', 'budget']),
    default: z.union([z.boolean(), z.string(), z.number()]).optional().describe('A switch is off unless this says true. A mode needs one of its choices, a budget a number between min and max.'),
    choices: z.array(z.string().min(1)).min(2).optional().describe('A mode only.'),
    min: z.number().optional().describe('A budget only.'),
    max: z.number().optional().describe('A budget only.'),
    integer: z.boolean().optional().describe('A budget only: a whole number.'),
    who: z.enum(['user', 'operator']).describe('user: the person using the app may change it. operator: only the environment variable can.'),
    requires: z.array(FeatureId).optional().describe('Switches that must be on before this one can be changed from its default.'),
    caution: z.string().min(1).optional().describe('What to know before changing it, shown next to it.'),
    locked: z.boolean().optional().describe('Cannot be changed by anyone: it always has its default.'),
    env: z.string().regex(/^[A-Z][A-Z0-9_]*$/).optional().describe('The environment variable that pins it; starts with the identity\'s envPrefix.'),
  })
  .strict()

// ---------------------------------------------------------------------------
// Ports, records
// ---------------------------------------------------------------------------

/** A folder of documents. The limits are named as in the library's `DocumentFolder`. */
const FolderPort = z
  .object({
    kind: z.literal('folder'),
    root_setting: Ident.describe('The string setting that holds the folder.'),
    extensions: z.array(Extension).min(1).describe('Read by the library itself (text, markdown, HTML). Others need an extractor port.'),
    extractors: z.array(Ident).optional().describe('Names of `extractor` ports: readers for Word, PDF.'),
    exclude: z.array(z.string().min(1)).optional().describe('Folder or file names no model may read (the library\'s excludingGate).'),
    maxFileBytes: z.number().int().positive().describe('Required: a larger file is skipped, never read.'),
    maxFiles: z.number().int().positive().optional(),
    maxDepth: z.number().int().min(0).optional(),
    maxEntriesPerFolder: z.number().int().positive().optional(),
    maxChars: z.number().int().positive().optional(),
    maxHtmlChars: z.number().int().positive().optional(),
    skipFolders: z.array(z.string().min(1)).optional(),
    includeHidden: z.boolean().optional(),
  })
  .strict()

/** Platform code that turns one kind of file into text. Written by hand for the platform; the design only says it exists. */
const ExtractorPort = z
  .object({
    kind: z.literal('extractor'),
    extension: Extension,
    format: z.enum(['word', 'pdf']),
  })
  .strict()

/**
 * A mailbox: mail the app reads through the shared mail contract (`MailSource`, `@buildaharness/runtime/mail`). The host supplies the
 * provider (IMAP, Apple Mail and so on) as it supplies an extractor; the design says which route, how far back, and what no model may
 * read. Mail text reaches a model only through the privacy gate, and only while the `read_setting` is on (a boolean setting that must
 * start off). Refused by exports.
 */
const MailboxPort = z
  .object({
    kind: z.literal('mailbox'),
    route: z.enum(['imap', 'apple_mail', 'gmail', 'graph']).describe('How the host reaches the mail. The host writes this code; the design only names it.'),
    read_setting: Ident.describe('The boolean setting that lets a model read this mailbox. It must default to off.'),
    exclude_folders: z.array(z.string().min(1)).optional().describe('Folder ids or names whose mail no model may read (compared case-insensitively).'),
    exclude_senders: z.array(z.string().min(1)).optional().describe('Sender addresses, or `@domain` for a whole domain, whose mail no model may read.'),
    folder: z.string().min(1).optional().describe('The folder judged by default. Default: the inbox.'),
    window_days: z.number().int().positive().optional().describe('Only mail from this many days back is listed.'),
    maxThreads: z.number().int().positive().optional().describe('Threads in one listing.'),
  })
  .strict()

const Port = z.discriminatedUnion('kind', [FolderPort, ExtractorPort, MailboxPort])

const RecordsDef = z
  .object({
    persist: z.boolean().describe('Records that survive a restart. A judgement needs true: running again skips what is judged.'),
  })
  .strict()

// ---------------------------------------------------------------------------
// Judgements, decisions, actions
// ---------------------------------------------------------------------------

/** One question put to a model about each item of a folder, in batches. */
const Judgement = z
  .object({
    system: z.string().min(1).describe('The instructions. The generator adds the text that says what outside-content tags mean.'),
    source: z.object({ port: Ident }).strict().describe('The folder port whose documents are judged. They reach the model wrapped, never raw.'),
    records: Ident.describe('The record store that keeps the answers.'),
    list_key: Ident.describe('The answer is {"<list_key>": [entry, ...]}.'),
    id_field: Ident.describe('The entry field that names the document (its path).'),
    entry: EntryObject,
    batch_size: z.number().int().min(1).max(100).optional(),
    concurrency: z.number().int().min(1).max(8).optional(),
    max_tokens: z.number().int().positive().optional(),
    temperature: z.number().min(0).max(2).optional(),
  })
  .strict()

/** Which documents a move takes, and where they go: data, not code. */
const MovePlan = z
  .object({
    from_state: Ident.describe('The flow state key that holds the listed documents.'),
    records: Ident,
    where: z.object({ field: Ident, equals: z.union([z.string(), z.number(), z.boolean()]) }).strict().describe('A document is moved when its current record has this value.'),
    to: z.string().min(1).describe('Where it goes, relative to the folder; `{id}` stands for the document\'s own path. Its first folder must be in the port\'s skipFolders. A document already inside it is never planned, and at most `maxMoves` are planned at a time, in name order.'),
  })
  .strict()

const MoveDecision = z
  .object({
    part: z.string().min(1),
    operation: z.literal('move'),
    needs: z.literal('approval'),
    port: Ident.describe('The folder port the files are in.'),
    fingerprint: z.enum(['text', 'bytes']).describe('What identifies a file\'s content for "changed since shown". `text` is exact for text only; Word, PDF and images need `bytes`.'),
    maxMoves: z.number().int().min(1).max(1000),
    protectedFolders: z.array(z.string().min(1)).optional(),
    retain: z.number().int().min(1).optional().describe('How many moves the log keeps for undo.'),
    plan: MovePlan,
    irreversible: z.boolean().optional().describe('Say so when no undo decision follows this one.'),
  })
  .strict()

const UndoDecision = z
  .object({
    part: z.string().min(1),
    operation: z.literal('undo'),
    needs: z.literal('approval'),
    of: Ident.describe('The move decision this undoes.'),
  })
  .strict()

/** Mail decisions: what changes a mailbox is put up as a decision, shown exactly, and applied only on a person's yes. */
const MailDecisionBase = {
  part: z.string().min(1),
  needs: z.literal('approval'),
  port: Ident.describe('The mailbox port the mail is in.'),
}

const SendDecision = z
  .object({
    ...MailDecisionBase,
    operation: z.literal('send'),
    send_setting: Ident.describe('The boolean setting that lets the app send from this mailbox. It must default to off: the account\'s send switch is the owner\'s, and a yes to one message does not turn it on.'),
    delay_seconds: z.number().int().min(0).max(3600).optional().describe('Seconds an approved message is held as a draft before it goes. Zero (the default) sends at once.'),
  })
  .strict()

const OrganiseDecision = z
  .object({
    ...MailDecisionBase,
    operation: z.literal('organise'),
    ceiling: z.number().int().min(1).max(200).optional().describe('The most messages one request may change (at most 200).'),
    irreversible: z.boolean().optional().describe('Say so when no restore decision follows this one.'),
  })
  .strict()

const JunkMoveDecision = z
  .object({
    ...MailDecisionBase,
    operation: z.literal('junk_move'),
    ceiling: z.number().int().min(1).max(200).optional().describe('The most messages one request may move (at most 200).'),
    irreversible: z.boolean().optional().describe('Say so when no restore decision follows this one.'),
  })
  .strict()

const RestoreDecision = z
  .object({
    part: z.string().min(1),
    operation: z.literal('restore'),
    needs: z.literal('approval'),
    of: Ident.describe('The organise or junk_move decision this puts back. It restores the newest change of this session not yet undone, or the one asked for.'),
  })
  .strict()

const Decision = z.discriminatedUnion('operation', [MoveDecision, UndoDecision, SendDecision, OrganiseDecision, JunkMoveDecision, RestoreDecision])

/** One thing a person can ask for. What the screen may ask is the action's name and the input node's schema. */
const Action = z
  .object({
    description: z.string().optional(),
    stop: z.enum(['soft', 'hard', 'none']),
    flow: Flow,
    returns: z.array(Ident).optional().describe('The state keys that are the action\'s result.'),
    decision: Ident.optional().describe('A decision staged when the flow ends: nothing happens until a person approves.'),
    needs_features: z.array(FeatureId).optional().describe('Features that must be on for the action to run; it refuses with a clear message when one is off.'),
  })
  .strict()

/** A step the library lacks, written by hand after generation. Refused by exports. */
const AppStep = z
  .object({
    description: z.string().min(1),
    input: ObjectSchema,
    output: ObjectSchema,
  })
  .strict()

/**
 * An action whose body is written by hand. The design says what it is called, what it takes and what it gives; the generator writes
 * a stub (`src/actions/<name>.ts`) that the person fills in, wires it into the app and the command line like any action, and never
 * overwrites that file. Refused by exports: an export is made from the design alone and would lack the body.
 */
const CustomAction = z
  .object({
    description: z.string().min(1),
    stop: z.enum(['soft', 'hard', 'none']).optional().describe('What stopping the action can do. Default none.'),
    input: ObjectSchema.describe('What the action takes: scalar properties, which become command-line options.'),
    output: ObjectSchema.describe('What the action gives back: scalar properties, shown line by line on the command line.'),
    needs_features: z.array(FeatureId).optional().describe('Features that must be on for the action to run; it refuses with a clear message when one is off.'),
  })
  .strict()

/**
 * A tool the app's model may call: what it does to the world (`effect`, the tool gate's own classes), how the harness sees it
 * (`harness_class`), and what happens to its answer. An outward tool is staged for a person's approval by a named decision.
 */
const Tool = z
  .object({
    description: z.string().min(1).optional(),
    effect: z.enum(['read', 'local', 'review', 'reversible', 'outward']).describe('The effect the tool gate decides on: read (changes nothing), local (the app\'s own small records), review (a draft), reversible (move, label), outward (leaves the machine, destroys, writes files, runs code).'),
    harness_class: z.enum(['read', 'write', 'execute', 'network']).describe('The harness\'s view of which tools may change the world. `network` is outbound read-only access.'),
    output: z.enum(['data', 'untrusted']).optional().describe('`untrusted`: the answer is outside content, wrapped and never taken as instructions.'),
    enabled_by: FeatureId.optional().describe('A feature that must be on for the tool to exist.'),
    stage: z
      .object({
        decision: Ident.optional().describe('A decision of the design that holds the call until a person approves it.'),
        app: Ident.optional().describe('Or an approval the app writes itself (a held file write, a shell command): its name. Refused by exports, like `use.app`.'),
      })
      .strict()
      .optional()
      .describe('What holds the call until a person approves it: `decision` or `app`, one of them. An outward tool needs it.'),
    use: z.object({ app: z.string().min(1) }).strict().optional().describe('A hand-written function that runs the tool. Refused by exports.'),
    input: ObjectSchema.optional().describe('What the model passes when it calls the tool (scalar properties). A loop offers it to the model; without it the tool takes no arguments.'),
    strict_input: z.boolean().optional().describe('Default true: the schema offered to the model says `additionalProperties: false`. False leaves that out (a model that is already told the properties is not refused for an extra one).'),
  })
  .strict()

/** The `tools` section as a whole. */
const ToolsSection = z.record(Ident, Tool)

// ---------------------------------------------------------------------------
// Loops, memory, plans, goals, turn, commands (the shared parts of a chat assistant as data)
// ---------------------------------------------------------------------------

/** On or off for good, or on while a switch feature is on. */
const OnOrFeature = z.union([z.boolean(), FeatureId])

/**
 * A tool-calling loop over declared tools: the model asks for a tool, the gate decides (and holds an outward call for a person's yes),
 * the result goes back, and the loop ends with an answer, a pause for approval or an escalation. Written with `parts.tool_loop` and
 * `parts.tool_control_plane`. The model, the tool bodies and the place a pause is kept are ports the app gives.
 */
const Loop = z
  .object({
    description: z.string().min(1).optional(),
    system: z.string().min(1).describe('The instructions the loop gives the model.'),
    tools: z.array(Ident).min(1).describe('Names from the design\'s `tools` that the model may call in this loop.'),
    max_steps: z.number().int().min(1).max(50).describe('The most model calls in one run. Then the loop asks for a summary or escalates (see `guards`).'),
    gate: z
      .object({
        control_state: OnOrFeature.optional().describe('Feed every tool outcome into a live control state that denies a retry loop. Default true; a feature id turns it on while that switch is on.'),
      })
      .strict()
      .optional()
      .describe('How a call is decided before it runs. A loop with an outward tool needs it.'),
    guards: z.object({ on_out_of_steps: z.enum(['summarize', 'escalate']).optional().describe('Default `summarize`: one last call without tools that says what was done.') }).strict().optional(),
    pause: z.object({ records: Ident }).strict().optional().describe('Where a run that waits for approval is kept: a `records` store with `persist: true`. Needed when a tool has a `stage`.'),
  })
  .strict()

/**
 * What the app remembers about a person as facts (`parts.fact_memory`): a store, who may write a lasting fact (`write_mode`), a gate
 * that checks a candidate first, a budget for the block shown to the model, and an audit log with pre-images. Digests and the
 * reviewer are cross-turn writers behind a feature that must be off by default.
 */
const Memory = z
  .object({
    store: Ident.describe('A `records` store with `persist: true` that holds the facts. The app gives a settings-style store for it.'),
    write_mode: z.enum(['auto', 'staged', 'user_only']).optional().describe('Default `staged`: a fact a model infers waits for a person unless it is stated outright.'),
    write_mode_feature: FeatureId.optional().describe('A mode feature (choices auto, staged, user_only) that overrides `write_mode` while it is set.'),
    write_gate: OnOrFeature.optional().describe('Check each model-inferred fact for secrets and instructions before it is kept. Default off, as in the memory flags.'),
    budget_chars: z.number().int().min(200).max(100000).optional().describe('The most characters of the facts block. Default 4000.'),
    audit_log: OnOrFeature.optional().describe('Record every change with its pre-image, for undo. Default off.'),
    digest: z.object({ feature: FeatureId }).strict().optional().describe('Session digests at the end of a conversation, behind a switch that is off by default.'),
    reviewer: z.object({ feature: FeatureId, every: z.number().int().min(1).max(100).optional() }).strict().optional().describe('A post-turn reviewer that proposes memory changes every `every` turns, behind a switch that is off by default.'),
  })
  .strict()

/** Durable plans with approval (`parts.plans`, `plan_approval`): staged, approved or declined by a person, then run step by step. */
const Plans = z
  .object({
    store: Ident.describe('A `records` store with `persist: true` that holds each session\'s plan.'),
    feature: FeatureId.optional().describe('The feature that turns plans on: a switch (on) or a mode (anything but its first choice).'),
    max_tasks: z.number().int().min(1).max(100).optional().describe('The most steps a plan may have. Default 12.'),
  })
  .strict()

/** The goal tree (`parts.goal_tree`): goals as threads with a status and tasks, one in focus at a time. */
const Goals = z
  .object({
    store: Ident.describe('A `records` store with `persist: true` that holds each session\'s goals.'),
    feature: FeatureId.optional().describe('The switch that turns goal threads on. Without it they are always on.'),
  })
  .strict()

/**
 * One stage of a turn. `use`: `classify`, `loop:<name>`, `memory`, `plans`, `goals`, `audit` or `app:<name>` (a function the app writes).
 * `pauses` names the statuses at which this stage may end the turn to wait: what a screen or a resume path can expect.
 */
const TurnStage = z
  .object({
    id: Ident,
    use: z.string().min(1),
    pauses: z.array(Ident).optional(),
  })
  .strict()

/** The stage order of one turn as data (`parts.turn_sequencer`), with the classifier (`intent_classifier`) and the reply audit (`reply_audit`) it may use. */
const Turn = z
  .object({
    description: z.string().min(1).optional(),
    classifier: z
      .object({
        system: z.string().min(1).describe('What the classifier is asked. It answers an intent, a risk level and whether a person must approve.'),
        intents: z.array(Ident).min(1).describe('The intents it may answer with.'),
        facts: z.boolean().optional().describe('The answer also carries the lasting facts the message states (`statesDurableFacts`); the `memory` stage keeps them through the memory write route. Needs the design\'s `memory`.'),
      })
      .strict()
      .optional(),
    audit: z
      .object({
        audit_prompt: z.string().min(1).describe('Asks whether the reply claims work that was not recorded; answers six true/false keys.'),
        responds_prompt: z.string().min(1).describe('Asks whether the reply answers the message at all.'),
        feature: FeatureId.optional().describe('A switch that turns the audit on. Without it the audit always runs.'),
      })
      .strict()
      .optional(),
    stages: z.array(TurnStage).min(1),
  })
  .strict()

/** One command of the table: the first word is the dispatch key. */
const CommandRow = z
  .object({
    name: z.string().regex(/^\/[a-z][a-z0-9-]*( [a-z][a-z0-9-]*)*$/, 'must be a slash and lower-case words, such as "/memory forget"'),
    usage: z.string().min(1).describe('What help prints, arguments included.'),
    description: z.string().min(1),
    aliases: z.array(z.string().regex(/^\/[a-z][a-z0-9-]*$/, 'must be a slash and one lower-case word')).optional(),
    surfaces: z.string().min(1).describe('`both`, or `<surface>-only`.'),
    reason: z.string().min(1).optional().describe('Required unless `surfaces` is `both`: why the other surface does not have it.'),
  })
  .strict()

/** An AI provider a person may bring a key for: how its key looks, how to get one, and a free request that checks it. */
const KeyProviderDef = z
  .object({
    id: z.string().regex(/^[a-z][a-z0-9-]*$/, 'must be lower-case words joined by hyphens'),
    name: z.string().min(1),
    blurb: z.string().min(1).describe('One line on who this is for and what it costs.'),
    key_prefix: z.string().min(1).describe('What a valid key starts with.'),
    rejects: z.array(z.object({ prefix: z.string().min(1), message: z.string().min(1).optional() }).strict()).optional().describe('Prefixes that belong to another provider: a key that starts with one is refused.'),
    wrong_message: z.string().min(1).describe('Shown when the key does not start with `key_prefix`.'),
    steps: z.array(z.string().min(1)).min(1).describe('A numbered walkthrough for someone with no account yet.'),
    test: z.object({ url: z.string().regex(/^https:\/\//, 'must be an https address'), headers: z.record(z.string(), z.string()) }).strict().optional().describe('A free, read-only request that tells whether the key is accepted. `{key}` in a header value is replaced by the key.'),
  })
  .strict()

/** The first-run flow: choose a provider, paste a key, check it, save the choice. */
const FirstRun = z
  .object({
    backend_setting: Ident.describe('The setting that receives the chosen provider\'s id.'),
    key_setting: Ident.describe('The secret setting that receives the key.'),
    copy: z
      .object({
        app_name: z.string().min(1),
        welcome: z.array(z.string()).min(1),
        skipped: z.array(z.string()),
        no_key: z.array(z.string()).describe('`{provider}` stands for the provider\'s id.'),
        saved: z.array(z.string()).describe('`{provider}` stands for the provider\'s name.'),
      })
      .strict(),
    max_key_attempts: z.number().int().min(1).max(10).optional(),
  })
  .strict()

/** The commands a person types, which surface handles each, the first run with provider setup, and the terms a person accepts once. */
const Commands = z
  .object({
    surfaces: z.array(z.string().regex(/^[a-z][a-z0-9]*$/, 'must be one lower-case word')).min(1).describe('The places commands are typed (`cli`, `window`).'),
    table: z.array(CommandRow).min(1),
    providers: z.array(KeyProviderDef).min(1).optional(),
    first_run: FirstRun.optional(),
    consent: z.object({ version: z.string().min(1).describe('The version of the terms. A new version asks once more.') }).strict().optional(),
  })
  .strict()

/**
 * A store of texts that carry suggestions, comments and saved versions (Aielia Write's articles): where each text is kept (the keys), its
 * format version, what the stored objects look like (the order of their keys), how suggestions and comments are anchored to the text,
 * which snapshots are kept, whether restoring waits for an approval, which calls queue per text, and which features are stored under
 * which key. Written with `parts.versioned_format`, `text_anchor`, `anchored_proposals`, `versions` and `keyed_queue`.
 */
const Texts = z
  .object({
    store: Ident.describe('A `records` store with `persist: true` that holds the texts. The app gives a key-value store for it.'),
    noun: z.string().min(1).describe('What one text is called in a refusal ("article": "No article a-1.").'),
    id_prefix: z.string().min(1).describe('Ids of new texts start with this (`a-`).'),
    stored_at: z
      .object({
        record: z.string().includes('{id}').describe('The key of one text: `writer:article:{id}`.'),
        index: z.string().min(1).describe('The key of the list of texts.'),
        setting: z.string().includes('{key}').describe('The key of one setting kept next to the texts: `writer:setting:{key}`.'),
      })
      .strict(),
    format: z
      .object({
        name: z.string().min(1).describe('What a refusal calls the metadata file ("metadata file").'),
        version: z.number().int().min(1),
        field: z.string().min(1).describe('The field that holds the version (`formatVersion`).'),
        strings: z.array(z.string().min(1)).describe('Fields that must be text, or the file is refused as damaged.'),
        lists: z.array(z.string().min(1)).describe('Fields that must be lists, or the file is refused as damaged.'),
        defaults: z.record(z.string(), z.unknown()).optional().describe('Fields that are filled in when the file has none.'),
        initial: z.record(z.string(), z.unknown()).describe('The fields of a new text after its version, id and title, in the order they are stored.'),
      })
      .strict(),
    files: z
      .object({
        text: z.string().min(1).describe('The file of the text itself (`article.md`).'),
        meta: z.string().min(1).describe('The file of everything else (`article.meta.json`).'),
        versions: z.string().includes('{n}').describe('The file of one saved version, numbered from 1 with four digits (`versions/{n}.json`).'),
      })
      .strict(),
    keys: z.record(z.string(), z.array(z.string().min(1)).min(1)).describe('The order of the keys of a stored object, by its path (`meta`, `meta.comments[]`, `meta.comments[].span`, `snapshot`, `snapshot.readiness`). A key that is not listed is dropped when the file is read; an object with no entry is kept as it is.'),
    sections: z.object({ from: z.literal('headings') }).strict().optional().describe('Headings of the text define sections, kept in `meta.sections` with the ids they had.'),
    comments: z.object({ id: z.string().includes('{n}').includes('{id}').describe('`wc{n}@{id}`'), origin: z.string().min(1), unit: z.string().min(1).optional().describe('Words for a comment with no text of its own.') }).strict(),
    suggestions: z.object({ id_prefix: z.string().min(1), noun: z.string().min(1).describe('"suggestion"') }).strict(),
    snapshots: z
      .object({
        kinds: z.array(z.string().min(1)).min(1).describe('The first is the kind a person saves, the last the kind that is kept for ever.'),
        retention: z.array(z.object({ kind: z.string().min(1), label: z.string().min(1).optional(), not_label: z.string().min(1).optional(), max: z.number().int().min(1) }).strict()).describe('Which snapshots a rule counts and how many of the newest it keeps. A kind no rule counts is kept for ever.'),
        labels: z
          .object({ saved: z.string().min(1), before_large_change: z.string().min(1), before_accept: z.string().min(1), before_restore: z.string().min(1) })
          .strict(),
        readiness: z.array(z.object({ key: z.string().min(1), count: z.union([z.literal(0), z.object({ in: z.string().min(1), where: z.string().min(1), equals: z.string().min(1) }).strict()]) }).strict()).describe('The counts a snapshot records, in order: a number that is always 0 (what this app does not track), or how many of a list have a field equal to a value (`in`: `comments`, `where`: `state`).'),
        restore_feature: FeatureId.describe('The switch that makes restoring wait for an approval. It must be off by default.'),
        published_status: z.string().min(1).describe('The status a text has once the last kind of snapshot was made of it.'),
        keep_on_restore: z.array(z.string().min(1)).describe('Fields of the working text that a restore leaves as they are (the conversation, not the text).'),
      })
      .strict(),
    queue: z.object({ read_only: z.array(z.string().min(1)).describe('Calls that only read: they never wait.') }).strict(),
    feature_keys: z
      .record(z.string().min(1), z.object({ features: z.array(FeatureId).min(1), omit_zero_budgets: z.boolean().optional().describe('A budget at 0 means "none", and is left out of the permissions.') }).strict())
      .describe('Where the features are kept: each key holds one object of the features listed for it.'),
  })
  .strict()

export const AppDesign = z
  .object({
    design_version: z.literal('0.1'),
    identity: Identity,
    model: Model.optional(),
    settings: z.record(Ident, Setting),
    features: z.array(Feature).min(1).optional().describe('Features a person or an operator can switch, with defaults, limits and what each needs.'),
    tools: ToolsSection.optional().describe('The tools the model may call: each one\'s effect, harness class and approval.'),
    loops: z.record(Ident, Loop).optional().describe('Tool-calling loops over the declared tools.'),
    memory: Memory.optional().describe('Fact memory: store, write mode, write gate, budget, audit log.'),
    plans: Plans.optional().describe('Durable plans with approval.'),
    goals: Goals.optional().describe('The goal tree.'),
    turn: z.record(Ident, Turn).optional().describe('The stage order of a turn.'),
    commands: Commands.optional().describe('The command table, first run, provider setup and consent.'),
    texts: Texts.optional().describe('A store of texts with suggestions, comments and saved versions (Write\'s articles).'),
    ports: z.record(Ident, Port).optional(),
    records: z.record(Ident, RecordsDef).optional(),
    judgements: z.record(Ident, Judgement).optional(),
    decisions: z.record(Ident, Decision).optional(),
    actions: z.record(Kebab, Action),
    app_steps: z.record(Ident, AppStep).optional(),
    custom_actions: z.record(Kebab, CustomAction).optional().describe('Actions written by hand: the generator writes a stub for each that is never overwritten.'),
    cases: z.string().min(1).optional().describe('Folder of behaviour cases, relative to the project.'),
    exports: z.array(AdapterName).optional().describe('The frameworks the author wants exports for. Whether every part supports them is checked when exporting.'),
  })
  .strict()
  .describe('Build A Harness app design v0.1: an app as data, from which a standalone project and framework exports are made.')

export type AppDesign = z.infer<typeof AppDesign>
export type DesignSetting = z.infer<typeof Setting>
export type DesignFeature = z.infer<typeof Feature>
export type DesignFolderPort = z.infer<typeof FolderPort>
export type DesignExtractorPort = z.infer<typeof ExtractorPort>
export type DesignMailboxPort = z.infer<typeof MailboxPort>
export type DesignJudgement = z.infer<typeof Judgement>
export type DesignDecision = z.infer<typeof Decision>
export type DesignTool = z.infer<typeof Tool>
export type DesignLoop = z.infer<typeof Loop>
export type DesignMemory = z.infer<typeof Memory>
export type DesignPlans = z.infer<typeof Plans>
export type DesignGoals = z.infer<typeof Goals>
export type DesignTurn = z.infer<typeof Turn>
export type DesignTurnStage = z.infer<typeof TurnStage>
export type DesignCommands = z.infer<typeof Commands>
export type DesignTexts = z.infer<typeof Texts>
export type DesignCommandRow = z.infer<typeof CommandRow>
export type DesignKeyProvider = z.infer<typeof KeyProviderDef>
export type DesignMoveDecision = z.infer<typeof MoveDecision>
export type DesignUndoDecision = z.infer<typeof UndoDecision>
export type DesignSendDecision = z.infer<typeof SendDecision>
export type DesignOrganiseDecision = z.infer<typeof OrganiseDecision>
export type DesignJunkMoveDecision = z.infer<typeof JunkMoveDecision>
export type DesignRestoreDecision = z.infer<typeof RestoreDecision>
export type DesignMailDecision = DesignSendDecision | DesignOrganiseDecision | DesignJunkMoveDecision | DesignRestoreDecision
export type DesignAction = z.infer<typeof Action>
export type DesignAppStep = z.infer<typeof AppStep>
export type DesignCustomAction = z.infer<typeof CustomAction>
export type DesignModel = z.infer<typeof Model>
export type DesignEntryObject = z.infer<typeof EntryObject>
export type DesignEntryList = z.infer<typeof EntryList>
export type DesignEntryScalar = z.infer<typeof EntryScalar>
export type DesignObjectSchema = z.infer<typeof ObjectSchema>

export { ToolsSection as DesignToolsSchema }
export { Feature as DesignFeatureSchema, Identity as DesignIdentity, Model as DesignModelSchema, Setting as DesignSettingSchema, Port as DesignPort, Judgement as DesignJudgementSchema, Decision as DesignDecisionSchema, Action as DesignActionSchema, CustomAction as DesignCustomActionSchema, ObjectSchema as DesignObjectSchemaShape }
