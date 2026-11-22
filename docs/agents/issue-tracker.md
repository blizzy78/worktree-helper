# Issue Tracker: Local Markdown

Issues and specs for this repo live as markdown files in `.scratch/`.

## Conventions

- One feature per directory: `.scratch/<feature-slug>/`
- The spec is `.scratch/<feature-slug>/spec.md`.
- Implementation issues are one file per ticket at `.scratch/<feature-slug>/issues/<NN>-<slug>.md`, numbered from `01`.
- Triage state is recorded as a `Status:` line near the top of each issue file. See `triage-labels.md` for the role strings.
- Append comments and conversation history under a `## Comments` heading.

## Publishing to the Issue Tracker

Create a file under `.scratch/<feature-slug>/`, creating the directory if needed.

## Fetching a Ticket

Read the file at the referenced path. The user will normally provide the path or issue number.

## Wayfinding Operations

Used by `/wayfinder`. The map is a file with one child file per ticket.

- Map: `.scratch/<effort>/map.md`, containing Notes, Decisions-so-far, and Fog.
- Child ticket: `.scratch/<effort>/issues/NN-<slug>.md`, numbered from `01`, with the question in the body.
- Type: a `Type:` line records `research`, `prototype`, `grilling`, or `task`.
- Status: a `Status:` line records `claimed` or `resolved`.
- Blocking: a `Blocked by: NN, NN` line lists dependencies. A ticket is unblocked when every listed ticket is resolved.
- Frontier: scan for open, unblocked, unclaimed tickets. First by number wins.
- Claim: set `Status: claimed` and save before starting work.
- Resolve: append the answer under `## Answer`, set `Status: resolved`, and append a context pointer with a gist and link to Decisions-so-far in the map.
