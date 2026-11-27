import { getGoogleClient } from "@/lib/google/client";

export async function createCalendarEvent(
  userId: string,
  {
    title,
    start,
    end,
  }: {
    title: string;
    start: string;
    end: string;
  },
) {
  const calendar = await getGoogleClient(userId, "calendar");

  return calendar.events.insert({
    calendarId: "primary",
    requestBody: {
      summary: title,
      start: {
        dateTime: start,
      },
      end: {
        dateTime: end,
      },
    },
  });
}
