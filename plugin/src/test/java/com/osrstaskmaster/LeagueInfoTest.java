package com.osrstaskmaster;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Map;
import org.junit.Test;

public class LeagueInfoTest
{
	private static Map<String, Object> snap(String name, boolean league)
	{
		Map<String, Object> player = new LinkedHashMap<>();
		player.put("name", name);
		if (league)
		{
			player.put("league", Collections.singletonMap("name", "Demonic Pacts League"));
		}
		return Collections.singletonMap("player", player);
	}

	@Test
	public void leagueNamesReadWell()
	{
		assertEquals("Demonic Pacts League", LeagueInfo.displayName("DEMONIC_PACTS_LEAGUE"));
		assertEquals("Grid Master", LeagueInfo.displayName("GRID_MASTER"));
		assertEquals("League", LeagueInfo.displayName("STANDARD"));
		assertEquals("League", LeagueInfo.displayName(null));
	}

	@Test
	public void theMultiplierStaysInTheRangeTheWebsiteReads()
	{
		assertEquals(1, LeagueInfo.clampMultiplier(0));
		assertEquals(1, LeagueInfo.clampMultiplier(-4));
		assertEquals(8, LeagueInfo.clampMultiplier(8));
		assertEquals(100, LeagueInfo.clampMultiplier(5000));
	}

	@Test
	public void aLeagueProfileIsSpottedAndNeverPublic()
	{
		assertTrue(LeagueInfo.isLeague(snap("Zezima", true)));
		assertFalse(LeagueInfo.isLeague(snap("Zezima", false)));
		assertFalse(LeagueInfo.isLeague(new HashMap<>()));
		assertFalse(LeagueInfo.isLeague(null));
		assertFalse("a league upload never asks for the public name", new Upload("k", "p", 1L, true, true, snap("Zezima", true)).isPublic);
		assertTrue(new Upload("k", "p", 1L, true, true, snap("Zezima", false)).isPublic);
		assertFalse("nor joins the hiscores", new Upload("k", "p", 1L, true, true, snap("Zezima", true)).hiscore);
		assertTrue(new Upload("k", "p", 1L, true, true, snap("Zezima", false)).hiscore);
	}

	@Test
	public void aLeagueHasItsOwnProfileFile()
	{
		assertEquals("Zezima league", ProfileFiles.fileLabelOf(snap("Zezima", true)));
		assertEquals("Zezima", ProfileFiles.fileLabelOf(snap("Zezima", false)));
		assertEquals("Zezima league.json", ProfileFiles.fileNameFor(ProfileFiles.fileLabelOf(snap("Zezima", true))));
	}
}
