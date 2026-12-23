# Portfolio summary

Ready-to-use text. Every number comes from the [evaluation report](evaluation-report.md). Describe the live results as a seven-trip trial, never as a success rate.

## Title

Multi-Agent Travel Planner

## One-line description

A trip planner where AI agents propose plans in a LangGraph workflow, code verifies them, and a person approves them.

## Technical summary

React and strict TypeScript app with a LangGraph workflow that routes two LLM agent roles through checked tools, validation, one repair and a rule-based fallback. A Supabase function calls GPT-OSS 20B on Groq behind a shared usage limit. Zod checks every boundary, and budgets use exact integer arithmetic.

## Resume bullets

- Built and deployed a trip planner in React, TypeScript and LangGraph in which two LLM agent roles choose tools and propose schedules, with conditional routing, one bounded repair, a rule-based fallback and human approval.
- Designed a validation layer that checks each proposed plan against sourced evidence and an exact integer budget. In a seven-trip live trial every final plan passed, and the model planned six of them. The other used the fallback.
- Secured the model behind a Supabase function with strict schemas, a concurrency-safe usage limit and an off switch, backed by 209 automated tests, 12 Chrome workflows and automated deployment, at zero cost.

## GitHub repository description

> City trip planner with LLM agents in LangGraph: checked tools, exact budgets, bounded repair, rule-based fallback and human approval. React, TypeScript, Supabase, Groq.

Suggested topics: `langgraph`, `typescript`, `react`, `zod`, `human-in-the-loop`, `indexeddb`, `github-pages`

## Website description

Plan a short trip to one of six cities and see how each decision was made. AI agents choose tools and propose a schedule from real places. Code checks every place, time and total, and nothing is saved until you approve it. A rule-based mode works without AI.

## Skills demonstrated

- **Agent orchestration:** LangGraph state graphs, conditional routing, bounded repair, fallback, cancellation and deadlines
- **Reliability:** structured outputs, schema validation, tool allowlists, grounding in evidence, human approval
- **Frontend:** React, strict TypeScript, IndexedDB, responsive forms
- **Evaluation:** scenario design, metrics with denominators, adversarial tests, versioned prompts with measured results
- **Backend:** Supabase Edge Functions, Postgres locking and permissions, secret handling, rate limits
- **Delivery:** Vitest, Playwright, GitHub Actions, GitHub Pages, dependency and secret checks

Do not claim a model success rate, production traffic or large-scale LLM operations.

## 60-second explanation

"I built a travel planner to work on a problem I find interesting: how do you let AI agents propose things without trusting them?

You pick a city, dates and a budget. A LangGraph workflow moves through a coordinator that chooses tools and an itinerary agent that proposes a schedule. Both run on an open model hosted by Groq. Then ordinary code takes over. It checks that every place exists in the evidence, that the times work, and that the budget adds up to the cent. If a draft fails, it gets one repair. After that a rule-based planner steps in. Nothing is saved until a person approves that exact version.

In a small live trial of seven trips, all seven ended with a valid plan, and the model planned six. The seventh hit a free-tier rate limit and used the fallback, which is what that design is for. It is live on GitHub Pages at no cost, with 209 tests behind it."

## Three-minute explanation

"The project started from a weakness in travel chatbots. They write convincing plans, but they can invent a museum, get a total wrong, or quote weather for a date no forecast covers.

So I split the work. Agents handle judgment, such as which tools to use and how to arrange a day. Code handles anything with a right answer, such as dates, money, identity and limits. There are two agent roles. The coordinator chooses tools. The itinerary role proposes place IDs and time slots, and also handles the repair. An agent can't state a price or a link, because the schema rejects it.

LangGraph connects these steps. I chose it because the path is not a straight line. Unclear input goes to a clarification. A bad tool plan goes to the fallback. A draft with a fixable problem gets one repair. Each run has hard limits: three agent calls, six tool executions, one repair and sixty seconds.

The most important part is the validator. The rule-based planner, the agent workflow, manual edits, imports and reopened plans all pass through it. Budgets use whole minor units and round once per line. If a price is unknown, the budget is incomplete and approval is blocked. That is strict, and it has a visible cost. Only seven of my 156 places have a sourced price, so many plans with admissions included can't be approved. I kept the rule and documented the gap.

For evaluation I wrote 60 synthetic scenarios to test the software offline, then ran seven trips on the live model. The first prompts repeated places and left gaps. I added the missing rules, but more reasoning used up the free rate limit. The version that worked let the model pick a place and a time window, while code worked out the exact times. All seven trips ended with a valid plan, and the model planned six.

I'm careful with that result. I tuned the prompts on some of those trips, so it is not a success rate. The next step is a new held-out set that compares the agents with my rule-based planner. If the agents don't make plans people prefer, the simpler planner should win."
