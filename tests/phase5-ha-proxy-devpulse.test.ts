import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import test from "node:test";
import { PolyCloudClient } from "../src/cloud/client.js";
import { OsvClient } from "../src/compliance/osv.js";
import { ResilientHttpClient } from "../src/network/resilient-http.js";
import { DevPulseUnifiedExporter } from "../src/telemetry/devpulse-exporter.js";

test("Phase 5 (poly): HTTPS_PROXY CONNECT tunneling, circuit breakers, multi-region failover & DevPulse export", async () => {
  const received: unknown[] = [];
  const primaryDead = "http://127.0.0.1:1";
  const backup = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => {
      body += c;
    });
    req.on("end", () => {
      if (req.url?.startsWith("/api/v1/health")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            status: "healthy",
            version: "0.6.2",
            storageBackend: "r2",
            uptimeSeconds: 10,
          }),
        );
        return;
      }
      if (req.url?.startsWith("/v1/querybatch")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            results: [
              {
                vulns: [
                  {
                    id: "GHSA-failover-1",
                    summary: "Backup mirror advisory",
                    database_specific: { severity: "HIGH" },
                    affected: [
                      {
                        package: { ecosystem: "npm", name: "lodash" },
                        ranges: [{ type: "SEMVER", events: [{ fixed: "4.17.21" }] }],
                      },
                    ],
                  },
                ],
              },
            ],
          }),
        );
        return;
      }
      if (req.url === "/api/v1/ingest/unified") {
        received.push(JSON.parse(body));
        res.writeHead(202, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ accepted: 1 }));
        return;
      }
      res.writeHead(404).end();
    });
  });
  await new Promise<void>((res) => backup.listen(0, "127.0.0.1", res));
  const backupPort = (backup.address() as net.AddressInfo).port;
  const backupBase = `http://127.0.0.1:${backupPort}`;

  let connectCalls = 0;
  const proxy = http.createServer();
  proxy.on("connect", (req, clientSock, head) => {
    connectCalls++;
    const [host, portStr] = (req.url || "").split(":");
    const upstream = net.connect(Number(portStr) || 80, host, () => {
      clientSock.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length) upstream.write(head);
      upstream.pipe(clientSock);
      clientSock.pipe(upstream);
    });
    upstream.on("error", () => clientSock.destroy());
  });
  await new Promise<void>((res) => proxy.listen(0, "127.0.0.1", res));
  const proxyPort = (proxy.address() as net.AddressInfo).port;

  try {
    // 1. OSV mirror failover
    const osv = new OsvClient({
      osvMirrorUrl: primaryDead,
      failoverMirrorUrls: [backupBase],
    });
    const findings = await osv.queryPackages([
      { name: "lodash", ecosystem: "npm", version: "4.17.20", memberPath: "." },
    ]);
    assert.equal(findings.length, 1);
    assert.equal(findings[0].id, "GHSA-failover-1");

    // 2. PolyCloudClient multi-region failover + proxy tunnel
    const cloud = new PolyCloudClient({
      apiUrl: primaryDead,
      failoverUrls: [backupBase],
      token: "tok-123",
      proxyUrl: `http://127.0.0.1:${proxyPort}`,
    });
    const health = await cloud.healthCheck();
    assert.equal(health.ok, true);
    assert.ok(connectCalls >= 1);

    // 3. Unified DevPulse exporter + circuit breaker
    const exporter = new DevPulseUnifiedExporter({
      endpoints: [`${primaryDead}/api/v1/ingest/unified`, `${backupBase}/api/v1/ingest/unified`],
      apiKey: "dp-key",
    });
    const out = await exporter.publish({
      source: "poly",
      eventType: "opa_violation",
      severity: "high",
      action: "BLOCKED",
      projectId: "proj-1",
    });
    assert.equal(out.delivered, true);
    assert.equal(received.length, 1);

    const cbClient = new ResilientHttpClient({ failureThreshold: 1, maxRetries: 1 });
    await assert.rejects(() => cbClient.request([`${primaryDead}/fail`], { method: "GET" }));
    assert.equal(cbClient.breaker.isOpen(`${primaryDead}/fail`), true);
  } finally {
    proxy.closeAllConnections?.();
    await new Promise<void>((res) => proxy.close(() => res()));
    backup.closeAllConnections?.();
    await new Promise<void>((res) => backup.close(() => res()));
  }
});
