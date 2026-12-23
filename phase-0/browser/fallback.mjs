export function assessForecast(days, date) {
  return days.includes(date) ? "available" : "unsupported-date";
}

export async function planOrGuest(requestAgent, getForecast, date) {
  let weather;
  try {
    weather = assessForecast(await getForecast(), date);
  } catch {
    weather = "public-api-error";
  }
  if (weather !== "available") return guest(weather);

  try {
    const response = await requestAgent();
    if (response.ok) return { mode: "simulated-agent", weather };
    if (response.status === 402 || response.status === 429) return guest("quota");
    if (response.code === "model-unavailable") return guest("model-unavailable");
  } catch {
    return guest("worker-error");
  }
  return guest("worker-error");
}

function guest(reason) {
  return { mode: "guest", reason, activities: ["synthetic-museum"] };
}
