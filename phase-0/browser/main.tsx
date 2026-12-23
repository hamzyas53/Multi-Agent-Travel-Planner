import { useState } from "react";
import { createRoot } from "react-dom/client";
import { resumeCheckpoint, saveCheckpoint } from "./graph";

function Spike() {
  const [output, show] = useState("");
  const key = "phase-0-trip-state";

  async function save(scenario: Parameters<typeof saveCheckpoint>[0]) {
    const serialized = await saveCheckpoint(scenario);
    sessionStorage.setItem(key, serialized);
    show(serialized);
  }

  async function resume() {
    const serialized = sessionStorage.getItem(key);
    if (!serialized) throw new Error("Save a checkpoint first");
    show(JSON.stringify(await resumeCheckpoint(serialized)));
  }

  function run(operation: () => Promise<void>) {
    void operation().catch((error: unknown) => show(String(error)));
  }

  return (
    <main>
      <h1>Travel planner browser spike</h1>
      <p>All agent responses and attraction records on this page are simulated.</p>
      <button onClick={() => run(() => save("valid"))}>Save valid checkpoint</button>{" "}
      <button onClick={() => run(() => save("repair"))}>Save repair checkpoint</button>{" "}
      <button onClick={() => run(() => save("fallback"))}>Save fallback checkpoint</button>{" "}
      <button onClick={() => run(resume)}>Restore and finish</button>
      <pre aria-live="polite" id="result">{output}</pre>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<Spike />);
