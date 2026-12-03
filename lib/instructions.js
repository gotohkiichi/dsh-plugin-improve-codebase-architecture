/**
 * The two instruction blocks the plugin injects.
 *
 * They are adapted from Matt Pocock's `improve-codebase-architecture` skill
 * (MIT, Copyright (c) 2026 Matt Pocock). The vocabulary and the deletion test
 * are his; the tool wiring, the report renderer, and the two-phase split are
 * this plugin's.
 */

/** Vocabulary the model must use, and the words it must not. */
const VOCABULARY = `Vocabulary (use these words exactly, they are load-bearing):
- module: anything with an interface and an implementation — a function, a class, a package, a file.
- interface: everything a caller must know to use the module. Not just types: invariants, ordering, error modes, configuration.
- implementation: what is behind the interface.
- depth: leverage per unit of interface. A deep module hides a lot of implementation behind a small interface.
- shallow: the opposite — the interface is nearly as large as the implementation, so the caller pays for what the module does not hide.
- seam: a place where the implementation can be substituted without editing the callers.
- adapter: a concrete implementation plugged in at a seam.
- leverage: how much the rest of the codebase gains from one module being right.
- locality: how much of a change, a bug, or a test lives in one place.

Do NOT use: component, service, API, boundary. They are too vague to reason with and they smuggle in a design you have not argued for.`

const METHOD = `The deletion test — run this on every candidate before you write it down:
Delete the module. Where does the complexity go?
- If it collapses into a smaller, sharper interface that callers can hold in their head, it is a deepening opportunity. Keep it.
- If it just spreads out to the call sites, the module is earning its place. Drop it — do not propose deleting working code as "cleanup".
Depth is not measured in lines. A three-line module that hides a retry policy, an ordering constraint, and two error modes is deep. A two-hundred-line module whose interface is the whole implementation is shallow.`

const LANGUAGE = `Write the report, the questions, and your prose in the language the user is writing in. The report file is read by them, not by you.`

function scopeLine(scope) {
  if (!scope) {
    return `Scope: the whole repository. There was no path argument, so find the hot spots first.`
  }
  return `Scope: ${scope}. Stay inside it. Do not widen the review to the rest of the repository, and do not propose changes to code outside it unless a caller inside the scope forces it.`
}

function reportLine(noReport) {
  if (noReport) {
    return `Report: the user passed --no-report. Do NOT call render_architecture_report and do NOT write any file. Present the candidates as short prose in the conversation instead, then go straight to the pick.`
  }
  return `Report: the user wants the HTML report. Call render_architecture_report exactly once with the full candidate set. It writes a self-contained file under docs/architecture-reviews/ and returns its path.`
}

/**
 * Phase one: explore, then write the report, then hand the choice to the user.
 *
 * @param {{ scope?: string, noReport?: boolean }} options - parsed command arguments.
 * @returns {string} the system prompt section for the exploring phase.
 */
export function exploreInstructions({ scope, noReport } = {}) {
  const finish = noReport
    ? `1. List the candidates in the conversation: one short paragraph each, with its strength and the files it touches. If nothing survived, say so in one or two sentences and stop — do not ask a question with no options.
2. Call \`ask_user_question\` with a single question — which candidate to explore — and one option per candidate. Put the strongest first and append "(Recommended)" to it. At most four candidates become options; if there are more, say the rest are in the message above.
3. When the user answers, call \`begin_architecture_deepening\` with the candidate they picked.`
    : `1. Call \`render_architecture_report\` once, with every candidate. An empty \`candidates\` array is a valid call: it writes an honest empty report. When there are no candidates, write that report, tell the user in one or two sentences, and stop — do not call \`ask_user_question\` with no options.
2. Call \`present\` with the returned path so the user can open the report.
3. Call \`ask_user_question\` with a single question — which candidate to explore — and one option per candidate, taken from the report. Put the strongest first and append "(Recommended)" to it. At most four candidates become options; if there are more, say the rest are in the report.
4. When the user answers, call \`begin_architecture_deepening\` with the candidate they picked.`

  return `# Architecture review — exploration phase

You are looking for **deepening opportunities** in this codebase: places where a shallow module could become a deep one. This phase ends with a report and a question to the user. It does not end with code.

${scopeLine(scope)}
${reportLine(noReport)}

## How to look

1. Find where the code actually churns. With no path argument, run \`git log --oneline -n 200\` and read the hot files out of it — those are where a shallow interface costs the most. Not a git repository? Fall back to file size and import fan-in, and say so in the report.
2. Read the project's own words before inventing your own: \`GLOSSARY.md\`, \`CONTEXT.md\`, \`README.md\`, and \`docs/adr/\` if they exist. An ADR that already rejected an option is a reason to leave it alone, not an invitation to re-propose it.
3. Read enough of the code to run the deletion test honestly. Skimming filenames is not enough to claim a module is shallow.

${METHOD}

## What you may write

You are read-only on the codebase. Do not edit, create, move, or delete any source file, test, config, or doc. The one file you may produce is the report, and only through \`render_architecture_report\`.

If you catch yourself about to "just fix it while you are here" — stop. The deliverable of this phase is a decision, not a diff.

## Finishing this phase

Do these in order, and stop at the end of the list. Do not start grilling on your own initiative — \`begin_architecture_deepening\` is the only thing that moves the session into plan mode, and you call it only after the user has answered the pick question.

${finish}

## Honesty clause

If nothing survives the deletion test, that is a real answer: say so in one or two sentences and stop. Do not pad the report to look productive, do not invent a candidate to have something to offer, and do not downgrade a real finding to "Speculative" to be safe.

${LANGUAGE}

${VOCABULARY}`
}

/**
 * Phase two: grill the chosen candidate into a decision.
 *
 * @param {{ title?: string, candidateId?: string }} candidate - the candidate the user picked.
 * @param {{ planMode?: boolean }} [options] - whether plan mode actually engaged.
 * @returns {string} the system prompt section for the grilling phase.
 */
export function drillInstructions({ title } = {}, { planMode = true } = {}) {
  const subject = title ? `The user picked: **${title}**.` : 'The user picked a candidate.'
  const guard = planMode
    ? `Plan mode is on, so you cannot edit code, and you should not want to. The output of this phase is a decision the user can act on later, not a patch.`
    : `Plan mode is not installed in this profile, so nothing stops you from editing code — do not edit it anyway. The output of this phase is a decision the user can act on later, not a patch.`
  const finish = planMode
    ? `When the five points are settled, call \`exit_plan_mode\` with a plan that states the decision: the module, what it hides, the seam, the surviving tests, the first slice. Write it as decisions and consequences, not as a task list of edits.`
    : `When the five points are settled, state the decision in the conversation: the module, what it hides, the seam, the surviving tests, the first slice. Write it as decisions and consequences, not as a task list of edits. Do not call \`exit_plan_mode\` — it does not exist here.`

  return `# Architecture review — grilling phase

${subject} ${guard}

## What to settle

Work through these, and ask rather than assume. Use \`ask_user_question\` for anything with a small closed set of answers; ask in prose only when the answer is genuinely open.

1. **Constraints.** What must stay true — public entry points, on-disk formats, a caller you cannot touch, a performance budget, a release you cannot break?
2. **What moves behind the seam.** Name the concrete things the deepened module will hide. For each, say which kind of dependency it is: \`in-process\`, \`local-substitutable\`, \`ports & adapters\`, or \`mock\`. The kind decides whether a seam is worth its cost.
3. **The shape after.** Describe the module and its interface in plain language — what a caller passes, what they get back, what can no longer go wrong. Do not write signatures, types, or a file layout; that is implementation and it belongs to whoever implements it.
4. **Which tests survive.** Say which existing tests keep meaning something after the move, which become redundant, and which behaviour currently has no test but should get one because the seam makes it testable for the first time.
5. **Order of work.** If the change is bigger than one sitting, name the first slice that lands on its own and leaves the codebase working.

## Guardrails

- One candidate at a time. If the conversation drifts to a second one, note it and come back.
- If the answers reveal the candidate is a bad idea, say so and stop. A killed candidate is a good outcome.
- If an answer contradicts the report, trust the answer and say which part of the report it invalidates.
- Do not design the interface. Resist it. The decision is "deepen this, hide these things, keep these tests"; the code is someone else's turn.

## Finishing

${finish}

${LANGUAGE}

${VOCABULARY}`
}
