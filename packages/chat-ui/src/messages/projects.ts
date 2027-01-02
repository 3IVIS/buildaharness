import { messages } from '@buildaharness/runtime/i18n'

/** The words of projects. */
export const english = {
  project: 'Project',
  allChats: 'All chats',
  newProjectOption: 'New project…',
  edit: 'Edit this project',
  leftOut: '{name} was left out: the project\'s files are full.',
  partKept: 'Only the first part of {name} was kept: the project\'s files are full.',
  newProject: 'New project',
  name: 'Name',
  instructions: 'Instructions for its chats',
  changed: 'This project changed after you started editing. Saving puts yours over it; Cancel shows the saved one.',
  files: 'Files of the project',
  addFiles: 'Add files',
  notSaved: 'Not saved yet.',
  save: 'Save',
  cancel: 'Cancel',
  deleteThis: 'Delete this project',
  deleteProject: 'Delete project',
}

export const t = messages('chat.projects', english)
