const readMethods = new Set([
  "eth_blockNumber", "eth_call", "eth_chainId", "eth_getBalance", "eth_getBlockByHash",
  "eth_getBlockByNumber", "eth_getCode", "eth_getLogs", "eth_getStorageAt",
  "eth_getTransactionByHash", "eth_getTransactionCount", "eth_getTransactionReceipt",
  "eth_feeHistory", "eth_gasPrice", "eth_maxPriorityFeePerGas", "net_version",
]);

function readRpc(payload) {
  const calls = Array.isArray(payload) ? payload : [payload];
  return calls.length > 0 && calls.every((call) => call?.jsonrpc === "2.0" && readMethods.has(call.method));
}

export function allowedRequest(request, allowLocal) {
  const url = new URL(request.url());
  if (url.protocol !== "https:" && !(allowLocal && url.protocol === "http:" && url.hostname === "127.0.0.1")) return false;
  if (request.method() === "GET" || request.method() === "HEAD") {
    if (url.searchParams.has("method") || url.searchParams.has("jsonrpc")) {
      return url.searchParams.getAll("method").length === 1 && readMethods.has(url.searchParams.get("method"));
    }
    return true;
  }
  if (request.method() !== "POST") return false;
  try {
    return readRpc(request.postDataJSON());
  } catch {
    return false;
  }
}

export async function installSafety(context, blocked, allowLocal) {
  await context.routeWebSocket("**/*", (socket) => {
    blocked.push({ url: socket.url(), method: "WEBSOCKET" });
    return socket.close();
  });
  await context.route("**/*", (route) => {
    const request = route.request();
    if (allowedRequest(request, allowLocal)) return route.continue();
    blocked.push({ url: request.url(), method: request.method() });
    return route.abort("blockedbyclient");
  });
  await context.addInitScript(() => {
    // No provider is injected. These getters also suppress standard injected-provider discovery.
    for (const name of ["ethereum", "coinbaseWalletExtension"]) {
      Object.defineProperty(window, name, { get: () => undefined, configurable: false });
    }
    window.addEventListener("eip6963:announceProvider", (event) => event.stopImmediatePropagation(), true);
  });
}
