package com.osrstaskmaster;

import java.text.NumberFormat;
import java.util.Locale;
import java.util.Map;

/** The panel's hiscores line, while Join the hiscores is on: your points, tasks and rank from an upload's reply. */
final class HiscoreText
{
	/** Joined, but no upload has come back with a score since. */
	static final String WAITING = "Your points show here after your next upload.";
	static final String LEAGUE = "League accounts aren't included.";

	private HiscoreText()
	{
	}

	static String line(Map<?, ?> reply)
	{
		Object part = reply.get("hiscore");
		if (!(part instanceof Map))
		{
			return "The server has no hiscores yet, so nothing is counted for now.";
		}
		Map<?, ?> h = (Map<?, ?>) part;
		long tasks = number(h.get("tasks"));
		String score = tasks == 0 ? "You're in. Finish a suggestion or goal for your first points."
			: fmt(number(h.get("pts"))) + " pts · " + fmt(tasks) + (tasks == 1 ? " task" : " tasks")
				+ (h.get("rank") instanceof Number ? " · rank " + fmt(number(h.get("rank"))) : "");
		return h.get("note") instanceof String ? score + " " + h.get("note") : score;
	}

	/** Whole numbers arrive from Gson as doubles. */
	private static long number(Object o)
	{
		return o instanceof Number ? ((Number) o).longValue() : 0;
	}

	private static String fmt(long n)
	{
		return NumberFormat.getIntegerInstance(Locale.ROOT).format(n);
	}
}
