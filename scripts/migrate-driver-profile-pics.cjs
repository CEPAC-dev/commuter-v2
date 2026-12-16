/* eslint-disable @typescript-eslint/no-require-imports */
const { loadEnvConfig } = require("@next/env");
const { MongoClient } = require("mongodb");

async function migrateDriverProfilePics(db) {
  const drivers = db.collection("drivers");
  const users = db.collection("users");
  let moved = 0;
  let removed = 0;
  let unresolved = 0;
  let invalid = 0;

  const cursor = drivers
    .find({ "documents.profilePic": { $type: "string", $ne: "" } })
    .project({ userId: 1, "documents.profilePic": 1 });

  for await (const driver of cursor) {
    const profilePic = driver.documents?.profilePic;
    if (
      typeof profilePic !== "string" ||
      !/^\/(?:api\/upload\/[A-Za-z0-9-]+|assets\/uploads\/[A-Za-z0-9/_-]+)\.[A-Za-z0-9]+$/.test(
        profilePic,
      )
    ) {
      invalid += 1;
      continue;
    }

    const user = await users.findOne(
      { _id: driver.userId },
      { projection: { profilePic: 1 } },
    );
    if (!user) {
      unresolved += 1;
      continue;
    }

    if (typeof user.profilePic !== "string" || !user.profilePic.trim()) {
      const result = await users.updateOne(
        {
          _id: user._id,
          $or: [
            { profilePic: { $exists: false } },
            { profilePic: null },
            { profilePic: "" },
          ],
        },
        { $set: { profilePic } },
      );
      moved += result.modifiedCount;
    }

    const result = await drivers.updateOne(
      { _id: driver._id },
      { $unset: { "documents.profilePic": "" } },
    );
    removed += result.modifiedCount;
  }

  return { moved, removed, unresolved, invalid };
}

async function main() {
  loadEnvConfig(process.cwd());
  if (!process.env.MONGODB_URI) throw new Error("MONGODB_URI is not set");

  const client = new MongoClient(process.env.MONGODB_URI);
  try {
    await client.connect();
    const result = await migrateDriverProfilePics(
      client.db(process.env.DB_NAME),
    );
    console.log(
      `Driver profile pictures: ${result.moved} moved, ${result.removed} legacy fields removed, ${result.unresolved} without a user, ${result.invalid} invalid paths left unchanged`,
    );
    if (result.unresolved || result.invalid) {
      throw new Error("Some legacy driver profile pictures need manual review.");
    }
  } finally {
    await client.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
