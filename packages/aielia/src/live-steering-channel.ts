/**
 * R1 (mid-task steering) of plans/hierarchical_goal_tree_and_steering_plan.html — a message sent while a turn is already running is
 * kept here instead of waiting for the CLI's `dispatchQueue` or chat-ui's disabled composer to free up. One instance per session, the
 * surface's own. goal-graph-reconcile.ts drains it at the harness's iteration boundary; what it does not get to is put back for the
 * surface to run as follow-up turns. The queue itself is the runtime's (inbox.ts).
 */
export { MessageInbox as LiveSteeringChannel } from '@buildaharness/runtime'
export type { InboxMessage as SteeringEvent } from '@buildaharness/runtime'
