package com.osrstaskmaster;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.Test;

public class ClogRanksTest
{
	@Test
	public void currentAndNext()
	{
		assertNull(ClogRanks.current(99));
		assertEquals("Bronze", ClogRanks.next(0));
		assertEquals("Bronze", ClogRanks.current(100));
		assertEquals("Iron", ClogRanks.next(100));
		assertEquals("Mithril", ClogRanks.current(899 + 1));
		assertEquals("Gilded", ClogRanks.current(2000));
		assertNull(ClogRanks.next(2000));
		assertEquals(-1, ClogRanks.itemsFor("Nope"));
		assertEquals(500, ClogRanks.itemsFor("Steel"));
	}

	/** The table must match CLOG_RANKS in the website's knowledge base. */
	@Test
	public void matchesWebsiteTable() throws Exception
	{
		Path js = Paths.get("..", "web", "knowledge-base.js");
		if (!Files.exists(js))
		{
			return; // built from the plugin repository on its own
		}
		String src = new String(Files.readAllBytes(js), StandardCharsets.UTF_8);
		Matcher m = Pattern.compile("name: \"(\\w+)\", items: (\\d+)").matcher(src);
		int i = 0;
		while (m.find())
		{
			assertEquals(ClogRanks.NAMES[i], m.group(1));
			assertEquals(ClogRanks.ITEMS[i], Integer.parseInt(m.group(2)));
			i++;
		}
		assertEquals(ClogRanks.NAMES.length, i);
	}
}
