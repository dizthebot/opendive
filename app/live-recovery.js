// Re-open a lost, idle voice connection once per minute. Never replay
// audio, a user message or a pending tool. A fresh session has no history.
function transientDisconnect(code) {
  return [
    1006,
    1012,
    1013,
    "ECONNRESET",
    "EPIPE",
    "ETIMEDOUT",
    "UND_ERR_SOCKET",
    "UND_ERR_CONNECT_TIMEOUT",
  ].includes(code);
}
function recoverIdle(client, code, reopen) {
  if (
    !transientDisconnect(code) ||
    !client.streaming ||
    !client.ready ||
    client.closed ||
    client.turn ||
    client.pending ||
    client.executingTurn != null ||
    (client.speaking != null && client.speaking !== false) ||
    client.onset.blocks ||
    client.canReconnect?.() === false ||
    (client.recoveredAt != null &&
      performance.now() - client.recoveredAt < 60000)
  )
    return false;
  client.recoveredAt = performance.now();
  client.reconnecting = true;
  client.connectionStatus?.("Reconnecting…");
  reopen();
  return true;
}
function ready(client) {
  client.ready = true;
  if (!client.reconnecting) return;
  client.reconnecting = false;
  client.connectionStatus?.(
    client.handle ? "Reconnected" : "Reconnected · New conversation",
  );
}
// These failures happen before a connection is established. Never repeat a
// POST after a reset, response, timeout during generation or partial stream.
async function requestModel(request, url, options) {
  const { signal } = options;
  signal.throwIfAborted();
  try {
    return await request(url, options);
  } catch (error) {
    if (
      !["EAI_AGAIN", "ECONNREFUSED", "UND_ERR_CONNECT_TIMEOUT"].includes(
        error?.cause?.code,
      )
    )
      throw error;
    await require("node:timers/promises").setTimeout(250, undefined, {
      signal,
    });
    signal.throwIfAborted();
    return request(url, options);
  }
}
module.exports = { transientDisconnect, recoverIdle, ready, requestModel };
