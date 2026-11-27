'use strict';
// All settings come from environment variables. Secrets are never stored in the repo.
function int(name, dflt) {
  const v = process.env[name];
  return v === undefined || v === '' ? dflt : parseInt(v, 10);
}

const config = {
  port: int('PORT', 8080),
  dbPath: process.env.DB_PATH || './data/cortex.db',
  telegramToken: process.env.TELEGRAM_BOT_TOKEN || '',
  geminiKey: process.env.GEMINI_API_KEY || '',
  // Comma list, tried in order. Google retires models quickly (2.5-flash already 404s for new keys).
  geminiModels: (process.env.GEMINI_MODELS || 'gemini-3.1-flash-lite,gemini-3.5-flash-lite,gemini-flash-latest').split(',').map((s) => s.trim()).filter(Boolean),
  // Optional fallback: any OpenAI-compatible chat endpoint (OpenRouter, Groq, a FreeLLMAPI proxy, ...).
  fallbackBaseUrl: process.env.LLM_FALLBACK_BASE_URL || '', // e.g. https://openrouter.ai/api/v1
  fallbackKey: process.env.LLM_FALLBACK_API_KEY || '',
  fallbackModel: process.env.LLM_FALLBACK_MODEL || '',
  // Single-use code the owner sends as "/start CODE" to claim the bot. Ignored once an owner exists.
  ownerClaimCode: process.env.OWNER_CLAIM_CODE || '',
  // Optional comma list of Telegram user ids that are allowed from the start.
  allowedTelegramIds: (process.env.ALLOWED_TELEGRAM_IDS || '')
    .split(',').map((s) => s.trim()).filter(Boolean),
  // Money limits, in rupees. Hard-coded defaults agreed with the founder.
  perOrderLimit: int('PER_ORDER_LIMIT_INR', 1500),
  dailyLimit: int('DAILY_LIMIT_INR', 3000),
  // Free-tier protection.
  geminiDailyCalls: int('GEMINI_DAILY_CALLS', 200),
  approvalTtlSec: int('APPROVAL_TTL_SEC', 600),
  commandTtlSec: int('COMMAND_TTL_SEC', 60),
  pairCodeTtlSec: int('PAIR_CODE_TTL_SEC', 600),
  deviceReplyTimeoutMs: int('DEVICE_REPLY_TIMEOUT_MS', 20000),
  publicUrl: process.env.PUBLIC_URL || '',
  timezoneOffsetMin: 330, // India, used for the daily spend window
};

module.exports = config;
