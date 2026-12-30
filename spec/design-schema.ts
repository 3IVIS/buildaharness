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
// zod 4 does not carry a description over to a copy, so it is said again
const Flow = PublishedFlowSpec.strict().describe(PublishedFlowSpec.description!)

/** A name the generator turns into an identifier and a file name. */
const Ident = z.string().regex(/^[a-z][a-zA-Z0-9_]*$/, 'must start with a lower-case letter and use only letters, digits and _')
const Kebab = z.string().regex(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/, 'must be lower-case words joined by hyphens')
const Extension = z.string().regex(/^\.[a-z0-9]+$/, 'must be a dot and lower-case letters or digits, such as ".txt"')

// ---------------------------------------------------------------------------
// Types that cross the screen and the exports: a deliberately small subset
// ---------------------------------------------------------------------------

/** What a new id starts with. Ids are file and store key names, and are written into the generated code and its tests. */
const IdPrefix = z.string().regex(/^[A-Za-z0-9_-]+$/, 'must be letters, digits, - and _ only, such as "a-"')
/** A folder inside the workspace, by name: no quotes, backslashes, `$` or control characters. */
const FolderName = z.string().regex(/^[^\u0000-\u001f\u007f\u2028\u2029'"`\\$]+$/, 'must be a folder name without quotes, backticks, backslashes, $ or control characters')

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

/** One nested flat object in an answer entry, such as `waitingOn: {address, name?}`. One level only. Refused by exports. */
const EntryNested = EntryItem.extend({ description: z.string().optional() }).strict()

/** What a judgement's answer entry holds: scalars (with a length limit if wanted), lists of flat objects and flat nested objects. */
const EntryObject = z
  .object({
    type: z.literal('object'),
    properties: z.record(Ident, z.union([EntryScalar, EntryList, EntryNested])),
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
    homepage: z.string().url().optional().describe('The app\'s web address, passed on in the generated identity for the parts that show it.'),
    legacy: z
      .object({
        dataDirName: z.string().min(1).optional().describe('The data folder name an app used before it took this identity, so existing data is still found.'),
        storageNamespace: z.string().min(1).optional().describe('The browser storage prefix an app used before it took this identity.'),
      })
      .strict()
      .optional()
      .describe('Names an app used before it took this identity, kept so that existing data is still found.'),
  })
  .strict()

const Backend = z.enum(['anthropic', 'openai', 'openrouter', 'deepseek', 'proxy', 'claude-cli'])

const Model = z
  .object({
    backends: z.array(Backend).min(1),
    backend_setting: Ident.describe('The enum setting that chooses the backend; its choices are `backends`.'),
    key_setting: Ident.describe('The secret setting that holds the API key.'),
    cap_setting: Ident.describe('The positive setting that is the spending cap in dollars. Every app that calls a model has one.'),
    cap: z.enum(['required', 'optional']).optional().describe('`optional`: the setting has no default and no call is limited until its owner sets one. Default `required` (the setting is always there; a default is usual). Refused by exports.'),
    export_model: z.string().min(1).describe('Compiled into exports as `model_defaults.model`. Not used by the app, which takes its backend\'s default.'),
  })
  .strict()

const Setting = z
  .object({
    type: z.enum(['string', 'number', 'positive', 'boolean', 'enum', 'list', 'json']),
    default: z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]).optional(),
    choices: z.array(z.string()).min(1).optional(),
    integer: z.boolean().optional(),
    secret: z.boolean().optional().describe('Never shown, never given a default, never written to the design.'),
    env: z.string().regex(/^[A-Z][A-Z0-9_]*$/).optional().describe('The environment variable that can pin it; starts with the identity\'s envPrefix unless `env_exact` is true.'),
    help: z.string().optional(),
    env_exact: z.boolean().optional().describe('`env` is a variable the app already reads and does not carry the identity\'s envPrefix. Needs `config`. Refused by exports.'),
    build_env: z.string().regex(/^[A-Z][A-Z0-9_]*$/).optional().describe('The build-time variable (a bundler fixes it) that can pin it in a built app. Needs `config`. Refused by exports.'),
    build_env_display_only: z.boolean().optional().describe('`build_env` only names the variable next to a read-only field and is never read from the build. Needs `config`.'),
    read_only: z.string().min(1).optional().describe('`/config set` always refuses this setting, saying this. Needs `config`. Refused by exports.'),
    choices_error: z.string().min(1).optional().describe('An enum only: what is said for a word outside `choices`, instead of listing them. The setting is then left out of the strict choice table. Needs `config`.'),
    hooks: z.array(z.enum(['from_env', 'format'])).min(1).optional().describe('Code the app writes for this setting in `src/setting-hooks.ts` (`SETTING_HOOKS`): `from_env` reads the environment value, `format` shows a set value. Needs `config`. Refused by exports.'),
  })
  .strict()

/**
 * The typed table of settings and the layer switches as data. With `config`, `src/settings.ts` also exports the table and the views derived
 * from it (`ENV_KEYS`, `envVarFor`, `ENUM_CHOICES`, `CONFIG_KEY_HELP`, `SECRET_CONFIG_KEYS`, `envOverridesFrom`, `findInvalidNumericSettings`),
 * and `layers` becomes `src/layers.ts`. A design without `config` is written exactly as before. Refused by exports.
 */
const Config = z
  .object({
    positive_keys: z.array(Ident).min(1).optional().describe('The positive settings the bad-number check reports, in the order problems are reported. Default: every positive setting, in table order.'),
    rules: z
      .array(
        z
          .object({
            when: z.record(Ident, z.union([z.literal(true), z.string(), z.number(), z.boolean(), z.array(z.union([z.string(), z.number(), z.boolean()]))])).describe('Settings and the values that make the rule apply: `true` is a set (truthy) setting, an array is any of those values, anything else is that exact value.'),
            checks: z
              .array(
                z
                  .object({
                    if: z.record(Ident, z.union([z.literal(true), z.string(), z.number(), z.boolean(), z.array(z.union([z.string(), z.number(), z.boolean()]))])).optional().describe('Only when these settings have these values (same forms as `when`).'),
                    missing: z.array(Ident).min(1).describe('The settings that must be set; the message applies when any of them is not.'),
                    message: z.string().min(1).describe('What is said; `{key}` is replaced by that setting\'s value.'),
                  })
                  .strict(),
              )
              .min(1),
          })
          .strict(),
      )
      .min(1)
      .optional()
      .describe('Combinations of settings that cannot work, checked in order against the configuration a change would give; the first message wins (the `setting_rules` part).'),
    layers: z
      .object({
        sections: z.array(z.object({ group: Ident, heading: z.string().min(1) }).strict()).min(1).describe('The groups in listing order, each with its heading.'),
        footer: z.array(z.string()).describe('Lines after the groups (a legend, how to change a layer).'),
        list_hint: z.string().min(1).describe('What an unknown id\'s message points to.'),
        rows: z
          .array(
            z
              .object({
                id: Ident,
                group: Ident,
                flag: z.string().regex(/^[A-Z][A-Z0-9_]*$/).optional().describe('The environment flag that carries the choice; absent for a locked layer.'),
                default_on: z.boolean().describe('What the layer does when the person has not chosen.'),
                summary: z.string().min(1),
                cost: z.string().min(1).describe('Rough extra cost when it fires, in plain words.'),
                evidence: z.string().min(1).describe('What the audit found, in plain words.'),
                caution: z.string().min(1).optional().describe('What switching it off gives up.'),
                follows: Ident.optional().describe('A layer with no gate of its own: it is on exactly when this layer is.'),
                requires: z.array(Ident).min(1).optional().describe('Layers this one does nothing without; switching it on while one is off is allowed but reported.'),
              })
              .strict(),
          )
          .min(1),
      })
      .strict()
      .optional()
      .describe('The reasoning layers, one row each, over the `layer_switches` part.'),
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
    min_exclusive: z.boolean().optional().describe('A budget only: a person cannot set `min` itself (`min` 0 with this: any positive number). The default may still be `min`: it then means "not set".'),
    no_max: z.boolean().optional().describe('A budget only: there is no upper limit, and `max` is left out.'),
    integer: z.boolean().optional().describe('A budget only: a whole number.'),
    who: z.enum(['user', 'operator']).describe('user: the person using the app may change it. operator: only the environment variable can.'),
    requires: z.array(FeatureId).optional().describe('Switches that must be on before this one can be changed from its default.'),
    caution: z.string().min(1).optional().describe('What to know before changing it, shown next to it.'),
    locked: z.boolean().optional().describe('Cannot be changed by anyone: it always has its default.'),
    env: z.string().regex(/^[A-Z][A-Z0-9_]*$/).optional().describe('The environment variable that pins it; starts with the identity\'s envPrefix unless `env_exact` is true.'),
    env_exact: z.boolean().optional().describe('`env` is the name of a variable the app already reads (such as HARNESS_TRAJECTORY_SUPERVISOR) and does not carry the identity\'s envPrefix.'),
    requires_policy: z.enum(['hold', 'warn']).optional().describe('What an off requirement does. `hold` (default): the feature reads as its default and cannot be changed. `warn`: it keeps its value, the listing says it does nothing, and it can still be changed.'),
    follows: FeatureId.optional().describe('A feature with no switch of its own: it is on exactly when this switch is. It has no default, env, requires or lock.'),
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
    all_folders_except: z.array(z.enum(['sent', 'drafts', 'trash', 'junk'])).min(1).optional().describe('Read every folder except those of these kinds, instead of one `folder`. A thread in two folders is listed once. Refused by exports.'),
    list_withheld: z.boolean().optional().describe('List the threads the privacy gate withholds too (they still reach no model). For a judgement with `chunk_before_render`, which cuts the listing into batches before the withheld are dropped, as Aielia\'s catch-up does. Refused by exports.'),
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

/** A record field that is not in the answer: the time it was kept, or a fixed value. */
const RecordField = z.union([z.object({ clock: z.literal(true) }).strict(), z.object({ value: z.union([z.string(), z.number(), z.boolean()]) }).strict()])

/** One question put to a model about each item of a folder, in batches. */
const Judgement = z
  .object({
    system: z.string().min(1).describe('The instructions. The generator adds the text that says what outside-content tags mean, unless `own_untrusted_notice` is true.'),
    own_untrusted_notice: z.boolean().optional().describe('The `system` text already says what the `<untrusted_external_content>` tags mean, so the generator adds nothing after it. Refused by exports.'),
    chunk_before_render: z.boolean().optional().describe('Mail judgement: cut the listing into batches of `batch_size` first and drop withheld threads from each batch afterwards (Aielia: 16 asked, then 4), instead of batching only the readable threads. Pair it with the port\'s `list_withheld`. Refused by exports.'),
    junk: z
      .object({
        signals: z.enum(['learned', 'none']).optional().describe('`learned` (default): senders and domains that fill the owner\'s Junk folder and that the owner never wrote to, counted from the mailbox itself, and the addresses the owner wrote to (their mail is never spam). `none`: no signals.'),
        learn: z
          .object({
            min_sender: z.number().int().min(1).optional().describe('Junk messages a sender needs to be learned (default 2).'),
            min_domain: z.number().int().min(1).optional().describe('Junk messages a domain needs, from two addresses at least (default 3).'),
            min_purity: z.number().min(0).max(1).optional().describe('Share of the sender\'s (or domain\'s) inbound mail that sits in Junk (default 0.8).'),
          })
          .strict()
          .optional(),
        profiles: z.object({ records: Ident }).strict().optional().describe('A record kind with `kind` and `reason` per sender address (lower-case id): a thread whose newest sender has one is decided from it without the model; the deceptive kinds (`suspicious`, `cold_outreach`) are spam candidates, every other kind is not spam.'),
        reply_guard: z.object({ records: Ident }).strict().optional().describe('A record kind with `needsReply` per thread (the review records): a spam call on a thread with no record, or one that needs a reply, becomes `unsure`. Without it no thread is held back for a reply.'),
      })
      .strict()
      .optional()
      .describe('Mail judgement: the junk pipeline of Aielia (parts.mail_junk). Learned signals, sender kinds, then the model with one question per sender, then the guards that only ever lower a spam call (a thread the owner wrote in or to, a thread that needs a reply). The `system` text, `list_key` `junk` and the entry `{threadId, verdict, reason}` are the model layer; the record needs `basis`, `userOverridden` and `judgedAt` record fields and a `pin` on `userOverridden`. Refused by exports.'),
    thread_view: z
      .object({
        header: z.enum(['counted', 'plain']).optional().describe('The line above a thread\'s messages: `counted` (default) is `Thread "<id>" (N message(s), oldest first):`, `plain` is `Thread "<id>":`.'),
        messages: z.number().int().min(1).max(50).optional().describe('Newest messages of a thread shown (default 5).'),
        body_chars: z.number().int().min(1).max(100000).optional().describe('Characters of one message body shown (default 2000), cut without a marker.'),
      })
      .strict()
      .optional()
      .describe('Mail judgement: what a model is shown of a thread (parts.mail_judge). Without it: the counted header, 5 messages of 2000 characters. Aielia\'s junk request is `{header: "plain", messages: 3, body_chars: 1200}`. Refused by exports.'),
    source: z.object({ port: Ident }).strict().describe('The folder port whose documents are judged. They reach the model wrapped, never raw.'),
    records: Ident.describe('The record store that keeps the answers.'),
    list_key: Ident.describe('The answer is {"<list_key>": [entry, ...]}.'),
    id_field: Ident.describe('The entry field that names the document (its path).'),
    entry: EntryObject,
    batch_size: z.number().int().min(1).max(100).optional(),
    concurrency: z.number().int().min(1).max(8).optional(),
    max_tokens: z.number().int().positive().optional(),
    temperature: z.number().min(0).max(2).optional(),
    record_fields: z.record(Ident, RecordField).optional().describe('Fields the record has besides the answer: the time the answer was kept (`clock`) or a fixed `value`. Never in the answer entry. Refused by exports.'),
    normalise: z.record(Ident, z.literal('iso_instant')).optional().describe('Answer fields kept in one form. `iso_instant`: an optional string read as a date and kept as a full ISO time; one that is not a date is left out of the record. Refused by exports.'),
    pin: z.object({ field: Ident, equals: z.union([z.string(), z.number(), z.boolean()]) }).strict().optional().describe('A stored record whose `field` equals this is a person\'s decision: no run, not even `again`, overwrites it. Refused by exports.'),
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
    apply_without_asking: z.object({ feature: FeatureId }).strict().optional().describe('While this feature is on, a single change is applied at once (still logged and restorable) instead of waiting for approval; a bulk change still asks. Refused by exports.'),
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
    of: z.union([Ident, z.array(Ident).min(1)]).describe('The organise or junk_move decision this puts back (or a list of them: one restore for several). It restores the newest change of this session not yet undone, or the one asked for.'),
    undo: z.literal('immediate').optional().describe('Put back at once, without asking: the person asked for it. Default: an approval. Refused by exports.'),
    change_log: z.literal('exposed').optional().describe('The app gives the change log (what was changed, and what was put back) to its host. Refused by exports.'),
  })
  .strict()

/**
 * Chat's held actions: a file write, a shell command and an email a model proposes are kept as a pending action (a file in Chat's own format)
 * and carried out only on a person's yes. The write shows a diff and records an undo entry; the shell command and the email are carried out by
 * a hook the app supplies. A tool names the decision that holds it (`tools.<name>.stage.decision`).
 */
const WriteDecision = z
  .object({
    part: z.string().min(1),
    operation: z.literal('write'),
    needs: z.literal('approval'),
    pending_dir: z.string().min(1).optional().describe('Where held actions are kept, relative to the workspace. Default `.pending-actions`.'),
    undo_dir: z.string().min(1).optional().describe('Where the undo entries are kept, relative to the workspace. Default `.undo-log`.'),
    preview: z.enum(['diff', 'content']).optional().describe('`diff` (default): an existing file is shown as a diff of the lines that change. `content`: the new text.'),
    result: z.object({ lines_ignore_final_newline: z.boolean().optional().describe('The line count in the words the model reads after the write ignores the final newline.') }).strict().optional().describe('The words the model reads after the write was carried out.'),
  })
  .strict()

const ShellDecision = z
  .object({
    part: z.string().min(1),
    operation: z.literal('shell'),
    needs: z.literal('approval'),
    hook: Ident.describe('The function the app supplies to run the command: `(command, cwd) => { output, exitCode, timedOut }`.'),
    pending_dir: z.string().min(1).optional(),
    result: z
      .object({
        status: z.string().min(1).describe('The first line of what the model reads: `{command}`, `{exit_code}`, `{timed_out}` and `{duration}` are replaced (the last two by their words below, or nothing).'),
        timed_out: z.string().optional().describe('The words for `{timed_out}` when the command timed out.'),
        duration: z.string().optional().describe('The words for `{duration}` (`{time}` is the run time, `12 ms` or `1.5 s`). Without them the time is not told.'),
        no_output: z.string().optional().describe('What stands for an empty output. Default: nothing.'),
        untrusted: z.boolean().optional().describe('The output is outside content: it is wrapped as such, and checked by the app\'s `injection` port when it gives one.'),
      })
      .strict()
      .optional()
      .describe('The words the model reads after the command was carried out. Without them: a fixed line and the raw output.'),
  })
  .strict()

const EmailDecision = z
  .object({
    part: z.string().min(1),
    operation: z.literal('email'),
    needs: z.literal('approval'),
    hook: Ident.describe('The function the app supplies to send the message: `({ to, subject, body, cc?, bcc? }) => result`.'),
    pending_dir: z.string().min(1).optional(),
    result: z.object({ line: z.string().min(1).describe('The words the model reads after the message was sent: `{to}` and `{subject}` are replaced.') }).strict().optional().describe('The words the model reads after the message was sent. Without them: a fixed line.'),
  })
  .strict()

/**
 * A held move of one file into a folder (a ticket closed into `closed/`): the tool passes the file's name, the call is kept as a pending
 * action, and only a person's yes moves the file; a no changes nothing. The move records an undo entry (the file comes back, unchanged).
 * Text files only. A tool names it as its `stage.decision`.
 */
const RenameDecision = z
  .object({
    part: z.string().min(1),
    operation: z.literal('rename'),
    needs: z.literal('approval'),
    file_property: Ident.optional().describe('The property of the tool\'s input that names the file, relative to the workspace. Default `path`.'),
    to_folder: FolderName.describe('The folder inside the workspace the file moves into (created if missing). The file keeps its name; a file of that name already there is never overwritten.'),
    pending_dir: z.string().min(1).optional(),
    undo_dir: z.string().min(1).optional().describe('Where the undo entries are kept, relative to the workspace. Default `.undo-log`.'),
    result: z.object({ line: z.string().min(1).describe('The words the model reads after the move: `{from}` and `{to}` are replaced.') }).strict().optional().describe('Without them: a fixed line.'),
  })
  .strict()

const Decision = z.discriminatedUnion('operation', [MoveDecision, UndoDecision, SendDecision, OrganiseDecision, JunkMoveDecision, RestoreDecision, WriteDecision, ShellDecision, EmailDecision, RenameDecision])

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
 * overwrites that file. With `fn` the body is a function of an app module (the generator calls it; an export copies the module and runs it as a
 * code step). Without `fn` it is refused by exports: an export is made from the design alone and would lack the body.
 */
const CustomAction = z
  .object({
    description: z.string().min(1),
    stop: z.enum(['soft', 'hard', 'none']).optional().describe('What stopping the action can do. Default none.'),
    input: ObjectSchema.describe('What the action takes: scalar properties, which become command-line options.'),
    output: ObjectSchema.describe('What the action gives back: scalar properties, shown line by line on the command line.'),
    needs_features: z.array(FeatureId).optional().describe('Features that must be on for the action to run; it refuses with a clear message when one is off.'),
    body: z
      .enum(['text_create', 'text_save', 'text_undo', 'text_versions', 'text_comment', 'text_comments', 'claim_add', 'claim_check', 'text_suggest', 'text_accept', 'text_reject', 'text_section_versions', 'text_section_undo'])
      .optional()
      .describe('The generator writes the body over the design\'s `texts` (and `claims`): text_create (title, markdown: gives id), text_save (article, markdown, label?: gives version), text_undo (article: gives version, 0 when there is nothing earlier), text_versions and text_comments (article: give lines), text_comment (article, quote, text: gives id), claim_add (article, claim, passage: gives id), claim_check (article: gives lines), text_suggest (article, instruction: gives id of the suggestion the model proposed; needs `ask_and_apply.system`; nothing changes until text_accept), text_accept and text_reject (article, suggestion: give status), text_section_versions (article, heading: gives lines) and text_section_undo (article, heading: gives version, 0 when nothing earlier; both need `texts.versions: per_section`). `article` is the input name unless `texts.name` says another. The action is then not yours to write.'),
    fn: z
      .object({ module: Ident.describe('An app module of `app_modules`.'), export: z.string().min(1).describe('One of the module\'s declared exports.') })
      .strict()
      .optional()
      .describe('The action\'s body is this function of an app module: `(input) => output` (it may be async), over the declared `input` and `output`. The generator calls it from the action; an export runs it as a code step and copies the module. Not with `body`.'),
    effect: z.enum(['none', 'read', 'reversible', 'irreversible']).optional().describe('With `fn`: what the function does to the world, as the nodes declare it. Default `irreversible`, which an export holds for approval before every run.'),
  })
  .strict()

/** A function the design names: an export of a described part, or of an app module the design declares (`app_modules`). */
const FnRef = z.union([
  z.object({ part: z.string().min(1).describe('A part of the catalogue (`parts.article_ops`).'), export: z.string().min(1).describe('One of the part\'s exports (an operation the catalogue describes).') }).strict(),
  z.object({ module: Ident.describe('An app module of `app_modules`.'), export: z.string().min(1).describe('One of the module\'s declared exports.') }).strict(),
])

/** One argument of a record operation, in order (the first is the record's id, or the index for an operation that picks one). */
const RecordOpArg = z
  .object({
    name: Ident,
    type: z.enum(['string', 'number', 'boolean', 'string_list']).describe('`string_list` is a list of texts.'),
    enum: z.array(z.string().min(1)).min(1).optional().describe('A string argument that is one of these.'),
    optional: z.boolean().optional().describe('The argument may be left out.'),
  })
  .strict()

/** One declared case of a record operation: the stored record, the arguments, and what must follow. The generator writes a test from it. */
const RecordOpCase = z
  .object({
    name: z.string().min(1).describe('What the case shows, as the test names it.'),
    record: z.record(z.string(), z.unknown()).describe('The record as it is stored before the operation.'),
    args: z.array(z.unknown()).optional().describe('The arguments after the record id, in the order `args` declares them (default none).'),
    result: z.unknown().optional().describe('What the method gives back (compared whole). Left out: not checked.'),
    saved: z.union([z.record(z.string(), z.unknown()), z.null()]).optional().describe('The record as stored afterwards; `null` means nothing is saved. Left out: not checked.'),
    error: z.string().min(1).optional().describe('The operation refuses with a message that contains this, and nothing is saved. Not with `result` or `saved`.'),
  })
  .strict()

/**
 * An operation on a stored record, written as a function reference: `fn` is called as `fn(config)` when `config` is given (a factory, such as
 * `parts.article_ops` `declaredOp`) and used as it is otherwise; either way it is `(record, ...args) => outcome`. The generator writes a typed
 * table of them (`src/record-ops.ts`) and the methods over a record store (`createRecordOps`), each taking the record id first, then `args`.
 */
const RecordOp = z
  .object({
    description: z.string().min(1),
    fn: FnRef,
    config: z.record(z.string(), z.unknown()).optional().describe('The data the function is built from (for `declaredOp`: the declared operation).'),
    context: z.boolean().optional().describe('For a module function: it is a factory of the context (`fn(context)`, or `fn(config, context)` when `config` is given) that gives the operation; the context holds the clock.'),
    args: z.array(RecordOpArg).optional().describe('What the method takes after the record id, in order. For a `declaredOp` the first is the id of the item (or the index). A module function without `args` brings its own argument and result types (it must be generic in the record).'),
    result: z.enum(['none', 'string', 'number', 'boolean', 'record']).optional().describe('What the method gives back. `none` (default); `record` is the entry the operation picked, typed by the record. Not for a module function without `args`.'),
    cases: z.array(RecordOpCase).optional().describe('Declared cases: the generator writes `test/record-ops.test.ts`, which runs each against an in-memory record store (the clock reads 2026-01-01T00:00:00.000Z). Every operation also gets a generated check that a missing record is refused and nothing is saved.'),
  })
  .strict()

/** A hand-written module of the app, declared so that a design can refer to what it exports. An export carries it only for a custom action's `fn`. */
const AppModule = z
  .object({
    path: z.string().min(1).describe('Relative to the project, ending `.ts` (`src/app/article-ops.ts`). The generator never writes it.'),
    exports: z.array(z.string().min(1)).min(1).describe('What the module exports that the design may use.'),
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
    folder: z
      .object({
        setting: Ident.describe('A string setting that holds the folder.'),
        operation: z.enum(['list', 'read']).describe('`list`: the names of the files in the folder (one per line, sorted). `read`: the text of the file the model names in `name_input`.'),
        name_input: Ident.optional().describe('`read`: the required string input that holds the file name (a plain name: no `/`, `\\`, or leading dot).'),
        skip: z.array(z.string().min(1)).optional().describe('`list`: names left out of the list (a name that starts with a dot is always left out).'),
        empty: z.string().optional().describe('`list`: the text when there is nothing (default `(none)`).'),
        missing: z.string().optional().describe('`read`: the text of the failure when the file is not there; `{name}` is the name (default `There is no file {name}.`).'),
        annotate: z
          .object({
            judge: Ident.describe('A judge of the design whose input is `text`: it is asked about the text that was read.'),
            when: Ident.describe('A boolean field of the judge\'s answer: the line is added when it is true.'),
            line: z.string().min(1).describe('The line put in front of the text; `{field}` is filled from the judge\'s answer.'),
          })
          .strict()
          .optional()
          .describe('`read`: a judge looks at the text, and a line is put in front of it when the judge says so.'),
      })
      .strict()
      .optional()
      .describe('A tool the generator writes the body of: it lists or reads the files of a folder setting. Instead of `use` and `stage`; a read-only tool. Refused by exports, like every tool.'),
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
    feature: FeatureId.optional().describe('A switch feature that turns the whole memory on: while it is off a turn neither shows the model the facts nor keeps any. Absent: memory is always on.'),
    write_gate: OnOrFeature.optional().describe('Check each model-inferred fact for secrets and instructions before it is kept. Default off, as in the memory flags.'),
    budget_chars: z.number().int().min(200).max(100000).optional().describe('The most characters of the facts block. Default 4000.'),
    audit_log: OnOrFeature.optional().describe('Record every change with its pre-image, for undo. Default off.'),
    record: z
      .object({
        category: z.boolean().optional().describe('A fact keeps the category the classifier gave it; one that waits for a person gets `other` when it has none.'),
        origin: z.boolean().optional().describe('A fact has an `origin`: `user` unless the writer says otherwise.'),
        source_turn: z.boolean().optional().describe('A fact has `sourceTurn`: the turn it was stated in (`turn:<session>`), given by the writer.'),
      })
      .strict()
      .optional()
      .describe('Fields a stored fact carries besides the shared core\'s (Aielia\'s `category`, `origin`, `sourceTurn`).'),
    project_scope: z.object({ category: z.string().min(1) }).strict().optional().describe('Facts of this category belong to the project the app is in (`ports.project()`), and only those of the current project and the global ones are shown to the model.'),
    supersession: z.literal('in_turn').optional().describe('A fact the turn states with a key: restating a live value of the same key and project is kept once, a fact that waits for a person retires nothing, and a replaced value is also removed from the session\'s own list.'),
    digest: z
      .object({
        feature: FeatureId,
        ships_on: z.boolean().optional().describe('The owner decided it ships on (Aielia\'s episodic digest): the switch may be on by default.'),
        session_edge: z.boolean().optional().describe('The generated `createMemoryWriters` writes the conversation\'s digest at the end of a conversation (`writeSessionDigest`: one bounded call, skipped without a user message or while memory is off, fails open) and ends its identity (`endConversation`).'),
        usage_total: z.boolean().optional().describe('The writers keep the total of what their digest and flush calls cost (`digestUsage()`: input and output tokens and cost, added up over every call since the writers were made), as Aielia\'s memory service does; each call\'s usage is still handed to `onUsage`. Needs `session_edge`. Refused by exports.'),
        flush: z.boolean().optional().describe('The writers also have `flushBeforeCompaction`: with the messages a fold is about to drop, one call extracts candidate facts and a digest delta; the facts are judged with the gate forced on and wait in the pending queue (never kept at once). Needs `session_edge`; the turn calls it when `guard.history.flush` is set.'),
      })
      .strict()
      .optional()
      .describe('Session digests at the end of a conversation, behind a switch that is off by default.'),
    reviewer: z
      .object({
        feature: FeatureId,
        every: z.number().int().min(1).max(100).optional(),
        ships_on: z.boolean().optional().describe('The owner decided it ships on: the switch may be on by default.'),
        staging: z.boolean().optional().describe('The generated `createMemoryReviewer` is the shared reviewer over the memory: its proposals are staged (an upsert goes through the write route as writer `reviewer`, a retire of a model-inferred fact waits for a person, an op the verifier called unsupported is kept for the session only), and a turn counts toward the trigger when `guard.review` is set.'),
      })
      .strict()
      .optional()
      .describe('A post-turn reviewer that proposes memory changes every `every` turns, behind a switch that is off by default.'),
  })
  .strict()

/**
 * A conversation kept as a transcript with a searchable index (`parts.transcript_index`): each message is also written as its own record
 * `transcript-msg:<session>:<n>` (the layout Aielia writes), so a search finds the one message that matched.
 */
const Transcript = z
  .object({
    store: Ident.describe('A `records` store with `persist: true` that holds the conversations. The app gives a memory adapter (get, set, search) for it.'),
    backfill: z.boolean().optional().describe('The generated `createTranscript` has `backfill`: it indexes conversations kept before the index existed, once per store.'),
  })
  .strict()

/** One field of a judge's answer. */
const JudgeAnswerField = z
  .object({
    type: z.enum(['boolean', 'string', 'number', 'integer', 'strings']).describe('`strings`: a list of texts.'),
    choices: z.array(z.string().min(1)).min(1).optional().describe('`string`: the only values the answer may hold.'),
    help: z.string().min(1).optional().describe('What the model is told the field is (its description in the answer schema).'),
    optional: z.boolean().optional().describe('The model may leave the field out. Every other field must be there, or the answer is not usable.'),
  })
  .strict()

/**
 * One fixed question put to a model (`parts.judge`): the prompt, the shape of the answer, the verdict when there is no usable answer
 * (the fail-safe, stated and never defaulted) and where a turn calls it. The generator writes `src/judges.ts`.
 */
const JudgeDef = z
  .object({
    system: z.string().min(1).describe('The instructions. The generator adds the text that says what outside-content tags mean when `untrusted_input` is true.'),
    marker: z.string().min(1).describe('A phrase from the opening of `system`, stable across edits: a scripted client and a spending policy tell this call apart by it.'),
    input: z.enum(['text', 'json']).describe('`text`: the input is a string sent as it is. `json`: any value, sent as JSON.'),
    untrusted_input: z.boolean().optional().describe('The input is outside content: it is wrapped in the untrusted tags and the notice that says what they mean is added to `system`. Needs `input: text`.'),
    answer: z.record(Ident, JudgeAnswerField).describe('The fields of the JSON answer.'),
    verdict: z.object({ field: Ident.optional() }).strict().describe('What the judge gives back: the whole answer, or the one `field`.'),
    fail_safe: z
      .object({
        mode: z.enum(['open', 'closed']).describe('`open`: work goes on as if the check had passed. `closed`: the verdict blocks or asks a person. Both give `verdict`; the name records the choice.'),
        verdict: z.unknown().optional().describe('The verdict when there is no usable answer: a JSON value of the verdict\'s shape.'),
      })
      .strict(),
    skip: z.object({ when: z.literal('blank'), verdict: z.unknown().optional() }).strict().optional().describe('`blank`: an empty text input needs no call and gives this verdict. Needs `input: text`.'),
    max_tokens: z.number().int().positive().optional(),
    temperature: z.number().min(0).max(2).optional(),
    used_by: z.array(z.object({ turn: Ident, stage: Ident }).strict()).min(1).optional().describe('Where a turn calls it: the stage, an `app:<name>` stage of that turn, whose function calls `judges.<name>`. Left out when the judge is called by `claims`.'),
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

/** When a declared judgement counts; every given condition must hold, otherwise it reads as its not-applicable value. */
const ClassifierWhen = z
  .object({
    plan: z.boolean().optional().describe('`true`: only while a plan is active; `false`: only while none is.'),
    low_risk: z.boolean().optional().describe('Only when the risk level is LOW.'),
    flag: Ident.optional().describe('Only when this other judgement (a flag declared before this one) is true.'),
    unless: Ident.optional().describe('Only when this other judgement (declared before this one) is false, empty or absent.'),
  })
  .strict()

/** One field of an entry of a `records` judgement. */
const ClassifierRecordField = z
  .object({
    id: Ident,
    type: z.enum(['string', 'boolean', 'choice']),
    choices: z.array(z.string().min(1)).min(1).optional().describe('`choice`: the allowed values.'),
    required: z.boolean().optional().describe('Listed as required in the schema of one entry.'),
    strict: z.boolean().optional().describe('The entry is dropped when this field is missing or unusable. A field that is not strict is checked only when present.'),
    nonempty: z.boolean().optional().describe('`string`: the text must not be empty.'),
  })
  .strict()

/** One more field of the classifier's answer besides the risk. */
const ClassifierJudgement = z
  .object({
    id: Ident.describe('The key in the answer. It is kept in the classification under the same name.'),
    kind: z.enum(['flag', 'choice', 'strings', 'indices', 'name', 'tasks', 'records']).describe('flag: true or false. choice: one of `choices`. strings: a short list of texts (`limit`). indices: 1-based numbers into the list named by `of`. name: one of `choices`, or none. tasks: an ordered list of sub-tasks with ids, dependencies and a risk each. records: a list of entries with the `fields` given; an entry that does not fit is dropped.'),
    help: z.string().min(1).optional().describe('What the model is told the field is (its description in the answer schema).'),
    required: z.boolean().optional().describe('An answer without a usable value makes the whole classification unusable (the careful answer is used).'),
    optional: z.boolean().optional().describe('The field is left out of the classification when it does not apply, instead of being false or empty.'),
    lenient: z.boolean().optional().describe('With `required`: the answer schema lists the field as required, but a missing or unusable value reads as the fallback (an empty list, the flag fallback) instead of discarding the classification.'),
    fields: z.array(ClassifierRecordField).min(1).max(20).optional().describe('`records`: the fields of one entry.'),
    when: ClassifierWhen.optional(),
    choices: z.array(z.string().min(1)).min(1).optional().describe('`choice` and `name`: the allowed values.'),
    fallback: z.union([z.boolean(), z.string()]).optional().describe('`flag`: the value when the answer has none (default false). `choice`: the value for an unusable answer (default the first choice).'),
    limit: z.number().int().min(1).max(50).optional().describe('`strings`: the most items kept. Default 10.'),
    of: Ident.optional().describe('`indices`: a `strings` judgement declared before this one, or a context list (`standing_constraints`, `known_fact_keys`), that the numbers point into.'),
  })
  .strict()

/** One note that tells the classifier something about the session. */
const ClassifierContextNote = z
  .object({
    id: Ident,
    source: z.enum(['plan', 'standing_constraints', 'known_fact_keys']).describe('plan: whether a plan is active. standing_constraints: the rules the person gave earlier, numbered. known_fact_keys: stored facts as `key: text`.'),
    active: z.string().optional().describe('`plan`: the text while a plan is active.'),
    inactive: z.string().optional().describe('`plan`: the text while none is.'),
    lead: z.string().optional().describe('A list: the words before the items (put the line breaks in it).'),
    tail: z.string().optional().describe('A list: the words after the items.'),
  })
  .strict()

/** What the `gate` stage does besides the risk level. */
const TurnGate = z
  .object({
    bulk_reminders: Ident.optional().describe('The classifier judgement (a flag) that says the message asks for several reminders at once; such a message waits for a person like a high risk one.'),
    ambiguity: z
      .object({
        prompt: z.string().min(1).describe('What the check is asked: does the request fully determine what to do? It answers `ambiguous` and one `question`.'),
        feature: FeatureId.optional().describe('A switch that also turns the check on for a medium or high risk request that is not held. Without it only a held message is checked.'),
        context_turns: z.number().int().min(1).max(20).optional().describe('How many of the latest turns the check sees. Default 4.'),
      })
      .strict()
      .optional()
      .describe('An unclear request is answered with one question before it is held or run.'),
    skip_permissions: OnOrFeature.optional().describe('Let every message through the gate: true reads the app\'s `skipPermissions` port, a feature id reads that switch.'),
    remember: z.boolean().optional().describe('"Don\'t ask again": a yes given with `rememberApproval` covers the same message at the same risk level for the rest of the session, never an unknown risk. Held in memory only.'),
  })
  .strict()

/** One piece of the text the model is told, besides the loop\'s own instructions. */
const SystemBlock = z
  .object({
    id: Ident,
    use: z.enum(['facts', 'recall', 'reminders', 'memory_state', 'writer', 'standing']).describe('facts: the block of what is known about the person. recall: the pointer to earlier sessions (when the app says digests exist). reminders: the reminders that exist (`lead`, one `- item` line each, last `limit`). memory_state: says what memory is doing (`on` / `off`). writer: a block the app gives (a writing task\'s state). standing: the rules the person gave (`lead`, `tail`).'),
    lead: z.string().optional().describe('`reminders` and `standing`: the words before the items, line breaks included.'),
    tail: z.string().optional().describe('`reminders` and `standing`: the words after the items.'),
    limit: z.number().int().min(1).max(200).optional().describe('`reminders`: the most items shown (the last ones).'),
    on: z.string().optional().describe('`memory_state`: the text while memory writes are on.'),
    off: z.string().optional().describe('`memory_state`: the text while they are off.'),
  })
  .strict()

/** What surrounds the turn: the spend ceiling, the stop, the usage and the correction retry. */
const TurnGuard = z
  .object({
    before: z.boolean().optional().describe('Ask the app whether the turn may start (`admit` port, the spend ceiling). A turn that only continues one that passed is not asked.'),
    abort: z.boolean().optional().describe('The turn can be stopped with a signal; a stopped turn ends with the status `cancelled` and its model calls are refused.'),
    usage: z.boolean().optional().describe('The usage of every model call of the turn is added up, put on the result, and handed to the app\'s `record` port after a finished turn.'),
    retry: z
      .object({
        max: z.number().int().min(1).max(5).describe('The tries to correct one message\'s reply.'),
        initial: z.number().int().min(0).max(5).optional().describe('The tries left before the first message. Default `max`.'),
        again: z.array(z.enum(['claimsUnrecordedWork', 'promisesWorkNotDone', 'unverifiedOutsideFacts', 'contradictsCommandOutput', 'contradictsRecordedWork', 'leaksSelfCorrection', 'nonAnswer'])).optional().describe('The findings for which the reply to a correction may itself be corrected again.'),
      })
      .strict()
      .optional()
      .describe('A reply the audit flags is corrected once by running the turn again with a nudge, carrying the classification over. Needs the turn\'s `audit`.'),
    next_steps: FeatureId.optional().describe('A switch that adds up to three proposed next steps (one bounded model call) to a finished turn.'),
    review: z.boolean().optional().describe('After a delivered reply, the app\'s `review` port is called (not awaited, fail-open): the memory reviewer counts the turn and starts a review every N turns without a memory write. Needs `memory.reviewer.staging`.'),
    history: z
      .object({
        max_messages: z.number().int().min(2).max(10000).optional().describe('The conversation is folded once it has more messages than this. Default 40.'),
        max_chars: z.number().int().min(100).max(10000000).optional().describe('Or more characters than this. Default 20000.'),
        keep_recent: z.number().int().min(1).max(1000).optional().describe('The latest messages that stay whole when it is folded. Default 10.'),
        preview_chars: z.number().int().min(10).max(10000).optional().describe('The characters kept of each older message when it is folded without a summarizer. Default 200.'),
        max_summary_chars: z.number().int().min(100).max(1000000).optional().describe('The most characters of the summary; the oldest lines go first. Default 8000.'),
        semantic: FeatureId.optional().describe('A switch that has the app\'s `summarize` port write the summary of the folded part instead of cutting each message to a preview.'),
        summarizer: z.literal('model').optional().describe('With `semantic`: when the app gives no `summarize` port, the summary is written by the shared model summariser (`parts.transcript_index`): one bounded call with the older messages as JSON; any failure cuts each message to a preview. The turn needs a model (`classifier` or `audit`).'),
        action_record: z.object({ marker: z.string().min(1).describe('The text a record block starts with (Aielia: `[Recorded by the system, not part of the reply`).'), notice: z.string().min(1).optional().describe('When set, the reply that is shown to the person is cleaned too: a block shaped like the record is removed from it and this note goes in the result\'s `notice`, so the person knows why the list is gone. Without it the shown reply is not touched (only the stored one).') }).strict().optional().describe('What is stored for a reply is the system\'s: a block shaped like the record (from the marker to its closing bracket) inside the model\'s own text is removed, and the real record of what the turn carried out (the input\'s `actions`) is appended. Needs the guard\'s `history`. Refused by exports.'),
        flush: z.boolean().optional().describe('Before a fold, the app\'s `flush` port is called with exactly the messages about to be dropped (fail-open), when the memory has a digest with `flush`. A fold already summarised is not flushed again.'),
      })
      .strict()
      .optional()
      .describe('The conversation is loaded from and kept in the app\'s `history` port: each finished exchange is added, and a long conversation is folded (the oldest messages into one summary, the latest few kept whole).'),
  })
  .strict()

/**
 * One reasoning layer of the harness run, as the design names it: which key of the run's options it sets, which switch decides it, and how.
 * `hook`: the option is a function the app supplies (a factory), wired while the switch is on and left unset otherwise. `skip`: the option is
 * true while the switch is OFF (the layer is skipped). `enable`: the option is true while the switch is ON.
 */
const HarnessLayer = z
  .object({
    option: z.string().regex(/^[a-z][a-zA-Z0-9]*$/, 'must be the name of an option of the harness run, such as contradictionChecker'),
    shape: z.enum(['hook', 'skip', 'enable']),
    feature: FeatureId.optional().describe('The switch that decides it. Without one the layer is always wired.'),
    hook: Ident.optional().describe('For a `hook`: the name the app supplies the function under. Default: the option\'s name.'),
    description: z.string().min(1).optional(),
  })
  .strict()

/**
 * The harness a turn runs through (`parts.harness_turn`, `parts.harness_options`): which layers are wired from which switches, and where the
 * run's checkpoint is kept so that a crashed or paused turn resumes. The hooks themselves (the model calls) are the app's.
 */
const Harness = z
  .object({
    description: z.string().min(1).optional(),
    checkpoint: z.object({ records: Ident.describe('A `records` store with `persist: true` for the run\'s checkpoint and its resume attempts.') }).strict(),
    max_steps: z.number().int().min(1).max(100).optional().describe('Default 15.'),
    recovery: z.boolean().optional().describe('A run that a crash left behind can be looked at (`status`: whether a checkpoint exists, how many resumes failed) and dropped (`clear`); a discarded checkpoint is reported to the app (`onDiscarded`).'),
    layers: z.record(Ident, HarnessLayer).describe('The layers, by name, in the order their options are assembled.'),
  })
  .strict()

/**
 * Messages that arrive while a turn runs and the goal a message belongs to (`parts.goal_tree`, `parts.scope_urgency`): a message sent mid-turn is
 * accepted at once and judged (one model call each) as a note for the answer being made, or a follow-up turn, a new goal or a cancel; a goal
 * thread is found for each message first. Needs the design's `goals`.
 */
const TurnSteering = z
  .object({
    note: z.string().min(1).describe('The words put before the notes in the message the model reads: what a message sent while it worked was, and what to do with it. The notes follow, one `- ` line each.'),
    goal_identity: z.boolean().optional().describe('The `goals` stage first finds which open goal the message continues (one model call, none when no goal is open) and gives it focus, or starts a goal for it.'),
  })
  .strict()

/** A check of the finished reply against what the tools returned (`parts.reply_grounding`): one model call, never a harness layer. */
const TurnGrounding = z
  .object({
    feature: FeatureId.optional().describe('A switch that turns the check on. Without it the check always runs when a source was read.'),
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
        fact_keys: z.boolean().optional().describe('Each fact may carry a `key`, a short stable name for a single-valued attribute, so a later value replaces it. Needs `facts`.'),
        fact_evidence: z.boolean().optional().describe('Each fact may carry `evidence`, the person\'s own words it rests on; it is kept with the fact. Needs `facts`.'),
        judgements: z.array(ClassifierJudgement).max(40).optional().describe('The other fields of the answer, read by one set of rules (see `parts.intent_classifier`).'),
        context: z.array(ClassifierContextNote).max(6).optional().describe('Notes added to the prompt after its system text, in this order: the first is the context line, the others follow it.'),
        constraints: z
          .object({
            stated: Ident.describe('The `strings` judgement that lists the rules the message states.'),
            lasting: Ident.optional().describe('The `indices` judgement (into `stated`) that marks the rules meant to outlast this answer. Without it every stated rule lasts.'),
            lifted: Ident.optional().describe('The `indices` judgement (into the `standing_constraints` note) that marks the rules the message lifts.'),
            max: z.number().int().min(1).max(50).optional().describe('The most rules kept. Default 8.'),
          })
          .strict()
          .optional()
          .describe('Rules the person states are kept for the rest of the session (the app\'s `constraints` port holds them) and shown to the model as standing instructions.'),
      })
      .strict()
      .optional(),
    audit: z
      .object({
        audit_prompt: z.string().min(1).describe('Asks whether the reply claims work that was not recorded; answers six true/false keys.'),
        responds_prompt: z.string().min(1).describe('Asks whether the reply answers the message at all.'),
        feature: FeatureId.optional().describe('A switch that turns the audit on. Without it the audit always runs.'),
        rich_inputs: z.boolean().optional().describe('The audit is also given what each write changed, what earlier turns did and read, and the output of recent commands (the app gives them), and a read source is named `tool: target`.'),
      })
      .strict()
      .optional(),
    gate: TurnGate.optional(),
    system_blocks: z.array(SystemBlock).max(12).optional().describe('The pieces of the text the model is told besides the loop\'s own instructions, in order; the `memory` stage builds them.'),
    guard: TurnGuard.optional(),
    steering: TurnSteering.optional(),
    grounding: TurnGrounding.optional().describe('Used by a stage `grounding`: the reply is compared with what the loop\'s tools returned.'),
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
    handler: Ident.optional().describe('The name of the function the app supplies to run the command (it gets the words after the command). The generated `runCommand` calls it.'),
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

/**
 * The chat app's entry point: the generator writes `src/chat.ts` (runs the named turn: `ask`, and carries a held call on after a yes or no),
 * the actions `ask`, `approve`, `decline` (and `confirm-fact`, `reject-fact` with a `memory`) over it, the command line for them, and a stub
 * `src/chat-hooks.ts` for the app's own tool bodies. Needs the design's `model` (the capped client) and a `turn`.
 */
const ChatApp = z
  .object({
    turn: Ident.describe('The turn `ask` runs: a key of `turn`.'),
    workspace_setting: Ident.optional().describe('The folder setting a held file write or shell command works in. Needed when the design has a decision of kind write or shell.'),
    gates: z
      .array(
        z
          .object({
            switch: Ident.describe('The name of the switch a surface turns on when it builds the chat (a read-only surface turns on `read_only`). A surface that says nothing leaves it off.'),
            withhold: z.array(Ident).min(1).describe('The tools (with a body, not held for a yes) the model cannot use while the switch is on: a call is refused with the reason that the tool is switched off on this surface.'),
          })
          .strict(),
      )
      .max(10)
      .optional()
      .describe('Options of the chat that a surface can restrict when it assembles it. Each switch withholds tools; without gates nothing is restricted. Refused by exports.'),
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
    cli_help: z.enum(['table', 'invocation']).optional().describe('What `help` prints on the command line: `table` (default) the rows of `table`, with the names and usage text as written there; `invocation` the commands as the command line takes them (`ask --message <text>`, no slash), generated from the actions. Refused by exports.'),
  })
  .strict()

const FieldItem = z
  .object({
    type: z.enum(['string', 'number', 'integer', 'boolean', 'enum', 'literal', 'list', 'map', 'object', 'any']).describe('string, number, integer (a whole number), boolean; enum (one of `values`); literal (the one value in `values`); list and map (their elements are `of`); object (a record kind named by `ref`); any (not checked).'),
    values: z.array(z.string()).min(1).optional().describe('enum: the allowed words. literal: the one word.'),
    min: z.number().optional().describe('number and integer: the lowest value, inclusive.'),
    max: z.number().optional().describe('number and integer: the highest value, inclusive.'),
    ref: Ident.optional().describe('object: the name of the record kind in `texts.schema.records`.'),
  })
  .strict()

const FieldType = FieldItem.extend({
  of: FieldItem.optional().describe('list: the type of an element. map: the type of a value (the keys are text).'),
  optional: z.boolean().optional().describe('A missing field is fine.'),
  default: z.unknown().optional().describe('A missing field is filled with this.'),
}).strict()

/**
 * The fields a stored record must have (`parts.record_fields`), so a damaged record is refused when a text is read, with the same words a
 * zod schema gives (`Required`, `Expected string, received number`, `Invalid enum value. Expected 'a' | 'b', received 'z'`).
 */
const TextSchema = z
  .object({
    meta: Ident.describe('The record kind the metadata file is. When it is given, the metadata is checked by it, in place of `format.strings` and `format.lists`.'),
    records: z
      .record(
        Ident,
        z
          .object({
            fields: z.record(z.string().min(1), FieldType).describe('The fields in the order they are checked and kept.'),
            unknown: z.enum(['strip', 'keep', 'reject']).optional().describe('A field the kind does not name: strip (leave it out; the default), keep, or reject (the record is refused).'),
          })
          .strict(),
      )
      .describe('The record kinds, by name.'),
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
    unreadable: z.string().includes('{id}').includes('{reason}').optional().describe('The words of the refusal when a stored text cannot be read: `{noun}`, `{id}` and `{reason}` are replaced. Default `The {noun} {id} could not be read: {reason}`; Aielia\'s is `Article {id} could not be read: {reason}`.'),
    id_prefix: IdPrefix.describe('Ids of new texts start with this (`a-`).'),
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
    passages: z
      .object({
        list: z.string().min(1).describe('The list of sources (`sources`).'),
        field: z.string().min(1).describe('The field of a source that holds its stored passage (`passage`): it is kept in a file of its own, out of the metadata.'),
        file: z.string().includes('{id}').describe('The file of one passage (`sources/{id}.txt`).'),
        needs_file_when: z.string().min(1).optional().describe('A source that has this field (`fingerprint`) must have its file, or the text is refused as incomplete.'),
      })
      .strict()
      .optional()
      .describe('Stored passages of sources are kept one to a file, next to the text and the metadata.'),
    keys: z.record(z.string(), z.array(z.string().min(1)).min(1)).describe('The order of the keys of a stored object, by its path (`meta`, `meta.comments[]`, `meta.comments[].span`, `snapshot`, `snapshot.readiness`). A key that is not listed is dropped when the file is read; an object with no entry is kept as it is.'),
    sections: z.object({ from: z.literal('headings') }).strict().optional().describe('Headings of the text define sections, kept in `meta.sections` with the ids they had.'),
    follow: z
      .object({
        claims: z
          .object({
            list: z.string().min(1).describe('The list of records that quote the text (`claims`).'),
            quote_field: z.string().min(1),
            position_field: z.string().min(1).describe('Where the quote was: it is found again nearest there.'),
            kept_field: z.string().min(1).optional().describe('A record with this field true is never dropped with its sentence.'),
          })
          .strict()
          .optional()
          .describe('When the words change, a record whose quote is gone (and that is not kept) goes with its sentence, and the others find their quote again (`parts.quoted_records`).'),
        links: z
          .object({
            list: z.string().min(1).describe('The list of links (`links`); each has `from` and `to` ends of `{ type, id }`.'),
            origin_field: z.string().min(1),
            proposed: z.string().min(1).describe('The origin of a link the assistant proposed.'),
            section_type: z.string().min(1).describe('The end type of a section (`section`).'),
          })
          .strict()
          .optional()
          .describe('Links that end at a dropped record go with it; a proposed link between two sections goes when either section changed.'),
      })
      .strict()
      .optional()
      .describe('Records and links kept with the text, followed when it changes without a model.'),
    comments: z.object({ id: z.string().includes('{n}').includes('{id}').describe('`wc{n}@{id}`'), origin: z.string().min(1), unit: z.string().min(1).optional().describe('Words for a comment with no text of its own.') }).strict(),
    id_migrations: z
      .array(
        z
          .object({
            list: z.string().min(1).describe('The list in the metadata whose items carry the ids (`comments`).'),
            prefix: z.string().min(1).describe('Ids of the old form are this and a number (`wc1`).'),
            id: z.string().includes('{n}').includes('{id}').describe('The new form, from the number and the id of the text (`wc{n}@{id}`).'),
            follow: z.array(z.object({ list: z.string().min(1), field: z.string().min(1) }).strict()).optional().describe('Fields that hold ids of this list and are rewritten to follow: `{ list: "suggestions", field: "commentIds" }`.'),
          })
          .strict(),
      )
      .optional()
      .describe('Ids kept in an old form are given the new form when a text is read, inside the same format version (`parts.id_migration`). Safe to run again.'),
    suggestions: z
      .object({
        id_prefix: IdPrefix,
        noun: z.string().min(1).describe('"suggestion"'),
        marks_used: z
          .object({
            list: z.string().min(1).describe('The list of material a suggestion may write in (`ideas`).'),
            ids_field: z.string().min(1).describe('The field of a suggestion that lists the ids of that material (`ideaIds`).'),
            state_field: z.string().min(1),
            state: z.string().min(1).describe('What accepting sets the state field to (`used`).'),
            section_field: z.string().min(1).optional().describe('The field that says which section it went into (`usedIn`): the section that held the place of the suggestion. Needs `texts.sections`.'),
          })
          .strict()
          .optional()
          .describe('Accepting a suggestion marks the material it carries as used (`parts.text_sections`).'),
      })
      .strict(),
    snapshots: z
      .object({
        kinds: z.array(z.string().min(1)).min(1).describe('The first is the kind a person saves, the last the kind that is kept for ever.'),
        retention: z.array(z.object({ kind: z.string().min(1), label: z.string().min(1).optional(), not_label: z.string().min(1).optional(), max: z.number().int().min(1) }).strict()).describe('Which snapshots a rule counts and how many of the newest it keeps. A kind no rule counts is kept for ever.'),
        labels: z
          .object({ saved: z.string().min(1), before_large_change: z.string().min(1), before_accept: z.string().min(1), before_restore: z.string().min(1) })
          .strict(),
        readiness: z.array(z.object({ key: z.string().min(1), count: z.union([z.literal(0), z.object({ in: z.string().min(1), where: z.string().min(1), equals: z.string().min(1) }).strict(), z.object({ claims: z.enum(['unsourced', 'doubtful']) }).strict()]) }).strict()).describe('The counts a snapshot records, in order: a number that is always 0 (what this app does not track), how many of a list have a field equal to a value (`in`: `comments`, `where`: `state`), or a count over the claims (`claims`: `unsourced` factual claims with no source, `doubtful` factual claims that are stale, not supported, contradicted, partly supported or never checked; uses the lists `claims` and `sources`, with `parts.claim_check`).'),
        history_change: z.boolean().optional().describe('Each row of the history says what changed since the version before it: lines added and removed, the sections whose text changed, and how many claims and sources changed (`parts.version_change`; needs the lists `sections`, `claims` and `sources`).'),
        restore_feature: FeatureId.describe('The switch that makes restoring wait for an approval. It must be off by default.'),
        published_status: z.string().min(1).describe('The status a text has once the last kind of snapshot was made of it.'),
        keep_on_restore: z.array(z.string().min(1)).describe('Fields of the working text that a restore leaves as they are (the conversation, not the text).'),
      })
      .strict(),
    queue: z.object({ read_only: z.array(z.string().min(1)).describe('Calls that only read: they never wait.') }).strict(),
    feature_keys: z
      .record(z.string().min(1), z.object({ features: z.array(FeatureId).min(1), omit_zero_budgets: z.boolean().optional().describe('A budget at 0 means "none", and is left out of the permissions.') }).strict())
      .describe('Where the features are kept: each key holds one object of the features listed for it.'),
    read_tools: z
      .object({
        sections: Ident.optional().describe('A tool (input `article`) whose body lists the headings of the text, one a line.'),
        section: Ident.optional().describe('A tool (inputs `article`, `heading`) whose body gives the text of one section. Needs `texts.sections`.'),
      })
      .strict()
      .optional()
      .describe('Tools of the design whose bodies the generator writes over the texts.'),
    name: Ident.optional().describe('What the generated bodies, read tools and the proposing tool call the text in their inputs. Default `article` (`meeting` makes the inputs `meeting`, and `{meeting}` the placeholder of `ask_and_apply.applied`).'),
    versions: z.enum(['per_text', 'per_section']).optional().describe('Default `per_text`: a version is a snapshot of the whole text and undo restores the whole text. `per_section` also allows the bodies `text_section_versions` and `text_section_undo`: the versions in which one section\'s words differ, and a restore of one section\'s earlier words as a new version of the whole text. The snapshots stay whole-text either way (the shared `versions` part stores nothing per section).'),
    seed_versions: z.boolean().optional().describe('A case may then seed a text with `versions: N` (N saved versions, labelled `Seeded`). Without it a seeded text has no version at all, so its first save is version 1.'),
    schema: TextSchema.optional().describe('The fields of the stored records (claims, sources, links, ideas, brief, style ...): a text whose metadata does not fit is refused when read, with the reason a zod schema gives.'),
  })
  .strict()

/**
 * Claims of a text and the passage each cites, checked one by one by a judge (`judges.<judge>`, input `text`): the claim list is a list of the
 * text's metadata (`texts.format.lists`). A judge that cannot answer gives its fail-safe verdict, and the claim is reported with the marker
 * `unchecked` instead of a verdict. The generator writes `src/claims.ts` and the bodies of the `claim_add` and `claim_check` actions.
 */
const Claims = z
  .object({
    list: z.string().min(1).describe('The list of claims in the metadata (`claims`).'),
    text_field: z.string().min(1).describe('The field that holds the claim (`text`).'),
    passage_field: z.string().min(1).describe('The field that holds the source passage (`passage`).'),
    id_prefix: IdPrefix.describe('Ids of claims start with this and a number (`c`).'),
    judge: Ident.describe('The judge (`judges`) that checks one claim: its input is `Claim: <claim>\\nPassage: <passage>`.'),
    verdict_field: z.string().min(1).describe('The field of the judge\'s answer that holds the verdict (`verdict`).'),
    supported: z.string().min(1).describe('The value of that field that means the passage backs the claim (`supported`).'),
    reason_field: z.string().min(1).optional().describe('The field of the answer that holds a short reason.'),
    unchecked: z
      .object({
        marker: z.string().min(1).describe('What a claim is reported as when the judge could not answer (`unchecked`).'),
        fail_open: z.boolean().optional().describe('An unchecked claim does not count against the text (`ok` stays true). Default: it does.'),
      })
      .strict(),
  })
  .strict()

/**
 * A tool through which the model proposes a replacement for a passage of a text. Nothing changes until a person says yes: the held call is
 * a suggestion (`anchored_proposals`), a yes accepts it, a no rejects it, and an answer to a suggestion that is no longer pending (the passage
 * changed, or it was answered already) is `gone`. The generator writes `held.stage` and `held.answer` of `src/chat-hooks.ts`.
 */
const AskAndApply = z
  .object({
    tool: Ident.describe('The tool of the design (`tools`) with `stage.app`: inputs `article`, `quote`, `replacement` and `reason`, all text.'),
    by: z.string().min(1).describe('Who proposed it, as the suggestion records it (`assistant`).'),
    system: z.string().min(1).optional().describe('Also writes `suggest(article, instruction)` (over `parts.ask_and_apply`): the model is asked once, with these instructions, for `{ quote, replacement, reason }` for the instruction, and the answer is proposed as a suggestion. A model that fails or answers with something unusable gives a refusal and changes nothing.'),
    waits: z.string().min(1).describe('What the held call says while it waits ("The edit {id} waits for your yes."): `{id}` is the suggestion.'),
    applied: z.string().min(1).describe('What a yes answers ("Applied edit {id} to {article}."): `{id}` and `{article}`.'),
  })
  .strict()

/**
 * Typed changes to a list of records, proposed by a model from a message (`parts.chat_mode`, `ask_and_apply`, `operation_batch`,
 * `change_log`). The generator writes `src/record-changes.ts`: the records, `ask(message, mode)`, `accept` and `undo`.
 */
const Changes = z
  .object({
    noun: z.string().min(1).describe('What one record is called (`book`).'),
    fields: z
      .record(Ident, z.object({ type: z.enum(['string', 'number', 'boolean']), optional: z.boolean().optional() }).strict())
      .describe('The fields of a record. The id is not a field.'),
    operations: z.array(z.enum(['add', 'edit', 'remove'])).min(1).describe('What the model may do to the records.'),
    system: z.string().min(1).describe('The instructions for proposing operations: the answer is `{ operations: [{ op, id, fields? }] }`.'),
    reading: z.string().min(1).describe('The instructions for reading a message in Auto mode: the answer is `{ intent }`, one of `change`, `suggest`, `question`.'),
  })
  .strict()

/**
 * A tree of items with dependencies and a schedule (`parts.work_tree`, `link_graph`, `schedule`, `tree_exchange`, `operation_batch`,
 * `change_log`). The generator writes `src/work-plan.ts`: `change`, `plan`, `ask(message, mode)`, `accept`, `undo`, import and export.
 */
const WorkPlan = z
  .object({
    noun: z.string().min(1).describe('What one item is called (`step`).'),
    system: z
      .string()
      .min(1)
      .describe('The instructions for proposing operations: the answer is `{ operations: [{ op, id, ... }] }`, `op` one of `add`, `edit`, `move`, `remove`, `depend`, `undepend`.'),
    reading: z.string().min(1).describe('The instructions for reading a message in Auto mode: the answer is `{ intent }`, one of `change`, `suggest`, `question`.'),
    working_days: z.array(z.number().int().min(0).max(6)).min(1).optional().describe('Days of the week that are worked, 0 being Sunday; Monday to Friday when absent.'),
    holidays: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).optional().describe('Single days off (`2027-12-24`).'),
  })
  .strict()

/**
 * Jobs a person makes in the app: an ordered list of steps with a schedule, run when due (`parts.recurrence`, `step_run`, `code_steps`,
 * `model_steps`, `run_store`, `scheduled_runs`). The generator writes `src/scheduled-steps.ts`: `createJobs` with `save`, `setOn`,
 * `tick`, `runNow`, import and export. No step sends anything to a named target.
 */
const ScheduledSteps = z
  .object({
    noun: z.string().min(1).describe('What one job is called (`greenhouse check`).'),
    steps: z.array(z.enum(['fetch_page', 'changed', 'web_search', 'notify', 'save_note', 'ask_model', 'write_message'])).min(1).describe('The kinds of step a job may hold.'),
    max_failures: z.number().int().min(1).max(20).optional().describe('Failed runs in a row after which a job is switched off; 3 when absent.'),
    keep_runs: z.number().int().min(1).max(1000).optional().describe('Runs kept for each job; 50 when absent.'),
    max_run_minutes: z.number().int().min(1).max(120).optional().describe('The longest one run may take; 10 when absent.'),
  })
  .strict()

export const AppDesign = z
  .object({
    design_version: z.literal('0.1'),
    identity: Identity,
    model: Model.optional(),
    settings: z.record(Ident, Setting),
    config: Config.optional().describe('The typed settings table with its views, and the layer switches, as data.'),
    features: z.array(Feature).min(1).optional().describe('Features a person or an operator can switch, with defaults, limits and what each needs.'),
    tools: ToolsSection.optional().describe('The tools the model may call: each one\'s effect, harness class and approval.'),
    loops: z.record(Ident, Loop).optional().describe('Tool-calling loops over the declared tools.'),
    memory: Memory.optional().describe('Fact memory: store, write mode, write gate, budget, audit log.'),
    transcript: Transcript.optional().describe('The conversation with a searchable message index (Aielia\'s `transcript-msg:` records) and a history port for the turn\'s guard.'),
    plans: Plans.optional().describe('Durable plans with approval.'),
    goals: Goals.optional().describe('The goal tree.'),
    harness: Harness.optional().describe('The harness a turn runs through: the layers, the switches that wire them, the checkpoint.'),
    turn: z.record(Ident, Turn).optional().describe('The stage order of a turn.'),
    commands: Commands.optional().describe('The command table, first run, provider setup and consent.'),
    chat_app: ChatApp.optional().describe('The chat app\'s entry point: `ask`, held calls answered, memory confirm and reject, generated over the turn.'),
    texts: Texts.optional().describe('A store of texts with suggestions, comments and saved versions (Write\'s articles).'),
    claims: Claims.optional().describe('Claims of a text with the passage each cites, checked by a judge (needs `texts` and `judges`).'),
    ask_and_apply: AskAndApply.optional().describe('A tool through which the model proposes an edit of a text that a yes applies (needs `texts` and `chat_app`).'),
    changes: Changes.optional().describe('Typed changes to records that a model proposes from a message, under chat modes, with preview and undo (needs `model`).'),
    work_plan: WorkPlan.optional().describe('A tree of items with dependencies and a schedule, changed by checked, undoable batches, also proposed by a model (needs `model`).'),
    scheduled_steps: ScheduledSteps.optional().describe('Jobs of ordered steps that run on a schedule (needs `model`).'),
    judges: z.record(Ident, JudgeDef).optional().describe('Fixed questions put to a model (`parts.judge`): prompt, answer shape, fail-safe verdict and the turn stage that calls each.'),
    ports: z.record(Ident, Port).optional(),
    records: z.record(Ident, RecordsDef).optional(),
    judgements: z.record(Ident, Judgement).optional(),
    decisions: z.record(Ident, Decision).optional(),
    actions: z.record(Kebab, Action),
    app_steps: z.record(Ident, AppStep).optional(),
    app_modules: z.record(Ident, AppModule).optional().describe('Hand-written modules whose exports `record_ops` may call.'),
    record_ops: z.record(Ident, RecordOp).optional().describe('Operations on a stored record, each a function reference with declared arguments: the generator writes the typed table and the methods (src/record-ops.ts).'),
    custom_actions: z.record(Kebab, CustomAction).optional().describe('Actions written by hand: the generator writes a stub for each that is never overwritten.'),
    cases: z.string().min(1).optional().describe('Folder of behaviour cases, relative to the project.'),
    exports: z.array(AdapterName).optional().describe('The frameworks the author wants exports for. Whether every part supports them is checked when exporting.'),
  })
  .strict()
  .describe('Build A Harness app design v0.1: an app as data, from which a standalone project and framework exports are made.')

export type AppDesign = z.infer<typeof AppDesign>
export type DesignSetting = z.infer<typeof Setting>
export type DesignConfig = z.infer<typeof Config>
export type DesignRecordOp = z.infer<typeof RecordOp>
export type DesignAppModule = z.infer<typeof AppModule>
export type DesignFeature = z.infer<typeof Feature>
export type DesignFolderPort = z.infer<typeof FolderPort>
export type DesignExtractorPort = z.infer<typeof ExtractorPort>
export type DesignMailboxPort = z.infer<typeof MailboxPort>
export type DesignJudgement = z.infer<typeof Judgement>
export type DesignJudge = z.infer<typeof JudgeDef>
export type DesignJudgeAnswerField = z.infer<typeof JudgeAnswerField>
export type DesignDecision = z.infer<typeof Decision>
export type DesignTool = z.infer<typeof Tool>
export type DesignLoop = z.infer<typeof Loop>
export type DesignMemory = z.infer<typeof Memory>
export type DesignTranscript = z.infer<typeof Transcript>
export type DesignChatApp = z.infer<typeof ChatApp>
export type DesignPlans = z.infer<typeof Plans>
export type DesignGoals = z.infer<typeof Goals>
export type DesignHarness = z.infer<typeof Harness>
export type DesignTurn = z.infer<typeof Turn>
export type DesignTurnStage = z.infer<typeof TurnStage>
export type DesignCommands = z.infer<typeof Commands>
export type DesignTexts = z.infer<typeof Texts>
export type DesignClaims = z.infer<typeof Claims>
export type DesignAskAndApply = z.infer<typeof AskAndApply>
export type DesignCommandRow = z.infer<typeof CommandRow>
export type DesignKeyProvider = z.infer<typeof KeyProviderDef>
export type DesignMoveDecision = z.infer<typeof MoveDecision>
export type DesignUndoDecision = z.infer<typeof UndoDecision>
export type DesignSendDecision = z.infer<typeof SendDecision>
export type DesignOrganiseDecision = z.infer<typeof OrganiseDecision>
export type DesignJunkMoveDecision = z.infer<typeof JunkMoveDecision>
export type DesignRestoreDecision = z.infer<typeof RestoreDecision>
export type DesignWriteDecision = z.infer<typeof WriteDecision>
export type DesignShellDecision = z.infer<typeof ShellDecision>
export type DesignEmailDecision = z.infer<typeof EmailDecision>
export type DesignRenameDecision = z.infer<typeof RenameDecision>
export type DesignChatDecision = DesignWriteDecision | DesignShellDecision | DesignEmailDecision | DesignRenameDecision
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
