import { POLY_VERSION } from "../version.js";
import { handleToolCall } from "./handlers.js";
import { handleResourceRead, POLY_MCP_RESOURCES } from "./resources.js";
import { POLY_MCP_TOOLS } from "./tools.js";
import type { JsonRpcRequest, JsonRpcResponse } from "./types.js";

export class PolyMcpServer {
  private workspaceDir: string;
  private isRunning = false;

  constructor(workspaceDir = process.cwd()) {
    this.workspaceDir = workspaceDir;
  }

  /**
   * Starts the stdio JSON-RPC MCP server.
   */
  start(): void {
    if (this.isRunning) return;
    this.isRunning = true;

    let rawBuffer = Buffer.alloc(0);

    const dispatchJsonPayload = async (jsonPayload: string) => {
      const trimmed = jsonPayload.trim();
      if (!trimmed.startsWith("{")) return;
      try {
        const request = JSON.parse(trimmed) as JsonRpcRequest;
        const response = await this.handleRequest(request);
        if (response) {
          this.sendResponse(response);
        }
      } catch (err) {
        this.sendResponse({
          jsonrpc: "2.0",
          id: null,
          error: {
            code: -32700,
            message: `Parse error: ${(err as Error).message}`,
          },
        });
      }
    };

    const drainBuffer = async () => {
      while (rawBuffer.length > 0) {
        const preview = rawBuffer.toString("utf8", 0, Math.min(rawBuffer.length, 256));
        if (/^Content-Length:\s*\d+/i.test(preview.trimStart())) {
          let headerEnd = rawBuffer.indexOf("\r\n\r\n");
          let sepLen = 4;
          if (headerEnd === -1) {
            headerEnd = rawBuffer.indexOf("\n\n");
            sepLen = 2;
          }
          if (headerEnd === -1) break;

          const headerStr = rawBuffer.slice(0, headerEnd).toString("utf8");
          const match = headerStr.match(/Content-Length:\s*(\d+)/i);
          if (!match) {
            rawBuffer = rawBuffer.slice(headerEnd + sepLen);
            continue;
          }
          const contentLen = Number.parseInt(match[1], 10);
          const bodyStart = headerEnd + sepLen;
          if (rawBuffer.length < bodyStart + contentLen) break;

          const body = rawBuffer.slice(bodyStart, bodyStart + contentLen).toString("utf8");
          rawBuffer = rawBuffer.slice(bodyStart + contentLen);
          await dispatchJsonPayload(body);
          continue;
        }

        const nlIdx = rawBuffer.indexOf(0x0a);
        if (nlIdx === -1) break;
        const line = rawBuffer.slice(0, nlIdx).toString("utf8");
        rawBuffer = rawBuffer.slice(nlIdx + 1);
        await dispatchJsonPayload(line);
      }
    };

    let processingChain = Promise.resolve();
    process.stdin.on("data", (chunk: Buffer | string) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, "utf8");
      rawBuffer = Buffer.concat([rawBuffer, buf]);
      processingChain = processingChain.then(() => drainBuffer());
    });

    process.on("SIGINT", () => this.stop());
    process.on("SIGTERM", () => this.stop());
  }

  stop(): void {
    this.isRunning = false;
    process.exit(0);
  }

  /**
   * Dispatches incoming JSON-RPC 2.0 requests to the appropriate MCP capability.
   */
  async handleRequest(request: JsonRpcRequest): Promise<JsonRpcResponse | null> {
    const { id, method, params } = request;

    // Handle notifications (no response required)
    if (method.startsWith("notifications/")) {
      return null;
    }

    switch (method) {
      case "initialize": {
        return {
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion: "2024-11-05",
            capabilities: {
              tools: {},
              resources: {},
            },
            serverInfo: {
              name: "poly-mcp",
              version: POLY_VERSION,
            },
          },
        };
      }

      case "ping": {
        return {
          jsonrpc: "2.0",
          id,
          result: {},
        };
      }

      case "tools/list": {
        return {
          jsonrpc: "2.0",
          id,
          result: {
            tools: POLY_MCP_TOOLS,
          },
        };
      }

      case "tools/call": {
        const toolName = String(params?.name || "");
        const toolArgs = (params?.arguments || {}) as Record<string, unknown>;

        if (!toolArgs.workspaceDir) {
          toolArgs.workspaceDir = this.workspaceDir;
        }

        const callResult = await handleToolCall(toolName, toolArgs, this.workspaceDir);
        return {
          jsonrpc: "2.0",
          id,
          result: callResult,
        };
      }

      case "resources/list": {
        return {
          jsonrpc: "2.0",
          id,
          result: {
            resources: POLY_MCP_RESOURCES,
          },
        };
      }

      case "resources/read": {
        const uri = String(params?.uri || "");
        try {
          const content = handleResourceRead(uri, this.workspaceDir);
          return {
            jsonrpc: "2.0",
            id,
            result: {
              contents: [content],
            },
          };
        } catch (err) {
          return {
            jsonrpc: "2.0",
            id,
            error: {
              code: -32602,
              message: (err as Error).message,
            },
          };
        }
      }

      default: {
        return {
          jsonrpc: "2.0",
          id,
          error: {
            code: -32601,
            message: `Method not found: '${method}'`,
          },
        };
      }
    }
  }

  private sendResponse(response: JsonRpcResponse): void {
    process.stdout.write(`${JSON.stringify(response)}\n`);
  }
}
