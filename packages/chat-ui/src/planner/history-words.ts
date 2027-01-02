import { t } from '../messages/helpers'

/** The labels the app itself writes on a change, each as a sentence. A label not listed here is shown as it was written. */
const sentences = (): Record<string, string> => ({
  'add task': t('didAddedATask'), 'delete task': t('didDeletedATask'), 'rename task': t('didRenamedATask'), 'move task': t('didMovedATask'),
  'move task up': t('didMovedATaskUp'), 'move task down': t('didMovedATaskDown'), 'indent task': t('didIndentedATask'), 'outdent task': t('didOutdentedATask'),
  'set status': t('didChangedAStatus'), 'set duration': t('didChangedADuration'), 'change duration': t('didChangedADuration'), 'set owner': t('didChangedAnOwner'),
  'set notes': t('didChangedNotes'), 'set done when': t('didChangedWhenATaskIsDone'), 'set blocked reason': t('didSaidWhyATaskIsBlocked'),
  'set due': t('didChangedADueDate'), 'set not before': t('didChangedAnEarliestStart'), 'set started': t('didChangedAStartDate'), 'set finished': t('didChangedAFinishDate'),
  'add dependency': t('didAddedADependency'), 'remove dependency': t('didRemovedADependency'), 'confirm dependency': t('didConfirmedADependency'),
  'set lag': t('didChangedTheWaitBetweenTwoTasks'), 'set link note': t('didNotedWhyATaskWaits'), 'link article': t('didLinkedAnArticle'),
  'rename plan': t('didRenamedThePlan'), 'set project start': t('didChangedTheProjectStart'), 'set deadline': t('didChangedTheDeadline'),
  'set working days': t('didChangedTheWorkingDays'), 'add holiday': t('didAddedAHoliday'), 'remove holiday': t('didRemovedAHoliday'),
  'draft from chat': t('didAieliaDraftedTasks'), 'change from chat': t('didChangedThePlanFromTheChat'), 'fix from review': t('didAppliedAFixFromTheReview'),
  'move unfinished work to today': t('didMovedUnfinishedWorkToToday'), 'restore a version': t('didRestoredAVersion'), 'import': t('didImportedAFile'), 'review': t('didAieliaReviewedThePlan'),
  'record from chat': t('didRecordedFromTheChat'), 'add to decisions': t('didRecordedADecision'), 'add to constraints': t('didRecordedAConstraint'),
  'add to assumptions': t('didRecordedAnAssumption'), 'add to questions': t('didRecordedAnOpenQuestion'),
  editDecision: t('didChangedADecision'), deleteDecision: t('didRemovedADecision'), editConstraint: t('didChangedAConstraint'), deleteConstraint: t('didRemovedAConstraint'),
  editAssumption: t('didChangedAnAssumption'), deleteAssumption: t('didRemovedAnAssumption'), editQuestion: t('didChangedAnOpenQuestion'), deleteQuestion: t('didRemovedAnOpenQuestion'),
  dismissIssue: t('didDismissedAReviewFinding'), reopenIssue: t('didReopenedAReviewFinding'),
})

export function changeSentence(label: string): string {
  return sentences()[label] ?? label.charAt(0).toUpperCase() + label.slice(1)
}
