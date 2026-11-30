// Optional Wispr Flow ("Smart mode") integration – server side only, so the key never reaches a browser.
//
// Status: NOT VERIFIED. As of this build we have not confirmed with the Wispr team that the hackathon
// subscription includes API access, which endpoint to call, or how well Indian languages are supported.
// The module is therefore disabled unless BOTH WISPR_API_KEY and WISPR_API_URL are set, and no screen in
// the app depends on it.
//
// Policy (from the proposal): Smart mode is NEVER used for graded student answers – auto-editing would
// change what the student said, which is exactly the scribe problem this product solves. It is meant for
// teacher paper drafting and helper notes only. The route that uses it is staff-only for that reason.

export function createWisprService({ apiKey, apiUrl }) {
  const enabled = Boolean(apiKey && apiUrl);

  return {
    enabled,
    status() {
      return {
        enabled,
        verified: false,
        note: enabled
          ? 'Smart mode is configured but the Wispr API contract has not been verified. Staff-only.'
          : 'Smart mode is off (no WISPR_API_KEY / WISPR_API_URL). Exact mode works without it.',
      };
    },
    /**
     * Send 16 kHz WAV audio (base64) plus optional context to the configured endpoint.
     * The request shape must be confirmed against Wispr's documentation before production use.
     */
    async transcribe({ audioBase64, language, context }) {
      if (!enabled) {
        const err = new Error('Smart mode is not configured on this server.');
        err.status = 501;
        throw err;
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 20000);
      try {
        const res = await fetch(apiUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
          body: JSON.stringify({ audio: audioBase64, language, context }),
          signal: controller.signal,
        });
        if (!res.ok) {
          const err = new Error(`Smart mode service returned ${res.status}.`);
          err.status = 502;
          throw err;
        }
        const data = await res.json();
        return { text: typeof data.text === 'string' ? data.text : '' };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
