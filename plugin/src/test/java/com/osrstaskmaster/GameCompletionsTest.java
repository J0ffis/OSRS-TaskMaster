package com.osrstaskmaster;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;

import org.junit.Test;

public class GameCompletionsTest
{
	@Test
	public void combatTasksUseTheTaskNameAndTierColour()
	{
		GameCompletions.Popup p = GameCompletions.parse(
			"Congratulations, you've completed a medium combat task: You're a wizard (2 points).");
		assertNotNull(p);
		assertEquals(GameCompletions.CA, p.kind);
		assertEquals("You're a wizard completed!", p.text);
		assertEquals(GameCompletions.caColor("medium"), p.color);

		GameCompletions.Popup master = GameCompletions.parse(
			"Congratulations, you've completed a master combat task: Is it a bird? (5 points).");
		assertEquals("Is it a bird? completed!", master.text);
		assertNotEquals(p.color, master.color);
		assertEquals("A (b) task completed!", GameCompletions.parse(
			"Congratulations, you've completed an elite combat task: A (b) task (1 point).").text);
	}

	@Test
	public void questDiaryLevelClueAndLogMessages()
	{
		assertEquals("Cook's Assistant completed!",
			GameCompletions.parse("Congratulations! You've completed a quest: Cook's Assistant").text);
		assertEquals("Ardougne Hard diary completed!",
			GameCompletions.parse("Well done! You have completed all of the hard tasks in the Ardougne area.").text);
		assertEquals("85 Slayer completed!",
			GameCompletions.parse("Congratulations, you've just advanced your Slayer level. You are now level 85.").text);
		assertEquals("50 Attack completed!",
			GameCompletions.parse("Congratulations, you've just advanced an Attack level. You are now level 50.").text);
		assertEquals("Medium clue completed!",
			GameCompletions.parse("You have completed 5 Medium Treasure Trails.").text);
		assertEquals("New log: Dragon pickaxe!",
			GameCompletions.parse("New item added to your collection log: Dragon pickaxe").text);
		assertEquals(GameCompletions.CLOG,
			GameCompletions.parse("New item added to your collection log: Dragon pickaxe").kind);
	}

	@Test
	public void otherMessagesAndOurOwnChatLinesAreIgnored()
	{
		assertNull(GameCompletions.parse(null));
		assertNull(GameCompletions.parse("C Engineer: Combat task: completed."));
		assertNull(GameCompletions.parse("TaskMaster: Suggestion completed: You're a wizard"));
		assertNull(GameCompletions.parse("Congratulations, you've completed your task."));
	}

	@Test
	public void listKeysMapToTheSameKinds()
	{
		assertEquals(GameCompletions.CA, GameCompletions.kindOfKey("ca:123"));
		assertEquals(GameCompletions.CA, GameCompletions.kindOfKey("catier:Elite"));
		assertEquals(GameCompletions.QUEST, GameCompletions.kindOfKey("quest:Dragon Slayer II"));
		assertEquals(GameCompletions.DIARY, GameCompletions.kindOfKey("diary:Ardougne:hard"));
		assertEquals(GameCompletions.LEVEL, GameCompletions.kindOfKey("lvl:slayer:85"));
		assertEquals(GameCompletions.CLOG, GameCompletions.kindOfKey("clogpage:Vorkath"));
		assertNull(GameCompletions.kindOfKey("pet:Vorki"));
		assertNull(GameCompletions.kindOfKey(null));
	}
}
