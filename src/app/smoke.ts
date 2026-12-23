import { errorMessage } from "../schemas/errors";
import { tripRequestSchema } from "../schemas/trip";

type SmokeResult =
  | { status: "validated" | "failed"; message: string }
  | { status: "invalid"; message: string; issues: string[] };

export async function validateSample(input: string): Promise<SmokeResult> {
  let raw: unknown;
  try {
    if (input.length > 12_000) {
      return {
        status: "invalid",
        message: "Trip request JSON is too large.",
        issues: [],
      };
    }
    raw = JSON.parse(input);
  } catch {
    return { status: "invalid", message: "Enter valid JSON.", issues: [] };
  }

  const request = tripRequestSchema.safeParse(raw, { reportInput: true });
  if (!request.success) {
    const unsupported = request.error.issues.some(
      (issue) =>
        issue.path.join(".") === "constraints.cityId" &&
        typeof issue.input === "string",
    );
    return {
      status: "invalid",
      message: errorMessage(
        unsupported ? "unsupported_destination" : "invalid_input",
      ),
      issues: request.error.issues.map(({ path, message }) =>
        path.length ? `${path.join(".")}: ${message}` : message,
      ),
    };
  }

  try {
    const { runGraphSmoke } = await import("../agents/graph-smoke");
    const result = await runGraphSmoke(request.data);
    if (result.failure) {
      return {
        status: "failed",
        message: errorMessage(result.failure.error.code),
      };
    }
    const outcome =
      result.clarification.status === "required"
        ? result.clarification.question
        : "The simulated coordinator selected a tool.";
    return {
      status: "validated",
      message: `Trip request is valid. ${outcome}`,
    };
  } catch {
    return {
      status: "failed",
      message: "The local simulated graph could not finish.",
    };
  }
}
