# Interview preparation

These answers describe what the code does today. Live AI has had a seven-trip trial, so describe results as early evidence.

## Design

### 1. Why use more than one agent?

The two roles need different information and return different things. The coordinator sees the confirmed trip and picks tools. The itinerary role sees the collected evidence and proposes a schedule. Separate contracts make each reply easier to check and test. I did not create an agent for each tool, because fetching weather needs no judgment. A single agent might work as well. I have not compared them yet.

### 2. What is the difference between an agent and a tool here?

An agent role makes a choice and returns a structured proposal. A tool is ordinary code that returns a fact, such as a forecast or a total. Agents never run tools themselves. They request one, and the application decides whether to run it. Repair is a second task for the itinerary role, not a third agent.

### 3. Why LangGraph?

The flow branches and loops. It can stop for clarification, go back for one repair, or switch to a fallback. LangGraph makes those routes explicit and testable, and its web build runs in the browser. The cost is size: the graph code is about 1,003 kB, or 271 kB compressed. I load it only when someone chooses an agent mode.

### 4. Could plain functions have done this?

Yes. The rule-based planner is written that way and does not need LangGraph. The graph becomes worth it when steps are uncertain and there are several recovery paths. If the project stayed rule-based, I would remove it.

### 5. How does conditional routing work?

After each node, a small function reads the shared state and names the next node. After validation, for example, a passing plan goes to review. A failing plan goes to repair only if no repair has happened, the agent and tool allowances are not used up, and at least one problem is marked as repairable. Everything else goes to the fallback.

### 6. What is in the shared state?

The confirmed trip, selected tools, collected evidence, the current proposal, validation results, the budget, counters and approval. It can be converted to JSON and is checked against a schema at the end of a run. The original input, timers and cancel controls stay outside it.

## Reliability

### 7. How are structured outputs enforced?

Each agent reply enters as unknown data and must match a strict Zod schema. Extra fields fail. The TypeScript types come from the same schemas, so the types and runtime checks cannot drift apart. Groq also constrains the model to a JSON schema while it writes. I keep my own check, because a well-formed reply can still break the rules.

### 8. How do you prevent hallucinated places and prices?

I limit what an agent is able to say. It returns catalog IDs and time slots. Code then confirms that each ID was in the evidence for that city and adds prices from the catalog itself. For the live model, the schema also lists the only IDs it may use. The common live mistake was not an invented place but the same place used twice, which the validator caught.

### 9. How is the budget calculated?

Amounts are integers in minor units, such as cents. Exchange uses `BigInt` with the exact decimal rate and rounds half up once per line. Estimates are ranges, so the result can be within budget, over budget or straddling the limit. A missing price makes the budget incomplete. It is never counted as zero.

### 10. What stops an agent from misusing tools?

The tool names form a fixed list. Code checks each argument against the confirmed trip, so an agent cannot ask for another city's weather. The whole plan is checked before anything runs. A run is limited to six tool executions, and the plan must leave one for the budget. There is no tool that accepts a link.

### 11. Why allow only one repair?

Repeated repair can loop, cost money and still fail. One attempt handles simple mistakes. After that, a rule-based draft built from the same evidence is more dependable. It has to pass the same validator.

### 12. What happens when things fail?

It depends on the failure. Missing weather becomes a visible gap. A missing exchange rate makes the budget incomplete. A malformed agent reply goes to repair or fallback. After 60 seconds the run stops with a clear reason. If browser storage fails, the plan stays open and can still be exported. A failed regeneration keeps the previous plan.

### 13. How do you handle cancelled or overlapping runs?

Each run has its own abort controller and ID. A new run cancels the old one, and a late result is ignored because its ID no longer matches. A browser test cancels during a weather request and confirms that the result is discarded.

### 14. What does human approval add?

The checks prove that a plan follows the rules. They cannot tell whether someone wants it. Approval applies to one run and one revision number, so an edit cancels it. An imported plan loses its approval. This protects against mistakes, not against a user who edits their own browser data.

### 15. Why IndexedDB?

The project has no visitor accounts. IndexedDB offers transactions and enough space, and the data stays on the device. Saved revisions are never overwritten. Each record is checked again when opened, because the catalog may have changed. The downside is that data does not sync and can be cleared.

## Evaluation

### 16. How did you evaluate it?

I wrote 60 synthetic scenarios, with 40 for development and 20 held out, and ran each through both modes with fixed external data. Each scenario declares its expected outcome in advance. All 32 feasible trips completed in both modes, and all 64 accepted plans passed the hard rules. The other scenarios check that the planner refuses, asks or returns a partial plan when it should.

### 17. Isn't 100% suspicious?

It would be for a model. This is deterministic code tested against rules it was built to follow, and the simulated agents reuse the same scheduler. The number means there were no regressions or rule violations. It also hides a gap: none of those feasible trips includes admission prices. When I tested that directly, only 8 of 360 trips could be approved.

### 18. What adversarial cases did you test?

Malformed replies, invented places, weather and exchange rates, altered source records, unsupported tools, arbitrary links, too many tool calls, instruction-like text in the catalog, and tampered or oversized import files. At least 21 tests cover these. They use fixtures, so they test the application's defenses and not a model's resistance to prompt injection.

### 19. How do you observe a run?

Each step records its start, finish, duration, result and error type. The visitor sees this as a timeline, and the last 20 summaries stay in the browser. Trip details and prompts are left out. There is no central monitoring, so I would not see a visitor's problem unless they told me.

## Delivery and trade-offs

### 20. How is it deployed?

GitHub Actions runs linting, formatting, types, tests, the evaluation, the build and browser tests on every push. Publishing is a manual run on the main branch. It uploads only the built files and a marker with the commit ID, so I can confirm which revision is live. The current source builds the same files the site serves.

### 21. How did you keep the cost at zero?

GitHub Pages and Actions are free for public repositories, and the weather and exchange-rate services need no key. Live AI uses the free plans of Groq and Supabase, with my own limit of 60 calls a day set below Groq's limit of 100. The rule-based mode works without any of them. The trade-off is that busy periods can be refused and nothing has a service guarantee.

### 22. Is this really an AI project?

Yes. Two agent roles run on GPT-OSS 20B, choose tools and propose the schedule. I also kept a simulated mode, because it can show a bad draft, a failed repair and the fallback on demand. It is labeled in the app and the documentation.

### 23. What did you learn from connecting a real model?

The first version broke rules I had never told it, such as treating the Acropolis and a monument inside it as one visit. It also repeated places on a seven-day trip. Adding rules helped, but more reasoning used up the free rate limit. The best change was to give the model less to do: it picks the place and time window, and code sets the exact times. The model then planned six of seven trips, up from four.

### 24. What would you do differently?

I would connect a real model much earlier. Its actual mistakes were not the ones my fixtures simulated. I would also collect admission prices sooner, because they decide whether a full budget can be approved, and test a few plans with real people.

### 25. How is the model kept safe and affordable?

The key lives only in a Supabase function. The function accepts IDs, dates and numbers, never free text, and looks up place names itself, so it cannot be used as a general chatbot. Before each call it reserves an attempt in Postgres under a row lock, so concurrent requests cannot exceed the limit. One database setting turns AI off. The origin check is only a courtesy, since a script can fake it. The limit is the real protection.
