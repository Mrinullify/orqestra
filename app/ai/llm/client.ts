import "server-only";

import { z } from "zod";

const llmConfigSchema = z.object({
    GROQ_API_KEY: z.string().min(1),
    GROQ_API_URL: z.string().url().default("https://api.groq.com/openai/v1"),
    GROQ_MODEL: z.string().min(1).default("openai/gpt-oss-20b"),
    GROQ_COMPLEX_MODEL: z.string().min(1).default("openai/gpt-oss-120b"),
});

const config = llmConfigSchema.parse({
    GROQ_API_KEY: process.env.GROQ_API_KEY,
    GROQ_API_URL: process.env.GROQ_API_URL ?? "https://api.groq.com/openai/v1",
    GROQ_MODEL: process.env.GROQ_MODEL ?? "openai/gpt-oss-20b",
    GROQ_COMPLEX_MODEL: process.env.GROQ_COMPLEX_MODEL ?? "openai/gpt-oss-120b",
});

// Three different limits, budgeted separately:
/** Model context window: input + output of ONE request (gpt-oss on Groq). */
export const CONTEXT_WINDOW_TOKENS = 131_072;
/** Groq free-plan throughput: tokens per MINUTE across requests. Not the context window. */
export const TOKENS_PER_MINUTE = 8_000;
/** Output allowance. gpt-oss spends its hidden reasoning from this too. */
export const MAX_COMPLETION_TOKENS = 2048;
const MAX_RATE_LIMIT_RETRIES = 1;
const MAX_NETWORK_RETRIES = 2;
const BASE_NETWORK_RETRY_DELAY_MS = 750;
const MAX_RETRY_DELAY_MS = 2_000;

export class LlmRateLimitError extends Error {
    constructor(public readonly retryAfterSeconds?: number) {
        super("The AI service is temporarily rate limited. Please try again shortly.");
        this.name = "LlmRateLimitError";
    }
}

export class LlmConnectionError extends Error {
    constructor() {
        super("The AI service could not be reached. Please try again shortly.");
        this.name = "LlmConnectionError";
    }
}

/** The model produced a tool call that the provider rejected. Nothing was run. */
export class LlmToolValidationError extends Error {
    constructor(public readonly problems: string[] = [], public readonly detail = "") {
        super("The model produced an invalid tool call.");
        this.name = "LlmToolValidationError";
    }
}

/** The request is too big for the context window or the per-minute allowance. */
export class LlmRequestTooLargeError extends Error {
    constructor(public readonly reason: "context_window" | "token_allowance") {
        super("The AI request is too large.");
        this.name = "LlmRequestTooLargeError";
    }
}

function classifyProviderError(status: number, body: string): Error {
    let code = "";
    let message = "";
    try {
        const parsed = JSON.parse(body) as { error?: { code?: string; message?: string } };
        code = parsed.error?.code ?? "";
        message = parsed.error?.message ?? "";
    } catch { /* non-JSON error page */ }

    if (status === 400 && (code === "tool_use_failed" || code === "output_parse_failed"
        || /tool call validation failed/i.test(message))) {
        // Keep only schema paths such as "/steps/0/plan/limit", never user data.
        const problems = [...new Set(message.match(/\/[A-Za-z0-9_/]+/g) ?? [])].slice(0, 5);
        // The message says why (e.g. a missing property). failed_generation is never kept.
        return new LlmToolValidationError(problems, message.slice(0, 400));
    }
    if (status === 400 && code === "context_length_exceeded") return new LlmRequestTooLargeError("context_window");
    if (status === 413) return new LlmRequestTooLargeError("token_allowance");
    // The raw body can echo prompts or model output, so it is not included.
    return new Error(`LLM request failed: ${status}${code ? ` (${code})` : ""}`);
}

function isTransientNetworkError(error: unknown): boolean {
    if (!(error instanceof TypeError)) return false;

    const cause = (error as TypeError & { cause?: { code?: string } }).cause;
    return [
        "UND_ERR_SOCKET",
        "UND_ERR_CONNECT_TIMEOUT",
        "UND_ERR_HEADERS_TIMEOUT",
        "ECONNRESET",
        "ETIMEDOUT",
        "EAI_AGAIN",
        "ECONNREFUSED",
    ].includes(cause?.code ?? "");
}

export type LlmTool = {
    type: "function";
    function: {
        name: string;
        description: string;
        parameters: Record<string, unknown>;
    };
};

export type LlmMessage =
    | { role: "system" | "user"; content: string }
    | { role: "assistant"; content?: string | null; tool_calls?: LlmToolCall[] }
    | { role: "tool"; tool_call_id: string; content: string };

export type LlmToolCall = {
    id: string;
    type: "function";
    function: {
        name: string;
        arguments: string;
    };
};

export type LlmResponse = {
    finishReason?: string;
    message: {
        role: "assistant";
        content: string | null;
        tool_calls?: LlmToolCall[];
    };
    usage?: {
        prompt_tokens?: number;
        completion_tokens?: number;
        total_tokens?: number;
    };
};

function parseDurationSeconds(value: string | null): number | undefined {
    if (!value) return undefined;

    const numeric = Number(value);
    if (Number.isFinite(numeric) && numeric >= 0) return numeric;

    // Groq reset headers commonly look like "7.66s" or "2m59.56s".
    const match = value.trim().match(/^(?:(\d+(?:\.\d+)?)m)?\s*(?:(\d+(?:\.\d+)?)s)?$/i);
    if (!match || (!match[1] && !match[2])) return undefined;

    const minutes = Number(match[1] ?? 0);
    const seconds = Number(match[2] ?? 0);
    const total = minutes * 60 + seconds;
    return Number.isFinite(total) && total >= 0 ? total : undefined;
}

function parseRetryDelay(response: Response, responseBody: string): number | undefined {
    const headerValue = response.headers.get("retry-after");
    if (headerValue) {
        const seconds = Number(headerValue);
        if (Number.isFinite(seconds) && seconds >= 0) return seconds;

        const retryDate = Date.parse(headerValue);
        if (Number.isFinite(retryDate)) {
            return Math.max(0, (retryDate - Date.now()) / 1000);
        }
    }

    const bodyMatch = responseBody.match(/try again in ([0-9.]+)s/i);
    if (bodyMatch) {
        const seconds = Number(bodyMatch[1]);
        if (Number.isFinite(seconds) && seconds >= 0) return seconds;
    }

    // Some 429 responses omit Retry-After. Use Groq's token-window reset header
    // before falling back to the request-window reset header, when available.
    const tokenReset = parseDurationSeconds(response.headers.get("x-ratelimit-reset-tokens"));
    if (tokenReset !== undefined) return tokenReset;

    return parseDurationSeconds(response.headers.get("x-ratelimit-reset-requests"));
}

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

async function callChatCompletions(
    messages: LlmMessage[],
    tools: LlmTool[] = [],
    model = config.GROQ_MODEL,
): Promise<LlmResponse> {
    let networkRetries = 0;

    for (let attempt = 0; ; attempt += 1) {
        let response: Response;

        try {
            response = await fetch(`${config.GROQ_API_URL}/chat/completions`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${config.GROQ_API_KEY}`,
                },
                body: JSON.stringify({
                    model,
                    messages,
                    tools,
                    tool_choice: tools.length > 0 ? "auto" : undefined,
                    temperature: 0,
                    max_completion_tokens: MAX_COMPLETION_TOKENS,
                    // Planning is structured extraction: long reasoning only eats the budget.
                    ...(model.includes("gpt-oss") ? { reasoning_effort: "low", include_reasoning: false } : {}),
                }),
                cache: "no-store",
            });
        } catch (error) {
            if (!isTransientNetworkError(error)) throw error;

            if (networkRetries >= MAX_NETWORK_RETRIES) {
                console.error("Groq network request failed after retries.", error);
                throw new LlmConnectionError();
            }

            const delayMs = BASE_NETWORK_RETRY_DELAY_MS * 2 ** networkRetries;
            networkRetries += 1;
            console.warn(
                `Groq network connection failed; retrying in ${delayMs}ms (attempt ${networkRetries}/${MAX_NETWORK_RETRIES}).`,
            );
            await sleep(delayMs);
            continue;
        }

        if (!response.ok) {
            const text = await response.text();

            if (response.status === 429) {
                const retryAfterSeconds = parseRetryDelay(response, text);
                // Provider diagnostics help distinguish request/token windows from
                // daily limits. Never log request headers or credentials.
                console.warn("[Groq] rate limit response", {
                    status: response.status,
                    model,
                    retryAfter: response.headers.get("retry-after"),
                    remainingRequests: response.headers.get("x-ratelimit-remaining-requests"),
                    remainingTokens: response.headers.get("x-ratelimit-remaining-tokens"),
                    resetRequests: response.headers.get("x-ratelimit-reset-requests"),
                    resetTokens: response.headers.get("x-ratelimit-reset-tokens"),
                    providerError: text.slice(0, 500),
                });
                const canRetry = attempt < MAX_RATE_LIMIT_RETRIES;
                const retryDelayMs = retryAfterSeconds === undefined
                    ? 1000 * 2 ** attempt
                    : Math.ceil(retryAfterSeconds * 1000);

                // Do not keep a user's chat request waiting for long provider cooldowns.
                // Retry once only when the suggested wait is short; otherwise return 429
                // immediately so the UI can show the provider-derived cooldown.
                if (canRetry && retryDelayMs <= MAX_RETRY_DELAY_MS) {
                    console.warn(
                        `Groq rate limit reached; retrying in ${retryDelayMs}ms (attempt ${attempt + 1}/${MAX_RATE_LIMIT_RETRIES}).`,
                    );
                    await sleep(retryDelayMs);
                    continue;
                }

                throw new LlmRateLimitError(retryAfterSeconds);
            }

            throw classifyProviderError(response.status, text);
        }

        const json = (await response.json()) as {
            choices?: Array<{ message?: LlmResponse["message"]; finish_reason?: string }>;
            usage?: LlmResponse["usage"];
        };

        const message = json.choices?.[0]?.message;
        if (!message) throw new Error("LLM returned no assistant message.");

        return {
            message: { ...message, role: "assistant" },
            finishReason: json.choices?.[0]?.finish_reason,
            usage: json.usage,
        };
    }
}

export type GenerateResponseOptions = {
    model?: "standard" | "complex";
};

export async function generateResponse(
    messages: LlmMessage[],
    tools: LlmTool[] = [],
    options: GenerateResponseOptions = {},
): Promise<LlmResponse> {
    const model = options.model === "complex"
        ? config.GROQ_COMPLEX_MODEL
        : config.GROQ_MODEL;
    return callChatCompletions(messages, tools, model);
}
