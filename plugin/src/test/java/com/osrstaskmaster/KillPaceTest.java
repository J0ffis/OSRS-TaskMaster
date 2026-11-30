package com.osrstaskmaster;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.util.LinkedHashMap;
import java.util.Map;
import org.junit.Test;

public class KillPaceTest
{
	private static final long MIN = 60_000L;
	private static final long T0 = 1_764_000_000_000L; // 2025-11-24, any fixed time works

	@Test
	public void killsInARowAreTimed()
	{
		KillPace p = new KillPace();
		Map<String, KillPace.Entry> e = new LinkedHashMap<>();
		assertFalse("the first reading only starts the clock", p.killCount(e, "Zulrah", 100, T0));
		for (int i = 1; i <= 10; i++)
		{
			assertTrue(p.killCount(e, "Zulrah", 100 + i, T0 + i * 3 * MIN));
		}
		KillPace.Entry z = e.get("Zulrah");
		assertEquals(10, z.kills());
		assertEquals(30 * 60, z.seconds());
		assertEquals(20.0, KillPace.perHour(z), 0.001);
	}

	@Test
	public void breaksHopsAndOldCountsAreNotKillingTime()
	{
		KillPace p = new KillPace();
		Map<String, KillPace.Entry> e = new LinkedHashMap<>();
		p.killCount(e, "Vorkath", 10, T0);
		assertFalse("a break longer than the limit", p.killCount(e, "Vorkath", 11, T0 + KillPace.MAX_GAP_MS + MIN));
		assertTrue(p.killCount(e, "Vorkath", 12, T0 + KillPace.MAX_GAP_MS + 3 * MIN));
		p.pause(); // hopped worlds
		assertFalse("the first kill after a hop starts a new stretch", p.killCount(e, "Vorkath", 13, T0 + KillPace.MAX_GAP_MS + 5 * MIN));
		assertFalse("a lower count (an older reading) isn't a kill", p.killCount(e, "Vorkath", 12, T0 + KillPace.MAX_GAP_MS + 6 * MIN));
		assertEquals(1, e.get("Vorkath").kills());
	}

	@Test
	public void onlyTheLatestKillsCountAndCapitalsDontSplitAName()
	{
		KillPace p = new KillPace();
		Map<String, KillPace.Entry> e = new LinkedHashMap<>();
		p.killCount(e, "Zulrah", 0, T0);
		// 60 slow kills, then the player gets faster.
		for (int i = 1; i <= 60; i++)
		{
			p.killCount(e, "Zulrah", i, T0 + i * 6 * MIN);
		}
		for (int i = 61; i <= 120; i++)
		{
			p.killCount(e, i % 2 == 0 ? "zulrah" : "Zulrah", i, T0 + 360 * MIN + (i - 60) * 2 * MIN);
		}
		assertEquals("one entry", 1, e.size());
		KillPace.Entry z = e.get("Zulrah");
		assertEquals(KillPace.RECENT_KILLS, z.kills());
		assertEquals("only the fast kills are left", 30.0, KillPace.perHour(z), 0.001);
	}

	@Test
	public void slayerKillsAreTheCountGoingDownAndANewTaskStartsOver()
	{
		KillPace p = new KillPace();
		Map<String, KillPace.Entry> e = new LinkedHashMap<>();
		p.slayerCount(e, "Abyssal demons", 140, T0);
		for (int i = 1; i <= 12; i++)
		{
			assertTrue(p.slayerCount(e, "Abyssal demons", 140 - i, T0 + i * 30_000L));
		}
		assertEquals(120.0, KillPace.perHour(e.get("Abyssal demons")), 0.001);
		// A new task of the same creature: the count goes up, which isn't a kill.
		assertFalse(p.slayerCount(e, "Abyssal demons", 200, T0 + 20 * MIN));
		assertFalse("a task that can't be read is skipped", p.slayerCount(e, null, 199, T0 + 21 * MIN));
		assertEquals(12, e.get("Abyssal demons").kills());
	}

	@Test
	public void theProfileGetsTotalsAndTheDayOnly()
	{
		KillPace p = new KillPace();
		Map<String, KillPace.Entry> e = new LinkedHashMap<>();
		p.killCount(e, "Vorkath", 5, T0);
		p.killCount(e, "Vorkath", 7, T0 + 4 * MIN);
		p.killCount(e, "Zulrah", 1, T0); // one reading only: nothing timed, not sent
		Map<String, Object> out = KillPace.forProfile(e);
		assertEquals(1, out.size());
		@SuppressWarnings("unchecked")
		Map<String, Object> v = (Map<String, Object>) out.get("Vorkath");
		assertEquals(30.0, v.get("perHour"));
		assertEquals(2, v.get("kills"));
		assertEquals("2025-11-24", v.get("day"));
		assertEquals("nothing else, so no kill times", 3, v.size());
		assertNull(out.get("Zulrah"));
	}

	@Test
	public void savedPaceIsReadBack()
	{
		com.google.gson.Gson gson = new com.google.gson.Gson();
		ProgressStore.Saved s = ProgressStore.read(gson,
			"{\"bossPace\":{\"Zulrah\":{\"spans\":[{\"kills\":10,\"seconds\":1800}],\"day\":\"2026-11-30\"}},\"slayerPace\":{}}");
		KillPace.Entry z = s.bossPace.get("Zulrah");
		assertEquals(10, z.kills());
		assertEquals(20.0, KillPace.perHour(z), 0.001);
		assertEquals("2026-11-30", z.day);
		assertTrue(s.slayerPace.isEmpty());
	}
}
