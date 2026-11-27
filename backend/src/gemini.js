'use strict';
// LLM client. Gemini Flash is the primary provider. An optional OpenAI-compatible endpoint
// (OpenRouter, Groq, a FreeLLMAPI proxy, ...) is used when Gemini fails or is capped.
// Every prompt is redacted again here as a last line of defence, and daily calls are capped.
const { redact } = require('./redact');

function parseJson(text) {
  try { return JSON.parse(text); } catch { /* fall through */ }
  const m = String(text).match(/\{[\s\S]*\}/);
  if (m) return JSON.parse(m[0]);
  throw new Error('LLM returned non-JSON');
}

function makeGemini(config, store, fetchImpl = fetch) {
  async function viaGemini(prompt) {
    if (!config.geminiKey) throw new Error('GEMINI_API_KEY is not set');
    const used = store.bumpUsage('gemini', config.timezoneOffsetMin);
    if (used > config.geminiDailyCalls) throw new Error('Daily AI call cap reached');
    const models = config.geminiModels || [config.geminiModel];
    let lastErr;
    for (const model of models) {
      try {
        const res = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-goog-api-key': config.geminiKey },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: { responseMimeType: 'application/json', temperature: 0.2, maxOutputTokens: 1024 },
          }),
          signal: AbortSignal.timeout(25000),
        });
        if (!res.ok) throw new Error(`Gemini ${model} HTTP ${res.status}`);
        const data = await res.json();
        return parseJson(data?.candidates?.[0]?.content?.parts?.map((p) => p.text).filter(Boolean).join('') || '');
      } catch (e) { lastErr = e; }
    }
    throw lastErr;
  }

  async function viaFallback(prompt) {
    if (!config.fallbackBaseUrl || !config.fallbackKey || !config.fallbackModel) throw new Error('No fallback LLM configured');
    const used = store.bumpUsage('fallback_llm', config.timezoneOffsetMin);
    if (used > config.geminiDailyCalls) throw new Error('Daily fallback AI call cap reached');
    const res = await fetchImpl(`${config.fallbackBaseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${config.fallbackKey}` },
      body: JSON.stringify({
        model: config.fallbackModel, temperature: 0.2, max_tokens: 1024,
        messages: [{ role: 'user', content: `${prompt}\n\nReply with JSON only.` }],
      }),
    });
    if (!res.ok) throw new Error(`Fallback LLM HTTP ${res.status}`);
    const data = await res.json();
    return parseJson(data?.choices?.[0]?.message?.content || '');
  }

  async function generateJson(prompt, names = []) {
    const safe = redact(prompt, names);
    try {
      return await viaGemini(safe);
    } catch (e1) {
      try { return await viaFallback(safe); } catch (e2) {
        throw new Error(`${e1.message}; fallback: ${e2.message}`);
      }
    }
  }
  return { generateJson };
}

module.exports = { makeGemini };
