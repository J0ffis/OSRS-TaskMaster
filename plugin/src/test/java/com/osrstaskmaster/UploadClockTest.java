package com.osrstaskmaster;

import static org.junit.Assert.assertTrue;
import org.junit.Test;

/** The time shown in status lines such as "Uploaded at 14:05". */
public class UploadClockTest
{
	@Test
	public void theClockIsTwentyFourHourHoursAndMinutes()
	{
		assertTrue(UploadService.now().matches("([01][0-9]|2[0-3]):[0-5][0-9]"));
	}
}
