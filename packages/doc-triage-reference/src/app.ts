// The app, without a front end: the actions and the decisions, as the interface a screen or a command line drives.
import { adapterRecordStore, createAppSession, createJobRunner, AppActionError, type AppSession, type FileMover, type Approvals, type ILLMClient, type RecordStore } from '@buildaharness/runtime'
import { list } from './actions/list.js'
import { planMove } from './actions/plan-move.js'
import { review } from './actions/review.js'
import { undo } from './actions/undo.js'
import { createMover, createMoveApprovals } from './decisions/move.js'
import { IDENTITY } from './identity.js'
import type { Verdict } from './judgements/needs-action.js'
import { createModel, type Model } from './model.js'
import { dataAdapter, documentFolder, fileSettingsStore, folderOf, type Platform } from './ports.js'
import type { Config } from './settings.js'

export interface App {
  session: AppSession
  approvals: Approvals
  mover: FileMover
  judged: RecordStore<Verdict>
  /** The model and its spending total; made on first use. */
  model(): Promise<Model>
}

export function createApp(config: Config, platform: Pick<Platform, 'fs' | 'dataDir' | 'client'>): App {
  const { fs } = platform
  const root = folderOf(config)
  const adapter = dataAdapter(platform)
  const folder = documentFolder(fs, root)
  const judged = adapterRecordStore<Verdict>(adapter, 'judged:')
  const mover = createMover(fs, root, adapter)
  const approvals = createMoveApprovals(fs, `${platform.dataDir}/pending`, mover)

  let model: Promise<Model> | undefined
  const getModel = (client?: ILLMClient): Promise<Model> => {
    if (!model) {
      if (!client && !config.apiKey) throw new AppActionError(`No API key is set. Run: ${IDENTITY.id} config set apiKey <key>`)
      model = createModel(config, fileSettingsStore(adapter), client)
    }
    return model
  }

  const session = createAppSession({
    name: IDENTITY.id,
    approvals,
    jobs: createJobRunner(),
    actions: {
      review: review({ folder, judged, ready: async () => void (await getModel(platform.client)), ask: async (system, user, signal) => (await getModel(platform.client)).askNeedsAction(system, user, signal) }),
      list: list(folder),
      move: planMove({ folder, judged, mover }),
      undo: undo(mover),
    },
  })
  return { session, approvals, mover, judged, model: () => getModel(platform.client) }
}
