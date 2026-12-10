package com.osrstaskmaster;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.util.LinkedHashMap;
import java.util.Map;
import org.junit.Test;

public class SupplyTrackerTest
{
	/** A tracker whose opt-in can be set, over a store that is never saved to RuneLite. */
	private static final class Fixture extends SupplyTracker
	{
		boolean on;

		@Override boolean active()
		{
			return on;
		}
	}

	private static Fixture fixture()
	{
		Fixture f = new Fixture();
		f.store = new ProgressStore()
		{
			@Override public void save()
			{
			}
		};
		return f;
	}

	private static Map<String, Integer> counts(Object... kv)
	{
		Map<String, Integer> m = new LinkedHashMap<>();
		for (int i = 0; i < kv.length; i += 2)
		{
			m.put((String) kv[i], (Integer) kv[i + 1]);
		}
		return m;
	}

	@Test
	public void theSectionHasTheCountsAndWhenTheBankWasLastOpened()
	{
		Fixture f = fixture();
		f.on = true;
		assertNull("nothing before a bank visit", f.section());
		assertTrue(f.record(counts("Shark", 40), 1000L));
		Map<String, Object> s = f.section();
		assertEquals(1000L, s.get("asOf"));
		assertEquals(counts("Shark", 40), s.get("counts"));
		assertFalse("same counts: nothing new to upload", f.record(counts("Shark", 40), 2000L));
		assertEquals("but the visit time moves", 2000L, f.section().get("asOf"));
		assertTrue(f.record(counts("Shark", 39), 3000L));
	}

	@Test
	public void withoutBothOptInsNothingIsInTheProfileAndSwitchingOffForgets()
	{
		Fixture f = fixture();
		f.on = true;
		f.record(counts("Shark", 40), 1000L);
		f.on = false;
		assertNull("hidden while an option is off", f.section());
		assertTrue(f.clear());
		assertTrue(f.store.supplyCounts.isEmpty());
		assertEquals(0L, f.store.supplyAt);
		f.on = true;
		assertNull("and gone when it comes back on, until the next bank visit", f.section());
		assertFalse("nothing left to clear", f.clear());
		assertNotNull(f.store);
	}
}
