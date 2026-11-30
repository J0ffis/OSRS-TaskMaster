package com.osrstaskmaster;

import java.awt.image.BufferedImage;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import javax.inject.Inject;
import javax.inject.Singleton;
import net.runelite.api.Skill;
import net.runelite.client.game.SpriteManager;
import net.runelite.client.game.SkillIconManager;

/**
 * Game images for the panel, read live from the game's own files so they always match the game:
 * the PvP skull for Wilderness rows, an icon per suggestion category, and skill icons.
 */
@Singleton
class PanelIcons
{
	private static final Object[][] PANEL_SPRITES = {
		{"skull", net.runelite.api.gameval.SpriteID.HEADICONS_PK},
		{"quests", net.runelite.api.gameval.SpriteID.AchievementDiaryIcons.BLUE_QUESTS},
		{"diaries", net.runelite.api.gameval.SpriteID.AchievementDiaryIcons.GREEN_ACHIEVEMENT_DIARIES},
		{"combat", net.runelite.api.gameval.SpriteID.CaTierSwordsSmall._3},
		{"clog", 6390}, // hiscores "collections logged"
		{"pets", 6390},
	};

	@Inject private SkillIconManager skillIconManager;
	@Inject private SpriteManager spriteManager;

	private final Map<String, BufferedImage> gameSprites = new ConcurrentHashMap<>();

	/** Start loading the sprites; {@code changed} runs as each arrives. */
	void load(Runnable changed)
	{
		for (Object[] s : PANEL_SPRITES)
		{
			String name = (String) s[0];
			spriteManager.getSpriteAsync((Integer) s[1], 0, img ->
			{
				if (img != null)
				{
					gameSprites.put(name, img);
					changed.run();
				}
			});
		}
	}

	/** A loaded sprite by name, or null while it hasn't arrived. */
	BufferedImage sprite(String name)
	{
		return gameSprites.get(name);
	}

	BufferedImage skillIcon(String skill)
	{
		try
		{
			return skillIconManager.getSkillImage(Skill.valueOf(skill.toUpperCase()), true);
		}
		catch (IllegalArgumentException ex)
		{
			return null; // a skill this client doesn't know
		}
	}
}
