# Improve codebase architecture

A DeepSeek Harness Host plugin that adds `/improve-codebase-architecture`: scan a codebase for deepening opportunities, render a self-contained HTML report, pick one candidate, then grill it into a decision instead of a diff.

![Improve codebase architecture](docs/preview.svg)

## What it looks like

![An architecture review rendered by the plugin](assets/screenshot-1.png)

A real review of a 1600-line Python repository: four candidates, each with the files it touches, the problem, the solution, a locality/leverage/tests breakdown, and a before/after diagram.

## Install

In the DeepSeek Harness desktop app, open **Settings → Plugins → Install** and enter the repository address or an absolute path to a checkout:

```
github:gotohkiichi/dsh-plugin-improve-codebase-architecture
link:C:/path/to/dsh-plugin-improve-codebase-architecture
```

With the CLI, the same two forms work:

```bash
dsh plugin --profile web add github:gotohkiichi/dsh-plugin-improve-codebase-architecture
dsh plugin --profile web add link:/absolute/path/to/dsh-plugin-improve-codebase-architecture
```

A local path must be absolute. A GitHub install runs a build step the first time, so pnpm asks you to approve it — the error names the exact key to add under `allowBuilds` in the profile's `pnpm-workspace.yaml`; add it and retry. Pin a commit with `github:gotohkiichi/dsh-plugin-improve-codebase-architecture#<sha>` if you want the install to stop moving.

Enable the bundle in **Settings → Plugins**; it is on by default once installed. No configuration.

## Use

```
/improve-codebase-architecture                 # whole repository
/improve-codebase-architecture src/api         # one subtree
/improve-codebase-architecture --no-report     # candidates in the conversation, no HTML
/improve-codebase-architecture off             # stop the review
```

The command runs in two phases.

1. **Exploration.** The agent reads the codebase read-only, applies a deletion test to every suspected shallow module, and writes a self-contained HTML report to `docs/architecture-reviews/architecture-review-<timestamp>.html`. It then asks you, with a single-choice question, which candidate to explore.
2. **Grilling.** Once you pick one, the session enters plan mode and the agent works through constraints, what moves behind the seam, the shape afterwards, which tests survive, and the first slice — then proposes the decision through plan mode's own exit.

Nothing in your codebase is edited in either phase.

## The deletion test

Delete the module. Where does the complexity go?

- It collapses into a smaller, sharper interface → a deepening opportunity. Report it.
- It spreads out to the call sites → the module is earning its place. Leave it alone.

Depth is not measured in lines. A three-line module that hides a retry policy, an ordering constraint, and two error modes is deep. A two-hundred-line module whose interface is the whole implementation is shallow.

## What the report contains

One card per candidate, strongest first:

- the files it touches
- the problem, in terms of interface and leverage
- the solution, in plain language — no signatures, no types
- benefits: locality, leverage, and what happens to the tests
- optionally, a before/after diagram drawn as inline SVG: shallow modules as wide flat boxes, deep modules as narrow tall ones, seams dashed
- a strength badge: `Strong`, `Worth exploring`, or `Speculative`

The document is one file with no scripts, no CDN, no external fonts and no remote images, so it renders offline and survives being attached to a message. It follows your light or dark theme and prints without losing its colours.

## Requirements

The grilling phase turns on DSH's plan mode. Without the `planMode` service the review still runs, but the second phase loses its edit guard and finishes with the decision stated in the conversation instead of through `exit_plan_mode`.

## What it registers

- the `/improve-codebase-architecture` command
- `render_architecture_report`, available only while a review is exploring
- `begin_architecture_deepening`, available only while a review is running
- a session-scoped system prompt section that is empty when no review is running

## Why two phases

The exploration phase is read-only on your code but has to write the report. Plan mode forbids writing files, so it cannot be on during exploration. It goes on exactly when the review turns into a design conversation, which is when its edit guard is actually worth something.

## Notes

- If nothing survives the deletion test, the report says so. An empty review is a real answer.
- `docs/architecture-reviews/` is a normal working-tree directory: commit the reports, or ignore them, as you prefer.
- `scripts/make-icon.py` regenerates `assets/icon-180.png` from the same geometry as `icon.svg`; it is a one-off build tool and not part of the installed plugin.
- Tests: `node test/report.test.mjs && node test/plugin.test.mjs`. No dependencies, nothing to install.

## Licence

MIT. The methodology and vocabulary are adapted from Matt Pocock's `improve-codebase-architecture` skill, also MIT — see [NOTICE](NOTICE).
