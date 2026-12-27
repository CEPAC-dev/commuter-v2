import { once } from "node:events";
import { Readable } from "node:stream";
import { createGzip } from "node:zlib";
import { NextRequest, NextResponse } from "next/server";
import mongoose from "mongoose";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { connectDB } from "@/lib/db/mongoose";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const EJSON = mongoose.mongo.BSON.EJSON;

export async function GET(req: NextRequest) {
  const auth = await adminAuth();
  if (!auth.authorized) return auth.response;

  await connectDB();
  const db = mongoose.connection.db;
  if (!db) {
    return NextResponse.json({ error: "Database connection unavailable" }, { status: 503 });
  }

  const scope = req.nextUrl.searchParams.get("scope") ?? "migration";
  const singleCol = req.nextUrl.searchParams.get("collection")?.trim() ?? "";

  if (!["all", "migration", "collection"].includes(scope)) {
    return NextResponse.json({ error: "Invalid scope" }, { status: 400 });
  }

  const allCols = (await db.listCollections({}, { nameOnly: true }).toArray())
    .map((c) => c.name)
    .filter((n) => !n.startsWith("system."))
    .sort((a, b) => a.localeCompare(b));

  let targetCols: string[];
  if (scope === "collection") {
    if (!singleCol || !allCols.includes(singleCol)) {
      return NextResponse.json({ error: "Collection not found" }, { status: 404 });
    }
    targetCols = [singleCol];
  } else if (scope === "migration") {
    targetCols = allCols.filter((n) => !n.endsWith(".chunks"));
  } else {
    targetCols = allCols;
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const dbName = db.databaseName || "commuter";
  const label =
    scope === "collection"
      ? `${dbName}-${singleCol}-${stamp}`
      : `${dbName}-${scope}-${stamp}`;

  const gzip = createGzip({ level: 6 });

  const writeLine = async (line: string) => {
    if (!gzip.write(line)) {
      await once(gzip, "drain");
    }
  };

  (async () => {
    try {
      const exportedAt = new Date().toISOString();
      await writeLine(
        JSON.stringify({
          type: "header",
          version: 1,
          format: "mongodb-ejson-ndjson",
          database: dbName,
          scope,
          exportedAt,
          collections: targetCols,
        }) + "\n",
      );

      let totalDocuments = 0;

      for (const colName of targetCols) {
        if (req.signal.aborted) break;
        const col = db.collection(colName);
        const [expectedCount, indexes] = await Promise.all([
          col.countDocuments({}),
          col.indexes().catch(() => []),
        ]);

        await writeLine(
          EJSON.stringify(
            {
              type: "collection",
              name: colName,
              expectedCount,
              indexes,
            },
            { relaxed: false },
          ) + "\n",
        );

        const cursor = col.find({}).batchSize(250);
        try {
          for await (const doc of cursor) {
            if (req.signal.aborted) break;
            await writeLine(
              `{"type":"doc","collection":${JSON.stringify(colName)},"doc":${EJSON.stringify(doc, { relaxed: false })}}\n`,
            );
            totalDocuments += 1;
          }
        } finally {
          await cursor.close().catch(() => {});
        }
      }

      if (!req.signal.aborted) {
        await writeLine(
          JSON.stringify({
            type: "footer",
            complete: true,
            database: dbName,
            scope,
            totalCollections: targetCols.length,
            totalDocuments,
            finishedAt: new Date().toISOString(),
          }) + "\n",
        );
      }
      gzip.end();
    } catch (err) {
      gzip.destroy(err instanceof Error ? err : new Error("Export stream failed"));
    }
  })();

  const webStream = Readable.toWeb(gzip) as ReadableStream<Uint8Array>;

  return new Response(webStream, {
    status: 200,
    headers: {
      "Content-Type": "application/gzip",
      "Content-Disposition": `attachment; filename="${label}.ejson.ndjson.gz"`,
      "Cache-Control": "no-store",
    },
  });
}
