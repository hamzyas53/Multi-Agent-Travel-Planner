import { useEffect, useRef, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import {
  applyConstraints,
  approveReview,
  editActivity,
  regenerateDay,
  reviewRun,
  type Review,
} from "../planner/revision";
import {
  executionDeadlineMs,
  maxHistoryRuns,
  type MonitoringRecord,
  type RunEvent,
  type AgentRunState,
  type TripState,
} from "../schemas/run";
import { errorMessage } from "../schemas/errors";
import { interruptedRun, summarizeHistory } from "../planner/monitoring";
import { getCity } from "../tools/catalog";
import { importItinerary, itineraryDocument } from "../storage/exchange";
import {
  addRunSummary,
  clearRunHistory,
  deleteLocal,
  listLocal,
  saveApproved,
  saveCheckpoint,
  savedKey,
} from "../storage/local";
import { TripForm, type Mode, type Scenario } from "./TripForm";
import {
  parseTripFields,
  tripFields,
  tripPresets,
  type FieldErrors,
} from "./trip-form";
import {
  BudgetPanel,
  eventLabel,
  Itinerary,
  longDate,
  modeLabel,
  Timeline,
  ValidationNotes,
} from "./PlanDetails";
import { createWorkflow } from "./workflow";
import "./style.css";

const storageFailure =
  "Local storage is unavailable or the operation could not finish. Your current plan is still here. Use Export JSON to keep a copy.";
type Local = Awaited<ReturnType<typeof listLocal>>;

function downloadJson(data: unknown, name: string) {
  const file = new Blob([JSON.stringify(data, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function App() {
  const [workflow] = useState(createWorkflow);
  const active = useRef<AbortController>(null);
  const recordCancellation = useRef<() => void>(undefined);
  const pendingHistory = useRef(Promise.resolve());
  const storageLock = useRef(false);
  const agentReview = useRef<{ review: Review; state: AgentRunState }>(
    undefined,
  );
  const importInput = useRef<HTMLInputElement>(null);
  const [fields, setFields] = useState(() =>
    structuredClone(tripPresets.paris),
  );
  const [errors, setErrors] = useState<FieldErrors>({});
  const [mode, setMode] = useState<Mode>("guest");
  const [scenario, setScenario] = useState<Scenario>("standard");
  const [publicData, setPublicData] = useState(false);
  const [busy, setBusy] = useState<Mode>();
  const [review, setReview] = useState<Review>();
  const [partial, setPartial] = useState<TripState | AgentRunState>();
  const [runMode, setRunMode] = useState<Mode>("guest");
  const [events, setEvents] = useState<RunEvent[]>([]);
  const [message, setMessage] = useState("");
  const [clarifying, setClarifying] = useState(false);
  const [runError, setRunError] = useState("");
  const [local, setLocal] = useState<Local>();
  const [storageBusy, setStorageBusy] = useState(false);
  const [storageError, setStorageError] = useState("");
  const [importError, setImportError] = useState("");
  const disabled = Boolean(busy || storageBusy);

  useEffect(() => {
    let mounted = true;
    void listLocal().then(
      (result) => {
        if (mounted) setLocal(result);
      },
      () => {
        if (mounted) setStorageError(storageFailure);
      },
    );
    return () => {
      mounted = false;
      active.current?.abort();
    };
  }, []);

  function validatedForm() {
    const parsed = parseTripFields(fields);
    if ("errors" in parsed) {
      setErrors(parsed.errors);
      requestAnimationFrame(() =>
        document
          .querySelector<HTMLElement>(
            "#setup input[aria-invalid=true], #setup select[aria-invalid=true], #setup fieldset[aria-invalid=true] input, #setup [role=alert]",
          )
          ?.focus(),
      );
      return;
    }
    setErrors({});
    return parsed;
  }

  function acceptDraft(next: Review, text: string) {
    setReview(next);
    setPartial(undefined);
    setRunError("");
    setMessage(text);
  }

  function focusWorkspace() {
    requestAnimationFrame(() => document.getElementById("workspace")?.focus());
  }

  function persistSummary(summary: MonitoringRecord) {
    pendingHistory.current = pendingHistory.current.then(async () => {
      try {
        await addRunSummary(summary);
        setLocal(
          (previous) =>
            previous && {
              ...previous,
              history: [
                summary,
                ...previous.history.filter(
                  ({ runId }) => runId !== summary.runId,
                ),
              ].slice(0, maxHistoryRuns),
            },
        );
      } catch {
        setStorageError(storageFailure);
      }
    });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (active.current || storageLock.current) return;
    const parsed = validatedForm();
    if (!parsed) return;

    const controller = new AbortController();
    const deadline = AbortSignal.timeout(executionDeadlineMs);
    const signal = AbortSignal.any([controller.signal, deadline]);
    const startedAt = new Date().toISOString();
    const start = performance.now();
    const observed: RunEvent[] = [];
    const recordInterruption = (
      reason: "cancelled" | "timeout" | "unavailable_data",
    ) =>
      persistSummary(
        interruptedRun(
          mode,
          startedAt,
          Math.round(performance.now() - start),
          observed,
          reason,
        ),
      );
    active.current = controller;
    recordCancellation.current = () => recordInterruption("cancelled");
    const current = () =>
      active.current === controller && !controller.signal.aborted;
    setBusy(mode);
    setEvents([]);
    setRunMode(mode);
    setMessage("");
    setClarifying(false);
    setRunError("");
    setPartial(undefined);
    agentReview.current = undefined;
    try {
      const result = await workflow.run(
        parsed.request,
        mode,
        scenario,
        publicData,
        signal,
        (entry) => {
          if (current()) {
            observed.push(entry);
            setEvents((previous) => [...previous, entry]);
          }
        },
      );
      if (!current()) return;
      signal.throwIfAborted();
      setEvents(result.events);
      const state = "state" in result ? result.state : undefined;
      const next = state && reviewRun(state, review?.revision);
      if ("clarification" in result && result.clarification) {
        const labels = {
          cityId: "destination",
          dates: "trip dates",
          partySize: "party size",
          preferences: "preferences",
          budget: "budget",
        };
        setMessage(
          `${result.clarification.question} Please review ${result.clarification.fields.map((field) => labels[field]).join(", ")}.`,
        );
        setClarifying(mode === "simulated");
      } else if (next && (!review || next.complete)) {
        const fallback =
          state && "fallbackReason" in state && state.fallbackReason
            ? "Rule-based fallback used. "
            : "";
        acceptDraft(
          next,
          fallback +
            (next.complete
              ? "Itinerary ready for review."
              : "Partial draft ready for review."),
        );
        focusWorkspace();
        if (
          state &&
          state.mode !== "guest" &&
          "status" in state &&
          state.status === "awaiting_review"
        )
          agentReview.current = { review: next, state };
      } else if (review) {
        setRunError(
          "Regeneration could not produce a complete itinerary. Your previous revision is still open.",
        );
        setPartial(state);
      } else if (state?.failure) {
        setRunError(
          mode === "live" &&
            state.failure.error.code === "unavailable_inference"
            ? "Live AI is unavailable or its daily limit was reached. Choose Rule-based planning to continue."
            : errorMessage(state.failure.error.code),
        );
      } else {
        setPartial(state);
        setRunError(
          "The workflow could not produce a usable itinerary. Try rule-based planning or adjust the trip constraints.",
        );
      }
      persistSummary(result.summary);
    } catch (error) {
      if (current()) {
        const timedOut =
          deadline.aborted ||
          (error instanceof DOMException && error.name === "TimeoutError");
        recordInterruption(timedOut ? "timeout" : "unavailable_data");
        setRunError(
          timedOut
            ? "Planning timed out. Your previous revision is still available if one was open."
            : "The planning run could not finish. Try rule-based planning or run again.",
        );
      }
    } finally {
      if (current()) {
        active.current = null;
        recordCancellation.current = undefined;
        setBusy(undefined);
      }
    }
  }

  function cancel() {
    const controller = active.current;
    if (!controller) return;
    active.current = null;
    controller.abort();
    recordCancellation.current?.();
    recordCancellation.current = undefined;
    setBusy(undefined);
    setMessage("Planning cancelled.");
  }

  function edit(
    date: string,
    index: number,
    operation: Parameters<typeof editActivity>[3],
  ) {
    if (!review || disabled) return;
    const next = editActivity(review, date, index, operation);
    if (next) {
      acceptDraft(next, "Revision updated. Budget and constraints checked.");
      if (operation.kind === "remove")
        requestAnimationFrame(() =>
          document.getElementById(`day-${date}`)?.focus(),
        );
    } else
      setRunError(
        "That change does not fit the current schedule. Your revision is still open.",
      );
  }

  function rebuild(date: string) {
    if (!review || disabled) return;
    const next = regenerateDay(review, date);
    if (next)
      acceptDraft(
        next,
        "Day rebuilt with existing catalog evidence. Review the new revision.",
      );
    else
      setRunError(
        "This day could not be rebuilt within the current constraints. Your revision is still open.",
      );
  }

  function apply() {
    if (!review || disabled) return;
    const parsed = validatedForm();
    if (!parsed) return;
    const next = applyConstraints(review, parsed.trip);
    if (next)
      acceptDraft(next, "Trip constraints updated. Review the new revision.");
    else
      setRunError(
        "City, dates or pace changed. Choose Regenerate trip to build a new schedule.",
      );
  }

  function approve() {
    if (!review || disabled) return;
    const next = approveReview(review);
    if (!next) {
      setRunError(
        "This revision needs a complete schedule and an estimated budget within the limit.",
      );
      return;
    }
    const original = agentReview.current;
    if (original?.review === review) {
      const approved = workflow.approve(
        original.state.runId,
        original.state.revision,
      );
      if (approved) setEvents((previous) => [...previous, ...approved.events]);
    }
    acceptDraft(
      next,
      "Current revision approved. Use Save itinerary to keep it in this browser.",
    );
  }

  async function storageAction(action: () => Promise<void>, success?: string) {
    if (active.current || storageLock.current) return;
    storageLock.current = true;
    setStorageBusy(true);
    setStorageError("");
    try {
      await action();
      setLocal(await listLocal());
      if (success) setMessage(success);
    } catch (error) {
      setStorageError(
        error instanceof Error && error.name === "ConstraintError"
          ? "This revision is already saved. Open it in Saved itineraries or make a new revision."
          : storageFailure,
      );
    } finally {
      storageLock.current = false;
      setStorageBusy(false);
    }
  }

  function openReview(next: Review, text: string) {
    acceptDraft(next, text);
    setFields(tripFields(next.revision.constraints));
    setErrors({});
    setEvents([]);
    setClarifying(false);
    agentReview.current = undefined;
    focusWorkspace();
  }

  async function importFile(file: File | undefined) {
    if (!file || active.current || storageLock.current) return;
    storageLock.current = true;
    setStorageBusy(true);
    setImportError("");
    try {
      const next = await importItinerary(file);
      openReview(
        next,
        "Imported as a new draft. Review the current budget and approve it explicitly.",
      );
    } catch (error) {
      setImportError(
        error instanceof Error
          ? error.message
          : "The itinerary could not be imported.",
      );
    } finally {
      storageLock.current = false;
      setStorageBusy(false);
    }
  }

  function exportReview() {
    if (!review) return;
    downloadJson(
      itineraryDocument(review),
      `${review.revision.constraints.cityId}-itinerary-r${review.revision.revision}.json`,
    );
  }

  const history = local?.history ?? [];
  const monitoring = summarizeHistory(history);
  const city = getCity(fields.cityId);
  const lastEvent = events.at(-1);
  const approved = review?.revision.approval.status === "approved";
  const isSaved =
    review && local?.saved.some(({ key }) => key === savedKey(review.revision));
  const currentCity = review && getCity(review.revision.constraints.cityId);
  const dates = review?.revision.constraints.dates;
  const confirmed = partial?.confirmedTrip;
  const formTrip = parseTripFields(fields);
  const setupChanged =
    review &&
    ("errors" in formTrip ||
      JSON.stringify(formTrip.trip) !==
        JSON.stringify(review.revision.constraints));

  return (
    <>
      <a className="skip no-print" href="#workspace">
        Skip to itinerary workspace
      </a>
      <header className="site-header no-print">
        <div className="shell header-content">
          <a className="brand" href="#top">
            <span aria-hidden="true" className="brand-mark">
              ✦
            </span>{" "}
            Travel Planner
          </a>
          <nav aria-label="Workspace">
            <a href="#setup">Trip setup</a>
            <a href="#workspace">Itinerary</a>
            <a href="#library">Saved trips</a>
          </nav>
        </div>
      </header>
      <main id="top" className="shell">
        <section
          className="hero no-print"
          data-enter
          aria-labelledby="page-title"
        >
          <div>
            <h1 id="page-title">Plan your city trip</h1>
            <p>
              Build a day-by-day itinerary and check the cost for your party.
            </p>
          </div>
          <div className="hero-meta">
            <strong>6 destinations</strong>
            <span>Trips saved on this device</span>
          </div>
        </section>
        <div className="workspace-grid">
          <aside className="no-print">
            <TripForm
              fields={fields}
              errors={errors}
              onChange={(next) => {
                setFields(next);
                setErrors({});
              }}
              onSubmit={(event) => void submit(event)}
              onApply={apply}
              hasReview={Boolean(review)}
              busy={disabled}
              mode={mode}
              setMode={(next) => {
                setMode(next);
                setClarifying(false);
              }}
              scenario={scenario}
              setScenario={(next) => {
                setScenario(next);
                setClarifying(false);
              }}
              continuing={clarifying}
              planning={Boolean(busy)}
              onCancel={cancel}
              canApply={Boolean(setupChanged)}
              publicData={publicData}
              setPublicData={setPublicData}
            />
          </aside>
          <div id="workspace" className="workspace" tabIndex={-1}>
            <div className="run-status no-print" role="status">
              {busy ? (
                <span>
                  <strong>{modeLabel[busy]}</strong> ·{" "}
                  {lastEvent
                    ? `${eventLabel(lastEvent)} ${lastEvent.status}`
                    : "Starting run…"}
                </span>
              ) : (
                message && <span>{message}</span>
              )}
            </div>
            {runError && (
              <p className="notice warning no-print" role="alert">
                {runError}
              </p>
            )}
            {review && dates && currentCity ? (
              <>
                <section
                  className="plan-heading"
                  aria-labelledby="plan-heading"
                >
                  <div className="plan-topline">
                    <span className="pill">
                      Revision {review.revision.revision}
                    </span>
                    <span
                      className={`pill ${approved ? "positive" : review.complete ? "" : "warning"}`}
                    >
                      {approved
                        ? "Approved"
                        : review.complete
                          ? "Awaiting approval"
                          : "Partial draft"}
                    </span>
                  </div>
                  <h2 id="plan-heading">{currentCity.name} itinerary</h2>
                  <p className="plan-dates">
                    {longDate(dates.startDate)}
                    {dates.startDate !== dates.endDate &&
                      ` – ${longDate(dates.endDate)}`}
                    {" · "}
                    {review.revision.constraints.partySize}{" "}
                    {review.revision.constraints.partySize === 1
                      ? "traveler"
                      : "travelers"}
                  </p>
                  <p className="small">{review.revision.draft.explanation}</p>
                  {setupChanged && (
                    <p className="notice no-print">
                      Trip setup has unapplied changes. Review actions apply to
                      the revision shown here.
                    </p>
                  )}
                  <div className="review-actions no-print">
                    <div className="review-main">
                      <button
                        className={approved ? undefined : "primary"}
                        type="button"
                        disabled={
                          disabled ||
                          !review.complete ||
                          approved ||
                          setupChanged
                        }
                        onClick={approve}
                      >
                        Approve revision
                      </button>
                      <button
                        className={approved && !isSaved ? "primary" : undefined}
                        type="button"
                        disabled={disabled || !approved || isSaved}
                        onClick={() =>
                          void storageAction(
                            () => saveApproved(review),
                            "Approved itinerary saved.",
                          )
                        }
                      >
                        {isSaved ? "Itinerary saved" : "Save itinerary"}
                      </button>
                    </div>
                    <div className="review-utilities">
                      {!approved && (
                        <button
                          type="button"
                          disabled={disabled}
                          onClick={() =>
                            void storageAction(
                              () => saveCheckpoint(review),
                              "Draft checkpoint saved in this browser.",
                            )
                          }
                        >
                          Checkpoint draft
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={exportReview}
                      >
                        Export JSON
                      </button>
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={() => window.print()}
                      >
                        Print
                      </button>
                    </div>
                  </div>
                </section>
                <div className="plan-content">
                  <Itinerary
                    review={review}
                    disabled={disabled}
                    onEdit={edit}
                    onRegenerate={rebuild}
                  />
                  <div className="plan-evidence">
                    <BudgetPanel
                      budget={review.budget}
                      trip={review.revision.constraints}
                      evidence={review.evidence}
                    />
                    <ValidationNotes validation={review.validation} />
                  </div>
                </div>
              </>
            ) : (
              !partial && (
                <section
                  className="empty-plan panel"
                  aria-labelledby="empty-title"
                >
                  <div className="destination-preview">
                    <div className="destination-title">
                      <p>{city.country}</p>
                      <strong className="destination-name">{city.name}</strong>
                    </div>
                    <span className="destination-zone">
                      {city.timeZone.replaceAll("_", " ")}
                    </span>
                  </div>
                  <div className="empty-body">
                    <div>
                      <h2 id="empty-title">No itinerary yet</h2>
                      <p>
                        Build a plan from Trip setup to see your proposed visits
                        and budget.
                      </p>
                    </div>
                    {"trip" in formTrip && (
                      <dl className="trip-preview">
                        <div>
                          <dt>Trip dates</dt>
                          <dd>
                            {longDate(formTrip.trip.dates.startDate)}
                            {formTrip.trip.dates.startDate !==
                              formTrip.trip.dates.endDate &&
                              " – " + longDate(formTrip.trip.dates.endDate)}
                          </dd>
                        </div>
                        <div>
                          <dt>Travelers</dt>
                          <dd>{formTrip.trip.partySize}</dd>
                        </div>
                      </dl>
                    )}
                  </div>
                </section>
              )
            )}
            {partial && (
              <section
                className={
                  review ? "partial-result no-print" : "partial-result"
                }
                aria-label="Latest partial planning result"
              >
                <h2>Latest run · partial result</h2>
                {confirmed && (
                  <BudgetPanel
                    budget={partial.budget}
                    trip={confirmed}
                    evidence={partial.evidence}
                  />
                )}
                <ValidationNotes validation={partial.validation} />
              </section>
            )}
            <Timeline events={events} mode={runMode} />
            <section
              className="panel library no-print"
              id="library"
              aria-labelledby="library-heading"
            >
              <div className="panel-heading">
                <h2 id="library-heading">Saved itineraries</h2>
                <p>
                  Keep approved trips and one draft checkpoint in this browser.
                </p>
              </div>
              {storageError && (
                <p className="notice warning" role="alert">
                  {storageError}
                </p>
              )}
              {Boolean(local?.corrupted) && (
                <p className="notice warning" role="alert">
                  Some local records could not be read and were skipped.
                </p>
              )}
              {importError && (
                <p className="notice warning" role="alert">
                  {importError}
                </p>
              )}
              {local?.saved.length ? (
                <ul className="saved-list">
                  {local.saved.map(({ key, review: saved }) => (
                    <li key={key}>
                      <div>
                        <strong>
                          {getCity(saved.revision.constraints.cityId).name}
                        </strong>
                        <p className="small muted">
                          {longDate(saved.revision.constraints.dates.startDate)}{" "}
                          · Revision {saved.revision.revision}
                          {saved.revision.approval.status !== "approved" &&
                            " · Review again"}
                        </p>
                      </div>
                      <div className="row-actions">
                        <button
                          type="button"
                          disabled={disabled}
                          onClick={() =>
                            openReview(
                              saved,
                              "Saved itinerary opened from this browser.",
                            )
                          }
                        >
                          Open
                        </button>
                        <button
                          className="danger"
                          type="button"
                          disabled={disabled}
                          onClick={() => {
                            if (
                              window.confirm(
                                "Delete this saved itinerary from this browser?",
                              )
                            )
                              void storageAction(
                                () => deleteLocal(key),
                                "Saved itinerary deleted.",
                              );
                          }}
                        >
                          Delete
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="empty-library">
                  {local
                    ? "No saved itineraries yet."
                    : storageError
                      ? "Saved itineraries could not be loaded."
                      : "Checking local storage…"}
                </p>
              )}
              {local?.checkpoint && (
                <div className="checkpoint">
                  <div>
                    <strong>Draft checkpoint</strong>
                    <p className="small muted">
                      {
                        getCity(local.checkpoint.revision.constraints.cityId)
                          .name
                      }{" "}
                      · Revision {local.checkpoint.revision.revision}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => {
                      if (local.checkpoint)
                        openReview(
                          local.checkpoint,
                          "Draft checkpoint restored. No planning run started.",
                        );
                    }}
                  >
                    Restore draft
                  </button>
                </div>
              )}
              <button
                type="button"
                disabled={disabled}
                onClick={() => importInput.current?.click()}
              >
                Import itinerary JSON
              </button>
              <input
                type="file"
                hidden
                ref={importInput}
                aria-label="Itinerary JSON file"
                accept=".json,application/json"
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  event.currentTarget.value = "";
                  void importFile(file);
                }}
              />
              {history.length > 0 && (
                <details className="local-history">
                  <summary>Recent local runs</summary>
                  <p>
                    {monitoring.outcomes.succeeded} complete ·{" "}
                    {monitoring.outcomes.partial} partial ·{" "}
                    {monitoring.outcomes.failed} failed ·{" "}
                    {monitoring.outcomes.cancelled} cancelled
                  </p>
                  <p>
                    Median {monitoring.latencyMs.p50} ms · p95{" "}
                    {monitoring.latencyMs.p95} ms
                  </p>
                  <ul>
                    {history.map((run) => (
                      <li key={run.runId}>
                        {modeLabel[run.mode === "replay" ? "guest" : run.mode]}{" "}
                        · {run.outcome.status} · {run.durationMs} ms
                      </li>
                    ))}
                  </ul>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() =>
                      downloadJson(
                        {
                          schemaVersion: 1,
                          runs: history,
                          summary: monitoring,
                        },
                        "travel-monitoring.json",
                      )
                    }
                  >
                    Export monitoring JSON
                  </button>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() =>
                      void storageAction(async () => {
                        await pendingHistory.current;
                        await clearRunHistory();
                      }, "Local monitoring history cleared.")
                    }
                  >
                    Clear monitoring history
                  </button>
                </details>
              )}
            </section>
          </div>
        </div>
      </main>
    </>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("Application root is missing.");
createRoot(root).render(<App />);
