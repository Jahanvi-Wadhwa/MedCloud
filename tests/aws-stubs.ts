// Local HTTP stand-ins for S3 and SES, used to run the REAL AWS SDK clients (request building, SigV4
// signing, XML/JSON parsing, error mapping) without any AWS account. They are NOT AWS: they only
// understand the few calls MedCloud makes, and they cannot tell us about IAM, bucket policy,
// encryption at rest, SES sandbox rules, throttling or real delivery.
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export interface RecordedRequest {
  method: string;
  url: string;
  headers: Record<string, string | string[] | undefined>;
  body: Buffer;
}

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return Buffer.concat(chunks);
}

/** Removes aws-chunked framing if the SDK used it for the upload body. */
function decodeAwsChunked(body: Buffer): Buffer {
  const out: Buffer[] = [];
  let i = 0;
  while (i < body.length) {
    const eol = body.indexOf("\r\n", i);
    if (eol === -1) break;
    const size = parseInt(body.subarray(i, eol).toString().split(";")[0], 16);
    if (!Number.isFinite(size) || size === 0) break;
    out.push(body.subarray(eol + 2, eol + 2 + size));
    i = eol + 2 + size + 2;
  }
  return Buffer.concat(out);
}

export interface Stub {
  endpoint: string;
  requests: RecordedRequest[];
  close(): Promise<void>;
}

function listen(server: Server): Promise<string> {
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)));
}
const closer = (server: Server) => () => new Promise<void>((res) => { server.close(() => res()); server.closeAllConnections?.(); });

export interface S3Stub extends Stub {
  objects: Map<string, { bytes: Buffer; headers: RecordedRequest["headers"] }>;
  /** Make every request fail with this S3 error code (e.g. "AccessDenied") until cleared. */
  failWith?: { status: number; code: string };
}

export async function startS3Stub(bucket: string): Promise<S3Stub> {
  const objects: S3Stub["objects"] = new Map();
  const requests: RecordedRequest[] = [];
  const stub = { requests, objects } as S3Stub;
  const xml = (status: number, code: string) => ({ status, body: `<?xml version="1.0" encoding="UTF-8"?><Error><Code>${code}</Code><Message>${code}</Message></Error>` });
  const server = createServer(async (req, res) => {
    const body = await readBody(req);
    requests.push({ method: req.method ?? "", url: req.url ?? "", headers: req.headers, body });
    const send = (status: number, payload: Buffer | string = "", headers: Record<string, string> = {}) => {
      res.writeHead(status, headers);
      res.end(payload);
    };
    if (stub.failWith) {
      const e = xml(stub.failWith.status, stub.failWith.code);
      return send(e.status, e.body, { "content-type": "application/xml" });
    }
    const path = decodeURIComponent((req.url ?? "").split("?")[0]);
    const prefix = `/${bucket}/`;
    if (!path.startsWith(prefix)) { const e = xml(404, "NoSuchBucket"); return send(e.status, e.body, { "content-type": "application/xml" }); }
    const key = path.slice(prefix.length);
    if (req.method === "PUT") {
      const enc = String(req.headers["content-encoding"] ?? "");
      const data = enc.includes("aws-chunked") || req.headers["x-amz-content-sha256"]?.toString().startsWith("STREAMING") ? decodeAwsChunked(body) : body;
      objects.set(key, { bytes: data, headers: req.headers });
      return send(200, "", { etag: '"stub-etag"' });
    }
    if (req.method === "GET") {
      const o = objects.get(key);
      if (!o) { const e = xml(404, "NoSuchKey"); return send(e.status, e.body, { "content-type": "application/xml" }); }
      return send(200, o.bytes, { "content-type": String(o.headers["content-type"] ?? "application/octet-stream"), "content-length": String(o.bytes.length), etag: '"stub-etag"' });
    }
    if (req.method === "DELETE") {
      objects.delete(key);
      return send(204);
    }
    return send(405);
  });
  stub.endpoint = await listen(server);
  stub.close = closer(server);
  return stub;
}

export interface SesStub extends Stub {
  /** Parsed JSON bodies of accepted SendEmail calls. */
  sent: Array<Record<string, unknown>>;
  /** Respond to the next N sends with this SES error. */
  failNext: number;
  failure: { status: number; type: string };
}

export async function startSesStub(): Promise<SesStub> {
  const requests: RecordedRequest[] = [];
  const stub = { requests, sent: [], failNext: 0, failure: { status: 400, type: "MessageRejected" } } as unknown as SesStub;
  const server = createServer(async (req, res) => {
    const body = await readBody(req);
    requests.push({ method: req.method ?? "", url: req.url ?? "", headers: req.headers, body });
    if (req.method === "POST" && req.url === "/v2/email/outbound-emails") {
      if (stub.failNext > 0) {
        stub.failNext--;
        res.writeHead(stub.failure.status, { "content-type": "application/json", "x-amzn-errortype": stub.failure.type });
        return res.end(JSON.stringify({ message: "stub failure; contains secret-looking text user@example.com" }));
      }
      stub.sent.push(JSON.parse(body.toString("utf8")));
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ MessageId: "stub-message-id" }));
    }
    res.writeHead(404);
    res.end();
  });
  stub.endpoint = await listen(server);
  stub.close = closer(server);
  return stub;
}
