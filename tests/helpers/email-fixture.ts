import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";

import { db } from "@/db/db";
import { user } from "@/db/auth-schema";
import { googleAccounts } from "@/db/google-account-schema";
import { outboxEvents } from "@/db/outbox-schema";

export async function createEmailFixture() {
  const userId = `test_${randomUUID()}`;
  const uniqueId = randomUUID();

  await db.insert(user).values({
    id: userId,
    name: "Integration Test User",
    email: `test-${uniqueId}@example.com`,
  });

  try {
    const [account] = await db
      .insert(googleAccounts)
      .values({
        userId,
        googleSubject: `test-google-${uniqueId}`,
        email: `google-${uniqueId}@example.com`,
      })
      .returning({ id: googleAccounts.id });

    if (!account) {
      throw new Error("Failed to create test Google account");
    }

    return {
      userId,
      googleAccountId: account.id,

      async cleanup() {
        // Outbox events deliberately have no FK to Google accounts.
        await db
          .delete(outboxEvents)
          .where(
            sql`${outboxEvents.payload} ->> 'googleAccountId' = ${account.id}`,
          );

        // Cascades through Google account, threads, emails and analyses.
        await db.delete(user).where(eq(user.id, userId));
      },
    };
  } catch (error) {
    await db.delete(user).where(eq(user.id, userId));
    throw error;
  }
}
