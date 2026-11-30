package com.osrstaskmaster;

import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * The player's own pace: kills per hour per boss (from kill-count chat messages) and per Slayer
 * task (from the task's count going down), so the website can say "at your pace" instead of a
 * wiki rate or a rough guess.
 *
 * Only totals are kept and sent: for each name, how many of the latest kills were timed and how
 * many seconds they took, and the day it was last measured. When each kill happened is never kept,
 * and the last reading per name lives in memory only, so a pause between sessions is never counted.
 * Not thread-safe: use it from the client thread.
 */
final class KillPace
{
	/** A longer gap between two readings is a break (or a bank trip that turned into one), not killing time. */
	static final long MAX_GAP_MS = 45 * 60_000L;
	/** Only the latest this many kills count, so the pace follows better gear and practice. */
	static final int RECENT_KILLS = 50;

	/** One timed stretch: `kills` kills in `seconds` seconds. */
	static final class Span
	{
		int kills;
		long seconds;

		Span(int kills, long seconds)
		{
			this.kills = kills;
			this.seconds = seconds;
		}
	}

	/** Everything kept for one name: its latest timed stretches, and the day (UTC) of the last one. */
	static final class Entry
	{
		List<Span> spans = new ArrayList<>();
		String day;

		int kills()
		{
			int n = 0;
			for (Span s : spans)
			{
				n += s.kills;
			}
			return n;
		}

		long seconds()
		{
			long n = 0;
			for (Span s : spans)
			{
				n += s.seconds;
			}
			return n;
		}
	}

	/** The last reading per name: a count that only goes up while killing, and when it was read. */
	private static final class Reading
	{
		final long count;
		final long at;

		Reading(long count, long at)
		{
			this.count = count;
			this.at = at;
		}
	}

	/** The last reading per name (lower case). The saved entries live in the caller's map (ProgressStore). */
	private final Map<String, Reading> last = new HashMap<>();

	/**
	 * A kill count was read: `count` for `name` at `now` (epoch millis). When the count went up
	 * since the last reading of the same session and not too long ago, that stretch is added to
	 * `entries` (matched to an existing name whatever its capitals). Returns true if it was.
	 */
	boolean killCount(Map<String, Entry> entries, String name, long count, long now)
	{
		if (name == null || name.isEmpty())
		{
			return false;
		}
		String key = keyFor(entries, name);
		Reading before = last.put(key.toLowerCase(), new Reading(count, now));
		if (before == null || count <= before.count || now - before.at > MAX_GAP_MS || now <= before.at)
		{
			return false;
		}
		Entry e = entries.computeIfAbsent(key, k -> new Entry());
		e.spans.add(new Span((int) Math.min(Integer.MAX_VALUE, count - before.count), (now - before.at) / 1000));
		// Keep only the latest RECENT_KILLS kills (dropping whole stretches, oldest first).
		while (e.spans.size() > 1 && e.kills() - e.spans.get(0).kills >= RECENT_KILLS)
		{
			e.spans.remove(0);
		}
		e.day = Instant.ofEpochMilli(now).atZone(ZoneOffset.UTC).toLocalDate().toString();
		return true;
	}

	/**
	 * The Slayer task's count changed: `remaining` of `task` left at `now`. Kills on the task are
	 * the count going down; a new task (the count going up) starts from there.
	 */
	boolean slayerCount(Map<String, Entry> entries, String task, int remaining, long now)
	{
		return killCount(entries, task, -(long) remaining, now);
	}

	/** Leaving the world (logout, hop, lost connection): the next reading starts a new stretch. */
	void pause()
	{
		last.clear();
	}

	/** Kills per hour for an entry, to one decimal, or 0 when nothing is timed yet. */
	static double perHour(Entry e)
	{
		long secs = e.seconds();
		return secs <= 0 ? 0 : Math.round(e.kills() * 36000.0 / secs) / 10.0;
	}

	/**
	 * What goes in the profile: { name: { perHour, kills, day } } for every name with a timed
	 * kill, in the order they were first seen.
	 */
	static Map<String, Object> forProfile(Map<String, Entry> entries)
	{
		Map<String, Object> out = new LinkedHashMap<>();
		for (Map.Entry<String, Entry> me : entries.entrySet())
		{
			Entry e = me.getValue();
			if (e == null || e.kills() <= 0 || e.seconds() <= 0)
			{
				continue;
			}
			Map<String, Object> m = new LinkedHashMap<>();
			m.put("perHour", perHour(e));
			m.put("kills", e.kills());
			m.put("day", e.day);
			out.put(me.getKey(), m);
		}
		return out;
	}

	/** The key an existing entry uses for `name` (any capitals), or `name` itself. */
	private static String keyFor(Map<String, Entry> entries, String name)
	{
		for (String k : entries.keySet())
		{
			if (k.equalsIgnoreCase(name))
			{
				return k;
			}
		}
		return name;
	}
}
