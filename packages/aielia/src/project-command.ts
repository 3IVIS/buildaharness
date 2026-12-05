/**
 * `/project [name]` for every surface: no argument shows the active project, `clear` reverts to the workspace
 * default, anything else switches to that name. The parsing is the shared command_handlers part; the surface
 * persists the config change and shows the message.
 */
export { parseProjectCommand, type ProjectCommand } from '@buildaharness/runtime'
