package com.osrstaskmaster;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import com.google.gson.Gson;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.Test;

public class LeagueTrophiesTest
{
	private final Gson gson = new Gson();

	@Test
	public void readsTheLeagueAndTierFromTheGamesOwnNames()
	{
		assertArrayEquals(new String[]{"Trailblazer Reloaded", "dragon"}, LeagueTrophies.parse("<col=ff9040>Trailblazer reloaded dragon trophy"));
		assertArrayEquals(new String[]{"Raging Echoes", "rune"}, LeagueTrophies.parse("Raging echoes rune trophy"));
		assertArrayEquals(new String[]{"Twisted", "bronze"}, LeagueTrophies.parse("<col=ff9040>Twisted bronze trophy"));
		assertNull(LeagueTrophies.parse("<col=ff9040>null"));
		assertNull(LeagueTrophies.parse(""));
		assertNull(LeagueTrophies.parse(null));
		assertNull("not a tier we know", LeagueTrophies.parse("Demonic pacts golden trophy"));
	}

	@Test
	public void keepsTheHighestTierPerLeague()
	{
		Map<String, Integer> seen = new LinkedHashMap<>();
		LeagueTrophies.note(seen, "Demonic pacts bronze trophy");
		LeagueTrophies.note(seen, "Demonic pacts rune trophy");
		LeagueTrophies.note(seen, "Demonic pacts iron trophy");
		LeagueTrophies.note(seen, "Raging echoes bronze trophy");
		LeagueTrophies.note(seen, "not a trophy");
		assertEquals(Integer.valueOf(5), seen.get("Demonic Pacts"));
		assertEquals(Integer.valueOf(0), seen.get("Raging Echoes"));
		assertEquals(2, seen.size());
	}

	@Test
	public void aSavedTierNeverGoesDown()
	{
		Map<String, Integer> first = new LinkedHashMap<>();
		first.put("Demonic Pacts", 6);
		String saved = LeagueTrophies.merge(gson, null, first);
		Map<String, Integer> later = new LinkedHashMap<>();
		later.put("Demonic Pacts", 2);
		later.put("Raging Echoes", 3);
		String merged = LeagueTrophies.merge(gson, saved, later);
		assertEquals("{\"Demonic Pacts\":6,\"Raging Echoes\":3}", merged);
	}

	@Test
	public void profileRowsNameTheTierAndIgnoreBadSavedData()
	{
		assertNull(LeagueTrophies.rows(gson, null));
		assertNull(LeagueTrophies.rows(gson, "not json"));
		assertNull(LeagueTrophies.rows(gson, "{\"X\":99}"));
		List<Map<String, Object>> rows = LeagueTrophies.rows(gson, "{\"Demonic Pacts\":6,\"Raging Echoes\":0}");
		assertEquals(2, rows.size());
		assertEquals("Demonic Pacts", rows.get(0).get("league"));
		assertEquals("dragon", rows.get(0).get("tier"));
		assertEquals("bronze", rows.get(1).get("tier"));
	}
}
