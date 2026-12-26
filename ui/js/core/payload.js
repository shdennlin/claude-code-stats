// Unpacks the data build step embeds in the report (see src/payload.rs).
var CC = globalThis.CC || (globalThis.CC = {});
CC.payload = {
  INTERNED: { session_days: ['project', 'session_id', 'title', 'file'], runs: ['project', 'trigger'],
    activity: ['project', 'date'], agent_activity: ['project', 'date', 'kind'],
    landed_daily: ['project', 'date'] },
  supported: () => typeof DecompressionStream === 'function',
  async inflate(b64) {
    const text = atob(b64);
    const bytes = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Response(stream).json();
  },
  // Put the interned strings back: the result has data.json's shape, minus `sessions`.
  decode(obj) {
    const strings = obj.strings;
    for (const [list, fields] of Object.entries(CC.payload.INTERNED)) {
      for (const row of obj[list] || []) {
        for (const field of fields) {
          if (typeof row[field] === 'number') row[field] = strings[row[field]];
        }
      }
    }
    delete obj.strings;
    return obj;
  },
};
