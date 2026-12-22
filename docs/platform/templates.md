# Making a template

A template is a ready-made app that appears as a card under "Sample apps" in the Studio (app menu, `#apps`), is put on the canvas when chosen, and opens in the tab with a pretend model first. Three ship today: Document Intelligence, Note Check and Support Triage. This page says what a template must be, how to make one, and what we check before it is added. Today templates are added by a pull request to this repository; there is no upload service and no accounts.

## What a template is

A **design** (one JSON file, `*.app.json`, in the format the design view reads and writes) plus its **cases** (small JSON files, each a scripted run with a pretend model and an expected outcome). Nothing else: the app is generated from the design, so there is no code to review beyond the design.

## What a template must be

- **A document-style app.** It reads a folder of files, asks a model a fixed question about each, records the answers, and may propose changes that wait for a person's yes. A chat app is not a template yet (the tab has no chat view).
- **No hand-written steps.** The design has no `custom_actions` and needs no files "for a person to write". The tab refuses code a person wrote.
- **Honest about what it does.** The plain-language summary (`bah inspect`, or the "What this app does" section) must be right: what it can do, what it asks first, what it reads, what leaves the machine. If the design changes files, a person approves first, and the approval says what will change.
- **Safe by default.** It has a spending cap (`cap_setting`), and a model call never starts past it.
- **Its own cases pass** with the pretend model, in the tab and under `bah test`, and they cover the awkward cases: an empty folder, a very short file, a file that changed since the last run, a model that answers badly, a model that fails.

## How to make one

1. **Draft it.** In the Studio, "Build" (Describe an app) drafts a design from a sentence and shows what it can do and asks first; or start from an existing design in "Design". Read it. Whether it is what you meant is for you to judge.
2. **Make the cases.** In the design view, "Suggest cases" asks a model for scenarios, runs your design on each with a pretend model, and shows what it did. Keep the ones that are right: a kept case records what the design does now, so it catches a later change; it does not prove the behaviour right. Add by hand the awkward ones above.
3. **Put the files in the repository.** The design in `packages/app-generator/examples/<id>/design/<id>.app.json`, the cases in `packages/app-generator/examples/<id>/cases/`.
4. **Register it.** Add one line to `TEMPLATES` in `scripts/build-templates.mjs`: `id`, `title`, a one-sentence `blurb` for the card (say what it does and what it will not do), and the design path. Add the design to the list in `packages/app-generator/test/browser-target.test.ts` so it is generated and type-checked.
5. **Run the checks** (below) and open the pull request.

## Checks before it is added

- `node scripts/build-templates.mjs` and the Studio build succeed; the card appears.
- `bah test <the .bah from the Run screen's "Export the project">` passes all cases; the design view's "Run the cases on this design" passes in the tab.
- `bah measure` against a real model, if you can: it shows how often the model's decisions match the recorded ones and what it cost. A template whose cases pass with the pretend model but whose decisions vary wildly with a real one should say so on its card.
- The Studio browser script still passes (`node scripts/studio-evidence.mjs <built Studio>`); add a line for the new template.
- Someone other than the author reads the prompt wording in the design (the `judgements` section): it is the part a model reads, and the part most likely to be wrong.

## Licence and credit

Templates are under the repository's Apache-2.0 licence. Apps built from them keep their own names; the credit "made with Build A Harness" belongs only in an app's README.
