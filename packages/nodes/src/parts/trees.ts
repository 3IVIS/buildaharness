// An ordered tree of items: the work tree part.
import { anything, code, list, never, num, obj, part, RUNTIME, str, note } from './schema'

const items = code('items', "The items (id, parentId, order, and what the app adds).")
const id = obj({ id: str }, ['id'])
const place = obj({ parentId: str, index: num })

const links = code('links', "The links (id, kind, from, to, and what the app adds).")

export const treeParts = [
  part({
    id: 'parts.schedule',
    description: 'A schedule computed from a tree of tasks, their dependencies and a working calendar: earliest and latest dates, slack, the critical path, late flags and what can be started today.',
    kind: 'code',
    role: 'wiring',
    implementation: { import: RUNTIME, exports: ['scheduleTree', 'projectDays', 'DEFAULT_CALENDAR'], types: ['WorkingCalendar', 'ScheduleTask', 'ScheduleOptions', 'ScheduledTask', 'ScheduleRefusal', 'ScheduleResult'] },
    operations: [
      {
        export: 'scheduleTree',
        description: 'Computed dates, slack and ready tasks by id, or why there is no schedule.',
        input: obj({ scope: obj({ kind: str, type: str }, ['kind', 'type']), today: str, projectStart: str, deadline: str, calendar: obj({ workingDays: list(num), holidays: list(str) }, ['workingDays']) }, ['scope', 'today']),
        code: [items, links, code('task', "What a task's duration, dates and status are."), code('lag', 'The working days a dependency waits.')],
        output: anything,
        returns: 'ScheduleResult',
      },
      { export: 'projectDays', description: "The project's working days by number and by date, or nothing.", input: obj({ projectStart: str, calendar: obj({ workingDays: list(num), holidays: list(str) }, ['workingDays']) }, ['projectStart']), code: [], output: anything },
    ],
    approval: 'none',
    failure: never('Pure: a refusal is a result.'),
    limits: 'Finish-to-start dependencies only. Whole working days. No resource levelling. The words for a refusal or a flag are the app\'s.',
    docs: note('Schedule'),
  }),
  part({
    id: 'parts.tree_exchange',
    description: 'A tree of items in and out of text files: a nested Markdown list with key and value lines read and written (refused with the line), CSV written with formula cells made harmless, JSON read with the line of what is wrong, parents from depths, and ids for imported items that collide with none.',
    kind: 'code',
    role: 'wiring',
    implementation: { import: RUNTIME, exports: ['readMarkdownList', 'writeMarkdownList', 'treeFromDepths', 'freshIds', 'writeCsv', 'readJsonText'], types: ['ListField', 'ListEntry', 'MarkdownList', 'MarkdownListKeys', 'MarkdownListRefusal', 'MarkdownListRead', 'JsonTextRead'] },
    operations: [
      { export: 'readMarkdownList', description: 'The heading, header lines and items of a nested list, or the line that cannot be read.', input: obj({ text: str }, ['text']), code: [code('keys', 'The keys allowed above and under items, and the key other lines are kept under.')], output: anything, returns: 'MarkdownListRead' },
      { export: 'writeMarkdownList', description: 'The list as Markdown that reads back to the same list.', input: obj(), code: [code('list', 'The heading, header fields and entries.')], output: str },
      { export: 'treeFromDepths', description: 'The parent and order of each item from the depths of a list.', input: obj({ depths: list(num), ids: list(str) }, ['depths', 'ids']), code: [], output: list(anything) },
      { export: 'freshIds', description: 'An id for every imported id: itself when free, else a new one.', input: obj({ wanted: list(str), taken: list(str) }, ['wanted', 'taken']), code: [code('next', 'A new id, given the ids in use.')], output: anything },
      { export: 'writeCsv', description: 'Columns and rows as CSV, safe to open in a spreadsheet.', input: obj({ columns: list(str), rows: list(list(anything)) }, ['columns', 'rows']), code: [], output: str },
      { export: 'readJsonText', description: 'The value of a JSON text, or the line where it stops being JSON.', input: obj({ text: str }, ['text']), code: [], output: anything, returns: 'JsonTextRead' },
    ],
    approval: 'none',
    failure: never('Pure: a refusal is a result.'),
    limits: 'Reads lists, not headings (see markdown_outline). The text read is outside data, returned only as strings; the app checks the values. CSV is written, not read.',
    docs: note('Tree exchange'),
  }),
  part({
    id: 'parts.work_tree',
    description: "An ordered tree of items kept as a flat list, generic over the app's item type: add, move (refused under itself), indent, outdent, remove with everything below, outline numbering and a roll-up of values from the leaves.",
    kind: 'code',
    role: 'wiring',
    implementation: { import: RUNTIME, exports: ['treeChildren', 'treeAncestors', 'treeSubtree', 'flattenTree', 'numberTree', 'treeProblems', 'addTreeItem', 'moveTreeItem', 'indentTreeItem', 'outdentTreeItem', 'removeTreeItem', 'rollUpTree'], types: ['TreeItem', 'TreeRefusal', 'TreeResult', 'TreePlace', 'TreeProblem'] },
    operations: [
      { export: 'treeChildren', description: 'The children of an item in order, or the top-level items.', input: obj({ parentId: str }), code: [items], output: list(anything) },
      { export: 'treeAncestors', description: 'The ids above an item, its parent first.', input: id, code: [items], output: list(str) },
      { export: 'treeSubtree', description: 'An item and everything below it, in reading order.', input: id, code: [items], output: list(anything) },
      { export: 'flattenTree', description: 'Every item in reading order with its depth.', input: obj(), code: [items], output: list(anything) },
      { export: 'numberTree', description: 'The outline number of every item.', input: obj(), code: [items], output: anything },
      { export: 'treeProblems', description: 'Repeated ids, missing parents and circles; empty for a tree.', input: obj(), code: [items], output: list(anything), returns: 'TreeProblem' },
      { export: 'addTreeItem', description: 'The list with a new item at a place, or a refusal.', input: obj({ place }), code: [items, code('item', 'The new item.')], output: anything, returns: 'TreeResult' },
      { export: 'moveTreeItem', description: 'The list with an item and its subtree moved, or a refusal.', input: obj({ id: str, place }, ['id', 'place']), code: [items], output: anything, returns: 'TreeResult' },
      { export: 'indentTreeItem', description: 'The item under its previous sibling, or a refusal.', input: id, code: [items], output: anything, returns: 'TreeResult' },
      { export: 'outdentTreeItem', description: 'The item after its parent, or a refusal.', input: id, code: [items], output: anything, returns: 'TreeResult' },
      { export: 'removeTreeItem', description: 'The list without an item and its subtree, with the removed ids.', input: id, code: [items], output: anything },
      { export: 'rollUpTree', description: "A value for every item: a leaf's own, a parent's combined from its children's.", input: obj(), code: [items, code('leaf', 'The value of a leaf.'), code('combine', "A parent's value from its children's values.")], output: anything },
    ],
    approval: 'none',
    failure: never('Pure: a refusal is a result.'),
    limits: 'The words for a refusal are the app\'s. The operations assume a tree; treeProblems checks a stored or imported list.',
    docs: note('Work tree'),
  }),
  part({
    id: 'parts.outline_edit',
    description: 'Editing a tree of items as an outline, with no screen: the rows that show with branches closed, what a key press asks for, and where a move, a new item or a drag and drop puts an item.',
    kind: 'code',
    role: 'wiring',
    implementation: { import: RUNTIME, exports: ['outlineRows', 'outlineCommand', 'outlineStep', 'outlineAfter', 'dropZone', 'dropPlace'], types: ['OutlineRow', 'OutlineKey', 'OutlineCommand', 'DropZone', 'TreePlace'] },
    operations: [
      { export: 'outlineRows', description: 'The rows to show, in reading order, with depth and whether each is closed.', input: obj(), code: [items, code('closed', 'The ids of the closed items.')], output: list(anything) },
      { export: 'outlineCommand', description: 'What a key pressed in a title asks for, or nothing.', input: obj({ press: obj({ key: str }, ['key']) }, ['press']), code: [code('field', 'The title as typed, and whether it has unsaved changes.')], output: anything },
      { export: 'outlineStep', description: 'The place one up or down among siblings, or nothing.', input: obj({ id: str, by: num }, ['id', 'by']), code: [items], output: anything, returns: 'TreePlace' },
      { export: 'outlineAfter', description: 'The place for a new item asked for at a row.', input: obj({ id: str }, ['id']), code: [items, code('closed', 'The ids of the closed items.')], output: anything, returns: 'TreePlace' },
      { export: 'dropZone', description: 'Before, inside or after, from the pointer\'s height on a row.', input: obj({ offset: num, height: num }, ['offset', 'height']), code: [], output: str },
      { export: 'dropPlace', description: 'The place a dropped item goes, or nothing when it cannot or would not move.', input: obj({ dragged: str, target: str, zone: str }, ['dragged', 'target', 'zone']), code: [items, code('closed', 'The ids of the closed items.')], output: anything, returns: 'TreePlace' },
    ],
    approval: 'none',
    failure: never('Pure: nothing to do is a result.'),
    limits: 'One item is moved at a time. The screen, the focus and the way out of a field with Tab are the app\'s.',
    docs: note('Outline edit'),
  }),
  part({
    id: 'parts.timeline_layout',
    description: 'Where the bars, dependency arrows, date marks and today and deadline lines of a timeline go, on an axis of working days, and what dragging a bar asks for.',
    kind: 'code',
    role: 'wiring',
    implementation: { import: RUNTIME, exports: ['timelineLayout', 'timelineDrag', 'TIMELINE_DAY_WIDTH'], types: ['TimelineZoom', 'TimelineLink', 'TimelineInput', 'TimelineBar', 'TimelineArrow', 'TimelineTick', 'TimelineLayout'] },
    operations: [
      { export: 'timelineLayout', description: 'Positions of bars, arrows, marks and lines for the rows that show.', input: obj({ rows: list(str), zoom: str, rowHeight: num, today: str, deadline: str, calendar: obj({ projectStart: str }, ['projectStart']) }, ['rows', 'zoom', 'rowHeight']), code: [items, links, code('tasks', "The schedule's tasks by id.")], output: anything, returns: 'TimelineLayout' },
      { export: 'timelineDrag', description: 'The new start day or duration a drag asks for, or nothing.', input: obj({ task: obj({ startDay: num, duration: num }, ['startDay', 'duration']), mode: str, dx: num, dayWidth: num }, ['task', 'mode', 'dx', 'dayWidth']), code: [], output: anything },
    ],
    approval: 'none',
    failure: never('Pure: a row without dates has no bar.'),
    limits: 'The axis counts working days, so days off are not drawn. Drawing, pointer handling and the words are the app\'s.',
    docs: note('Timeline layout'),
  }),
]
