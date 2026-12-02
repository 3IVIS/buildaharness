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
    stage: z.object({ decision: Ident }).strict().optional().describe('The decision that holds the call until a person approves it. An outward tool needs one.'),
    use: z.object({ app: z.string().min(1) }).strict().optional().describe('A hand-written function that runs the tool. Refused by exports.'),
  })
  .strict()

/** The `tools` section as a whole. */
const ToolsSection = z.record(Ident, Tool)

export const AppDesign = z
  .object({
    design_version: z.literal('0.1'),
    identity: Identity,
    model: Model.optional(),
    settings: z.record(Ident, Setting),
    features: z.array(Feature).min(1).optional().describe('Features a person or an operator can switch, with defaults, limits and what each needs.'),
    tools: ToolsSection.optional().describe('The tools the model may call: each one\'s effect, harness class and approval.'),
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
