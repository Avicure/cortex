'use strict';
// Gemini client. Every prompt is redacted by the caller (see brain.js); this file also
// caps daily calls so the free tier is never exceeded.
const { redact } = require('./redact');

function makeGemini(config, store, fetchImpl = fetch) {
  async function generateJson(prompt, names = []) {
    if (!config.geminiKey) throw new Error('GEMINI_API_KEY is not set');
    const used = store.bumpUsage('gemini', config.timezoneOffsetMin);
    if (used > config.geminiDailyCalls) throw new Error('Daily AI call cap reached');
    const safePrompt = redact(prompt, names); // second line of defence
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${config.geminiModel}:generateContent`;
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': config.geminiKey },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: safePrompt }] }],
        generationConfig: { responseMimeType: 'application/json', temperature: 0.2, maxOutputTokens: 1024 },
      }),
    });
    if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text).join('') || '';
    try {
      return JSON.parse(text);
    } catch {
      const m = text.match(/\{[\s\S]*\}/);
      if (m) return JSON.parse(m[0]);
      throw new Error('Gemini returned non-JSON');
    }
  }
  return { generateJson };
}

module.exports = { makeGemini };
