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

	@Test
	public void savedProgressIsReadBackAndUnreadableProgressIsRecognised()
	{
		com.google.gson.Gson gson = new com.google.gson.Gson();
		ProgressStore.Saved s = ProgressStore.read(gson,
			"{\"clogItems\":{\"4151\":1},\"killCounts\":{\"Zulrah\":87},\"slayerTasksDone\":3,\"wealth\":{\"total\":1}}");
		assertEquals(Integer.valueOf(1), s.clogItems.get(4151));
		assertEquals(Integer.valueOf(87), s.killCounts.get("Zulrah"));
		assertEquals(3, s.slayerTasksDone);
		// load() keeps these aside instead of saving an empty store over them.
		assertNull("damaged", ProgressStore.read(gson, "{\"clogItems\":{\"4151\":"));
		assertNull("another shape", ProgressStore.read(gson, "{\"clogItems\":[1,2,3]}"));
		assertNull("not an object", ProgressStore.read(gson, "\"text\""));
	}
}
