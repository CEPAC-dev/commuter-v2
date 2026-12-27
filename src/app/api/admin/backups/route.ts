import { NextResponse } from "next/server";
import mongoose from "mongoose";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { connectDB } from "@/lib/db/mongoose";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await adminAuth();
  if (!auth.authorized) return auth.response;

  await connectDB();
  const db = mongoose.connection.db;
  if (!db) {
    return NextResponse.json({ error: "Database connection unavailable" }, { status: 503 });
  }

  const rawCols = await db.listCollections({}, { nameOnly: true }).toArray();
  const names = rawCols
    .map((c) => c.name)
    .filter((n) => !n.startsWith("system."))
    .sort((a, b) => a.localeCompare(b));

  const collections = await Promise.all(
    names.map(async (name) => {
      const col = db.collection(name);
      const [count, indexes] = await Promise.all([
        col.countDocuments({}),
        col.indexes().catch(() => []),
      ]);
      return {
        name,
        count,
        indexCount: indexes.length,
        isGridFsChunks: name.endsWith(".chunks"),
      };
    }),
  );

  const totalDocuments = collections.reduce((sum, c) => sum + c.count, 0);
  const migrationDocuments = collections
    .filter((c) => !c.isGridFsChunks)
    .reduce((sum, c) => sum + c.count, 0);

  return NextResponse.json({
    database: db.databaseName,
    checkedAt: new Date().toISOString(),
    totalCollections: collections.length,
    totalDocuments,
    migrationDocuments,
    collections,
  });
}
