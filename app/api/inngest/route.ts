import { serve } from "inngest/next";

import { inngest } from "@/inngest/client";
import { dispatchOutbox } from "@/inngest/functions/dispatch-outbox";
import { analyzeEmailFunction } from "@/inngest/functions/analyze-email";

export const { GET, POST, PUT } = serve({
  client: inngest,
  functions: [dispatchOutbox, analyzeEmailFunction],
});
