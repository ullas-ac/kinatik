# Per-Flow Token Analytics

Click **Analytics** inside Studio (or the chart button on any workflow row in **Flows**) to inspect pure token metrics scoped strictly to that individual workflow.

![Kinatik Per-Flow Token Analytics](/screenshots/05-flow-analytics.png)

---

## What Analytics Tracks

- **Run Selector & Comparison Bar**: Compare `All Runs` rollups against any individual run (`#N · run_...`) so you can isolate why a specific execution consumed extra tokens.
- **Run-to-Run Token Variance**: Visual stacked chart across recent runs breaking down **Input**, **Output**, **Cached**, and **Reasoning** token totals.
- **Token Composition Ledger**:
  - **Input Tokens**
  - **Output Tokens**
  - **Cached Tokens**: Parsed automatically from OpenAI `prompt_tokens_details.cached_tokens`, Anthropic `cache_read_input_tokens`, and Gemini `cachedContentTokenCount`.
  - **Reasoning Tokens**: Parsed from OpenAI/OpenRouter `completion_tokens_details.reasoning_tokens` and Gemini `thoughtsTokenCount`.
  - **Final Total**
- **Block & Agent Breakdown**:
  - Shows average latency, **LLM Turns** (multi-turn tool round-trips), **Tool Calls**, exact invoked **`toolNames`**, bound **MCP tool schema count**, token split, and run share percentage.
  - Designed for iterative optimization: run once, inspect `toolNames` actually invoked by an Agent, then uncheck unused MCP tools in **Inspector → Tools** and compare the next run's input tokens directly in the comparison ledger.
- **Usage by Model & Trigger Channels**: Compare token consumption across provider models and execution sources (`Studio`, `Slack`, `WhatsApp`, `Teams`, `Email`, `Schedule`, `Local API`).
