package com.osrstaskmaster;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.junit.Test;

public class ProgressStoreTest
{
	@Test
	public void finishedSlayerTasksAreCountedAndTheLatestKept()
	{
		ProgressStore s = new ProgressStore();
		for (int i = 1; i <= ProgressStore.RECENT_SLAYER + 5; i++)
		{
			s.slayerTaskDone(i % 2 == 0 ? "Cows" : null, i, i * 1000L);
		}
		assertEquals(ProgressStore.RECENT_SLAYER + 5, s.slayerTasksDone);
		assertEquals(ProgressStore.RECENT_SLAYER, s.slayerFinished.size());
		assertEquals("oldest dropped", 6, s.slayerFinished.get(0).size);
		ProgressStore.FinishedTask last = s.slayerFinished.get(s.slayerFinished.size() - 1);
		assertEquals(25_000L, last.at);
		assertNull("a task that wasn't seen", last.name);
	}
}
