# Plug in your research harness

A research-shaped run (a deep-research agent, a long report, a "read twenty sources, then answer" job) is three
things the chat already draws (`chat.researchRuns` in `config/capabilities.ts`). There is no Research tab: the run
lives in its conversation.

| Harness event                   | What your backend writes                                     | What the user sees                 |
| ------------------------------- | ------------------------------------------------------------ | ---------------------------------- |
| The plan is ready               | an approval request with a `plan` preview (`createApproval`) | `PlanApprovalCard` in the reply    |
| A step starts, a source is read | a `research_progress` part, re-sent whole (`message.part`)   | `SourcesProgressCard` with Stop    |
| The answer                      | `text` with numbered markers ("[1]") and `citation` parts    | the answer with its sources        |
| Rejected, or stopped            | the run ends; a short text reply (the reject's comment)      | the plan card's outcome, the reply |

The mock plays the whole flow: open the "Research · EU cloud pricing" conversation (`RESEARCH_RUN` in
`src/mocks/approvals.mock.ts`; `src/api/worker/mock/approvals.ts` plays it), approve or reject the plan, and watch
the progress card and the cited answer arrive.

## Steps

1. **The plan.** When the harness has planned, file it before it reads anything: `createApproval` with
   `tool: 'research.run'` (your name), `preview: { kind: 'plan', data: { steps, questions, estimate } }` (the
   `plan` member of `ApprovalPreviewDataMap`), `args: { steps }`, the `conversationId` and `messageId` of the reply
   that carries it, and the `run` (`ApprovalRun`: its id and title). Keep the `executionToken` it answers.
   The reply carries the request as an `approval_request` part, so the plan card shows in the conversation and in
   the approvals center.
2. **Wait for the decision.** Listen for `resource.changed` `approval:<id>` (or poll `getApproval`). Approved: the
   steps to run are the decision's `editedArgs.steps` when the person changed them, and the answers to the
   harness's questions are `payload.answers`. Claim them with `claimApprovalExecution` (your token and the hash of
   the steps you will run, `argsHash`), so the run does exactly what was approved. Rejected: stop, and answer with a short text
   reply; the decision's `comment` says why. A trust policy at `autonomous` for your harness skips the plan card:
   `evaluateTrustPolicy` answers `execute` and you start at once.
3. **Progress.** Stream the reply (`message.part` events) with one `research_progress` part (`ResearchProgressPart`
   in `src/api/contract/research-parts.ts`): its `runId`, `title`, the `step` it is on in words, `status`
   (`running`), and `sources` with each one's `status` (`queued`, `reading`, `read`, `skipped`), plus
   `sourcesPlanned` when known. Re-send the whole part, same `id`, whenever it changes; the card updates in place
   and announces the count politely. Stop (the card's button) cancels the reply (`cancelMessage`): end the run and
   send the part once more with `status: 'cancelled'`.
4. **The answer.** Finish with `status: 'done'`, then the answer's `text` with numbered markers ("[1]", "[2]") in
   source order, and one `citation` part per source (`title`, `url`, optional `snippet`). Report the execution with
   `completeApprovalExecution` (`done` or `failed`). The chat lists the sources under the answer; with
   `documents.citations` on, a reply copied into a document keeps them as footnote citations
   (`citationsToMarkdown` in `packages/ui/src/RichText/format/citations.ts`), and exports end with a Sources list.
5. **Failures.** A run that fails sends the part with `status: 'failed'` and a text reply saying what happened;
   `completeApprovalExecution` with `failed` records it on the approval.

## Tests to add

- A contract test against your backend: `pnpm check:backend --area approvals`.
  See [connect an approvals backend](connect-an-approvals-backend.md). <!-- feature: approvals -->
- In the app, `tests/unit/features/approvals/api.test.ts` shows the mock's research run end to end (approve, then <!-- feature: approvals -->
  the progress part and the cited answer; reject, then the text reply). Copy its shape for your harness's mock. <!-- feature: approvals -->

**Done when:** approving the plan in the chat starts your run, the progress card moves, the answer arrives with its
sources, and `pnpm verify` is green.
