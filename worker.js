export default {
  async fetch(request, env, ctx) {
    const targetHost = "chromiumclient.com";
    const incomingUrl = new URL(request.url);
    const workerHost = incomingUrl.host;

    // 1. Prevent Cloudflare Dashboard's live preview iframe from freezing your browser tab
    const referer = request.headers.get("Referer") || "";
    const secFetchDest = request.headers.get("Sec-Fetch-Dest") || "";
    if (referer.includes("https://cloudflare.com") || secFetchDest === "iframe") {
      return new Response("Preview disabled to prevent browser freeze.", {
        status: 200,
        headers: { "Content-Type": "text/plain" }
      });
    }

    // 2. Disable Service Workers so broken offline caches don't eat RAM or loop infinitely
    if (
      incomingUrl.pathname.endsWith("sw.js") ||
      incomingUrl.pathname.includes("service-worker") ||
      incomingUrl.pathname.includes("workbox")
    ) {
      return new Response("// Service worker disabled", {
        status: 200,
        headers: { "Content-Type": "application/javascript" }
      });
    }

    // 3. Build clean upstream request to chromiumclient.com
    const targetUrl = new URL(request.url);
    targetUrl.hostname = targetHost;
    targetUrl.protocol = "https:";
    targetUrl.port = "";

    const headers = new Headers(request.headers);
    headers.set("Host", targetHost);
    headers.delete("cf-connecting-ip");
    headers.delete("cf-ipcountry");
    headers.delete("cf-ray");
    headers.delete("cf-visitor");
    headers.delete("x-forwarded-for");
    headers.delete("x-forwarded-proto");

    if (headers.has("Origin")) {
      headers.set("Origin", `https://${targetHost}`);
    }
    if (headers.has("Referer")) {
      headers.set("Referer", headers.get("Referer").replaceAll(workerHost, targetHost));
    }

    const modifiedRequest = new Request(targetUrl.toString(), {
      method: request.method,
      headers: headers,
      body: request.method !== "GET" && request.method !== "HEAD" ? request.body : null,
      redirect: "manual"
    });

    const response = await fetch(modifiedRequest);
    const newHeaders = new Headers(response.headers);

    // 4. Strip headers that corrupt WASM, EPK, and JSON streams in EaglerVirtualFileAccessor
    newHeaders.delete("Content-Encoding");
    newHeaders.delete("Content-Length");
    newHeaders.delete("Content-Security-Policy");
    newHeaders.delete("Content-Security-Policy-Report-Only");
    newHeaders.delete("X-Frame-Options");
    newHeaders.set("Access-Control-Allow-Origin", "*");

    // 5. Enable Cross-Origin Isolation so WebAssembly gets max memory & multi-threading headroom
    newHeaders.set("Cross-Origin-Opener-Policy", "same-origin");
    newHeaders.set("Cross-Origin-Embedder-Policy", "credentialless");

    // 6. Rewrite redirects back to your Worker domain so HTML never leaks into JSON requests
    if (newHeaders.has("Location")) {
      newHeaders.set("Location", newHeaders.get("Location").replaceAll(targetHost, workerHost));
    }

    // 7. Rewrite hardcoded domain strings in HTML, JS, and JSON responses
    const contentType = newHeaders.get("Content-Type") || "";
    if (
      contentType.includes("text/html") ||
      contentType.includes("javascript") ||
      contentType.includes("application/json")
    ) {
      let text = await response.text();
      text = text.replaceAll(targetHost, workerHost);

      // Inject lightweight performance & crash-protection defaults for heavy servers
      if (contentType.includes("text/html")) {
        const helperScript = `
          <script>
            // Unregister any previously stuck service workers on load
            if ('serviceWorker' in navigator) {
              navigator.serviceWorker.getRegistrations().then(regs => {
                for (let reg of regs) reg.unregister();
              });
            }
          </script>
        `;
        text = text.replace("</head>", helperScript + "</head>");
      }

      return new Response(text, {
        status: response.status,
        statusText: response.statusText,
        headers: newHeaders
      });
    }

    // 8. Stream binary assets (.wasm, .epk, textures, audio) directly without memory buffering
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: newHeaders
    });
  }
};
