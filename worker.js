export default {
  async fetch(request, env, ctx) {
    // Voorkom alleen dat Cloudflare Dashboard preview je tab laat vastlopen
    const referer = request.headers.get("Referer") || "";
    const secFetchDest = request.headers.get("Sec-Fetch-Dest") || "";
    if (referer.includes("https://cloudflare.com") || secFetchDest === "iframe") {
      return new Response("Preview disabled", { status: 200 });
    }

    const targetHost = "chromiumclient.com";
    const url = new URL(request.url);
    url.hostname = targetHost;
    url.protocol = "https:";

    const headers = new Headers(request.headers);
    headers.set("Host", targetHost);
    if (headers.has("Origin")) {
      headers.set("Origin", `https://${targetHost}`);
    }
    if (headers.has("Referer")) {
      headers.set("Referer", url.toString());
    }

    const modifiedRequest = new Request(url.toString(), {
      method: request.method,
      headers: headers,
      body: request.method !== "GET" && request.method !== "HEAD" ? request.body : null,
      redirect: "follow"
    });

    const response = await fetch(modifiedRequest);

    const newHeaders = new Headers(response.headers);
    newHeaders.delete("Content-Security-Policy");
    newHeaders.delete("X-Frame-Options");
    newHeaders.set("Access-Control-Allow-Origin", "*");

    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: newHeaders
    });
  }
};
