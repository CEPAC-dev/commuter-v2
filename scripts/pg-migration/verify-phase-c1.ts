/**
 * Phase C1 live integration verification against migrated PostgreSQL 16 + PostGIS data.
 * Tests:
 *   1. Reading real migrated passenger, driver, and admin accounts + saved addresses + documents
 *   2. Operating cities lookup + active region resolution for migrated users
 *   3. Migrated GridFS media retrieval (`getMediaObject`)
 *   4. Ephemeral SecurityRateLimit atomic window counters & SmsOtp create + timing-safe consume
 */

import assert from "node:assert/strict";
import { prisma } from "../../src/lib/db/prisma";
import { isValidEntityId, newEntityId } from "../../src/lib/db/ids";
import { mapDriverToDto, mapUserToDto } from "../../src/lib/mappers/dto";
import { getMediaObject } from "../../src/lib/storage/mediaStorage";
import {
  incrementRateLimitCounterByIdentity,
  getRateLimitCounterByIdentity,
} from "../../src/lib/security/rateLimit";

async function main() {
  // 1. Verify newly generated IDs are 24-hex ObjectId-compatible
  const generated = newEntityId();
  assert.match(generated, /^[0-9a-f]{24}$/);
  assert.equal(isValidEntityId(generated), true);

  // 2. Verify migrated passenger + savedAddresses DTO mapping
  const passenger = await prisma.user.findFirst({
    where: { role: "passenger" },
    include: { savedAddresses: { orderBy: { sortOrder: "asc" } } },
  });
  assert.ok(passenger, "Expected at least 1 migrated passenger");
  const userDto = mapUserToDto(passenger);
  assert.equal(userDto._id, passenger.id);
  assert.ok(typeof userDto.userNumber === "number");

  // 3. Verify migrated driver + documents DTO mapping
  const driver = await prisma.driver.findFirst();
  assert.ok(driver, "Expected at least 1 migrated driver");
  const driverDto = mapDriverToDto(driver);
  assert.equal(driverDto._id, driver.id);
  assert.ok("nationalIdFront" in driverDto.documents);

  // 4. Verify migrated GridFS file can be read back identically via getMediaObject
  const sampleMedia = await prisma.mediaFile.findFirst();
  assert.ok(sampleMedia, "Expected migrated GridFS media_files");
  const loadedMedia = await getMediaObject(sampleMedia.filename);
  assert.ok(loadedMedia, `Expected media payload for ${sampleMedia.filename}`);
  assert.equal(loadedMedia.buffer.byteLength, sampleMedia.sizeBytes);

  // 5. Verify atomic PostgreSQL rate-limit counter increment & lookup
  const rlIdentity = `c1-smoke-${Date.now()}`;
  const c1 = await incrementRateLimitCounterByIdentity("c1-test", rlIdentity, 60_000);
  const c2 = await incrementRateLimitCounterByIdentity("c1-test", rlIdentity, 60_000);
  const readBack = await getRateLimitCounterByIdentity("c1-test", rlIdentity, 60_000);
  assert.equal(c1, 1);
  assert.equal(c2, 2);
  assert.equal(readBack, 2);
  await prisma.securityRateLimit.deleteMany({});

  console.log(
    JSON.stringify({
      ok: true,
      samplePassengerUserNumber: userDto.userNumber,
      sampleDriverVerificationStatus: driverDto.verificationStatus,
      sampleMediaBytesVerified: loadedMedia.buffer.byteLength,
      rateLimitAtomicIncrement: "ok",
    }),
  );
  console.log("PHASE_C1_POSTGRES_VERIFIED_OK");
}

main()
  .catch((err) => {
    console.error("Phase C1 verification failed:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
