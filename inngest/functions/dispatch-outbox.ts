import { cron } from "inngest";

import { inngest } from "@/inngest/client";
import {
  claimOutboxEvents,
  markOutboxEventDelivered,
  scheduleOutboxRetry,
} from "@/db/repositories/outbox.repository";

const BATCH_SIZE = 10;
const CLAIM_LEASE_MS = 5 * 60 * 1000;

const BASE_RETRY_DELAY_MS = 5_000;
const MAX_RETRY_DELAY_MS = 15 * 60 * 1000;

const DELIVERY_ERROR_CODE = "INNGEST_DELIVERY_FAILED";

function getRetryDelayMs(attempts: number): number {
  const exponent = Math.min(Math.max(attempts - 1, 0), 10);

  return Math.min(BASE_RETRY_DELAY_MS * 2 ** exponent, MAX_RETRY_DELAY_MS);
}

export const dispatchOutbox = inngest.createFunction(
  {
    id: "dispatch-outbox",
    triggers: [cron("* * * * *")],
  },
  async ({ step }) => {
    // Claim events in a short database transaction.
    const events = await step.run("claim-outbox-events", async () => {
      return claimOutboxEvents(BATCH_SIZE, CLAIM_LEASE_MS);
    });

    if (events.length === 0) {
      return {
        claimed: 0,
        delivered: 0,
        retryScheduled: 0,
        claimLost: 0,
      };
    }

    let delivered = 0;
    let retryScheduled = 0;
    let claimLost = 0;

    for (const event of events) {
      if (!event.claimToken) {
        throw new Error(`Outbox event ${event.id} has no claim token`);
      }

      const outcome = await step.run(`deliver-outbox-${event.id}`, async () => {
        try {
          // Stable event ID protects against duplicate starts.
          await inngest.send({
            id: event.id,
            name: event.eventName,
            data: event.payload,
          });
        } catch {
          // Schedule retry only if this dispatcher still owns the claim.
          const scheduled = await scheduleOutboxRetry(
            event.id,
            event.claimToken!,
            DELIVERY_ERROR_CODE,
            getRetryDelayMs(event.attempts),
          );

          return scheduled ? "retry_scheduled" : "claim_lost";
        }

        // A successful send does not automatically mean the DB update
        // succeeded. If it fails, let Inngest retry this durable step.
        const marked = await markOutboxEventDelivered(
          event.id,
          event.claimToken!,
        );

        return marked ? "delivered" : "claim_lost";
      });

      if (outcome === "delivered") {
        delivered++;
      } else if (outcome === "retry_scheduled") {
        retryScheduled++;
      } else {
        claimLost++;
      }
    }

    return {
      claimed: events.length,
      delivered,
      retryScheduled,
      claimLost,
    };
  },
);
