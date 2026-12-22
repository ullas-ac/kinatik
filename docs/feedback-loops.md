# Agent Feedback Loops

Feedback Loops let a downstream verification, testing, or review Agent send work back to an earlier Agent when requirements are not met, instead of passing flawed output downstream.

![Selected Feedback Loop Controls](/screenshots/03-studio-feedback-loop.png)

---

## Graph Invariants & Wiring

Feedback edges (`edgeKind: 'feedback'`) are strictly validated on both the canvas and the backend (`validateFeedbackConnection()`):

1. **Agent-to-Agent Only**: Both endpoints must have `kind === 'agent'`. Prompt, Rule, Skill, Attachment, MCP, and Trigger blocks cannot send or receive feedback.
2. **Forward Path Prerequisite**: A directed forward path (`hasForwardPath`) must already exist from the **target** Agent to the **source** Agent before a feedback wire can connect from source back to target.
3. **Multi-Agent Support**: Each Agent exposes a unified rose **`feedback`** port (and a **Rotate** button on its floating toolbar) capable of connecting feedback back to multiple upstream Agents, within `MAX_NODE_PORTS = 8`.
4. **Cascade Pruning**: Deleting a forward edge or intermediate node that breaks the underlying forward path automatically removes any orphaned Feedback edges that depended on it.

---

## Runtime Execution Protocol

When an Agent with one or more outgoing Feedback connections finishes generating its response:

1. **Normal Approval**: If the response does **not** request revision, execution proceeds downstream to the next topological step.
2. **Triggering Feedback**: If the Agent detects missing requirements, failing checks, or rule violations, it emits:
   - `[FEEDBACK_NEEDED]` — routes back to the configured upstream Feedback target Agent (and re-runs intermediate nodes back to the reviewer), or
   - `[FEEDBACK_NEEDED: <Agent Name>]` — when wired to multiple upstream Agents, targets that specific upstream Agent by name.
3. **Context Injection**: The upstream Agent receives its previous instructions alongside the reviewer's critique and reworks the output.

---

## Bounding Execution (Loop & Turn Caps)

To prevent runaway cycles:

- **Per-Edge Feedback Budget (`1x` – `10x`, default `1x`)**:
  - Click any Feedback wire on the canvas to display the elevated **`− Nx +`** stepper and **`Disconnect`** pill directly above nodes and edges, or adjust **Max Feedback Loops** in **Inspector → Config**.
  - Once an edge reaches its maximum loop count, Kinatik suppresses further feedback jumps on that edge and advances downstream cleanly.
- **Per-Agent AI Tool Turns (`1` – `16`)**:
  - Configure **Max AI Tool Turns** in **Inspector → Config** to bound internal LLM↔tool call loops inside each individual Agent step.
