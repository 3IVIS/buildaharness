/** The labels the app itself writes on a change, each as a sentence. A label not listed here is shown as it was written. */
const SENTENCES: Record<string, string> = {
  'add task': 'Added a task', 'delete task': 'Deleted a task', 'rename task': 'Renamed a task', 'move task': 'Moved a task',
  'move task up': 'Moved a task up', 'move task down': 'Moved a task down', 'indent task': 'Indented a task', 'outdent task': 'Outdented a task',
  'set status': 'Changed a status', 'set duration': 'Changed a duration', 'change duration': 'Changed a duration', 'set owner': 'Changed an owner',
  'set notes': 'Changed notes', 'set done when': 'Changed when a task is done', 'set blocked reason': 'Said why a task is blocked',
  'set due': 'Changed a due date', 'set not before': 'Changed an earliest start', 'set started': 'Changed a start date', 'set finished': 'Changed a finish date',
  'add dependency': 'Added a dependency', 'remove dependency': 'Removed a dependency', 'confirm dependency': 'Confirmed a dependency',
  'set lag': 'Changed the wait between two tasks', 'set link note': 'Noted why a task waits', 'link article': 'Linked an article',
  'rename plan': 'Renamed the plan', 'set project start': 'Changed the project start', 'set deadline': 'Changed the deadline',
  'set working days': 'Changed the working days', 'add holiday': 'Added a holiday', 'remove holiday': 'Removed a holiday',
  'draft from chat': 'Aielia drafted tasks', 'change from chat': 'Changed the plan from the chat', 'fix from review': 'Applied a fix from the review',
  'move unfinished work to today': 'Moved unfinished work to today', 'restore a version': 'Restored a version', 'import': 'Imported a file', 'review': 'Aielia reviewed the plan',
  'record from chat': 'Recorded from the chat', 'add to decisions': 'Recorded a decision', 'add to constraints': 'Recorded a constraint',
  'add to assumptions': 'Recorded an assumption', 'add to questions': 'Recorded an open question',
  editDecision: 'Changed a decision', deleteDecision: 'Removed a decision', editConstraint: 'Changed a constraint', deleteConstraint: 'Removed a constraint',
  editAssumption: 'Changed an assumption', deleteAssumption: 'Removed an assumption', editQuestion: 'Changed an open question', deleteQuestion: 'Removed an open question',
  dismissIssue: 'Dismissed a review finding', reopenIssue: 'Reopened a review finding',
}

export function changeSentence(label: string): string {
  return SENTENCES[label] ?? label.charAt(0).toUpperCase() + label.slice(1)
}
