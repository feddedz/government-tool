/** Identifies this app to the public services it calls, as their policies ask. */
export const USER_AGENT = 'government-only-desktop/0.1';

/** An error whose message is safe and useful to show the person. */
export class UserError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.status = status;
  }
}

const RETRY_AFTER_MS = 1500;

/** Fetch JSON with a deadline, naming the service in any failure. One server error is retried. */
export async function fetchJson(service, url, options = {}, fetchImpl = fetch) {
  const { timeoutMs = 20_000, retryMs = RETRY_AFTER_MS, ...init } = options;
  const attempt = () => fetchImpl(url, {
    ...init,
    headers: { 'User-Agent': USER_AGENT, ...init.headers },
    signal: AbortSignal.timeout(timeoutMs),
  });
  let response;
  try {
    response = await attempt();
    if (response.status >= 500) {
      await response.body?.cancel();
      await new Promise((resolve) => setTimeout(resolve, retryMs));
      response = await attempt();
    }
  } catch (error) {
    throw new UserError(
      error?.name === 'TimeoutError'
        ? `${service} took too long to answer. Try again in a moment.`
        : `Could not reach ${service}. Check your internet connection.`,
    );
  }
  if (response.status === 429)
    throw new UserError(`${service} is rate limiting requests. Wait a minute and retry.`, 429);
  if (!response.ok) throw new UserError(`${service} answered HTTP ${response.status}.`);
  try {
    return await response.json();
  } catch {
    throw new UserError(`${service} sent an answer this app could not read.`);
  }
}

/** Parse and range-check a latitude and longitude. */
export function parsePoint(lat, lon) {
  const point = {
    lat: lat === '' || lat == null ? NaN : Number(lat),
    lon: lon === '' || lon == null ? NaN : Number(lon),
  };
  if (!(Math.abs(point.lat) <= 90) || !(Math.abs(point.lon) <= 180))
    throw new UserError('That is not a valid latitude and longitude.', 400);
  return point;
}

/** Great-circle distance in metres. */
export function distanceM(a, b) {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) *
      Math.cos(b.lat * rad) *
      Math.sin(((b.lon - a.lon) * rad) / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}
