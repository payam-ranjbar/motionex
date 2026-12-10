// A small HTTP client for provider APIs: JSON in and out, retries, abort, and errors in the job vocabulary.
// Secrets are passed in as headers by the caller and never appear in an error detail.
//
// Retries depend on whether a request can be repeated safely:
//   'safe'   (reads, polls, downloads): retried on 429, 5xx and network errors
//   'create' (a request that starts a paid task): retried only on 429, which refuses the request before any work;
//            a 5xx or a dropped connection may have created the task, so repeating it could pay twice.
import { createWriteStream } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { ToolError } from './errors.mjs';

const SNIPPET = 300;

/** Wait, rejecting with `canceled` when the signal fires. */
export function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new ToolError('canceled', 'request canceled'));
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    function onAbort() {
      clearTimeout(timer);
      reject(new ToolError('canceled', 'request canceled'));
    }
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * A ToolError for a failed HTTP response.
 * @param {string} name provider name for the message
 * @param {number} status
 * @param {string} body response text (cut to 300 characters)
 */
export function httpError(name, status, body) {
  const snippet = String(body ?? '').slice(0, SNIPPET);
  const detail = `${name} HTTP ${status}${snippet ? `: ${snippet}` : ''}`;
  if (status === 429) return new ToolError('rate-limited', detail);
  if (status >= 500) return new ToolError('provider-error', detail, { retryable: true });
  return new ToolError('provider-error', detail);
}

/**
 * @param {{name: string, baseUrl: string, headers?: () => Record<string, string> | Promise<Record<string, string>>,
 *   retries?: number, backoffMs?: number, timeoutMs?: number, fetchImpl?: typeof fetch}} opts
 *   headers is called before every request (a fresh signed token per call, for example).
 */
export function createHttp({
  name,
  baseUrl,
  headers = () => ({}),
  retries = 3,
  backoffMs = 1500,
  timeoutMs = 120_000,
  fetchImpl = fetch,
}) {
  /**
   * One request. Returns the successful Response (body not read yet).
   * @param {string} method
   * @param {string} route path (joined to baseUrl) or an absolute URL
   * @param {{json?: unknown, body?: BodyInit, query?: Record<string, unknown>, signal?: AbortSignal,
   *   retry?: 'safe'|'create', accept?: string, contentType?: string, noAuth?: boolean}} [o]
   */
  async function send(method, route, o = {}) {
    const url = /^https?:\/\//.test(route)
      ? new URL(route)
      : new URL(route.replace(/^\//, ''), baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`);
    for (const [k, v] of Object.entries(o.query ?? {}))
      if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    const retry = o.retry ?? (method === 'GET' ? 'safe' : 'create');
    for (let attempt = 0; ; attempt += 1) {
      if (o.signal?.aborted) throw new ToolError('canceled', 'request canceled');
      const h = { ...(o.noAuth ? {} : await headers()) };
      if (o.accept) h.accept = o.accept;
      let body = o.body;
      if (o.json !== undefined) {
        h['content-type'] = 'application/json';
        body = JSON.stringify(o.json);
      } else if (o.contentType) h['content-type'] = o.contentType;
      const timeout = AbortSignal.timeout(timeoutMs);
      const signal = o.signal ? AbortSignal.any([o.signal, timeout]) : timeout;
      let res;
      try {
        res = await fetchImpl(url, { method, headers: h, body, signal });
      } catch (e) {
        if (o.signal?.aborted) throw new ToolError('canceled', 'request canceled');
        if (retry === 'safe' && attempt < retries) {
          await sleep(backoffMs * 2 ** attempt, o.signal);
          continue;
        }
        const what = timeout.aborted ? `no answer within ${timeoutMs / 1000} s` : e.message;
        const maybe = retry === 'create' ? ' (the task may have been created: check the provider before retrying)' : '';
        throw new ToolError('network', `${name}: ${method} ${url.pathname} failed: ${what}${maybe}`);
      }
      if (res.ok) return res;
      const text = await res.text().catch(() => '');
      const again = res.status === 429 || (retry === 'safe' && res.status >= 500);
      if (again && attempt < retries) {
        const after = Number(res.headers.get('retry-after'));
        await sleep(Number.isFinite(after) && after > 0 ? after * 1000 : backoffMs * 2 ** attempt, o.signal);
        continue;
      }
      throw httpError(name, res.status, text);
    }
  }

  return {
    send,
    /** A request whose answer is JSON. @returns {Promise<any>} */
    async json(method, route, o = {}) {
      const res = await send(method, route, { accept: 'application/json', ...o });
      const text = await res.text();
      try {
        return text ? JSON.parse(text) : {};
      } catch {
        throw new ToolError(
          'provider-error',
          `${name}: ${method} ${route} answered with text that is not JSON: ${text.slice(0, SNIPPET)}`,
        );
      }
    },
    /**
     * Download a URL to a file (streamed). Result URLs are usually signed: no auth header is sent unless asked.
     * @returns {Promise<{bytes: number, contentType: string|null}>}
     */
    async download(route, file, { signal, auth = false } = {}) {
      const res = await send('GET', route, { signal, noAuth: !auth, retry: 'safe' });
      let bytes = 0;
      const body = Readable.fromWeb(res.body);
      body.on('data', (c) => {
        bytes += c.length;
      });
      await pipeline(body, createWriteStream(file), { signal });
      return { bytes, contentType: res.headers.get('content-type') };
    },
  };
}
