# Visual Studio, Nodes & 8-Port System

The Studio workspace provides a spatial canvas powered by `@xyflow/react` with real-time execution animation, automatic connection validation, contextual block inspection, and SSE terminal logs.

![Kinatik Studio Canvas](/screenshots/03-studio-feedback-loop.png)

---

## Canvas Controls & Toolbar

- **Blocks Rail** (`Blocks`): Collapsible left micro-tab drawer (`MCP`, `Agents`, `Skills`, `Rules`, `Prompts`, `Attach`, `Triggers`, `Output`). Drag any item onto the canvas or click to drop it cleanly.
- **Prompts Quick-Drop**: Drag or click **Empty Prompt** in the `Prompts` tab (or click `+ → Prompt` on an Agent) to edit prompt text inline inside the card directly on the worksheet.
- **Snap-to-Grid & Layout**: Dragging snaps cleanly to a `12×12` grid (`onNodeDragStop` persists coordinates); **Tidy** auto-arranges nodes into left-to-right architectural lanes; **Fit** frames the workflow; **Maximize** toggles fullscreen canvas (`Esc` exits).
- **Execution Modes**:
  - **Run One-Shot** / **Run Flow**: Executes the entire graph from root/trigger nodes (`Live AI` vs `Dry Run` toggle in bottom-right canvas controls).
  - **Step**: Executes a single node and pauses (`Paused (k/N)`) so you can inspect intermediate context before advancing (`POST /api/runs/:runId/step`).
  - **From Block**: Select any node and click **Play** on its floating toolbar to start execution from that node onward (`mode: 'from_block'`).
  - **Stop**: Immediately cancels active LLM HTTP requests, running shell commands, and MCP sessions via `AbortController` (`POST /api/runs/:runId/stop`).

---

## Block Kinds & Strict 8-Port Graph Rules

Every block enforces a hard cap of **`MAX_NODE_PORTS = 8`** across both UI (`isValidConnection`) and server (`validateFlowGraph`):

| Block Kind | Shape | Ports | Wiring Rules |
| :--- | :--- | :--- | :--- |
| **Input Trigger** | Circle | `in` (left), `out` (right) | Connects downstream to `Agent`, `MCP`, or `Output Trigger` |
| **Agent** | Circle | `in`, `out`, `att_1`..`att_6`, unified `feedback` | Receives forward inputs on `in`, context/MCPs on `att_*`, connects downstream via `out`, and sends/receives conditional revisions via `feedback` |
| **MCP** | Circle | `in`, `out`, `att_1`..`att_6` | Connects to `Agent` or `Output Trigger`, and accepts attached Prompts/Rules/Attachments |
| **Prompt / Rule / Skill / Attachment** | Card | `att_out` (1 bottom port) | Fans out to one or more `Agent` or `MCP` blocks; cannot interconnect with other context cards |
| **Output Trigger** | Circle | `in` (left only) | Terminal delivery node (`Studio Logs`, `API Webhook`, `WhatsApp`, `Slack`, `Teams`, `Email`) |

### Automatic Direction Normalization
If you drag backwards (e.g., from an `Agent`'s `in` handle to a `Trigger`'s `out` handle, or from `att_*` to a Prompt's `att_out`), `normalizeHandleConnection()` automatically flips source and target so wires always follow valid data-flow direction. Reconnecting forward links between Agents stays cleanly routed into `in`.

---

## Prebuilt Specialized Agents

`ensurePrebuiltAgents()` seeds 13 specialized Agents into **Blocks → Agents** and **Library → Agents**:

- **Core**: `Router Agent`, `Composer Agent`, `Verifier Agent`
- **Engineering & Design**: `Code Agent`, `Tester Agent`, `Designer Agent`, `Code Reviewer Agent`, `Architect Agent`, `DevOps Agent`, `Security Auditor Agent`
- **Analysis & Content**: `Researcher Agent`, `Data Analyst Agent`, `Docs & Copy Agent`

---

## Multi-Agent Fan-In Execution

When multiple upstream Agents wire into a single downstream Agent:

1. `computeExecutionOrder()` waits until **all** upstream branches complete before launching the merge Agent.
2. Each upstream Agent's output is injected into the downstream prompt clearly labeled:
   ```text
   [FROM CODE AGENT]: ...
   [FROM SECURITY AUDITOR AGENT]: ...
   ```
3. This preserves clear attribution across parallel branches feeding into a synthesis or approval step.
