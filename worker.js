export default {
  async fetch(request, env, ctx) {
    try {
      const targetHost = "chromiumclient.com";
      const incomingUrl = new URL(request.url);
      const workerHost = incomingUrl.host;

      // 1. Voorkom dat Cloudflare Dashboard preview je browser laat vastlopen
      const referer = request.headers.get("Referer") || "";
      const secFetchDest = request.headers.get("Sec-Fetch-Dest") || "";
      if (referer.includes("https://cloudflare.com") || secFetchDest === "iframe") {
        return new Response("Preview disabled", {
          status: 200,
          headers: { "Content-Type": "text/plain" }
        });
      }

      // 2. Blokkeer Service Workers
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

      // 3. Bouw upstream request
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

      newHeaders.delete("Content-Encoding");
      newHeaders.delete("Content-Length");
      newHeaders.delete("Content-Security-Policy");
      newHeaders.delete("Content-Security-Policy-Report-Only");
      newHeaders.delete("X-Frame-Options");
      newHeaders.set("Access-Control-Allow-Origin", "*");
      newHeaders.set("Cross-Origin-Opener-Policy", "same-origin");
      newHeaders.set("Cross-Origin-Embedder-Policy", "credentialless");

      if (newHeaders.has("Location")) {
        newHeaders.set("Location", newHeaders.get("Location").replaceAll(targetHost, workerHost));
      }

      // 4. Pas alleen kleine HTML-pagina's aan (voorkomt 128MB RAM-crash op grote JS/WASM bestanden!)
      const contentType = newHeaders.get("Content-Type") || "";
      if (contentType.includes("text/html") && response.status === 200) {
        let text = await response.text();
        text = text.replaceAll(targetHost, workerHost);

        const helperScript = `
          <script>
            if ('serviceWorker' in navigator) {
              navigator.serviceWorker.getRegistrations().then(regs => {
                for (let reg of regs) reg.unregister();
              });
            }
          </script>
        `;
        if (text.includes("</head>")) {
          text = text.replace("</head>", helperScript + "</head>");
        }

        return new Response(text, {
          status: response.status,
          statusText: response.statusText,
          headers: newHeaders
        });
      }

      // 5. Stream alle overige bestanden (JS, WASM, EPK, JSON, 304) direct door
      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers: newHeaders
      });
    } catch (err) {
      return new Response("Worker Error: " + (err && err.stack ? err.stack : String(err)), {
        status: 500,
        headers: { "Content-Type": "text/plain" }
      });
    }
  }
};
