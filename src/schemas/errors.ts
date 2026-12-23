import { z } from "zod";

const messages = {
  invalid_input: "Check the trip request and try again.",
  unsupported_destination:
    "Choose Istanbul, Budapest, Naples, Athens, Zurich, or Paris.",
  ambiguous_destination: "Choose one destination for this trip.",
  unavailable_data: "The requested travel data is unavailable.",
  unavailable_inference: "An agent response is unavailable.",
  invalid_response: "The response could not be validated.",
  timeout: "The operation timed out.",
  rate_limited: "The travel data source is limiting requests.",
  cancelled: "The operation was cancelled.",
  storage_failure: "The itinerary could not be saved or loaded.",
  constraint_validation_failed:
    "The itinerary did not meet the trip constraints.",
} as const;

type ErrorCode = keyof typeof messages;
export const errorCodeSchema = z.enum(Object.keys(messages) as ErrorCode[]);
export const failureSchema = z.strictObject({
  ok: z.literal(false),
  error: z.strictObject({ code: errorCodeSchema }),
});
type Failure = z.infer<typeof failureSchema>;

export function failure(code: ErrorCode): Failure {
  return { ok: false, error: { code } };
}

export function errorMessage(code: ErrorCode): string {
  return messages[code];
}
